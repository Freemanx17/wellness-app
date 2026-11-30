import test from 'node:test';
import assert from 'node:assert/strict';
import {
    canMarkDoseTaken,
    getDoseScheduledHHMM,
    isDoseTimeInFuture
} from '../src/lib/dose.js';
import { getDict, t } from '../src/lib/i18n.js';
import {
    clearMediaCache,
    createMediaRepo,
    createMemoryMediaAdapter,
    getCachedMediaForOwner,
    hydrateMediaCache,
    MAX_MEDIA_DIM,
    MAX_MEDIA_PER_ITEM
} from '../src/lib/media.js';
import { resetScrollLock } from '../src/lib/scrollLock.js';
import { getDateKey, readJSON } from '../src/lib/storage.js';
import { handleNotificationAction } from '../src/lib/ui.js';
import {
    completeSlotDoses,
    renderDailyView,
    toggleMed
} from '../src/views/daily.js';
import {
    closeTopModal,
    cropDetailPhoto,
    cropMedFormPhoto,
    handleMediaFilePicked,
    renderDetailPhotos,
    renderMedFormPhotos,
    triggerMediaCapture
} from '../src/views/modals.js';
import {
    cancelScanCrop,
    confirmScanCrop,
    openMediaCropModal,
    resetScanState,
    scanState,
    useFullScanImage
} from '../src/views/scanner.js';
import { registerShellHandlers, uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

const SAMPLE_DATA_URL_1 = 'data:image/jpeg;base64,' + 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=';
const SAMPLE_DATA_URL_2 = 'data:image/jpeg;base64,' + 'MTIzNDU2Nzg5MEFCQ0RFRkdISUpL';
const SAMPLE_DATA_URL_3 = 'data:image/jpeg;base64,' + 'WkFYWVdWVVRUUlFRUVBPT05NTUxLSko=';
const SAMPLE_CROPPED_URL = 'data:image/jpeg;base64,' + 'Q1JPUFBFRF9NRURJQ19CT1hfUEhPVE8=';

function setGlobalStore(store) {
    const prev = globalThis.localStorage;
    globalThis.localStorage = store;
    return () => {
        if (prev === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prev;
    };
}

function withFixedDate(fixedDate, fn) {
    const RealDate = globalThis.Date;
    const fixedMs = fixedDate.getTime();
    class MockDate extends RealDate {
        constructor(...args) {
            if (args.length === 0) super(fixedMs);
            else super(...args);
        }
        static now() {
            return fixedMs;
        }
    }
    globalThis.Date = MockDate;
    try {
        return fn();
    } finally {
        globalThis.Date = RealDate;
    }
}

function makeEl(id = '', tag = 'DIV', initialClass = '') {
    const classes = new Set(String(initialClass).split(/\s+/).filter(Boolean));
    const attrs = new Map();
    let _innerHTML = '';
    const el = {
        id,
        tagName: tag,
        value: '',
        checked: false,
        open: false,
        disabled: false,
        get innerHTML() { return _innerHTML; },
        set innerHTML(val) {
            _innerHTML = String(val ?? '');
            el.children = [];
        },
        innerText: '',
        style: {},
        dataset: {},
        children: [],
        classList: {
            add: (...xs) => xs.forEach(x => classes.add(x)),
            remove: (...xs) => xs.forEach(x => classes.delete(x)),
            toggle: (x, force) => {
                if (force === undefined) {
                    if (classes.has(x)) { classes.delete(x); return false; }
                    classes.add(x); return true;
                }
                if (force) classes.add(x); else classes.delete(x);
                return !!force;
            },
            contains: (x) => classes.has(x)
        },
        appendChild: (ch) => { el.children.push(ch); return ch; },
        remove: () => {},
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        removeAttribute: (k) => attrs.delete(k),
        addEventListener: () => {},
        click: () => { el._clicked = (el._clicked || 0) + 1; },
        focus: () => {},
        scrollIntoView: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
        get offsetWidth() { return 100; }
    };
    return el;
}

function setupMockDom(ids = []) {
    const elems = new Map();
    for (const id of ids) {
        const tag = id.includes('input') || id.includes('check') ? 'INPUT' : id.includes('sel') ? 'SELECT' : 'DIV';
        const initialClass = id.endsWith('-modal') || id.includes('warning') || id === 'toast' ? 'hidden' : '';
        elems.set(id, makeEl(id, tag, initialClass));
    }
    const doc = {
        documentElement: makeEl('html', 'HTML'),
        body: makeEl('body', 'BODY'),
        getElementById: (id) => elems.get(id) || null,
        createElement: (tag) => makeEl('', String(tag || 'DIV').toUpperCase()),
        querySelector: () => null,
        querySelectorAll: () => []
    };
    globalThis.document = doc;
    return { elems, doc };
}

const DAILY_DOM_IDS = [
    'date-display',
    'hijri-display',
    'day-strip-days',
    'today-indicator',
    'insight-banner',
    'insight-title',
    'insight-text',
    'medications-container',
    'progress-text-label',
    'progress-bar',
    'progress-bar-wrap',
    'streak-chip',
    'celebration-card',
    'mood-daily-card',
    'next-dose-card',
    'missed-badge',
    'missed-badge-text',
    'inventory-alert',
    'water-card',
    'metrics-card',
    'upcoming-card',
    'appt-alert',
    'backup-reminder',
    'weekly-summary',
    'daily-more-section',
    'toast-notification',
    'toast-message',
    'toast-icon'
];

test('Point 1: isDoseTimeInFuture & canMarkDoseTaken enforce both date and scheduled HH:MM', () => {
    const med10 = { id: 'custom_10', order: 1, time: '10:00', times: { 1: '10:00' } };
    const medTimesOnly = { id: 'custom_14', order: 2, times: { 2: '14:30' } };
    const today = new Date(2026, 10, 28);
    const tomorrow = new Date(2026, 10, 29);
    const yesterday = new Date(2026, 10, 27);

    assert.equal(getDoseScheduledHHMM(med10), '10:00');
    assert.equal(getDoseScheduledHHMM(medTimesOnly), '14:30');

    const now0959 = new Date(2026, 10, 28, 9, 59);
    const now1000 = new Date(2026, 10, 28, 10, 0);
    const now1030 = new Date(2026, 10, 28, 10, 30);
    const now2359 = new Date(2026, 10, 28, 23, 59);

    assert.equal(isDoseTimeInFuture(med10, today, now0959), true);
    assert.deepEqual(canMarkDoseTaken(med10, today, false, now0959), {
        allowed: false,
        reason: 'future_time',
        scheduledTime: '10:00'
    });

    assert.equal(isDoseTimeInFuture(med10, today, now1000), false);
    assert.deepEqual(canMarkDoseTaken(med10, today, false, now1000), {
        allowed: true,
        reason: null,
        scheduledTime: '10:00'
    });

    assert.equal(isDoseTimeInFuture(med10, today, now1030), false);

    assert.equal(isDoseTimeInFuture(med10, tomorrow, now2359), true);
    assert.deepEqual(canMarkDoseTaken(med10, tomorrow, false, now2359), {
        allowed: false,
        reason: 'future_date',
        scheduledTime: '10:00'
    });

    assert.equal(isDoseTimeInFuture(med10, yesterday, now0959), false);
    assert.deepEqual(canMarkDoseTaken(med10, yesterday, false, now0959), {
        allowed: true,
        reason: null,
        scheduledTime: '10:00'
    });
    assert.deepEqual(canMarkDoseTaken(med10, yesterday, true, now0959), {
        allowed: false,
        reason: 'past_locked',
        scheduledTime: '10:00'
    });
});

test('Point 1: renderDailyView, toggleMed, completeSlotDoses, and notification action block doses before scheduled time', () => {
    const today = new Date(2026, 10, 28);
    const todayKey = getDateKey(today);
    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_first_use: todayKey,
        customMeds: JSON.stringify([
            {
                id: 'custom_early',
                name: 'دواء الثامنة',
                dose: '1 حبة',
                slots: [1],
                order: 1,
                times: { 1: '08:00' },
                schedule: { type: 'daily' },
                startDate: todayKey
            },
            {
                id: 'custom_ten',
                name: 'دواء العاشرة',
                dose: '1 حبة',
                slots: [1],
                order: 1,
                times: { 1: '10:00' },
                schedule: { type: 'daily' },
                startDate: todayKey
            }
        ])
    });
    const restoreLocalStorage = setGlobalStore(store);
    const { elems } = setupMockDom(DAILY_DOM_IDS);
    registerShellHandlers({
        updateInboxBadge: () => {},
        showCustomConfirm: (_t, _x, onYes) => onYes()
    });

    try {
        uiState.currentDate = new Date(2026, 10, 28);
        const keyEarly = 'custom_early';
        const keyTen = 'custom_ten';

        const now0930 = new Date(2026, 10, 28, 9, 30);
        withFixedDate(now0930, () => {
            renderDailyView();
            const wraps = elems.get('medications-container').children.filter(c => c.className === 'dose-swipe-wrap');
            const earlyWrap = wraps.find(w => w.dataset.medKey === keyEarly);
            const tenWrap = wraps.find(w => w.dataset.medKey === keyTen);
            assert.equal(earlyWrap.dataset.locked, '0');
            assert.equal(tenWrap.dataset.locked, '1');
            assert.equal(tenWrap.innerHTML.includes('disabled'), true);

            // Toggle 10:00 dose at 09:30 -> blocked
            const blocked = toggleMed(keyTen, now0930);
            assert.equal(blocked, false);
            assert.equal(Boolean(readJSON(`meds_${todayKey}`, {})[keyTen]), false);
            assert.ok(elems.get('toast-message').innerText.includes('10:00'));

            // Batch complete slot 1 at 09:30 -> takes 08:00, skips 10:00
            const batchMixed = completeSlotDoses(1, now0930);
            assert.equal(batchMixed, true);
            const stateAfterMixed = readJSON(`meds_${todayKey}`, {});
            assert.equal(Boolean(stateAfterMixed[keyEarly]), true);
            assert.equal(Boolean(stateAfterMixed[keyTen]), false);

            // Batch complete again when only 10:00 remains -> returns false with time toast
            elems.get('toast-message').innerText = '';
            const batchOnlyFuture = completeSlotDoses(1, now0930);
            assert.equal(batchOnlyFuture, false);
            assert.equal(Boolean(readJSON(`meds_${todayKey}`, {})[keyTen]), false);
            assert.ok(elems.get('toast-message').innerText.includes('10:00'));

            // Notification "taken" action at 09:30 -> blocked
            elems.get('toast-message').innerText = '';
            handleNotificationAction('taken', { dateKey: todayKey, medKey: keyTen, medId: 'custom_ten' });
            assert.equal(Boolean(readJSON(`meds_${todayKey}`, {})[keyTen]), false);
            assert.ok(elems.get('toast-message').innerText.includes('10:00'));
        });

        // Once 10:00 arrives, UI unlocks and toggleMed succeeds
        const now1005 = new Date(2026, 10, 28, 10, 5);
        withFixedDate(now1005, () => {
            renderDailyView();
            const wraps = elems.get('medications-container').children.filter(c => c.className === 'dose-swipe-wrap');
            const tenWrap = wraps.find(w => w.dataset.medKey === keyTen);
            assert.equal(tenWrap.dataset.locked, '0');
            const ok = toggleMed(keyTen, now1005);
            assert.equal(ok, true);
            assert.equal(Boolean(readJSON(`meds_${todayKey}`, {})[keyTen]), true);
        });
    } finally {
        resetScrollLock();
        restoreLocalStorage();
        delete globalThis.document;
    }
});

test('Point 2: adding/editing med photo via upload or camera opens interactive box cropper without altering scanner session', async () => {
    const store = createMemoryStore({ wellness_lang: 'ar' });
    const restoreLocalStorage = setGlobalStore(store);
    clearMediaCache();
    resetScanState();

    const repo = createMediaRepo(createMemoryMediaAdapter());
    const { elems } = setupMockDom([
        'add-modal',
        'detail-modal',
        'scan-crop-modal',
        'scan-crop-img',
        'scan-crop-canvas',
        'scan-crop-box',
        'scan-crop-stage',
        'scan-crop-instructions',
        'add-photos-section',
        'med-form-photos-box',
        'med-form-photos-summary',
        'detail-photos-box',
        'media-file-input',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ]);

    registerShellHandlers({
        openMediaCropModal,
        canInteractiveCrop: (opts) => Boolean(opts?.forceCrop || true),
        cancelScanCrop,
        renderDailyView: () => {},
        renderMedsList: () => {}
    });

    const OrigURL = globalThis.URL;
    globalThis.URL = {
        createObjectURL: () => 'blob:med-box-upload',
        revokeObjectURL: () => {}
    };

    try {
        // 1. Upload flow on add/edit med form triggers file picker -> opens #scan-crop-modal
        uiState.pendingMedPhotos = [];
        elems.get('add-modal').classList.remove('hidden');

        const pickTrigger = await triggerMediaCapture({ target: 'med-form', source: 'PHOTOS' }, { forceCrop: true });
        assert.equal(pickTrigger.reason, 'web-file-picker');

        const fileInput = elems.get('media-file-input');
        fileInput.files = [{ name: 'medbox.jpg' }];
        const cropRegions = [];
        const picked = await handleMediaFilePicked(fileInput, {
            forceCrop: true,
            lang: 'ar',
            loadImage: async () => ({ naturalWidth: 1600, naturalHeight: 1200 }),
            cropCanvas: async (_img, region) => {
                cropRegions.push(region);
                return { base64: 'Q1JPUFBFRF9NRURJQ19CT1hfUEhPVE8=' };
            },
            resizeFn: async (src) => ({
                fullDataUrl: SAMPLE_CROPPED_URL,
                thumbDataUrl: SAMPLE_DATA_URL_2,
                width: 480,
                height: 360,
                sourceSeen: src
            })
        });
        assert.equal(picked.pendingCrop, true);
        assert.equal(elems.get('scan-crop-modal').classList.contains('hidden'), false);
        assert.equal(elems.get('scan-crop-instructions').innerText, t('medPhotoCropInstructions', {}, 'ar'));

        // Adjust crop box around the medication package and confirm
        scanState.pendingCrop.normRect = { x: 0.2, y: 0.25, w: 0.5, h: 0.4 };
        const confirmRes = await confirmScanCrop();
        assert.equal(confirmRes.ok, true);
        assert.equal(cropRegions.length, 1);
        assert.equal(cropRegions[0].sx, 320);
        assert.equal(cropRegions[0].sy, 300);
        assert.equal(cropRegions[0].sw, 800);
        assert.equal(cropRegions[0].sh, 480);
        assert.ok(cropRegions[0].outWidth <= MAX_MEDIA_DIM && cropRegions[0].outHeight <= MAX_MEDIA_DIM);

        assert.equal(elems.get('scan-crop-modal').classList.contains('hidden'), true);
        assert.equal(uiState.pendingMedPhotos.length, 1);
        assert.equal(uiState.pendingMedPhotos[0].fullDataUrl, SAMPLE_CROPPED_URL);
        assert.ok(elems.get('med-form-photos-box').innerHTML.includes('data-action="crop-med-form-photo"'));
        // Must not pollute scanner's sessionSlots
        assert.deepEqual(scanState.sessionPhotos, [null, null, null]);

        // 2. Capacitor camera capture on detail view also opens interactive cropper
        uiState.detailContext = { medId: 'custom_box_1', medKey: null, dateKey: '2026-11-28' };
        const mockPlugins = {
            Camera: {
                getPhoto: async () => ({ webPath: 'capacitor://captured-box.jpg' })
            }
        };
        const camRes = await triggerMediaCapture(
            { target: 'detail', source: 'CAMERA', medId: 'custom_box_1' },
            {
                plugins: mockPlugins,
                forceCrop: true,
                mediaRepo: repo,
                lang: 'ar',
                loadImage: async () => ({ naturalWidth: 1000, naturalHeight: 800 }),
                cropCanvas: async (_img, region) => {
                    cropRegions.push(region);
                    return { base64: 'Q1JPUFBFRF9NRURJQ19CT1hfUEhPVE8=' };
                },
                resizeFn: async () => ({
                    fullDataUrl: SAMPLE_DATA_URL_1,
                    thumbDataUrl: SAMPLE_DATA_URL_2,
                    width: 400,
                    height: 320
                })
            }
        );
        assert.equal(camRes.pendingCrop, true);
        assert.equal(elems.get('scan-crop-modal').classList.contains('hidden'), false);
        await useFullScanImage();
        assert.equal(cropRegions[1].sx, 0);
        assert.equal(cropRegions[1].sw, 1000);
        assert.equal(getCachedMediaForOwner('med', 'custom_box_1').length, 1);
        assert.ok(elems.get('detail-photos-box').innerHTML.includes('data-action="crop-detail-photo"'));

        // 3. Re-cropping pending med form photo replaces in-place
        const startedPendingRecrop = cropMedFormPhoto(0, {
            forceCrop: true,
            lang: 'ar',
            loadImage: async () => ({ naturalWidth: 600, naturalHeight: 600 }),
            cropCanvas: async () => ({ base64: 'UkVDUk9QUEVE' }),
            resizeFn: async () => ({
                fullDataUrl: SAMPLE_DATA_URL_3,
                thumbDataUrl: SAMPLE_DATA_URL_3,
                width: 300,
                height: 300
            })
        });
        assert.equal(startedPendingRecrop, true);
        await confirmScanCrop();
        assert.equal(uiState.pendingMedPhotos.length, 1);
        assert.equal(uiState.pendingMedPhotos[0].fullDataUrl, SAMPLE_DATA_URL_3);

        // 4. Re-cropping saved detail photo works even at max 3/3 capacity (replaces cleanly)
        await repo.addMedia({ ownerType: 'med', ownerId: 'custom_box_1', fullDataUrl: SAMPLE_DATA_URL_2, thumbDataUrl: SAMPLE_DATA_URL_2 });
        await repo.addMedia({ ownerType: 'med', ownerId: 'custom_box_1', fullDataUrl: SAMPLE_DATA_URL_3, thumbDataUrl: SAMPLE_DATA_URL_3 });
        await hydrateMediaCache(repo);
        const allSaved = getCachedMediaForOwner('med', 'custom_box_1');
        assert.equal(allSaved.length, MAX_MEDIA_PER_ITEM);

        const targetId = allSaved[2].id;
        assert.equal(cropDetailPhoto(targetId, 'custom_box_1', {
            forceCrop: true,
            mediaRepo: repo,
            lang: 'ar',
            loadImage: async () => ({ naturalWidth: 800, naturalHeight: 600 }),
            cropCanvas: async () => ({ base64: 'UkVDUk9QUEVE' }),
            resizeFn: async () => ({
                fullDataUrl: SAMPLE_CROPPED_URL,
                thumbDataUrl: SAMPLE_CROPPED_URL,
                width: 400,
                height: 300
            })
        }), true);
        await confirmScanCrop();
        const afterRecrop = getCachedMediaForOwner('med', 'custom_box_1');
        assert.equal(afterRecrop.length, MAX_MEDIA_PER_ITEM);
        assert.equal(afterRecrop.some(p => p.fullDataUrl === SAMPLE_CROPPED_URL), true);

        // 5. Cancelling crop via closeTopModal closes only #scan-crop-modal, keeping #add-modal open & leaving photos unchanged
        elems.get('add-modal').classList.remove('hidden');
        cropMedFormPhoto(0, { forceCrop: true, lang: 'ar' });
        assert.equal(elems.get('scan-crop-modal').classList.contains('hidden'), false);
        assert.equal(closeTopModal(), true);
        assert.equal(elems.get('scan-crop-modal').classList.contains('hidden'), true);
        assert.equal(elems.get('add-modal').classList.contains('hidden'), false);
        assert.equal(uiState.pendingMedPhotos.length, 1);

        // Verify i18n keys for new strings exist in ar/fr/en
        for (const lang of ['ar', 'fr', 'en']) {
            const dict = getDict(lang);
            assert.ok(dict.toastTimeNotReached && dict.toastTimeNotReached.includes('{time}'));
            assert.ok(dict.medPhotoCropInstructions && dict.medPhotoCropInstructions.length > 0);
            assert.ok(dict.photoCropBtn && dict.photoCropBtn.length > 0);
        }
    } finally {
        globalThis.URL = OrigURL;
        clearMediaCache();
        resetScanState();
        uiState.pendingMedPhotos = [];
        uiState.detailContext = null;
        resetScrollLock();
        restoreLocalStorage();
        delete globalThis.document;
    }
});
