import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { setModuleEnabled } from '../src/lib/modules.js';
import { parseRegistrationCandidates } from '../src/lib/scanReg.js';
import {
    checkGoogleBarcodeModuleAvailability,
    resetScanState,
    runBarcodeScan,
    runDetectionOnSource,
    runPhotoScan,
    scanState
} from '../src/views/scanner.js';
import { createMemoryStore } from './helpers.js';

const guide = JSON.parse(fs.readFileSync('assets/data/drug-guide.json', 'utf8'));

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

function installFakeDom() {
    const ids = [
        'scanner-capture-modal',
        'scanner-capture-status',
        'scan-capture-slots',
        'scan-session-review-wrap',
        'scan-session-review-btn',
        'scan-review-modal',
        'scan-review-body',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ];
    const map = new Map();
    for (const id of ids) map.set(id, makeFakeEl(id));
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
        restore: () => { globalThis.document = prevDoc; }
    };
}

test('R4-A: compound strengths and non-registration pairs produce [] while valid registration notations stay recognized', () => {
    const falsePositives = [
        'AUGMENTIN 500/125 mg\nBoite de 16 B',
        'AMOXICILLINE ACIDE CLAVULANIQUE 875/125 mg\n12 B comprimes',
        'ISOMED 100/200 mg 30 A',
        'Tel 021/456 B 12 A',
        'SOLUTE 500/125 ml\n12 A',
        'SERUM 100/200 UI 10 A',
        'CREME 100/200 % 12 B',
        'SPRAY 100/200 mcg 15 C',
        'POUDRE 100/200 g 10 D'
    ];
    for (const sample of falsePositives) {
        assert.deepEqual(parseRegistrationCandidates(sample), [], `Expected [] for: ${sample}`);
    }

    const valid1 = parseRegistrationCandidates('020/003 EN: 22/97 / 12 E');
    assert.equal(valid1.length, 1);
    assert.equal(valid1[0].key, '003/12 E 020');

    const valid2 = parseRegistrationCandidates('N° ENR 174/268 DE: 22/10 A');
    assert.equal(valid2.length, 1);
    assert.equal(valid2[0].key, '268/10 A 174');

    const valid3 = parseRegistrationCandidates('رقم مقرر التسجيل : 020/003\n12 E');
    assert.equal(valid3.length, 1);
    assert.equal(valid3[0].key, '003/12 E 020');

    const valid4 = parseRegistrationCandidates('020/003 12 E');
    assert.equal(valid4.length, 1);
    assert.equal(valid4[0].key, '003/12 E 020');
});

test('R4-B: runDetectionOnSource records ML Kit errors in diag and shows localized failure message in ar/fr/en', async () => {
    for (const lang of SUPPORTED_LANGS) {
        const dict = getDict(lang);
        for (const k of ['scannerOcrFailed', 'scannerBarcodeFailed', 'scannerDetectionFailed', 'scanDiagErrorsLabel']) {
            assert.equal(typeof dict[k], 'string', `Missing ${k} in ${lang}`);
            assert.ok(dict[k].trim().length > 0, `Empty ${k} in ${lang}`);
        }
    }

    // Direct unit check on runDetectionOnSource
    const det = await runDetectionOnSource({
        tempPath: 'file:///cache/box.jpg',
        plugins: {
            BarcodeScanner: {
                readBarcodesFromImage: async () => { throw new Error('MLKit barcode model missing'); }
            },
            TextRecognition: {
                processImage: async () => { throw new Error('MLKit OCR failed to initialize'); }
            }
        }
    });
    assert.deepEqual(det.barcodes, []);
    assert.equal(det.ocrText, '');
    assert.equal(det.errors.length, 2);
    assert.equal(det.errors[0].engine, 'barcode');
    assert.match(det.errors[0].message, /MLKit barcode model missing/);
    assert.equal(det.errors[1].engine, 'ocr');
    assert.match(det.errors[1].message, /MLKit OCR failed/);

    // End-to-end photo scan flow surfaces OCR failure in draft.diag, toast, and review modal
    const dom = installFakeDom();
    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    try {
        resetScanState();
        const res = await runPhotoScan({
            store,
            guide,
            lang: 'ar',
            disableInteractiveCrop: true,
            plugins: {
                Camera: {
                    checkPermissions: async () => ({ camera: 'granted' }),
                    getPhoto: async () => ({ path: 'file:///cache/photo1.jpg' })
                },
                BarcodeScanner: {
                    readBarcodesFromImage: async () => ({ barcodes: [] })
                },
                TextRecognition: {
                    processImage: async () => { throw new Error('OCR engine unavailable'); }
                },
                Filesystem: {
                    deleteFile: async () => {}
                }
            }
        });

        assert.equal(res.ok, true);
        assert.ok(Array.isArray(res.draft.diag.detectionErrors));
        assert.equal(res.draft.diag.detectionErrors.length, 1);
        assert.equal(res.draft.diag.detectionErrors[0].engine, 'ocr');
        assert.match(res.draft.diag.reason, /ocr-error: OCR engine unavailable/);
        assert.equal(dom.map.get('toast-message').innerText, t('scannerOcrFailed', {}, 'ar'));
        const reviewHtml = dom.map.get('scan-review-body').innerHTML;
        assert.ok(reviewHtml.includes('id="scan-detection-error-warn"'));
        assert.ok(reviewHtml.includes(t('scannerOcrFailed', {}, 'ar')));
        assert.ok(reviewHtml.includes('OCR engine unavailable'));
    } finally {
        resetScanState();
        dom.restore();
    }
});

test('R4-B: runBarcodeScan checks Google Barcode Scanner module availability before calling scan() on non-GMS devices', async () => {
    const dom = installFakeDom();
    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    try {
        // Case 1: Google module unavailable and no installer -> scan() must NOT be called
        resetScanState();
        let scanCalled = 0;
        const noGmsPlugins = {
            BarcodeScanner: {
                isSupported: async () => ({ supported: true }),
                isGoogleBarcodeScannerModuleAvailable: async () => ({ available: false }),
                scan: async () => { scanCalled++; return { barcodes: [] }; }
            }
        };
        const avail1 = await checkGoogleBarcodeModuleAvailability(noGmsPlugins);
        assert.equal(avail1.available, false);
        assert.equal(avail1.reason, 'google-module-unavailable');

        const res1 = await runBarcodeScan({ store, guide, lang: 'ar', plugins: noGmsPlugins });
        assert.deepEqual(res1, { ok: false, reason: 'google-module-unavailable' });
        assert.equal(scanCalled, 0, 'scan() must not be called when Google module is unavailable');
        assert.equal(dom.map.get('toast-message').innerText, t('scannerModuleUnavailable', {}, 'ar'));

        // Case 2: Installer throws (device without Google Play Services) -> scan() must NOT be called
        resetScanState();
        const failingInstallPlugins = {
            BarcodeScanner: {
                isSupported: async () => ({ supported: true }),
                isGoogleBarcodeScannerModuleAvailable: async () => ({ available: false }),
                installGoogleBarcodeScannerModule: async () => { throw new Error('Google Play Services not available'); },
                scan: async () => { scanCalled++; return { barcodes: [] }; }
            }
        };
        const res2 = await runBarcodeScan({ store, guide, lang: 'fr', plugins: failingInstallPlugins });
        assert.deepEqual(res2, { ok: false, reason: 'google-module-unavailable' });
        assert.equal(scanCalled, 0, 'scan() must not be called after failed module install');
        assert.match(scanState.lastError, /Google Play Services not available/);
        assert.equal(dom.map.get('toast-message').innerText, t('scannerModuleUnavailable', {}, 'fr'));

        // Case 3: Module is available -> scan() runs normally
        resetScanState();
        const readyPlugins = {
            BarcodeScanner: {
                isSupported: async () => ({ supported: true }),
                isGoogleBarcodeScannerModuleAvailable: async () => ({ available: true }),
                scan: async () => {
                    scanCalled++;
                    return { barcodes: [{ rawValue: '010340093000123417281200', format: 'DATA_MATRIX' }] };
                }
            }
        };
        const res3 = await runBarcodeScan({ store, guide, lang: 'en', plugins: readyPlugins });
        assert.equal(res3.ok, true);
        assert.equal(scanCalled, 1);
    } finally {
        resetScanState();
        dom.restore();
    }
});

test('Scanner generalization: reversed condensed registration (YY/ZZ/CCXSSS/LLL), two-column expiry (A utilisé avant / يستعمل قبل), and form-conflict protection', async () => {
    const { extractExpiryFromText, mergeMultiPhotoScanDraft } = await import('../src/lib/scan.js');
    const { findByRegistration } = await import('../src/lib/scanReg.js');

    // 1) Reversed condensed official registration format YY/ZZ/CCXSSS/LLL
    const rev1 = parseRegistrationCandidates("N° de décision d'enregistrement : 08/16/05A032/182");
    assert.equal(rev1.length, 1);
    assert.equal(rev1[0].key, '182/05 A 032');
    assert.deepEqual(rev1[0].years, ['08', '16']);
    const hit1 = findByRegistration(guide, '08/16/05A032/182');
    assert.equal(hit1.hits.length, 1);
    assert.equal(hit1.hits[0].product[1], 'CYTOTREX');

    const rev2 = parseRegistrationCandidates('12/09/15B044/007');
    assert.equal(rev2.length, 1);
    assert.equal(rev2[0].key, '007/15 B 044');

    // 2) Two-column bilingual MFG/EXP block + 'A utilisé avant' + Arabic 'يستعمل قبل'
    const twoCol = [
        'N° du lot:',
        'رقم الحصة:',
        'Date de fab:',
        'تاريخ الصنع :',
        'A utilisé avant:',
        'يستعمل قبل :',
        'LOT77A',
        '03/2026',
        '02/2029'
    ].join('\n');
    const expRes = extractExpiryFromText(twoCol, { today: '2026-12-04' });
    assert.equal(expRes.value, '2029-02-28');
    assert.equal(expRes.confidence, 'medium');

    // Direct stacked header without spacer line still prefers later date when MFG + EXP headers precede dates
    const stackedTwoCol = 'Date de fab:\nA utilisé avant:\n04/2025\n11/2028';
    const stackedExp = extractExpiryFromText(stackedTwoCol, { today: '2026-12-04' });
    assert.equal(stackedExp.value, '2028-11-30');
    assert.equal(stackedExp.confidence, 'medium');

    // Single-line French/Arabic keywords
    assert.equal(extractExpiryFromText('A utilisé avant : 07/2029', { today: '2026-12-04' }).value, '2029-07-31');
    assert.equal(extractExpiryFromText('يستعمل قبل :\n09/2029', { today: '2026-12-04' }).value, '2029-09-30');

    // 3) Brand/lab token shared with an injectable product MUST NOT override explicit OCR pill form or strength
    const syntheticGuide = {
        meta: {
            schema: 1,
            version: '1.0.0',
            disclaimer: { ar: 'تنبيه', fr: 'Avertissement', en: 'Disclaimer' }
        },
        dictionaries: {
            classes: { c1: ['فئة', 'Classe', 'Class'] },
            uses: {},
            status: { s1: ['متاح', 'Disponible', 'Available'] },
            flags: {},
            refs: {
                forms: { '1': 'COMPRIME', '2': 'SOLUTION INJECTABLE' },
                labs: { '10': 'ACME PHARMA' },
                countries: { '1': 'ALGERIE' }
            }
        },
        drugs: [
            {
                id: 'syn-drug',
                inn: 'examplium',
                name: { ar: 'إكزامبليوم', fr: 'Examplium', en: 'Examplium' },
                class: 'c1',
                uses: [],
                status: 's1',
                flags: [],
                forms: [
                    { type: 'injection', strengths: ['10 mg/ml'] },
                    { type: 'pill', strengths: ['2,5 mg'] }
                ],
                brands: ['EXAMPLIUM ACME'],
                q: 'examplium acme',
                products: [
                    ['901/21 J 059/10', 'EXAMPLIUM ACME', '2', '10MG/ML', 'B/1 SERINGUE', '10', '1', 'GE', 'I', 'L1', 1, 0]
                ]
            }
        ]
    };

    const multiDraft = mergeMultiPhotoScanDraft({
        photos: [
            { slotIndex: 0, ocrText: twoCol },
            { slotIndex: 1, ocrText: 'Examplium ACME 2,5 mg\nComprimés\nBoîte de 50 comprimés' },
            { slotIndex: 2, ocrText: '09/04/11A099/010' }
        ],
        guide: syntheticGuide,
        lang: 'ar',
        today: '2026-12-04'
    });

    assert.equal(multiDraft.fields.type.value, 'pill');
    assert.equal(multiDraft.fields.strength.value, '2.5 mg');
    assert.equal(multiDraft.fields.expiryDate.value, '2029-02-28');
    assert.equal(multiDraft.fields.stock.value, '50');
    assert.deepEqual(multiDraft.regNotFound, ['010/11 A 099']);
});

