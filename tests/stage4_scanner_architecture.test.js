import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setModuleEnabled } from '../src/lib/modules.js';
import * as scanFacade from '../src/lib/scan.js';
import * as scanText from '../src/lib/scan/text.js';
import * as scanBarcode from '../src/lib/scan/barcode.js';
import * as scanOcr from '../src/lib/scan/ocr.js';
import * as scanCrop from '../src/lib/scan/crop.js';
import * as scanDraft from '../src/lib/scan/draft.js';
import {
    applyScanGuideSuggestion,
    openMediaCropModal,
    openScannerCapture,
    openScanReviewModal,
    refreshOpenScannerModals,
    resetScanState,
    runImageFileScan,
    scanState,
    selectRegChoice
} from '../src/views/scanner.js';
import { dgState } from '../src/views/drugGuide.js';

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
        naturalWidth: 1000,
        naturalHeight: 800,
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
        removeEventListener: () => {},
        focus: () => {},
        scrollIntoView: () => {},
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

function installFakeScannerDom() {
    const ids = [
        'scanner-capture-modal',
        'scanner-capture-status',
        'scan-capture-slots',
        'scan-session-review-wrap',
        'scan-session-review-btn',
        'scanner-privacy-box',
        'scanner-privacy-toggle',
        'scan-capture-reg-box',
        'scan-capture-reg-toggle',
        'scan-crop-modal',
        'scan-crop-instructions',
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
    map.get('scanner-capture-modal').classList.add('hidden');
    map.get('scan-crop-modal').classList.add('hidden');
    map.get('scan-review-modal').classList.add('hidden');

    const prevDoc = globalThis.document;
    globalThis.document = {
        documentElement: { lang: 'ar', dir: 'rtl', classList: makeFakeEl('html').classList, style: {} },
        body: { classList: makeFakeEl('body').classList, style: {} },
        getElementById: (id) => {
            if (!map.has(id)) map.set(id, makeFakeEl(id));
            return map.get(id);
        },
        querySelector: () => null,
        querySelectorAll: () => []
    };
    return {
        map,
        restore: () => {
            globalThis.document = prevDoc;
        }
    };
}

test('Stage 4.1: src/lib/scan.js facade re-exports all modular scan/* symbols and keeps single/multi draft assembly consistent', () => {
    const expectedFacadeExports = [
        'SCAN_SOURCES',
        'SCAN_CONFIDENCE',
        'guessMedTypeFromText',
        'bytesToBarcodeString',
        'lastDayOfMonth',
        'parseGS1ExpiryYYMMDD',
        'parseGS1Barcode',
        'extractExpiryFromText',
        'hasClinicalUnit',
        'isLikelyOcrGibberishLine',
        'extractStrengthFromText',
        'extractPackStockFromText',
        'looksLikeDrugName',
        'extractNameCandidatesFromText',
        'extractFromOcrText',
        'MAX_CROP_DIMENSION',
        'MAX_SESSION_PHOTOS',
        'DEFAULT_CROP_RECT',
        'clampCropRect',
        'moveCropRect',
        'resizeCropRectByCorner',
        'scaleToMaxSide',
        'computeCropRegion',
        'filterOcrTextByCropRect',
        'matchScanWithGuide',
        'buildScanReviewDraft',
        'mergeMultiPhotoScanDraft'
    ];

    for (const key of expectedFacadeExports) {
        assert.ok(key in scanFacade, `Missing facade export: ${key}`);
    }

    assert.equal(scanFacade.parseGS1Barcode, scanBarcode.parseGS1Barcode);
    assert.equal(scanFacade.extractFromOcrText, scanOcr.extractFromOcrText);
    assert.equal(scanFacade.computeCropRegion, scanCrop.computeCropRegion);
    assert.equal(scanFacade.buildScanReviewDraft, scanDraft.buildScanReviewDraft);
    assert.equal(scanFacade.mergeMultiPhotoScanDraft, scanDraft.mergeMultiPhotoScanDraft);
    assert.equal(typeof scanText.normalizeText, 'function');
    assert.equal(typeof scanText.diceSimilarity, 'function');

    const ocrText = 'DOLIPRANE 1000 mg\nBoite de 8 comprimes\nEXP 12/2027';
    const singleDraft = scanFacade.buildScanReviewDraft({ barcodes: [], ocrText, guide, lang: 'fr' });
    const multiDraft = scanFacade.mergeMultiPhotoScanDraft({
        photos: [{ slotIndex: 0, ocrText, barcodes: [], cropped: false }],
        guide,
        lang: 'fr'
    });

    assert.equal(singleDraft.fields.name.value, multiDraft.fields.name.value);
    assert.equal(singleDraft.fields.strength.value, multiDraft.fields.strength.value);
    assert.equal(singleDraft.fields.stock.value, multiDraft.fields.stock.value);
    assert.equal(singleDraft.fields.expiryDate.value, multiDraft.fields.expiryDate.value);
    assert.equal('dose' in singleDraft.fields, false);
    assert.equal('slots' in singleDraft.fields, false);
    assert.equal('schedule' in singleDraft.fields, false);
    assert.equal('dose' in multiDraft.fields, false);
});

test('Stage 4.2: openScanCropModal and resetScanState clean up previous pendingCrop objectUrl and tempPath without leaks', async () => {
    const dom = installFakeScannerDom();
    const revoked = [];
    const deleted = [];
    const prevRevoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (u) => { revoked.push(u); };

    try {
        resetScanState();
        const fakeFS = {
            deleteFile: async ({ path }) => { deleted.push(path); }
        };

        scanState.pendingCrop = {
            mode: 'scan',
            objectUrl: 'blob:first-crop-url',
            tempPath: 'file:///cache/first-crop.jpg',
            cleanupCacheOnly: true,
            plugins: { Filesystem: fakeFS }
        };

        // Re-opening crop modal via openMediaCropModal must clean up prior pendingCrop
        openMediaCropModal({
            previewUrl: 'data:image/jpeg;base64,NEW',
            objectUrl: 'blob:second-crop-url',
            onConfirm: () => {},
            lang: 'en'
        });

        await Promise.resolve();
        assert.ok(revoked.includes('blob:first-crop-url'), 'Previous objectUrl must be revoked when replaced');
        assert.ok(deleted.includes('file:///cache/first-crop.jpg'), 'Previous tempPath must be deleted when replaced');
        assert.equal(scanState.pendingCrop.objectUrl, 'blob:second-crop-url');
        assert.equal(scanState.pendingCrop.instructionsKey, 'medPhotoCropInstructions');

        // resetScanState must clean up the active pendingCrop too
        resetScanState();
        await Promise.resolve();
        assert.ok(revoked.includes('blob:second-crop-url'), 'Active objectUrl must be revoked on resetScanState');
        assert.equal(scanState.pendingCrop, null);
    } finally {
        URL.revokeObjectURL = prevRevoke;
        resetScanState();
        dom.restore();
    }
});

test('Stage 4.3: runImageFileScan respects scanState.busy guard and catches detection errors cleanly', async () => {
    const dom = installFakeScannerDom();
    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    try {
        resetScanState();
        const fakeFile = { name: 'box.jpg', lastModified: Date.now() };
        const inputEl = { files: [fakeFile], value: 'C:\\fakepath\\box.jpg' };

        // Busy guard blocks concurrent runs
        scanState.busy = true;
        const blocked = await runImageFileScan(inputEl, { store, lang: 'en', disableInteractiveCrop: true });
        assert.equal(blocked, null);
        scanState.busy = false;

        // Thrown detection error is caught, resets busy, clears input value, and returns { ok: false, reason: 'error' }
        const throwingPlugins = {
            get BarcodeScanner() {
                throw new Error('native decode crash');
            }
        };
        const res = await runImageFileScan(inputEl, {
            store,
            lang: 'en',
            disableInteractiveCrop: true,
            plugins: throwingPlugins
        });
        assert.deepEqual(res, { ok: false, reason: 'error' });
        assert.equal(scanState.busy, false);
        assert.equal(inputEl.value, '');
    } finally {
        resetScanState();
        dom.restore();
    }
});

test('Stage 4.4: applyScanGuideSuggestion and selectRegChoice clear stale candidate brands and regNotFound', () => {
    const dom = installFakeScannerDom();
    const prevGuide = dgState.guide;
    dgState.guide = guide;

    try {
        resetScanState();
        const drug = guide.drugs.find((d) => Array.isArray(d.products) && d.products.length > 0);
        assert.ok(drug, 'Guide must contain a drug with products');
        const product = drug.products[0];

        const draft = scanFacade.buildScanReviewDraft({ barcodes: [], ocrText: '', guide, lang: 'en' });
        draft.extraCandidateBrands = [{ productIndex: 0, brand: 'OLD_BRAND' }];
        draft.showAllCandidateBrands = true;
        draft.regNotFound = ['99/01A/999'];
        draft.regChoices = [{ key: '01A/123', exact: true, drug, product }];
        scanState.draft = draft;

        // applyScanGuideSuggestion clears extraCandidateBrands, showAllCandidateBrands, regNotFound, and regChoices
        const updated1 = applyScanGuideSuggestion(drug.id, 0, { guide, lang: 'en' });
        assert.ok(updated1);
        assert.deepEqual(updated1.extraCandidateBrands, []);
        assert.equal(updated1.showAllCandidateBrands, false);
        assert.deepEqual(updated1.regNotFound, []);
        assert.deepEqual(updated1.regChoices, []);

        // selectRegChoice clears extraCandidateBrands, showAllCandidateBrands, and regNotFound while preserving regChoices
        updated1.extraCandidateBrands = [{ productIndex: 0, brand: 'STALE_BRAND' }];
        updated1.showAllCandidateBrands = true;
        updated1.regNotFound = ['88/02B/888'];
        updated1.regChoices = [{ key: product[0] || '01A/123', exact: true, drug, product }];

        const updated2 = selectRegChoice(0, { guide, lang: 'en' });
        assert.ok(updated2);
        assert.deepEqual(updated2.extraCandidateBrands, []);
        assert.equal(updated2.showAllCandidateBrands, false);
        assert.deepEqual(updated2.regNotFound, []);
        assert.equal(updated2.regChoices.length, 1);
    } finally {
        dgState.guide = prevGuide;
        resetScanState();
        dom.restore();
    }
});

test('Stage 4.5: refreshOpenScannerModals live-updates capture, crop, and review modals across ar/fr/en and is wired in ui.js', () => {
    const dom = installFakeScannerDom();
    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);
    const prevGuide = dgState.guide;
    dgState.guide = guide;

    try {
        resetScanState();
        const drug = guide.drugs.find((d) => Array.isArray(d.products) && d.products.length > 0 && d.name?.ar && d.name?.fr);
        assert.ok(drug, 'Guide must have bilingual drug entry');

        // 1) Open capture modal with 1 filled slot
        scanState.sessionPhotos[0] = { slotIndex: 0, ocrText: 'TEST', barcodes: [] };
        openScannerCapture({ store, lang: 'ar' });
        assert.match(dom.map.get('scan-session-review-btn').innerText, /1/);
        assert.match(dom.map.get('scan-capture-slots').innerHTML, /[\u0600-\u06FF]/);

        refreshOpenScannerModals('fr', { guide });
        assert.doesNotMatch(dom.map.get('scan-capture-slots').innerHTML, /[\u0600-\u06FF]/, 'French capture slots must not leak Arabic');
        assert.doesNotMatch(dom.map.get('scan-session-review-btn').innerText, /[\u0600-\u06FF]/, 'French review button must not leak Arabic');

        // 2) Open crop modal in Arabic then switch to English
        openMediaCropModal({
            previewUrl: 'data:image/jpeg;base64,ABC',
            onConfirm: () => {},
            lang: 'ar'
        });
        assert.match(dom.map.get('scan-crop-instructions').innerText, /[\u0600-\u06FF]/);
        refreshOpenScannerModals('en', { guide });
        assert.doesNotMatch(dom.map.get('scan-crop-instructions').innerText, /[\u0600-\u06FF]/, 'English crop instructions must not leak Arabic');

        // 3) Open review modal in Arabic then switch to French
        const arDraft = scanFacade.buildScanReviewDraft({
            barcodes: [],
            ocrText: `${drug.products[0][1] || drug.name.fr}\nEXP 12/2028`,
            guide,
            lang: 'ar'
        });
        openScanReviewModal(arDraft, { guide, lang: 'ar' });
        assert.match(dom.map.get('scan-review-body').innerHTML, /[\u0600-\u06FF]/);

        refreshOpenScannerModals('fr', { guide });
        const frReviewHtml = dom.map.get('scan-review-body').innerHTML;
        assert.ok(frReviewHtml.length > 50);
        assert.doesNotMatch(frReviewHtml, /[\u0600-\u06FF]/, 'French review modal must not leak Arabic after live refresh');

        // 4) Verify ui.js calls refreshOpenScannerModals inside applyTranslations
        const uiSource = fs.readFileSync('src/lib/ui.js', 'utf8');
        assert.match(uiSource, /refreshOpenScannerModals\s*\(\s*lang\s*\)/, 'applyTranslations in src/lib/ui.js must invoke refreshOpenScannerModals(lang)');
    } finally {
        dgState.guide = prevGuide;
        resetScanState();
        dom.restore();
    }
});
