import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { setModuleEnabled } from '../src/lib/modules.js';
import {
    clampCropRect,
    computeCropRegion,
    DEFAULT_CROP_RECT,
    filterOcrTextByCropRect,
    MAX_CROP_DIMENSION,
    MAX_SESSION_PHOTOS,
    mergeMultiPhotoScanDraft,
    moveCropRect,
    resizeCropRectByCorner,
    scaleToMaxSide
} from '../src/lib/scan.js';
import {
    addAnotherPhotoToSession,
    cancelScanCrop,
    confirmScanCrop,
    removeSessionPhotoSlot,
    renderScanReviewModal,
    resetScanCrop,
    resetScanState,
    runPhotoScan,
    scanState,
    selectRegChoice,
    selectScanSlot,
    useFullScanImage
} from '../src/views/scanner.js';

const guide = JSON.parse(fs.readFileSync('assets/data/drug-guide.json', 'utf8'));

function createMemoryStore() {
    const map = new Map();
    return {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { map.set(k, String(v)); },
        removeItem: (k) => { map.delete(k); }
    };
}

function makeFakeEl(id = '', tag = 'DIV') {
    const attrs = {};
    const classes = new Set();
    let focused = false;
    return {
        id,
        tagName: tag.toUpperCase(),
        value: '',
        innerText: '',
        innerHTML: '',
        className: '',
        dataset: {},
        style: {},
        width: 0,
        height: 0,
        classList: {
            add: (...c) => c.forEach((x) => x && classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            toggle: (c, f) => {
                if (f === undefined) {
                    if (classes.has(c)) { classes.delete(c); return false; }
                    classes.add(c); return true;
                }
                if (f) classes.add(c); else classes.delete(c);
                return !!f;
            },
            contains: (c) => classes.has(c)
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        removeAttribute: (k) => { delete attrs[k]; },
        addEventListener: () => {},
        focus: () => { focused = true; },
        get wasFocused() { return focused; },
        scrollIntoView: () => {},
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

function installFakeDomWithCrop() {
    const ids = [
        'scanner-capture-modal',
        'scanner-capture-status',
        'scan-capture-slots',
        'scan-session-review-wrap',
        'scan-session-review-btn',
        'scan-crop-modal',
        'scan-crop-stage',
        'scan-crop-img',
        'scan-crop-box',
        'scan-crop-canvas',
        'scan-review-modal',
        'scan-review-body',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ];
    const map = new Map();
    for (const id of ids) map.set(id, makeFakeEl(id));
    map.get('scan-crop-modal').classList.add('hidden');
    map.get('scan-review-modal').classList.add('hidden');

    const drawCalls = [];
    const canvas = map.get('scan-crop-canvas');
    canvas.getContext = () => ({
        clearRect: () => {},
        drawImage: (...args) => { drawCalls.push(args); }
    });
    canvas.toDataURL = () => 'data:image/jpeg;base64,CROPPED_BASE64';
    canvas.toBlob = (cb) => cb({ size: 512, type: 'image/jpeg' });

    const prevDoc = globalThis.document;
    globalThis.document = {
        documentElement: { lang: 'ar', dir: 'rtl', classList: makeFakeEl('html').classList, style: {} },
        getElementById: (id) => {
            if (!map.has(id)) map.set(id, makeFakeEl(id));
            return map.get(id);
        },
        createElement: (tag) => makeFakeEl(tag),
        querySelector: () => null,
        querySelectorAll: () => []
    };

    return {
        elements: map,
        drawCalls,
        restore: () => { globalThis.document = prevDoc; }
    };
}

test('F4.1 Crop region math: default 80%, boundary clamping, move/resize corners, and 2048px cap', () => {
    // Default centered 80% crop on a 4000x3000 photo caps longest output side to 2048px
    const def = computeCropRegion({ naturalWidth: 4000, naturalHeight: 3000 });
    assert.deepEqual(def.normRect, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
    assert.equal(def.sx, 400);
    assert.equal(def.sy, 300);
    assert.equal(def.sw, 3200);
    assert.equal(def.sh, 2400);
    assert.equal(def.outWidth, MAX_CROP_DIMENSION);
    assert.equal(def.outHeight, 1536);
    assert.equal(def.scaled, true);

    // Small crop does not upscale unnecessarily
    const small = computeCropRegion({
        naturalWidth: 1000,
        naturalHeight: 800,
        displayWidth: 500,
        displayHeight: 400,
        displayRect: { left: 100, top: 80, width: 250, height: 200 }
    });
    assert.equal(small.sx, 200);
    assert.equal(small.sy, 160);
    assert.equal(small.sw, 500);
    assert.equal(small.sh, 400);
    assert.equal(small.outWidth, 500);
    assert.equal(small.outHeight, 400);
    assert.equal(small.scaled, false);

    // Out-of-bounds crop is clamped safely within [0..natural]
    const clamped = clampCropRect({ x: -0.5, y: 0.9, w: 0.6, h: 0.6 });
    assert.ok(clamped.x >= 0 && clamped.x + clamped.w <= 1.0001);
    assert.ok(clamped.y >= 0 && clamped.y + clamped.h <= 1.0001);

    // Move preserves size and stops at edges
    const moved = moveCropRect(DEFAULT_CROP_RECT, 0.5, -0.5);
    assert.ok(Math.abs(moved.w - 0.8) < 1e-6);
    assert.ok(Math.abs(moved.x - 0.2) < 1e-6);
    assert.ok(Math.abs(moved.y - 0) < 1e-6);

    // Corner resize keeps opposite edges anchored and respects minSize
    const nwResized = resizeCropRectByCorner(DEFAULT_CROP_RECT, 'nw', 0.2, 0.2);
    assert.ok(Math.abs((nwResized.x + nwResized.w) - 0.9) < 1e-6);
    assert.ok(Math.abs((nwResized.y + nwResized.h) - 0.9) < 1e-6);
    assert.ok(nwResized.w >= 0.59 && nwResized.h >= 0.59);

    const seTiny = resizeCropRectByCorner(DEFAULT_CROP_RECT, 'se', -2, -2, 0.12);
    assert.ok(seTiny.w >= 0.12 && seTiny.h >= 0.12);

    const tallScaled = scaleToMaxSide(1200, 4096, 2048);
    assert.equal(tallScaled.outWidth, 600);
    assert.equal(tallScaled.outHeight, 2048);
});

test('F4.2 filterOcrTextByCropRect ignores OCR blocks outside crop box', () => {
    const ocrRes = {
        text: 'DOLIPRANE 500 mg\nEXP 08/2028\nOTHER NOISE OUTSIDE',
        blocks: [
            {
                text: 'DOLIPRANE 500 mg',
                boundingBox: { left: 150, top: 150, right: 650, bottom: 250 }
            },
            {
                text: 'EXP 08/2028',
                boundingBox: { left: 160, top: 300, right: 500, bottom: 380 }
            },
            {
                text: 'OTHER NOISE OUTSIDE',
                cornerPoints: [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 80 }, { x: 10, y: 80 }]
            }
        ]
    };

    const filtered = filterOcrTextByCropRect(ocrRes, { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, { width: 1000, height: 1000 });
    assert.ok(filtered.includes('DOLIPRANE 500 mg'));
    assert.ok(filtered.includes('EXP 08/2028'));
    assert.equal(filtered.includes('OTHER NOISE OUTSIDE'), false);
});

test('F4.3 mergeMultiPhotoScanDraft combines 3 photos and tracks source photoIndex per field', () => {
    const draft = mergeMultiPhotoScanDraft({
        photos: [
            { slotIndex: 0, ocrText: 'TANAKAN\nComprimé pelliculé', cropped: true },
            { slotIndex: 1, ocrText: 'N° Enreg 020/18 C 019/97/18', cropped: true },
            { slotIndex: 2, ocrText: 'EXP 08/2028\nBoîte de 30 comprimés', cropped: true }
        ],
        guide,
        lang: 'ar'
    });

    assert.equal(draft.regConflict, false);
    assert.equal(draft.fields.name.value, 'TANAKAN');
    assert.equal(draft.fields.name.source, 'reg');
    assert.equal(draft.fields.name.photoIndex, 2);
    assert.equal(draft.fields.expiryDate.value, '2028-08-31');
    assert.equal(draft.fields.expiryDate.source, 'ocr');
    assert.equal(draft.fields.expiryDate.photoIndex, 3);
    assert.equal(draft.fields.stock.value, '30');
    assert.equal(draft.fields.stock.photoIndex, 3);
    assert.equal(draft.photosMeta.length, MAX_SESSION_PHOTOS);

    // Also: Arabic-only photo 1 + Latin photo 2 resolves Latin without false Arabic warning
    const mixedScript = mergeMultiPhotoScanDraft({
        photos: [
            { slotIndex: 0, ocrText: 'دواء خفض الحرارة\nللبالغين فقط' },
            { slotIndex: 1, ocrText: 'N° 020/18 C 019/97/18\nEXP 11/2029' }
        ],
        guide,
        lang: 'ar'
    });
    assert.equal(mixedScript.ocrWarning, null);
    assert.equal(mixedScript.fields.name.value, 'TANAKAN');
    assert.equal(mixedScript.fields.name.photoIndex, 2);
    assert.equal(mixedScript.fields.expiryDate.value, '2029-11-30');
});

test('F4.4 Registration conflict across 2 photos exposes two selectable options with source photo', () => {
    const dom = installFakeDomWithCrop();
    try {
        resetScanState();
        const draft = mergeMultiPhotoScanDraft({
            photos: [
                { slotIndex: 0, ocrText: '020/18 C 019/97/18' },
                { slotIndex: 1, ocrText: '524/13 P 491/19' }
            ],
            guide,
            lang: 'ar'
        });

        assert.equal(draft.regConflict, true);
        assert.equal(draft.regChoices.length, 2);
        const brands = draft.regChoices.map((c) => c.productDescription.brandName).sort();
        assert.deepEqual(brands, ['ABAVIR', 'TANAKAN']);
        assert.deepEqual(draft.regChoices.map((c) => c.photoIndex).sort(), [1, 2]);

        scanState.draft = draft;
        renderScanReviewModal({ draft, lang: 'ar' });
        const html = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(html.includes(t('scanRegConflictTitle', {}, 'ar')));
        assert.ok(html.includes(t('scanPhotoShort', { n: 1 }, 'ar')));
        assert.ok(html.includes(t('scanPhotoShort', { n: 2 }, 'ar')));

        const secondIdx = draft.regChoices.findIndex((c) => c.productDescription.brandName === 'ABAVIR');
        selectRegChoice(secondIdx, { guide, lang: 'ar' });
        assert.equal(scanState.draft.fields.name.value, 'ABAVIR');
        assert.equal(scanState.draft.regConflict, false);
    } finally {
        dom.restore();
    }
});

test('F4.5 Interactive crop flow runs OCR only on cropped JPEG and deletes temp photos immediately', async () => {
    const dom = installFakeDomWithCrop();
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    const ocrPaths = [];
    const deletedPaths = [];

    try {
        resetScanState();
        const plugins = {
            Camera: {
                checkPermissions: async () => ({ camera: 'granted' }),
                getPhoto: async () => ({ path: '/tmp/original_box.jpg', webPath: 'capacitor://original_box.jpg' })
            },
            Filesystem: {
                writeFile: async ({ path }) => ({ uri: `/cache/${path}` }),
                deleteFile: async ({ path }) => { deletedPaths.push(path); }
            },
            BarcodeScanner: {
                readBarcodesFromImage: async () => ({ barcodes: [] })
            },
            TextRecognition: {
                processImage: async ({ path }) => {
                    ocrPaths.push(path);
                    return { text: '020/18 C 019/97/18\nEXP 05/2029' };
                }
            }
        };

        const captureRes = await runPhotoScan({
            store,
            lang: 'ar',
            plugins,
            forceCrop: true
        });
        assert.equal(captureRes.pendingCrop, true);
        assert.equal(dom.elements.get('scan-crop-modal').classList.contains('hidden'), false);
        assert.equal(ocrPaths.length, 0);
        assert.equal(deletedPaths.length, 0);

        // Reset restores centered 80% rect
        scanState.pendingCrop.normRect = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
        const resetRect = resetScanCrop();
        assert.deepEqual(resetRect, DEFAULT_CROP_RECT);

        const cropRes = await confirmScanCrop({
            guide,
            lang: 'ar',
            plugins,
            loadImage: async () => ({ naturalWidth: 3000, naturalHeight: 2000 })
        });
        assert.equal(cropRes.ok, true);
        assert.equal(ocrPaths.length, 1);
        assert.ok(ocrPaths[0].startsWith('/cache/wellness_crop_'));
        assert.equal(ocrPaths.includes('/tmp/original_box.jpg'), false);
        assert.ok(deletedPaths.some((p) => p.startsWith('/cache/wellness_crop_')));
        assert.ok(deletedPaths.includes('/tmp/original_box.jpg'));
        assert.equal(cropRes.draft.fields.name.value, 'TANAKAN');
        assert.equal(cropRes.draft.fields.name.photoIndex, 1);

        // Second slot in session + cancelCrop cleans up original temp photo
        addAnotherPhotoToSession({ store, lang: 'ar' });
        assert.equal(scanState.activeSlotIndex, 1);
        await runPhotoScan({ store, lang: 'ar', plugins, forceCrop: true });
        await cancelScanCrop();
        assert.equal(scanState.pendingCrop, null);
        assert.ok(deletedPaths.filter((p) => p === '/tmp/original_box.jpg').length >= 2);

        // Full image button also works cleanly
        selectScanSlot(1, { store, lang: 'ar' });
        await runPhotoScan({ store, lang: 'ar', plugins, forceCrop: true });
        const fullRes = await useFullScanImage({
            guide,
            lang: 'ar',
            plugins,
            loadImage: async () => ({ naturalWidth: 1600, naturalHeight: 1200 })
        });
        assert.equal(fullRes.ok, true);
        assert.equal(scanState.sessionPhotos.filter(Boolean).length, 2);

        // Removing slot 1 updates merged review cleanly
        removeSessionPhotoSlot(0, { guide, lang: 'ar' });
        assert.equal(scanState.sessionPhotos.filter(Boolean).length, 1);
    } finally {
        globalThis.localStorage = prevStore;
        dom.restore();
    }
});

test('F4.6 New F4 i18n keys exist in ar, fr, and en', () => {
    const f4Keys = [
        'scanCropModalTitle',
        'ariaScanCropModal',
        'scanCropInstructions',
        'scanCropConfirmBtn',
        'scanCropFullBtn',
        'scanCropResetBtn',
        'scanSlot1Label',
        'scanSlot2Label',
        'scanSlot3Label',
        'scanPhotoShort',
        'scanReviewSessionBtn',
        'scanRegConflictTitle',
        'scanMultiSlotsFullToast',
        'scanSlotRemoveAria'
    ];
    for (const lang of SUPPORTED_LANGS) {
        const dict = getDict(lang);
        for (const k of f4Keys) {
            assert.ok(typeof dict[k] === 'string' && dict[k].trim().length > 0, `Missing ${k} in ${lang}`);
        }
    }
});
