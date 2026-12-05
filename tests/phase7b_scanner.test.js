import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    buildScanReviewDraft,
    bytesToBarcodeString,
    extractExpiryFromText,
    extractFromOcrText,
    extractPackStockFromText,
    extractStrengthFromText,
    isLikelyOcrGibberishLine,
    matchScanWithGuide,
    parseGS1Barcode,
    parseGS1ExpiryYYMMDD
} from '../src/lib/scan.js';
import { getModules, isModuleEnabled, setModuleEnabled } from '../src/lib/modules.js';
import { getInventoryStatus } from '../src/lib/dose.js';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { createMemoryStore } from './helpers.js';

function makeGuideFixture() {
    return {
        meta: {
            version: '1.0.0',
            date: '2026-08-01',
            count: 2,
            productCount: 2,
            nomenclature: { edition: 'août 2026' },
            disclaimer: {
                ar: 'معلومة استرشادية فقط',
                fr: 'Information indicative uniquement',
                en: 'Informational reference only'
            }
        },
        dictionaries: {
            classes: {
                analgesic: { ar: 'مسكن للألم', fr: 'Analgésique', en: 'Analgesic' },
                antibiotic: { ar: 'مضاد حيوي', fr: 'Antibiotique', en: 'Antibiotic' }
            },
            uses: {
                pain: { ar: 'تسكين الألم', fr: 'Douleur', en: 'Pain' },
                infection: { ar: 'العدوى البكتيرية', fr: 'Infection', en: 'Bacterial infection' }
            },
            status: {
                rx: { ar: 'بوصفة طبية', fr: 'Sur ordonnance', en: 'Prescription' }
            },
            flags: {
                otc: { ar: 'استخدام حذر', fr: 'Précaution', en: 'Caution' }
            },
            refs: {
                forms: ['COMPRIME PELLICULE', 'SIROP', 'GELULE'],
                labs: ['SAIDAL', 'SANOFI'],
                countries: ['ALGERIE']
            }
        },
        drugs: [
            {
                id: 'd_para',
                inn: 'PARACETAMOL',
                q: 'paracetamol باراسيتامول doliprane 09a001',
                name: { ar: 'باراسيتامول', fr: 'Paracétamol', en: 'Paracetamol' },
                brands: ['DOLIPRANE'],
                class: 'analgesic',
                uses: ['pain'],
                status: 'rx',
                flags: ['otc'],
                reviewStatus: 'reviewed',
                descriptionSource: 'ai-assisted',
                forms: [{ form: 'COMPRIME PELLICULE', strengths: ['500 MG', '1 G'] }],
                products: [
                    ['09A001', 'DOLIPRANE', 0, '500 MG', 'B/16', 1, 0, 'GE', 'I', 'L1', 1, 0]
                ]
            },
            {
                id: 'd_amox',
                inn: 'AMOXICILLINE',
                q: 'amoxicilline أموكسيسيلين clamoxyl 12b044',
                name: { ar: 'أموكسيسيلين', fr: 'Amoxicilline', en: 'Amoxicillin' },
                brands: ['CLAMOXYL'],
                class: 'antibiotic',
                uses: ['infection'],
                status: 'rx',
                flags: ['otc'],
                reviewStatus: 'unreviewed',
                descriptionSource: null,
                forms: [{ form: 'SIROP', strengths: ['250 MG/5 ML'] }, { form: 'GELULE', strengths: ['500 MG'] }],
                products: [
                    ['12B044', 'CLAMOXYL', 1, '250 MG/5 ML', 'FL/60 ML', 1, 0, 'GE', 'I', 'L1', 1, 0]
                ]
            }
        ]
    };
}

function makeFakeElement(id = '') {
    const classes = new Set();
    const attrs = {};
    return {
        id,
        value: '',
        checked: false,
        innerText: '',
        innerHTML: '',
        disabled: false,
        dataset: {},
        style: {},
        options: [{ value: '' }],
        className: '',
        classList: {
            add: (...c) => c.forEach((x) => classes.add(x)),
            remove: (...c) => c.forEach((x) => classes.delete(x)),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (classes.has(c)) { classes.delete(c); return false; }
                    classes.add(c); return true;
                }
                if (force) classes.add(c); else classes.delete(c);
                return !!force;
            },
            contains: (c) => classes.has(c)
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        addEventListener: () => {},
        removeEventListener: () => {},
        querySelector: () => null,
        querySelectorAll: () => [],
        appendChild: () => {},
        focus: () => {},
        click: () => {}
    };
}

function installFakeDom(ids = []) {
    const map = new Map();
    for (const id of ids) map.set(id, makeFakeElement(id));
    const prevDoc = globalThis.document;
    globalThis.document = {
        documentElement: {
            lang: 'ar',
            dir: 'rtl',
            classList: makeFakeElement('root').classList,
            style: { setProperty: () => {} }
        },
        getElementById: (id) => {
            if (!map.has(id)) map.set(id, makeFakeElement(id));
            return map.get(id);
        },
        createElement: (tag) => makeFakeElement(tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {}
    };
    return {
        elements: map,
        restore: () => { globalThis.document = prevDoc; }
    };
}

test('Phase 7B module gating: scanner is OFF by default and requires drugGuide', () => {
    const store = createMemoryStore();
    const defaults = getModules(store);
    assert.equal(defaults.drugGuide, false);
    assert.equal(defaults.scanner, false);
    assert.equal(isModuleEnabled('scanner', store), false);

    // Turning scanner ON while drugGuide is OFF must be blocked
    setModuleEnabled('scanner', true, store);
    assert.equal(isModuleEnabled('scanner', store), false);

    // Enable drugGuide, then enable scanner
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);
    assert.equal(isModuleEnabled('scanner', store), true);

    // Disabling drugGuide automatically hides/disables scanner
    setModuleEnabled('drugGuide', false, store);
    assert.equal(isModuleEnabled('scanner', store), false);
});

test('GS1 parser extracts GTIN, YYMMDD expiry (including DD=00 end-of-month), lot, serial, and EAN-13', () => {
    assert.equal(parseGS1ExpiryYYMMDD('280200'), '2028-02-29'); // 2028 leap year
    assert.equal(parseGS1ExpiryYYMMDD('270200'), '2027-02-28');
    assert.equal(parseGS1ExpiryYYMMDD('261115'), '2026-11-15');
    assert.equal(parseGS1ExpiryYYMMDD('991301'), null); // invalid month 13

    // Raw GS1 DataMatrix with symbology prefix ]d2 and FNC1 (\x1d)
    const dm = parseGS1Barcode({
        rawValue: ']d201034009362111121728020010LOT99A\x1d21SER12345',
        format: 'DATA_MATRIX'
    });
    assert.equal(dm.isGS1, true);
    assert.equal(dm.gtin, '03400936211112');
    assert.equal(dm.ean13, '3400936211112');
    assert.equal(dm.expiryDate, '2028-02-29');
    assert.equal(dm.lot, 'LOT99A');
    assert.equal(dm.serial, 'SER12345');

    // Bracketed GS1 text
    const bracketed = parseGS1Barcode({
        displayValue: '(01)06130000123459(17)271200(10)BATCH42',
        format: 'CODE_128'
    });
    assert.equal(bracketed.gtin, '06130000123459');
    assert.equal(bracketed.expiryDate, '2027-12-31');
    assert.equal(bracketed.lot, 'BATCH42');

    // Bytes fallback preserving GS byte 0x1D
    const fromBytes = bytesToBarcodeString([48, 49, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 48, 49, 50, 51, 49, 48, 65, 66, 29, 49, 55, 50, 56, 48, 54, 48, 48]);
    assert.ok(fromBytes.includes('\x1d'));
    const parsedBytes = parseGS1Barcode({ bytes: [48, 49, 48, 51, 52, 48, 48, 57, 51, 54, 50, 49, 49, 49, 49, 50, 49, 48, 65, 66, 29, 49, 55, 50, 56, 48, 54, 48, 48] });
    assert.equal(parsedBytes.lot, 'AB');
    assert.equal(parsedBytes.expiryDate, '2028-06-30');

    // Plain EAN-13 box barcode
    const ean = parseGS1Barcode({ rawValue: '3400936211112', format: 'EAN_13' });
    assert.equal(ean.isGS1, false);
    assert.equal(ean.ean13, '3400936211112');
    assert.equal(ean.gtin, '03400936211112');
});

test('OCR extraction parses expiry, strength, pack stock, dosage form, and ignores MFG/FAB dates', () => {
    // Ignores FAB / MFG and captures EXP
    const exp1 = extractExpiryFromText('FAB: 03/2024\nMFG 2024-01-10\nEXP: 09/2027');
    assert.equal(exp1.value, '2027-09-30');
    assert.equal(exp1.confidence, 'medium');

    const exp2 = extractExpiryFromText('Péremption : 14/05/2028');
    assert.equal(exp2.value, '2028-05-14');
    assert.equal(exp2.confidence, 'high');

    const exp3 = extractExpiryFromText('EXP AVR 2029');
    assert.equal(exp3.value, '2029-04-30');

    assert.equal(extractStrengthFromText('DOLIPRANE 500 mg comprimé').value, '500 mg');
    assert.equal(extractStrengthFromText('CLAMOXYL 250 mg/5 ml sirop').value, '250 mg/5 ml');
    assert.equal(extractPackStockFromText('Boîte de 16 comprimés').value, '16');
    assert.equal(extractPackStockFromText('B/30 gélules').value, '30');

    const ocr = extractFromOcrText('DOLIPRANE 500 mg\nBoîte de 16 comprimés\nFAB 01/2025\nEXP 11/2027');
    assert.equal(ocr.nameCandidate, 'DOLIPRANE');
    assert.equal(ocr.strengthCandidate, '500 mg');
    assert.equal(ocr.formCandidate, 'pill');
    assert.equal(ocr.stockCandidate, '16');
    assert.equal(ocr.expiryCandidate.value, '2027-11-30');

    const guide = makeGuideFixture();
    const match = matchScanWithGuide({ ocr, guide, lang: 'fr' });
    assert.ok(match);
    assert.equal(match.drug.id, 'd_para');
    assert.equal(match.productDescription.brandName, 'DOLIPRANE');

    // Without drug guide available, match returns null safely
    assert.equal(matchScanWithGuide({ ocr, guide: null, lang: 'ar' }), null);
});

test('buildScanReviewDraft NEVER infers or emits dose, frequency, schedule, slots, or times', () => {
    const guide = makeGuideFixture();
    const draft = buildScanReviewDraft({
        barcodes: [parseGS1Barcode({ rawValue: '(01)03400936211112(17)280200(10)L99' })],
        ocrText: 'DOLIPRANE 500 mg\nBoîte de 16 comprimés\nEXP 10/2028\n1 comprimé 3 fois par jour',
        guide,
        lang: 'ar'
    });

    assert.equal(draft.fields.name.value, 'DOLIPRANE');
    assert.equal(draft.fields.strength.value, '500 MG');
    assert.equal(draft.fields.type.value, 'pill');
    // GS1 expiry (high confidence) wins over OCR expiry
    assert.equal(draft.fields.expiryDate.value, '2028-02-29');
    assert.equal(draft.fields.expiryDate.source, 'gs1');
    assert.equal(draft.fields.expiryDate.confidence, 'high');
    assert.equal(draft.fields.stock.value, '16');

    // Critical safety check: zero dose/schedule/time fields
    for (const forbidden of ['dose', 'schedule', 'slots', 'times', 'repeat', 'days']) {
        assert.equal(forbidden in draft.fields, false);
        assert.equal(forbidden in draft, false);
    }
});

test('Review modal enforces explicit confirmation, displays low-conf text hints, and leaves prescription fields empty', async () => {
    const dom = installFakeDom([
        'meds-scanner-entry',
        'scanner-capture-modal',
        'scan-review-modal',
        'scan-review-body',
        'add-modal',
        'add-modal-title',
        'btn-save-med',
        'add-guide-prescription-alert',
        'custom-name',
        'custom-dose',
        'custom-strength',
        'custom-type',
        'custom-expiry',
        'custom-stock',
        'custom-low-stock',
        'custom-duration',
        'custom-duration-days',
        'custom-start',
        'custom-meal',
        'custom-month-day',
        'custom-every',
        'custom-confirm',
        'add-slots-box',
        'add-times-box',
        'add-days-box',
        'add-month-box',
        'add-every-box',
        'add-mode-daily',
        'add-mode-days',
        'add-mode-monthly',
        'add-mode-interval',
        'view-meds',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ]);
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;

    try {
        const {
            openScanReviewModal,
            confirmScannedMed,
            resetScanState,
            scanState,
            updateScanField
        } = await import('../src/views/scanner.js');
        const { saveCustomMed } = await import('../src/views/modals.js');
        const { registerShellHandlers, uiState } = await import('../src/views/shared.js');
        registerShellHandlers({ renderDailyView: () => {}, renderMedsList: () => {} });

        resetScanState();
        const lowConfDraft = buildScanReviewDraft({
            barcodes: [],
            ocrText: 'EXP 06/2027',
            guide: null,
            lang: 'ar'
        });

        openScanReviewModal(lowConfDraft, { lang: 'ar' });
        const bodyHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(bodyHtml.includes(t('scanLowConfHint', {}, 'ar')));
        assert.ok(bodyHtml.includes(t('scanSourceOcr', {}, 'ar')));
        assert.ok(bodyHtml.includes(t('scanPrescriptionNotice', {}, 'ar')));

        // Calling confirm without explicitConfirm MUST do nothing
        assert.equal(confirmScannedMed({}, { lang: 'ar' }), null);

        // User reviews and corrects name via updateScanField + DOM inputs
        updateScanField('name', 'Doliprane', { lang: 'ar' });
        assert.equal(scanState.draft.fields.name.source, 'manual');
        assert.equal(scanState.draft.fields.name.confidence, 'high');

        globalThis.document.getElementById('scan-rev-name').value = 'Doliprane';
        globalThis.document.getElementById('scan-rev-strength').value = '500 mg';
        globalThis.document.getElementById('scan-rev-type').value = 'pill';
        globalThis.document.getElementById('scan-rev-expiryDate').value = '2027-06-30';
        globalThis.document.getElementById('scan-rev-stock').value = '12';

        const confirmed = confirmScannedMed({ explicitConfirm: true }, { lang: 'ar' });
        assert.deepEqual(confirmed, {
            name: 'Doliprane',
            strength: '500 mg',
            type: 'pill',
            expiryDate: '2027-06-30',
            stock: '12'
        });
        assert.equal(scanState.draft.fields.name.value, 'Doliprane');

        // Prescription form must have ONLY box identity + expiry/stock, NO dose/slots/repeat
        assert.equal(dom.elements.get('custom-name').value, 'Doliprane');
        assert.equal(dom.elements.get('custom-strength').value, '500 mg');
        assert.equal(dom.elements.get('custom-expiry').value, '2027-06-30');
        assert.equal(dom.elements.get('custom-stock').value, '12');
        assert.equal(dom.elements.get('custom-dose').value, '');
        assert.equal(uiState.addMode, null);
        assert.deepEqual(uiState.addSlots, []);
        assert.deepEqual(uiState.addTimes, {});
        assert.equal(dom.elements.get('add-guide-prescription-alert').classList.contains('hidden'), false);

        // Saving before picking slot & schedule must fail cleanly
        saveCustomMed();
        assert.equal(store.getItem('customMeds'), null);

        // Once user fills prescription details, stock & expiry persist and trigger inventory tracking
        dom.elements.get('custom-dose').value = '1 قرص';
        uiState.addSlots = [1];
        uiState.addTimes = { 1: '08:00' };
        uiState.addMode = 'daily';
        saveCustomMed();

        const saved = JSON.parse(store.getItem('customMeds'));
        assert.equal(saved.length, 1);
        assert.equal(saved[0].stock, 12);
        assert.equal(saved[0].expiryDate, '2027-06-30');
        assert.equal(saved[0].strength, '500 mg');

        const invSoon = getInventoryStatus(saved[0], new Date(2027, 5, 20));
        assert.equal(invSoon.isExpiringSoon, true);
        assert.equal(invSoon.hasAlert, true);
    } finally {
        globalThis.localStorage = prevStore;
        dom.restore();
    }
});

test('Permissions denial, temp photo cleanup in finally, and manual fallback work safely', async () => {
    const dom = installFakeDom([
        'scanner-capture-modal',
        'scanner-capture-status',
        'scan-review-modal',
        'scan-review-body',
        'add-modal',
        'add-modal-title',
        'btn-save-med',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ]);
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    try {
        const {
            openManualEntryFromScanner,
            resetScanState,
            runPhotoScan
        } = await import('../src/views/scanner.js');

        resetScanState();

        // 1) Camera permission denied -> graceful failure, no crash, manual entry still works
        const deniedRes = await runPhotoScan({
            store,
            lang: 'ar',
            confirmFn: async () => true,
            plugins: {
                Camera: {
                    checkPermissions: async () => ({ camera: 'prompt' }),
                    requestPermissions: async () => ({ camera: 'denied' }),
                    getPhoto: async () => { throw new Error('Should not be called when denied'); }
                }
            }
        });
        assert.deepEqual(deniedRes, { ok: false, reason: 'permission-denied' });

        let manualOpened = false;
        openManualEntryFromScanner({ onManualAdd: () => { manualOpened = true; } });
        assert.equal(manualOpened, true);

        // 2) Even if OCR & barcode throw errors, temp captured photo MUST be deleted in finally
        const deletedPaths = [];
        const photoRes = await runPhotoScan({
            store,
            lang: 'ar',
            guide: makeGuideFixture(),
            plugins: {
                Camera: {
                    checkPermissions: async () => ({ camera: 'granted' }),
                    getPhoto: async () => ({ path: 'file:///cache/tmp_pill_box.jpg' })
                },
                BarcodeScanner: {
                    readBarcodesFromImage: async () => { throw new Error('barcode failed'); }
                },
                TextRecognition: {
                    processImage: async () => { throw new Error('ocr failed'); }
                },
                Filesystem: {
                    deleteFile: async ({ path: p }) => { deletedPaths.push(p); }
                }
            }
        });
        assert.equal(photoRes.ok, true);
        assert.deepEqual(deletedPaths, ['file:///cache/tmp_pill_box.jpg']);
    } finally {
        globalThis.localStorage = prevStore;
        dom.restore();
    }
});

test('Real-device regressions: CLOTASOL 0.05%/45g, ZANITRA 5mg/60, and Arabic ML Kit gibberish handling', () => {
    const realGuide = JSON.parse(fs.readFileSync(path.resolve('assets/data/drug-guide.json'), 'utf8'));

    // 1) CLOTASOL Crème 0.05% + 45g tube weight -> brand CLOTASOL beats clobetasol; 0.05% beats 45g & unitless 0,0005
    const clotasolDraft = buildScanReviewDraft({
        ocrText: 'CLOTASOL\nCrème\n0.05%\nTube de 45 g',
        guide: realGuide,
        lang: 'ar'
    });
    assert.equal(clotasolDraft.fields.name.value, 'CLOTASOL');
    assert.equal(clotasolDraft.fields.strength.value, '0.05%');
    assert.equal(clotasolDraft.fields.type.value, 'ointment');
    assert.equal(clotasolDraft.ocrWarning, null);

    // Even when 45 g appears standalone without "Tube de" and INN clobetasol is also printed
    const clotasolAlt = buildScanReviewDraft({
        ocrText: 'CLOTASOL\nPropionate de clobétasol\nCrème 0.050 g\n45 g',
        guide: realGuide,
        lang: 'ar'
    });
    assert.equal(clotasolAlt.fields.name.value, 'CLOTASOL');
    assert.equal(clotasolAlt.fields.strength.value, '0.050 g');
    assert.notEqual(clotasolAlt.fields.strength.value, '45 g');

    // 2) ZANITRA® 5 mg Acide folique / 60 comprimés -> brand ZANITRA beats حمض الفوليك (even if Acide folique appears first)
    const zanitraDraft = buildScanReviewDraft({
        ocrText: 'Acide folique\nZANITRA® 5 mg\nBoîte de 60 comprimés',
        guide: realGuide,
        lang: 'ar'
    });
    assert.equal(zanitraDraft.fields.name.value, 'ZANITRA');
    assert.equal(zanitraDraft.fields.strength.value, '5MG');
    assert.equal(zanitraDraft.fields.type.value, 'pill');
    assert.equal(zanitraDraft.fields.stock.value, '60');

    // 3) Arabic box OCR gibberish -> rejected cleanly, no gibberish name, no stray stock=50, no false injection guess
    for (const badLine of ['le sgiyl 45 ¿', 'siJs;ligs', 'sisgJailigls']) {
        assert.equal(isLikelyOcrGibberishLine(badLine), true, `Expected gibberish for ${badLine}`);
        const badDraft = buildScanReviewDraft({
            ocrText: `${badLine}\n50`,
            guide: realGuide,
            lang: 'ar'
        });
        assert.equal(badDraft.ocrWarning, 'non-latin');
        assert.equal(badDraft.fields.name.value, '');
        assert.equal(badDraft.fields.stock.value, '');
        assert.equal(badDraft.fields.type.value, 'pill');
        assert.equal(badDraft.guideMatch, null);
    }
});

test('Gallery picker uses PHOTOS source without camera permission and EAN-13 + inline Guide lookup preserves GTIN', async () => {
    const dom = installFakeDom([
        'scanner-capture-modal',
        'scanner-capture-status',
        'scan-review-modal',
        'scan-review-body',
        'scan-rev-name',
        'scan-guide-quick-results',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ]);
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    try {
        const {
            applyScanGuideSuggestion,
            lookupScanGuideFromInput,
            resetScanState,
            runPickImageScan,
            scanState
        } = await import('../src/views/scanner.js');

        resetScanState();
        const guide = makeGuideFixture();
        let photoOptions = null;
        let requestedCameraPerm = false;
        const deletedPaths = [];

        const pickRes = await runPickImageScan({
            store,
            lang: 'ar',
            guide,
            plugins: {
                Camera: {
                    requestPermissions: async () => { requestedCameraPerm = true; return { camera: 'denied' }; },
                    getPhoto: async (opts) => {
                        photoOptions = opts;
                        return { path: 'file:///data/user/0/app/cache/picked_box.jpg' };
                    }
                },
                BarcodeScanner: {
                    readBarcodesFromImage: async () => ({ barcodes: [{ rawValue: '3400936211112', format: 'EAN_13' }] })
                },
                TextRecognition: {
                    processImage: async () => ({ text: 'DOLIPRANE 500 mg\nBoîte de 16 comprimés' })
                },
                Filesystem: {
                    deleteFile: async ({ path: p }) => { deletedPaths.push(p); }
                }
            }
        });

        assert.equal(requestedCameraPerm, false);
        assert.equal(photoOptions.source, 'PHOTOS');
        assert.equal(photoOptions.resultType, 'uri');
        assert.equal(pickRes.ok, true);
        assert.equal(pickRes.draft.fields.name.value, 'DOLIPRANE');
        assert.deepEqual(deletedPaths, ['file:///data/user/0/app/cache/picked_box.jpg']);

        // Simulate pure EAN-13 scan (no OCR name) -> hint + inline Drug Guide lookup
        const eanDraft = buildScanReviewDraft({
            barcodes: [parseGS1Barcode({ rawValue: '3400936211112', format: 'EAN_13' })],
            ocrText: '',
            guide,
            lang: 'ar'
        });
        assert.equal(eanDraft.fields.name.value, '');
        assert.equal(eanDraft.meta.gtin.value, '03400936211112');

        scanState.draft = eanDraft;
        dom.elements.get('scan-rev-name').value = 'DOL';
        const items = await lookupScanGuideFromInput({ guide, lang: 'ar' });
        assert.ok(items.length >= 1);
        assert.equal(items[0].title, 'DOLIPRANE');

        const updated = applyScanGuideSuggestion('d_para', 0, { guide, lang: 'ar' });
        assert.equal(updated.fields.name.value, 'DOLIPRANE');
        assert.equal(updated.fields.strength.value, '500 MG');
        assert.equal(updated.meta.gtin.value, '03400936211112');
        assert.equal('dose' in updated.fields, false);
    } finally {
        globalThis.localStorage = prevStore;
        dom.restore();
    }
});

test('All scanner i18n keys exist in ar/fr/en and index.html contains required scanner modals', () => {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    assert.ok(html.includes('id="meds-scanner-entry"'));
    assert.ok(html.includes('id="scanner-capture-modal"'));
    assert.ok(html.includes('id="scan-review-modal"'));
    assert.ok(html.includes('data-action="scan-confirm"'));
    assert.ok(html.includes('data-i18n="scanReviewWarning"'));
    assert.ok(html.includes('id="scan-image-file"'));
    // Gallery file input must NOT force capture="environment" (which opens camera instead of gallery)
    const fileInputMatch = html.match(/<input[^>]*id="scan-image-file"[^>]*>/);
    assert.ok(fileInputMatch && !fileInputMatch[0].includes('capture='));

    const keys = [
        'modScannerTitle',
        'modScannerDesc',
        'scannerRequiresDrugGuide',
        'scannerEntryTitle',
        'scannerEntryDesc',
        'scannerPrivacyNote',
        'scannerOcrLangHint',
        'scannerArabicOcrWarn',
        'scannerCamRationaleTitle',
        'scannerCamRationaleBody',
        'scannerPermDenied',
        'scanReviewTitle',
        'scanReviewWarning',
        'scanLowConfHint',
        'scanEanOnlyHint',
        'scanGuideLookupBtn',
        'scanGuideQuickPickTitle',
        'scanGuideQuickPickEmpty',
        'scanConfirmBtn',
        'scanAgainBtn',
        'scanManualBtn',
        'scanPrescriptionNotice',
        'scanPrescriptionBanner',
        'scanSourceReg',
        'scanRegMatchBadge',
        'scanRegNotFoundWarn',
        'scanRegInputLabel',
        'scanRegInputHelper',
        'scanRegLookupBtn',
        'scanRegMultipleTitle',
        'scanRegInvalidHint',
        'scanBrandUnspecified',
        'scanRetakeBtn',
        'scanExpiryReadFrom',
        'scanExpiryNotFoundHint',
        'scanDiagTitle',
        'scanDiagMethodLabel',
        'scanDiagScoreLabel',
        'scanDiagReasonLabel',
        'scanDiagOcrLabel',
        'scanRegTip',
        'drugGuideIdentityOnlyNotice'
    ];
    for (const lang of SUPPORTED_LANGS) {
        const dict = getDict(lang);
        for (const key of keys) {
            assert.equal(typeof dict[key], 'string', `Missing ${key} in ${lang}`);
            assert.ok(dict[key].trim().length > 0);
        }
    }
    assert.equal(html.includes('id="scan-capture-reg-input"'), false);
    assert.equal(html.includes('data-action="scan-reg-lookup-capture"'), false);
    assert.equal(html.includes('id="scan-capture-reg-toggle"'), false);
    assert.ok(html.includes('data-i18n="scanRegTip"'));
});

test('Step 8 real-guide matching: MERINAL beats G-SULPIRIDE, INN-only flags brandUnspecified, generic lines return null, and EAN/GTIN never matches reg', () => {
    const realGuide = JSON.parse(fs.readFileSync(path.resolve('assets/data/drug-guide.json'), 'utf8'));

    // 1) SULPIRIDE 50 mg + MERINAL® + Gélules -> SULPIRIDE MERINAL (never G-SULPIRIDE)
    const merinalDraft = buildScanReviewDraft({
        ocrText: 'SULPIRIDE 50 mg\nMERINAL®\nGélules\nEXP 08/2028',
        guide: realGuide,
        lang: 'ar'
    });
    assert.equal(merinalDraft.fields.name.value, 'SULPIRIDE MERINAL');
    assert.equal(merinalDraft.guideMatch?.method, 'brand');
    assert.equal(merinalDraft.brandUnspecified, false);
    assert.equal(merinalDraft.fields.expiryDate.value, '2028-08-31');
    assert.equal(merinalDraft.meta.expiryRawMatch, 'EXP 08/2028');

    // 2) SULPIRIDE 50 mg only -> French INN 'Sulpiride', medium confidence, brandUnspecified + candidateBrands
    const innOnlyDraft = buildScanReviewDraft({
        ocrText: 'SULPIRIDE 50 mg',
        guide: realGuide,
        lang: 'ar'
    });
    assert.equal(innOnlyDraft.fields.name.value, 'Sulpiride');
    assert.equal(innOnlyDraft.fields.name.confidence, 'medium');
    assert.equal(innOnlyDraft.brandUnspecified, true);
    assert.ok(Array.isArray(innOnlyDraft.candidateBrands) && innOnlyDraft.candidateBrands.length > 0);

    // 3) Generic packaging lines -> null match, empty name
    const genericOcr = extractFromOcrText('LABORATOIRES\nBoîte de 30\nVoie orale');
    assert.equal(matchScanWithGuide({ ocr: genericOcr, guide: realGuide, lang: 'fr' }), null);
    const genericDraft = buildScanReviewDraft({
        ocrText: 'LABORATOIRES\nBoîte de 30\nVoie orale',
        guide: realGuide,
        lang: 'ar'
    });
    assert.equal(genericDraft.fields.name.value, '');
    assert.equal(genericDraft.guideMatch, null);

    // 4) Pure EAN-13 / GTIN / bc.raw must NOT match any registration number in matchScanWithGuide
    const fakeGuide = makeGuideFixture();
    const fakeBarcodes = [parseGS1Barcode({ rawValue: '0900100000001', format: 'EAN_13' })];
    assert.equal(matchScanWithGuide({ barcodes: fakeBarcodes, ocr: null, guide: fakeGuide, lang: 'ar' }), null);
});

test('Step 8 registration-first lookup, EXIF captureDate, low-conf expiry suppression, <bdi dir="ltr">, identity-only notice, and diagnostics UI', async () => {
    const realGuide = JSON.parse(fs.readFileSync(path.resolve('assets/data/drug-guide.json'), 'utf8'));
    const dom = installFakeDom([
        'scanner-capture-modal',
        'scanner-capture-status',
        'scan-review-modal',
        'scan-review-body',
        'drug-guide-detail-modal',
        'dg-detail-body',
        'dg-detail-title',
        'dg-detail-inn',
        'dg-detail-disclaimer',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ]);
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;
    setModuleEnabled('drugGuide', true, store);
    setModuleEnabled('scanner', true, store);

    try {
        const {
            renderScanReviewModal,
            resetScanState,
            runPickImageScan,
            selectCandidateBrand,
            scanState
        } = await import('../src/views/scanner.js');
        const {
            combineDrugGuideSearch,
            openDrugGuideDetail
        } = await import('../src/views/drugGuide.js');

        resetScanState();

        // 1) Registration number in OCR text wins FIRST -> method = 'registration', confidence = 'high'
        const regOcrDraft = buildScanReviewDraft({
            ocrText: '020/003 EN: 22/97 / 12 E\nEXP 03/2028',
            guide: realGuide,
            lang: 'ar'
        });
        assert.equal(regOcrDraft.guideMatch?.method, 'registration');
        assert.equal(regOcrDraft.fields.name.value, 'ZANITRA');
        assert.equal(regOcrDraft.fields.name.source, 'reg');
        assert.equal(regOcrDraft.fields.name.confidence, 'high');

        openScanReviewModalSafe: {
            scanState.draft = regOcrDraft;
            renderScanReviewModal({ draft: regOcrDraft, lang: 'ar' });
            const reviewHtml = dom.elements.get('scan-review-body').innerHTML;
            assert.ok(reviewHtml.includes('scan-reg-matched-badge'));
            assert.ok(reviewHtml.includes('<bdi dir="ltr">003/12 E 020/'));
            assert.ok(reviewHtml.includes('EXP 03/2028'));
            assert.ok(reviewHtml.includes('id="scan-diag-panel"'));
            assert.ok(reviewHtml.includes('registration'));
            break openScanReviewModalSafe;
        }

        // 2) Unknown registration number keeps fuzzy fallback + displays calm regNotFound warning
        const unknownRegDraft = buildScanReviewDraft({
            ocrText: '999/998 EN: 22/97 / 12 E\nZANITRA 5 mg',
            guide: realGuide,
            lang: 'ar'
        });
        assert.deepEqual(unknownRegDraft.regNotFound, ['998/12 E 999']);
        assert.equal(unknownRegDraft.fields.name.value, 'ZANITRA');
        renderScanReviewModal({ draft: unknownRegDraft, lang: 'ar' });
        const unknownHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(unknownHtml.includes('id="scan-reg-notfound"'));
        assert.ok(unknownHtml.includes('<bdi dir="ltr">998/12 E 999</bdi>'));

        // 3) Review modal has no manual registration input box
        assert.equal(unknownHtml.includes('id="scan-review-reg-input"'), false);
        assert.equal(unknownHtml.includes('id="scan-reg-manual-box"'), false);
        assert.equal(unknownHtml.includes('data-action="scan-reg-lookup-review"'), false);

        // 4) Candidate brand selection switches from SULPIRIDE INN-only to chosen brand
        const innDraft = buildScanReviewDraft({ ocrText: 'SULPIRIDE 50 mg', guide: realGuide, lang: 'ar' });
        scanState.draft = innDraft;
        const picked = selectCandidateBrand(innDraft.candidateBrands[0].productIndex, { guide: realGuide, lang: 'ar' });
        assert.equal(picked.brandUnspecified, false);
        assert.equal('dose' in picked.fields, false);

        // 5) Gallery EXIF captureDate suppresses matching photo date stamp; low-conf date is NEVER auto-filled
        const exifPick = await runPickImageScan({
            store,
            lang: 'ar',
            guide: makeGuideFixture(),
            plugins: {
                Camera: {
                    getPhoto: async () => ({
                        path: 'file:///cache/exif_photo.jpg',
                        exif: { DateTimeOriginal: '2026:10:02 14:22:00' }
                    })
                },
                BarcodeScanner: { readBarcodesFromImage: async () => ({ barcodes: [] }) },
                TextRecognition: { processImage: async () => ({ text: 'DOLIPRANE 500 mg\n2026-10-02' }) },
                Filesystem: { deleteFile: async () => {} }
            }
        });
        assert.equal(exifPick.ok, true);
        assert.equal(exifPick.draft.fields.expiryDate.value, '');
        const noExpHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(noExpHtml.includes(t('scanExpiryNotFoundHint', {}, 'ar')));

        // 6) Drug Guide search by registration number (including SULPIRIDE MERINAL) & identity-only detail view with <bdi dir="ltr">
        const dgRegHits = combineDrugGuideSearch(realGuide, '020/003 EN: 22/97 / 12 E');
        assert.ok(dgRegHits.length >= 1);
        assert.ok(dgRegHits[0].matchedRegNumbers.some((r) => r.startsWith('003/12 E 020')));

        const sulpHits = combineDrugGuideSearch(realGuide, '268/16 D 066/05/25');
        assert.ok(sulpHits.length >= 1);
        assert.ok(sulpHits[0].matchedBrands.includes('SULPIRIDE MERINAL'));
        assert.ok(sulpHits[0].matchedRegNumbers.includes('268/16 D 066/05/25'));

        const fixture = makeGuideFixture();
        openDrugGuideDetail('d_amox', { guide: fixture, lang: 'ar' });
        const detailHtml = dom.elements.get('dg-detail-body').innerHTML;
        assert.ok(detailHtml.includes(t('drugGuideIdentityOnlyNotice', {}, 'ar')));
        assert.ok(!detailHtml.includes(t('drugGuideClassLabel', {}, 'ar')));
        assert.ok(detailHtml.includes('<bdi dir="ltr">12B044</bdi>'));
        assert.ok(!detailHtml.includes('dir="ltr">رقم التسجيل'));
    } finally {
        globalThis.localStorage = prevStore;
        dom.restore();
    }
});

