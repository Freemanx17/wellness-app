import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { setModuleEnabled } from '../src/lib/modules.js';
import { extractDatesFromText, extractExpiryFromText } from '../src/lib/scan.js';
import {
    applySlot3DatesToDraft,
    confirmScanCrop,
    enhanceSlot3GrayPixels,
    mergeSlot3DatePasses,
    renderScanReviewModal,
    resetScanState,
    runPhotoScan,
    runPickImageScan,
    scanState,
    selectScanSlot
} from '../src/views/scanner.js';
import { createMemoryStore } from './helpers.js';

const guide = JSON.parse(fs.readFileSync('assets/data/drug-guide.json', 'utf8'));
const OPTS = { today: '2026-12-06' };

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
        focus: () => {},
        scrollIntoView: () => {},
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

function installFakeDom() {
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

    const attachCanvasMethods = (el) => {
        el.getContext = () => ({
            clearRect: () => {},
            drawImage: () => {},
            translate: () => {},
            rotate: () => {},
            getImageData: (_x, _y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, w * h * 4)) }),
            putImageData: () => {}
        });
        el.toDataURL = () => 'data:image/jpeg;base64,FAKE_JPEG_BASE64';
        el.toBlob = (cb) => cb({ size: 256, type: 'image/jpeg' });
        return el;
    };

    attachCanvasMethods(map.get('scan-crop-canvas'));

    const prevDoc = globalThis.document;
    globalThis.document = {
        documentElement: { lang: 'ar', dir: 'rtl', classList: makeFakeEl('html').classList, style: {} },
        getElementById: (id) => {
            if (!map.has(id)) map.set(id, makeFakeEl(id));
            return map.get(id);
        },
        createElement: (tag) => {
            const el = makeFakeEl('', tag);
            if (String(tag).toLowerCase() === 'canvas') attachCanvasMethods(el);
            return el;
        },
        querySelector: () => null,
        querySelectorAll: () => []
    };

    return {
        elements: map,
        restore: () => { globalThis.document = prevDoc; }
    };
}

test('Task A & E i18n: scanSlot3Label exact strings and scanMfgDetected in ar/fr/en', () => {
    assert.equal(t('scanSlot3Label', {}, 'ar'), 'الصورة 3: تاريخ الانتهاء');
    assert.equal(t('scanSlot3Label', {}, 'fr'), 'Photo 3 : Date d’expiration');
    assert.equal(t('scanSlot3Label', {}, 'en'), 'Photo 3: Expiry date');
    assert.equal(t('scanSlot1Label', {}, 'en'), 'Photo 1: Name & strength');
    assert.equal(t('scanSlot2Label', {}, 'en'), 'Photo 2: Registration N°');

    for (const lang of SUPPORTED_LANGS) {
        const dict = getDict(lang);
        assert.ok(typeof dict.scanMfgDetected === 'string' && dict.scanMfgDetected.includes('{date}'));
    }
});

test('extractDatesFromText leaves extractExpiryFromText behavior unchanged', () => {
    const legacy = extractExpiryFromText('EXP 03/2028', OPTS);
    assert.equal(legacy.value, '2028-03-31');
    assert.equal(legacy.confidence, 'medium');

    const modern = extractDatesFromText('EXP 03/2028', OPTS);
    assert.equal(modern.exp.value, '2028-03-31');
    assert.equal(modern.exp.confidence, 'high');
});

test('extractDatesFromText positive formats, Arabic/French labels, and Arabic-Indic digits', () => {
    const realBox = `N° de décision d'enregistrement
08/03/05A032/141
Date de fab:
تاريخ الصنع :
03/2026
A utilisé avant:
يستعمل قبل
02/2029`;
    const r1 = extractDatesFromText(realBox, OPTS);
    assert.deepEqual(r1.mfg, { value: '2026-03-31', rawMatch: '03/2026', confidence: 'high' });
    assert.deepEqual(r1.exp, { value: '2029-02-28', rawMatch: '02/2029', confidence: 'high' });
    assert.deepEqual(r1.warnings, []);

    const arabicIndic = extractDatesFromText('تاريخ الصنع: ٠٣/٢٠٢٦\nيستعمل قبل: ٠٢/٢٠٢٩', OPTS);
    assert.equal(arabicIndic.mfg.value, '2026-03-31');
    assert.equal(arabicIndic.mfg.confidence, 'high');
    assert.equal(arabicIndic.exp.value, '2029-02-28');
    assert.equal(arabicIndic.exp.confidence, 'high');

    const sameLine = extractDatesFromText('MFG: 03/2026 EXP: 15/03/2029', OPTS);
    assert.equal(sameLine.mfg.value, '2026-03-31');
    assert.equal(sameLine.exp.value, '2029-03-15');
    assert.equal(sameLine.exp.confidence, 'high');

    const twoDigit = extractDatesFromText('FAB 05/26\nEXP 05/29', OPTS);
    assert.equal(twoDigit.mfg.value, '2026-05-31');
    assert.equal(twoDigit.mfg.confidence, 'medium');
    assert.equal(twoDigit.exp.value, '2029-05-31');
    assert.equal(twoDigit.exp.confidence, 'medium');

    const iso = extractDatesFromText('PROD 2025-11-02\nUSE BY 2028-10-31', OPTS);
    assert.equal(iso.mfg.value, '2025-11-02');
    assert.equal(iso.exp.value, '2028-10-31');

    const monthNames = extractDatesFromText('MFG MAI 2026\nEXP AUG 29', OPTS);
    assert.equal(monthNames.mfg.value, '2026-05-31');
    assert.equal(monthNames.mfg.confidence, 'high');
    assert.equal(monthNames.exp.value, '2029-08-31');
    assert.equal(monthNames.exp.confidence, 'medium');

    const lotSpacer = extractDatesFromText('EXP:\nAB1234\n02/2029', OPTS);
    assert.equal(lotSpacer.exp.value, '2029-02-28');
    assert.equal(lotSpacer.exp.confidence, 'high');
});

test('extractDatesFromText columnar layouts, bilingual headers, and paired F/E', () => {
    const columnar = `Lot n:
Fab.
Exp.
DI0433
07/25
07/27
رقم الحصة:
ت.إ:
ت.ن.ص:`;
    const rCol = extractDatesFromText(columnar, OPTS);
    assert.equal(rCol.mfg.value, '2025-07-31');
    assert.equal(rCol.mfg.confidence, 'medium');
    assert.equal(rCol.exp.value, '2027-07-31');
    assert.equal(rCol.exp.confidence, 'medium');
    assert.deepEqual(rCol.warnings, []);

    const pairedFE = extractDatesFromText('F 07/25\nE 07/27', OPTS);
    assert.equal(pairedFE.mfg.value, '2025-07-31');
    assert.equal(pairedFE.exp.value, '2027-07-31');

    const singleEOnly = extractDatesFromText('E 07/27', OPTS);
    assert.equal(singleEOnly.exp, null);
    assert.equal(singleEOnly.mfg, null);

    const lowPriorityOnly = extractDatesFromText('ت.إ: 03/2026', OPTS);
    assert.equal(lowPriorityOnly.mfg, null);
    assert.equal(lowPriorityOnly.exp, null);
});

test('extractDatesFromText OCR digit repair & strict non-confusion rules', () => {
    assert.equal(extractDatesFromText('EXP O2/2O29', OPTS).exp.value, '2029-02-28');
    assert.equal(extractDatesFromText('EXP I2/2028', OPTS).exp.value, '2028-12-31');
    assert.equal(extractDatesFromText('EXP l0/2027', OPTS).exp.value, '2027-10-31');
    assert.equal(extractDatesFromText('EXP |1/2027', OPTS).exp.value, '2027-11-30');
    assert.equal(extractDatesFromText('EXP 0S/2028', OPTS).exp.value, '2028-05-31');
    assert.equal(extractDatesFromText('EXP 0B/2028', OPTS).exp.value, '2028-08-31');

    // Never confuses B/28 pack count as 08/28
    assert.equal(extractDatesFromText('B/28', OPTS).exp, null);
    // Never maps 9<->2, 3<->8, 5<->6
    assert.equal(extractDatesFromText('EXP 09/2023', OPTS).exp.value, '2023-09-30');
    assert.equal(extractDatesFromText('EXP 05/2026', OPTS).exp.value, '2026-05-31');
});

test('extractDatesFromText negative/null/warning rules, camera stamps, VAT/prices, and shuffled columns', () => {
    // Unlabeled two dates -> null + warning
    const twoUnlabeled = extractDatesFromText('26005\n05/26\n05/29', OPTS);
    assert.equal(twoUnlabeled.mfg, null);
    assert.equal(twoUnlabeled.exp, null);
    assert.deepEqual(twoUnlabeled.warnings, ['unlabeled-two-dates']);

    // Single unlabeled 2-digit year -> null
    const oneUnlabeled2d = extractDatesFromText('05/29', OPTS);
    assert.equal(oneUnlabeled2d.mfg, null);
    assert.equal(oneUnlabeled2d.exp, null);

    // exp < mfg -> exp=null, warning exp-before-mfg
    const expBeforeMfg = extractDatesFromText('FAB 03/2028\nEXP 02/2026', OPTS);
    assert.equal(expBeforeMfg.mfg.value, '2028-03-31');
    assert.equal(expBeforeMfg.exp, null);
    assert.deepEqual(expBeforeMfg.warnings, ['exp-before-mfg']);

    // exp - mfg > 10 years -> warning long-shelf-life & low confidence
    const longShelf = extractDatesFromText('FAB 03/2025\nEXP 04/2036', OPTS);
    assert.equal(longShelf.exp.value, '2036-04-30');
    assert.equal(longShelf.exp.confidence, 'low');
    assert.deepEqual(longShelf.warnings, ['long-shelf-life']);

    // Years outside 2020-2045 rejected
    assert.equal(extractDatesFromText('EXP 05/2018', OPTS).exp, null);
    assert.equal(extractDatesFromText('EXP 05/2050', OPTS).exp, null);

    // Camera timestamps & capture dates rejected
    assert.equal(extractDatesFromText('2026-12-06 14:32:05', OPTS).exp, null);
    assert.equal(extractDatesFromText('06/12/2026', OPTS).exp, null);
    assert.equal(extractDatesFromText('2026-10-02', { today: '2026-12-06', captureDate: '2026-10-02' }).exp, null);

    // Price / VAT never parsed as date
    const vat = extractDatesFromText('TVA 19% : 62.27\n327.73 DA\nPPA 12.25 DA', OPTS);
    assert.equal(vat.mfg, null);
    assert.equal(vat.exp, null);

    // Shuffled column layouts never return MFG as EXP
    const shuffled1 = extractDatesFromText('EXP:\n05/26\n05/29\nFAB:\nLOT:\n26005', OPTS);
    assert.equal(shuffled1.exp, null);

    const shuffled2 = extractDatesFromText('EXP\nFAB\n05/26\n05/29', OPTS);
    assert.equal(shuffled2.exp, null);
    assert.ok(shuffled2.warnings.includes('exp-before-mfg'));

    const incompleteCols = extractDatesFromText('FAB\nEXP\n05/26', OPTS);
    assert.equal(incompleteCols.exp, null);
});

test('Task D pixel enhancement & pass merge rules preserve gray tones and pick higher confidence', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const p = (y * w + x) * 4;
            const v = Math.round(40 + ((x + y) / 30) * 160);
            rgba[p] = v;
            rgba[p + 1] = v;
            rgba[p + 2] = v;
            rgba[p + 3] = 255;
        }
    }
    enhanceSlot3GrayPixels(rgba, w, h);
    const uniqueVals = new Set();
    for (let p = 0; p < rgba.length; p += 4) {
        assert.equal(rgba[p], rgba[p + 1]);
        assert.equal(rgba[p], rgba[p + 2]);
        assert.equal(rgba[p + 3], 255);
        uniqueVals.add(rgba[p]);
    }
    // No binarization: multiple intermediate gray levels exist
    assert.ok(uniqueVals.size > 2);

    // Tie -> original wins
    const tieMerged = mergeSlot3DatePasses(
        { mfg: { value: '2026-03-31', rawMatch: '03/2026', confidence: 'high' }, exp: { value: '2029-02-28', rawMatch: '02/2029', confidence: 'high' }, warnings: [] },
        { mfg: { value: '2026-04-30', rawMatch: '04/2026', confidence: 'high' }, exp: { value: '2030-02-28', rawMatch: '02/2030', confidence: 'high' }, warnings: [] }
    );
    assert.equal(tieMerged.mfg.value, '2026-03-31');
    assert.equal(tieMerged.exp.value, '2029-02-28');

    // Higher confidence from enhanced wins per field
    const upgraded = mergeSlot3DatePasses(
        { mfg: null, exp: { value: '2028-05-31', rawMatch: '05/28', confidence: 'medium' }, warnings: [] },
        { mfg: { value: '2025-05-31', rawMatch: '05/2025', confidence: 'high' }, exp: { value: '2028-05-31', rawMatch: '05/2028', confidence: 'high' }, warnings: [] }
    );
    assert.equal(upgraded.mfg.value, '2025-05-31');
    assert.equal(upgraded.exp.confidence, 'high');
});

test('Task B & D: slot 2 camera/gallery flow, portrait rotation retry, and silent fallback', async () => {
    const dom = installFakeDom();
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    const rotCalls = [];
    const deleted = [];
    try {
        resetScanState();
        selectScanSlot(2, { store, lang: 'en' });
        assert.equal(scanState.activeSlotIndex, 2);

        const plugins = {
            Camera: {
                checkPermissions: async () => ({ camera: 'granted' }),
                getPhoto: async () => ({ path: '/tmp/slot3_cam.jpg', webPath: 'capacitor://slot3_cam.jpg' })
            },
            Filesystem: {
                writeFile: async ({ path }) => ({ uri: `/cache/${path}` }),
                deleteFile: async ({ path }) => { deleted.push(path); }
            },
            BarcodeScanner: { readBarcodesFromImage: async () => ({ barcodes: [] }) },
            TextRecognition: { processImage: async () => ({ text: 'LOT 26005' }) }
        };

        // Camera with crop on slot 2 -> portrait image triggers 90° CCW retry and saves slotRole 'other'
        const cap = await runPhotoScan({ store, lang: 'en', plugins, forceCrop: true });
        assert.equal(cap.pendingCrop, true);
        const cropRes = await confirmScanCrop({
            guide,
            lang: 'en',
            plugins,
            today: '2026-12-06',
            loadImage: async () => ({ naturalWidth: 1000, naturalHeight: 2200 }),
            enhanceSlot3Ocr: async () => '',
            rotateSlot3Ocr: async (deg) => {
                rotCalls.push(deg);
                return deg === -90 ? 'FAB 03/2026\nEXP 02/2029' : '';
            }
        });
        assert.equal(cropRes.ok, true);
        assert.deepEqual(rotCalls, [-90]); // Stopped once CCW succeeded without needing CW
        assert.equal(scanState.sessionPhotos[2].slotRole, 'other');
        assert.equal(cropRes.draft.fields.expiryDate.value, '2029-02-28');
        assert.equal(cropRes.draft.meta.mfgDate.value, '2026-03-31');
        assert.ok(dom.elements.get('scan-review-body').innerHTML.includes('id="scan-mfg-raw-hint"'));
        assert.ok(deleted.includes('/tmp/slot3_cam.jpg'));

        // Gallery (PHOTOS) on slot 2 with enhancement error falls back silently to original OCR
        resetScanState();
        selectScanSlot(2, { store, lang: 'en' });
        const galPlugins = {
            ...plugins,
            Camera: {
                checkPermissions: async () => ({ camera: 'granted' }),
                getPhoto: async () => ({ path: '/cache/slot3_gal.jpg', webPath: 'capacitor://slot3_gal.jpg' })
            },
            TextRecognition: { processImage: async () => ({ text: 'EXP 09/2028' }) }
        };
        const galRes = await runPickImageScan({
            store,
            guide,
            lang: 'en',
            plugins: galPlugins,
            skipCrop: true,
            today: '2026-12-06',
            enhanceSlot3Ocr: async () => { throw new Error('canvas boom'); }
        });
        assert.equal(galRes.ok, true);
        assert.equal(scanState.sessionPhotos[2].slotRole, 'other');
        assert.equal(galRes.draft.fields.expiryDate.value, '2028-09-30');
        assert.equal(galRes.draft.fields.expiryDate.confidence, 'high');
    } finally {
        globalThis.localStorage = prevStore;
        dom.restore();
    }
});

test('Task D & E merge precedence: slot 3 upgrades low/medium expiry, never overrides high, blocks unsafe auto-fill', () => {
    const dom = installFakeDom();
    try {
        // High confidence (e.g. GS1 barcode) from slot 0 must NOT be overridden by slot 3
        const highDraft = {
            fields: {
                name: { value: 'AMOXICILLINE', source: 'guide', confidence: 'high', photoIndex: 1 },
                strength: { value: '500 mg', source: 'guide', confidence: 'high', photoIndex: 1 },
                type: { value: 'pill', source: 'guide', confidence: 'high', photoIndex: 1 },
                expiryDate: { value: '2028-12-31', source: 'gs1', confidence: 'high', photoIndex: 1 },
                stock: { value: '', source: 'manual', confidence: 'low', photoIndex: null }
            },
            meta: { expiryRawMatch: '281231' }
        };
        applySlot3DatesToDraft(highDraft, [
            { slotIndex: 2, slot3Dates: { mfg: { value: '2026-01-31', rawMatch: '01/2026', confidence: 'high' }, exp: { value: '2029-05-31', rawMatch: '05/2029', confidence: 'high' }, warnings: [] } }
        ]);
        assert.equal(highDraft.fields.expiryDate.value, '2028-12-31');
        assert.equal(highDraft.fields.expiryDate.source, 'gs1');
        assert.equal(highDraft.meta.mfgDate.value, '2026-01-31');

        // Medium confidence from slot 0 IS replaced by high confidence from slot 3
        const medDraft = {
            fields: {
                name: { value: 'DOLIPRANE', source: 'guide', confidence: 'high', photoIndex: 1 },
                strength: { value: '1000 mg', source: 'guide', confidence: 'high', photoIndex: 1 },
                type: { value: 'pill', source: 'guide', confidence: 'high', photoIndex: 1 },
                expiryDate: { value: '2028-03-31', source: 'ocr', confidence: 'medium', photoIndex: 1 },
                stock: { value: '', source: 'manual', confidence: 'low', photoIndex: null }
            },
            meta: { expiryRawMatch: 'EXP 03/2028' }
        };
        applySlot3DatesToDraft(medDraft, [
            { slotIndex: 2, slot3Dates: { mfg: null, exp: { value: '2029-02-28', rawMatch: '02/2029', confidence: 'high' }, warnings: [] } }
        ]);
        assert.equal(medDraft.fields.expiryDate.value, '2029-02-28');
        assert.equal(medDraft.fields.expiryDate.confidence, 'high');
        assert.equal(medDraft.fields.expiryDate.photoIndex, 3);

        // Unsafe warning ('unlabeled-two-dates') does not auto-fill expiryDate from slot 3 and omits mfg hint when null
        const unsafeDraft = {
            fields: {
                name: { value: 'TEST', source: 'ocr', confidence: 'medium', photoIndex: 3 },
                strength: { value: '', source: 'manual', confidence: 'low', photoIndex: null },
                type: { value: 'pill', source: 'manual', confidence: 'low', photoIndex: null },
                expiryDate: { value: '2029-05-31', source: 'ocr', confidence: 'low', photoIndex: 3 },
                stock: { value: '', source: 'manual', confidence: 'low', photoIndex: null }
            },
            meta: { expiryRawMatch: '05/29' }
        };
        applySlot3DatesToDraft(unsafeDraft, [
            { slotIndex: 2, slot3Dates: { mfg: null, exp: null, warnings: ['unlabeled-two-dates'] } }
        ]);
        assert.equal(unsafeDraft.fields.expiryDate.value, '');
        assert.deepEqual(unsafeDraft.diag.slot3Dates.warnings, ['unlabeled-two-dates']);
        renderScanReviewModal({ draft: unsafeDraft, lang: 'fr' });
        assert.equal(dom.elements.get('scan-review-body').innerHTML.includes('id="scan-mfg-raw-hint"'), false);
    } finally {
        dom.restore();
    }
});
