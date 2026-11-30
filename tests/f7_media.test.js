import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    buildBackupJSON,
    buildEncryptedBackupJSON,
    decryptBackupJSON,
    parseBackupJSON
} from '../src/lib/backup.js';
import { getDict } from '../src/lib/i18n.js';
import {
    clearMediaCache,
    computeScaledDimensions,
    createIdbMediaAdapter,
    createMediaRepo,
    createMemoryMediaAdapter,
    estimateDataUrlBytes,
    formatMediaSize,
    getCachedMediaForOwner,
    getCachedPrimaryThumb,
    hydrateMediaCache,
    isValidImageDataUrl,
    MAX_MEDIA_DIM,
    MAX_MEDIA_PER_ITEM,
    MEDIA_DB_NAME,
    MEDIA_QUALITY,
    THUMB_DIM,
    validateBackupMediaItems
} from '../src/lib/media.js';
import { setModuleEnabled } from '../src/lib/modules.js';
import { resetScrollLock } from '../src/lib/scrollLock.js';
import {
    deleteNote,
    deleteNoteFormPhoto,
    editNote,
    renderNoteFormPhotos,
    renderNotesList,
    resetNoteForm
} from '../src/views/care.js';
import { renderDailyView } from '../src/views/daily.js';
import { renderMedsList } from '../src/views/meds.js';
import {
    applyCapturedMediaPayload,
    closeMediaViewer,
    deleteCustomMed,
    deleteDetailMedia,
    deleteMedFormPhoto,
    openAddFromScan,
    openMediaViewerFromTrigger,
    renderDetailPhotos,
    renderMedFormPhotos,
    syncOwnerMediaList,
    triggerMediaCapture
} from '../src/views/modals.js';
import {
    confirmScannedMed,
    renderScanReviewModal,
    resetScanState,
    runImageFileScan,
    scanState
} from '../src/views/scanner.js';
import {
    applyResolvedSnapshot,
    exportJsonBackup,
    renderBackupMediaOption,
    toggleBackupMediaWarning
} from '../src/views/settings.js';
import { clearBackupBoxes, registerShellHandlers, uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

const SAMPLE_DATA_URL_1 = 'data:image/jpeg;base64,' + 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=';
const SAMPLE_DATA_URL_2 = 'data:image/jpeg;base64,' + 'MTIzNDU2Nzg5MEFCQ0RFRkdISUpL';
const SAMPLE_DATA_URL_3 = 'data:image/jpeg;base64,' + 'WkFYWVdWVVRUUlFRUVBPT05NTUxLSko=';

function setGlobalStore(store) {
    const prev = globalThis.localStorage;
    globalThis.localStorage = store;
    return () => {
        if (prev === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prev;
    };
}

function dumpStore(store) {
    const out = {};
    for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        out[k] = store.getItem(k);
    }
    return out;
}

function makeEl(id = '', tag = 'DIV', initialClass = '') {
    const classes = new Set(String(initialClass).split(/\s+/).filter(Boolean));
    const attrs = new Map();
    const el = {
        id,
        tagName: tag,
        value: '',
        checked: false,
        open: false,
        disabled: false,
        innerHTML: '',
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
        click: () => {},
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

test('F7: resize math caps full image at 1024px and thumbnail at 256px without upscaling', () => {
    assert.equal(MEDIA_DB_NAME, 'wellness_media');
    assert.equal(MAX_MEDIA_PER_ITEM, 3);
    assert.equal(MAX_MEDIA_DIM, 1024);
    assert.equal(THUMB_DIM, 256);
    assert.equal(MEDIA_QUALITY, 0.7);

    assert.deepEqual(computeScaledDimensions(2048, 1024, MAX_MEDIA_DIM), { width: 1024, height: 512 });
    assert.deepEqual(computeScaledDimensions(1500, 3000, MAX_MEDIA_DIM), { width: 512, height: 1024 });
    assert.deepEqual(computeScaledDimensions(800, 600, MAX_MEDIA_DIM), { width: 800, height: 600 });
    assert.deepEqual(computeScaledDimensions(2048, 1024, THUMB_DIM), { width: 256, height: 128 });
    assert.deepEqual(computeScaledDimensions(200, 100, THUMB_DIM), { width: 200, height: 100 });

    assert.equal(isValidImageDataUrl(SAMPLE_DATA_URL_1), true);
    assert.equal(isValidImageDataUrl('javascript:alert(1)'), false);
    assert.ok(estimateDataUrlBytes(SAMPLE_DATA_URL_1) > 10);
    assert.equal(formatMediaSize(0, 'ar'), '0 ك.ب');
});

test('F7: media repository enforces max 3 per item, isolates from localStorage, and uses separate wellness_media DB', async () => {
    let openedDbName = '';
    const fakeIdb = {
        open(name) {
            openedDbName = name;
            const req = {
                onupgradeneeded: null,
                onsuccess: null,
                onerror: null
            };
            queueMicrotask(() => req.onsuccess?.({
                target: {
                    result: {
                        objectStoreNames: { contains: () => true },
                        transaction: () => ({
                            objectStore: () => ({
                                getAll: () => {
                                    const r = { result: [], onsuccess: null };
                                    queueMicrotask(() => r.onsuccess?.());
                                    return r;
                                }
                            })
                        })
                    }
                }
            }));
            return req;
        }
    };
    const idbAdapter = createIdbMediaAdapter(fakeIdb);
    await idbAdapter.getAll();
    assert.equal(openedDbName, 'wellness_media');

    const repo = createMediaRepo(createMemoryMediaAdapter());
    for (let i = 1; i <= 3; i++) {
        await repo.addMedia({
            ownerType: 'med',
            ownerId: 'custom_1',
            fullDataUrl: SAMPLE_DATA_URL_1,
            thumbDataUrl: SAMPLE_DATA_URL_2
        });
    }
    await assert.rejects(
        () => repo.addMedia({
            ownerType: 'med',
            ownerId: 'custom_1',
            fullDataUrl: SAMPLE_DATA_URL_3,
            thumbDataUrl: SAMPLE_DATA_URL_3
        }),
        /MAX_MEDIA_REACHED/
    );

    await repo.addMedia({
        ownerType: 'note',
        ownerId: 'note_1',
        fullDataUrl: SAMPLE_DATA_URL_2,
        thumbDataUrl: SAMPLE_DATA_URL_2
    });
    assert.equal(await repo.countByOwner('med', 'custom_1'), 3);
    assert.equal(await repo.countByOwner('note', 'note_1'), 1);

    const stats = await repo.estimateStats();
    assert.equal(stats.count, 4);
    assert.ok(stats.totalBytes > 0);

    await repo.deleteByOwner('med', 'custom_1');
    assert.equal(await repo.countByOwner('med', 'custom_1'), 0);
    assert.equal(await repo.countByOwner('note', 'note_1'), 1);
});

test('F7: backups exclude media by default, include when opt-in, and restore both with & without media', async () => {
    const store = createMemoryStore({
        customMeds: JSON.stringify([{
            id: 'custom_10',
            name: 'Paracetamol',
            dose: '1 tab',
            slots: [1],
            order: 1,
            schedule: { type: 'daily' },
            startDate: '2026-11-28'
        }])
    });

    const mediaItems = [
        {
            id: 'media_1',
            ownerType: 'med',
            ownerId: 'custom_10',
            fullDataUrl: SAMPLE_DATA_URL_1,
            thumbDataUrl: SAMPLE_DATA_URL_2,
            width: 800,
            height: 600
        }
    ];

    const defaultJson = buildBackupJSON(store);
    const defaultParsedObj = JSON.parse(defaultJson);
    assert.equal('media' in defaultParsedObj, false);
    const parsedWithoutMedia = parseBackupJSON(defaultJson);
    assert.equal(parsedWithoutMedia.ok, true);
    assert.equal(parsedWithoutMedia.media, undefined);

    const withMediaJson = buildBackupJSON(store, { includeMedia: true, mediaItems });
    const parsedWithMedia = parseBackupJSON(withMediaJson);
    assert.equal(parsedWithMedia.ok, true);
    assert.equal(parsedWithMedia.media.length, 1);
    assert.equal(parsedWithMedia.media[0].ownerId, 'custom_10');

    const corrupt = JSON.stringify({ ...defaultParsedObj, media: [{ ownerType: 'med', ownerId: 'custom_10', fullDataUrl: 'bad' }] });
    assert.deepEqual(parseBackupJSON(corrupt), { ok: false, reason: 'invalid' });

    const tooMany = validateBackupMediaItems([
        { ownerType: 'med', ownerId: 'c1', fullDataUrl: SAMPLE_DATA_URL_1 },
        { ownerType: 'med', ownerId: 'c1', fullDataUrl: SAMPLE_DATA_URL_1 },
        { ownerType: 'med', ownerId: 'c1', fullDataUrl: SAMPLE_DATA_URL_1 },
        { ownerType: 'med', ownerId: 'c1', fullDataUrl: SAMPLE_DATA_URL_1 }
    ]);
    assert.equal(tooMany, null);

    const encNoMedia = await buildEncryptedBackupJSON('Secret1234!', store);
    const decNoMedia = await decryptBackupJSON(encNoMedia, 'Secret1234!');
    assert.equal(decNoMedia.ok, true);
    assert.equal(decNoMedia.media, undefined);

    const encWithMedia = await buildEncryptedBackupJSON('Secret1234!', store, { includeMedia: true, mediaItems });
    const decWithMedia = await decryptBackupJSON(encWithMedia, 'Secret1234!');
    assert.equal(decWithMedia.ok, true);
    assert.equal(decWithMedia.media.length, 1);
    assert.equal(decWithMedia.media[0].ownerId, 'custom_10');
});

test('F7: med card & daily dose card display thumbnail when photo exists, and detail modal shows full photo + privacy notice', async () => {
    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_first_use: '2026-11-28',
        customMeds: JSON.stringify([{
            id: 'custom_99',
            name: 'Amoxicillin',
            dose: '500mg',
            slots: [1],
            order: 1,
            times: { 1: '08:00' },
            schedule: { type: 'daily' },
            startDate: '2026-11-28'
        }])
    });
    const restoreLocalStorage = setGlobalStore(store);
    clearMediaCache();

    const repo = createMediaRepo(createMemoryMediaAdapter());
    const added = await repo.addMedia({
        ownerType: 'med',
        ownerId: 'custom_99',
        fullDataUrl: SAMPLE_DATA_URL_1,
        thumbDataUrl: SAMPLE_DATA_URL_2
    });
    await hydrateMediaCache(repo);

    const { elems } = setupMockDom([
        'meds-list',
        'meds-search-count',
        'medications-container',
        'upcoming-card',
        'progress-bar',
        'progress-text',
        'streak-badge',
        'streak-banner',
        'weekly-summary-card',
        'missed-banner',
        'water-card',
        'next-dose-card',
        'daily-more-section',
        'detail-photos-box',
        'media-viewer-modal',
        'media-viewer-img',
        'toast',
        'toast-msg',
        'toast-icon'
    ]);

    try {
        uiState.currentDate = new Date(2026, 10, 28);
        renderMedsList();
        const medsHtml = elems.get('meds-list').innerHTML;
        assert.ok(medsHtml.includes('med-thumb-badge'));
        assert.ok(medsHtml.includes(SAMPLE_DATA_URL_2));

        renderDailyView();
        const dailyHtml = elems.get('medications-container').children.map(c => c.innerHTML).join('');
        assert.ok(dailyHtml.includes('med-thumb-badge'));
        assert.ok(dailyHtml.includes(SAMPLE_DATA_URL_2));

        assert.equal(JSON.stringify(dumpStore(store)).includes(SAMPLE_DATA_URL_1), false);
        assert.equal(JSON.stringify(dumpStore(store)).includes(SAMPLE_DATA_URL_2), false);

        uiState.detailContext = { medId: 'custom_99', medKey: null, dateKey: '2026-11-28' };
        renderDetailPhotos('custom_99', 'ar');
        const detailHtml = elems.get('detail-photos-box').innerHTML;
        assert.ok(detailHtml.includes(SAMPLE_DATA_URL_1));
        assert.ok(detailHtml.includes('قد تحتوي الصور على بيانات شخصية، تبقى على جهازك'));

        const viewerTrigger = makeEl();
        viewerTrigger.dataset = { ownerType: 'med', ownerId: 'custom_99', mediaId: added.id };
        assert.equal(openMediaViewerFromTrigger(viewerTrigger), true);
        assert.equal(elems.get('media-viewer-img').src, SAMPLE_DATA_URL_1);
        assert.equal(elems.get('media-viewer-modal').classList.contains('hidden'), false);
        closeMediaViewer();
        assert.equal(elems.get('media-viewer-modal').classList.contains('hidden'), true);

        await deleteDetailMedia(added.id, 'custom_99', { mediaRepo: repo });
        assert.equal(getCachedMediaForOwner('med', 'custom_99').length, 0);
        assert.equal(await repo.countByOwner('med', 'custom_99'), 0);
    } finally {
        clearMediaCache();
        resetScrollLock();
        restoreLocalStorage();
        delete globalThis.document;
    }
});

test('F7: notes attach up to 3 photos, render clickable thumbnails, and cascade delete on note/med deletion', async () => {
    const store = createMemoryStore({
        wellness_lang: 'ar',
        customMeds: JSON.stringify([{
            id: 'custom_del',
            name: 'Ibuprofen',
            dose: '1 tab',
            slots: [1],
            order: 1,
            schedule: { type: 'daily' },
            startDate: '2026-11-28'
        }]),
        wellness_structured_notes: JSON.stringify([
            { id: 'note_del', date: '2026-11-28', text: 'صداع خفيف', createdAt: 1000 }
        ])
    });
    const restoreLocalStorage = setGlobalStore(store);
    clearMediaCache();

    const repo = createMediaRepo(createMemoryMediaAdapter());
    await syncOwnerMediaList(repo, 'med', 'custom_del', [
        { fullDataUrl: SAMPLE_DATA_URL_1, thumbDataUrl: SAMPLE_DATA_URL_2, isPending: true }
    ]);
    await syncOwnerMediaList(repo, 'note', 'note_del', [
        { fullDataUrl: SAMPLE_DATA_URL_1, thumbDataUrl: SAMPLE_DATA_URL_2, isPending: true },
        { fullDataUrl: SAMPLE_DATA_URL_3, thumbDataUrl: SAMPLE_DATA_URL_3, isPending: true }
    ]);

    const { elems } = setupMockDom([
        'notes-list-container',
        'note-form-photos-box',
        'note-form-modal',
        'note-date-input',
        'note-text-input',
        'note-form-title',
        'btn-save-note',
        'med-form-photos-box',
        'med-form-photos-summary',
        'add-photos-section',
        'confirm-title',
        'confirm-text',
        'confirm-yes-btn',
        'custom-confirm-modal',
        'detail-modal',
        'toast',
        'toast-msg',
        'toast-icon'
    ]);

    registerShellHandlers({
        renderDailyView: () => {},
        renderMedsList: () => {},
        renderNoteFormPhotos: (lang) => renderNoteFormPhotos(lang),
        showCustomConfirm: (_t, _x, onYes) => onYes()
    });

    try {
        renderNotesList();
        const notesHtml = elems.get('notes-list-container').children.map(c => c.innerHTML).join('');
        assert.ok(notesHtml.includes(SAMPLE_DATA_URL_2));
        assert.ok(notesHtml.includes(SAMPLE_DATA_URL_3));

        uiState.pendingMedPhotos = [
            { fullDataUrl: SAMPLE_DATA_URL_1, thumbDataUrl: SAMPLE_DATA_URL_1, isPending: true },
            { fullDataUrl: SAMPLE_DATA_URL_2, thumbDataUrl: SAMPLE_DATA_URL_2, isPending: true },
            { fullDataUrl: SAMPLE_DATA_URL_3, thumbDataUrl: SAMPLE_DATA_URL_3, isPending: true }
        ];
        const fourth = await triggerMediaCapture({ target: 'med-form', source: 'PHOTOS' });
        assert.equal(fourth.ok, false);
        assert.equal(fourth.reason, 'max-reached');
        deleteMedFormPhoto(1);
        assert.equal(uiState.pendingMedPhotos.length, 2);

        deleteCustomMed('custom_del', 'Ibuprofen', { mediaRepo: repo });
        elems.get('confirm-yes-btn').onclick?.();
        await new Promise(r => setTimeout(r, 10));
        assert.equal(getCachedPrimaryThumb('med', 'custom_del'), '');
        assert.equal(await repo.countByOwner('med', 'custom_del'), 0);

        uiState.pendingNotePhotos = [];
        await applyCapturedMediaPayload('note-form', {
            fullDataUrl: SAMPLE_DATA_URL_1,
            thumbDataUrl: SAMPLE_DATA_URL_2,
            width: 800,
            height: 600
        });
        assert.equal(uiState.pendingNotePhotos.length, 1);
        renderNoteFormPhotos('ar');
        assert.ok(elems.get('note-form-photos-box').innerHTML.includes('قد تحتوي الصور على بيانات شخصية، تبقى على جهازك'));
        deleteNoteFormPhoto(0);
        assert.equal(uiState.pendingNotePhotos.length, 0);

        editNote('note_del');
        assert.equal(uiState.pendingNotePhotos.length, 2);
        deleteNote('note_del', { mediaRepo: repo });
        await new Promise(r => setTimeout(r, 10));
        assert.equal(getCachedMediaForOwner('note', 'note_del').length, 0);
        assert.equal(await repo.countByOwner('note', 'note_del'), 0);
        resetNoteForm({ keepOpen: true });
    } finally {
        clearMediaCache();
        resetScrollLock();
        restoreLocalStorage();
        delete globalThis.document;
    }
});

test('F7: scanner box photo opt-in defaults unchecked and only forwards boxPhotos when checked', async () => {
    const store = createMemoryStore({ wellness_lang: 'ar' });
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);
    const restoreLocalStorage = setGlobalStore(store);
    resetScanState();

    const { elems } = setupMockDom([
        'scan-review-modal',
        'scan-review-body',
        'scan-rev-name',
        'scan-rev-strength',
        'scan-rev-type',
        'scan-rev-expiryDate',
        'scan-rev-stock',
        'scan-save-photo-check',
        'add-modal',
        'add-modal-body',
        'add-modal-title',
        'btn-save-med',
        'custom-name',
        'custom-dose',
        'custom-strength',
        'custom-type',
        'custom-duration',
        'custom-duration-days',
        'custom-start',
        'custom-month-day',
        'custom-every',
        'custom-stock',
        'custom-low-stock',
        'custom-expiry',
        'custom-confirm',
        'add-slots-box',
        'add-times-box',
        'add-days-box',
        'add-month-box',
        'add-every-box',
        'add-sched-summary',
        'add-photos-section',
        'med-form-photos-box',
        'med-form-photos-summary',
        'toast',
        'toast-msg',
        'toast-icon'
    ]);

    try {
        const fakeBoxAsset = {
            fullDataUrl: SAMPLE_DATA_URL_1,
            thumbDataUrl: SAMPLE_DATA_URL_2,
            width: 1024,
            height: 768
        };
        const fakeFile = { name: 'box.jpg', lastModified: Date.now() };
        const fileInp = { files: [fakeFile], value: 'x' };

        await runImageFileScan(fileInp, {
            store,
            lang: 'ar',
            skipCrop: true,
            guide: { meta: { version: '1.0' }, drugs: [] },
            resizeBoxPhoto: async () => fakeBoxAsset
        });

        renderScanReviewModal({ lang: 'ar' });
        const reviewHtml = elems.get('scan-review-body').innerHTML;
        assert.ok(reviewHtml.includes('id="scan-save-photo-check"'));
        assert.ok(reviewHtml.includes('احفظ صورة العلبة مع الدواء'));
        assert.equal(reviewHtml.includes('checked'), false);

        scanState.draft.fields.name.value = 'Doliprane';
        elems.get('scan-rev-name').value = 'Doliprane';
        let forwarded1 = null;
        confirmScannedMed({ explicitConfirm: true }, {
            lang: 'ar',
            onConfirmAdd: (p) => { forwarded1 = p; }
        });
        assert.equal(forwarded1.saveBoxPhoto, undefined);
        assert.equal(forwarded1.boxPhotos, undefined);

        await runImageFileScan({ files: [fakeFile], value: 'x' }, {
            store,
            lang: 'ar',
            skipCrop: true,
            guide: { meta: { version: '1.0' }, drugs: [] },
            resizeBoxPhoto: async () => fakeBoxAsset
        });
        scanState.draft.fields.name.value = 'Doliprane';
        elems.get('scan-rev-name').value = 'Doliprane';
        elems.get('scan-save-photo-check').checked = true;
        let forwarded2 = null;
        confirmScannedMed({ explicitConfirm: true }, {
            lang: 'ar',
            onConfirmAdd: (p) => { forwarded2 = p; }
        });
        assert.equal(forwarded2.saveBoxPhoto, true);
        assert.equal(forwarded2.boxPhotos.length, 1);

        openAddFromScan(forwarded2);
        assert.equal(uiState.pendingMedPhotos.length, 1);
        assert.equal(elems.get('add-photos-section').open, true);
    } finally {
        resetScanState();
        uiState.pendingMedPhotos = [];
        resetScrollLock();
        restoreLocalStorage();
        delete globalThis.document;
    }
});

test('F7: settings backup opt-in checkbox defaults off, estimates photo size, and restores with/without media', async () => {
    const store = createMemoryStore({
        wellness_lang: 'ar',
        customMeds: JSON.stringify([{
            id: 'custom_bk',
            name: 'Zinc',
            dose: '1 tab',
            slots: [1],
            order: 1,
            schedule: { type: 'daily' },
            startDate: '2026-11-28'
        }])
    });
    const restoreLocalStorage = setGlobalStore(store);
    clearMediaCache();

    const repo = createMediaRepo(createMemoryMediaAdapter());
    await repo.addMedia({
        ownerType: 'med',
        ownerId: 'custom_bk',
        fullDataUrl: SAMPLE_DATA_URL_1,
        thumbDataUrl: SAMPLE_DATA_URL_2
    });

    const { elems } = setupMockDom([
        'backup-include-media',
        'backup-media-estimate',
        'backup-media-warning',
        'backup-json-password',
        'export-code-box',
        'import-code-box',
        'backup-info',
        'toast',
        'toast-msg',
        'toast-icon'
    ]);

    try {
        await renderBackupMediaOption({ mediaRepo: repo, lang: 'ar' });
        assert.equal(elems.get('backup-include-media').checked, false);
        assert.equal(elems.get('backup-media-warning').classList.contains('hidden'), true);
        assert.ok(elems.get('backup-media-estimate').innerText.includes('(1)'));

        elems.get('backup-include-media').checked = true;
        assert.equal(toggleBackupMediaWarning(), true);
        assert.equal(elems.get('backup-media-warning').classList.contains('hidden'), false);

        clearBackupBoxes();
        assert.equal(elems.get('backup-include-media').checked, false);
        assert.equal(elems.get('backup-media-warning').classList.contains('hidden'), true);

        let capturedBlobPayload = null;
        const OrigBlob = globalThis.Blob;
        const OrigUrl = globalThis.URL;
        globalThis.Blob = class MockBlob {
            constructor(parts) { capturedBlobPayload = String(parts[0] || ''); }
        };
        globalThis.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} };

        try {
            registerShellHandlers({ updateBackupReminder: () => {} });
            await exportJsonBackup({ store, mediaRepo: repo, includeMedia: false });
            assert.equal('media' in JSON.parse(capturedBlobPayload), false);

            await exportJsonBackup({ store, mediaRepo: repo, includeMedia: true });
            const parsedWith = JSON.parse(capturedBlobPayload);
            assert.equal(Array.isArray(parsedWith.media), true);
            assert.equal(parsedWith.media.length, 1);
        } finally {
            globalThis.Blob = OrigBlob;
            globalThis.URL = OrigUrl;
        }

        const restoreRepo = createMediaRepo(createMemoryMediaAdapter());
        registerShellHandlers({
            showCustomConfirm: (_t, _x, onYes) => onYes(),
            updateBackupReminder: () => {}
        });
        const origReload = globalThis.location;
        globalThis.location = { reload: () => {} };
        const origSetTimeout = globalThis.setTimeout;
        globalThis.setTimeout = () => 0;
        try {
            const snap = parseBackupJSON(buildBackupJSON(store, {
                includeMedia: true,
                mediaItems: await repo.exportAll()
            }));
            await applyResolvedSnapshot(snap.data, snap.media, { mediaRepo: restoreRepo });
            await new Promise(r => origSetTimeout(r, 20));
            assert.equal(await restoreRepo.countByOwner('med', 'custom_bk'), 1);
        } finally {
            globalThis.location = origReload;
            globalThis.setTimeout = origSetTimeout;
        }
    } finally {
        clearMediaCache();
        resetScrollLock();
        restoreLocalStorage();
        delete globalThis.document;
    }
});

test('F7: i18n parity across ar/fr/en and index.html / CSS contain required F7 hooks', () => {
    const f7Keys = [
        'medPhotosTitle',
        'notePhotosTitle',
        'photosCountBadge',
        'photoAddCameraBtn',
        'photoAddGalleryBtn',
        'photoDeleteBtn',
        'photoViewFullAria',
        'photoViewerTitle',
        'ariaPhotoViewerModal',
        'photoMaxReachedToast',
        'photoAddedToast',
        'photoDeletedToast',
        'photoLoadFailedToast',
        'photoCapHint',
        'mediaPrivacyNotice',
        'scanSaveBoxPhotoCheck',
        'backupIncludeMediaLabel',
        'backupMediaEstimateText',
        'backupMediaNoPhotos',
        'backupMediaWarningText'
    ];
    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        for (const k of f7Keys) {
            assert.equal(typeof dict[k], 'string', `Missing i18n key ${k} in ${lang}`);
            assert.ok(dict[k].length > 0, `Empty i18n key ${k} in ${lang}`);
        }
    }
    assert.equal(getDict('ar').mediaPrivacyNotice, 'قد تحتوي الصور على بيانات شخصية، تبقى على جهازك');

    const html = fs.readFileSync('index.html', 'utf8');
    assert.ok(html.includes('id="backup-include-media"'));
    assert.ok(html.includes('id="backup-media-estimate"'));
    assert.ok(html.includes('id="backup-media-warning"'));
    assert.ok(html.includes('id="add-photos-section"'));
    assert.ok(html.includes('id="detail-photos-box"'));
    assert.ok(html.includes('id="note-form-photos-box"'));
    assert.ok(html.includes('id="media-viewer-modal"'));
    assert.ok(html.includes('id="media-file-input"'));
    assert.equal(html.includes('id="backup-include-media" checked'), false);
});
