import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { buildScanReviewDraft, looksLikeDrugName, matchScanWithGuide } from '../src/lib/scan.js';
import {
    cropBoxFromReview,
    focusNameLookupFromReview,
    renderScanReviewModal,
    resetScanState,
    scanState,
    showMoreCandidateBrands
} from '../src/views/scanner.js';

const guide = JSON.parse(fs.readFileSync('assets/data/drug-guide.json', 'utf8'));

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
        focus: () => { focused = true; },
        get wasFocused() { return focused; },
        scrollIntoView: () => {},
        querySelector: () => null,
        querySelectorAll: () => []
    };
}

function installFakeDom(ids = []) {
    const map = new Map();
    for (const id of ids) map.set(id, makeFakeEl(id));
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
        restore: () => { globalThis.document = prevDoc; }
    };
}

test('F3.1 looksLikeDrugName enforces >=4 Latin letters, >=80% ratio, no long numbers, and FR/EN boilerplate filtering', () => {
    // Reject noise, codes, numbers, and packaging boilerplate
    for (const bad of [
        'X1Y2Z3 98765',
        'LOT 24A112',
        'EXP 03/2028',
        'PPA 250 DA',
        'CODE 1204 A 330',
        'REF 99021-B',
        'SN 20034',
        'QR 7788 CF 12',
        'Laboratoires',
        'Boite de 30 comprimes',
        'Voie orale',
        'Conserver a l abri de la lumiere',
        'Tenir hors de la portee des enfants',
        'Keep out of reach of children',
        'Store below 25C',
        'A B C D E F',
        'ABC',
        '123456'
    ]) {
        assert.equal(looksLikeDrugName(bad), false, `Expected false for "${bad}"`);
    }

    // Accept valid medication names
    for (const good of ['ZANITRA', 'NOVEXIA', 'DOLIPRANE', 'CLOTASOL', 'SULPIRIDE MERINAL', 'Vitamine C']) {
        assert.equal(looksLikeDrugName(good), true, `Expected true for "${good}"`);
    }

    // When no candidate passes looksLikeDrugName, name field MUST be empty
    const draft = buildScanReviewDraft({ ocrText: 'PPA 250 DA\nCODE 1204\nVoie orale\nConserver a l abri', guide, lang: 'ar' });
    assert.equal(draft.fields.name.value, '');
    assert.equal(draft.guideMatch, null);
});

test('F3.2 Evidence gating & Show More: guide suggestions require evidence and default to max 3 with extraCandidateBrands', () => {
    // Substance WITHOUT strength and WITHOUT registration -> no guide suggestions
    const sulpNoStrength = buildScanReviewDraft({ ocrText: 'SULPIRIDE\nLOT 12', guide, lang: 'ar' });
    assert.equal(sulpNoStrength.guideMatch, null);
    assert.deepEqual(sulpNoStrength.candidateBrands, []);
    assert.equal(sulpNoStrength.fields.name.value, 'SULPIRIDE');
    assert.equal(sulpNoStrength.fields.name.confidence, 'low');

    // Brand WITHOUT strength and WITHOUT registration -> no guide match
    const brandNoStrength = buildScanReviewDraft({ ocrText: 'ZANITRA\nLOT 12', guide, lang: 'ar' });
    assert.equal(brandNoStrength.guideMatch, null);
    assert.deepEqual(brandNoStrength.candidateBrands, []);

    // Substance + strength -> max 3 default suggestions + extraCandidateBrands behind Show More
    const sulpWithStrength = buildScanReviewDraft({ ocrText: 'SULPIRIDE 50 mg\nLOT 12', guide, lang: 'ar' });
    assert.ok(sulpWithStrength.guideMatch);
    assert.equal(sulpWithStrength.brandUnspecified, true);
    assert.equal(sulpWithStrength.candidateBrands.length, 3);
    assert.ok(sulpWithStrength.extraCandidateBrands.length > 0);
    assert.equal(sulpWithStrength.showAllCandidateBrands, false);

    // Distinct brand + strength -> high-confidence guide match
    const matchWithBrandStrength = matchScanWithGuide({
        ocr: { nameCandidates: ['CLOTASOL'], strengthCandidate: '0.05%', formCandidate: 'ointment', rawText: 'CLOTASOL 0.05% Crème', suspectedNonLatin: false },
        guide,
        lang: 'ar'
    });
    assert.ok(matchWithBrandStrength);
    assert.equal(matchWithBrandStrength.method, 'brand');
});

test('F3.3 & F3.4 Unrecognized UI, Show More expansion, scanRegTip caption, and clean review modal without manual reg inputs', () => {
    const dom = installFakeDom([
        'scan-review-body',
        'scan-rev-name',
        'scanner-capture-modal',
        'scan-review-modal',
        'toast-notification',
        'toast-message',
        'toast-icon'
    ]);

    try {
        resetScanState();

        // 1) index.html has scanRegTip caption in capture modal and no manual reg-number input/toggle
        const html = fs.readFileSync('index.html', 'utf8');
        const capBlock = html.slice(html.indexOf('id="scanner-capture-modal"'), html.indexOf('id="scan-review-modal"'));
        assert.equal(capBlock.includes('id="scan-capture-reg-toggle"'), false);
        assert.equal(capBlock.includes('data-action="toggle-capture-reg"'), false);
        assert.equal(capBlock.includes('id="scan-capture-reg-box"'), false);
        assert.equal(capBlock.includes('id="scan-capture-reg-input"'), false);
        assert.equal(capBlock.includes('data-action="scan-reg-lookup-capture"'), false);
        assert.ok(capBlock.includes('data-i18n="scanRegTip"'));

        // 2) Polite unrecognized box when guideMatch is null (with 4 actions) and no reg box above results
        const unkDraft = buildScanReviewDraft({ ocrText: 'NOVEXIA 500 mg\nCODE 1204', guide, lang: 'ar' });
        scanState.draft = unkDraft;
        renderScanReviewModal({ draft: unkDraft, lang: 'ar' });
        const unkHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(unkHtml.includes('id="scan-unrecognized-box"'));
        assert.ok(unkHtml.includes('لم أتعرف على الدواء من هذه الصورة'));
        assert.ok(unkHtml.includes('data-action="scan-crop-box"'));
        assert.ok(unkHtml.includes('data-action="scan-again"'));
        assert.ok(unkHtml.includes('data-action="scan-focus-name"'));
        assert.ok(unkHtml.includes('data-action="scan-manual-entry"'));

        // Review modal has no manual reg input box
        const namePos = unkHtml.indexOf('id="scan-card-name"');
        const diagPos = unkHtml.indexOf('id="scan-diag-panel"');
        assert.ok(namePos >= 0 && diagPos > namePos);
        assert.equal(unkHtml.includes('id="scan-reg-manual-box"'), false);
        assert.equal(unkHtml.includes('id="scan-review-reg-input"'), false);

        // Unrecognized helper actions work cleanly
        focusNameLookupFromReview({ guide, lang: 'ar' });
        assert.equal(dom.elements.get('scan-rev-name').wasFocused, true);
        cropBoxFromReview({ lang: 'ar' });
        assert.ok(dom.elements.get('toast-message').innerText.length > 0);

        // 3) Show More expands extra candidate brands
        const sulpDraft = buildScanReviewDraft({ ocrText: 'SULPIRIDE 50 mg', guide, lang: 'ar' });
        scanState.draft = sulpDraft;
        renderScanReviewModal({ draft: sulpDraft, lang: 'ar' });
        const collapsedHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(collapsedHtml.includes('id="scan-show-more-brands-btn"'));
        assert.equal((collapsedHtml.match(/data-action="scan-pick-brand-candidate"/g) || []).length, 3);

        showMoreCandidateBrands({ lang: 'ar' });
        const expandedHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.equal(expandedHtml.includes('id="scan-show-more-brands-btn"'), false);
        assert.ok((expandedHtml.match(/data-action="scan-pick-brand-candidate"/g) || []).length > 3);
    } finally {
        dom.restore();
    }
});

test('F3.5 & F3.6 Arabic-dominant OCR banner + empty name, complete valid box match, and 3-lang i18n parity', () => {
    const dom = installFakeDom(['scan-review-body']);
    try {
        // Arabic-dominant OCR even with a stray lab token -> non-blocking banner, empty name
        const arDraft = buildScanReviewDraft({
            ocrText: 'باراسيتامول 500 مغ\nأقراص مضغوطة\nيحفظ بعيدا عن متناول الأطفال\nSAIDAL',
            guide,
            lang: 'ar'
        });
        assert.equal(arDraft.ocrWarning, 'non-latin');
        assert.equal(arDraft.fields.name.value, '');
        assert.equal(arDraft.guideMatch, null);

        renderScanReviewModal({ draft: arDraft, lang: 'ar' });
        const arHtml = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(arHtml.includes('id="scan-nonlatin-warn"'));
        assert.ok(arHtml.includes('صوّر الوجه المكتوب بالحروف اللاتينية'));
        assert.ok(arHtml.includes('data-action="scan-again"'));
        assert.ok(arHtml.includes(t('scanRetakeBtn', {}, 'ar')));
        assert.equal(arHtml.includes('min-h-[38px]'), false);

        // Complete valid box (name + registration + EXP expiry) -> high confidence & accurate match
        const validDraft = buildScanReviewDraft({
            ocrText: 'ZANITRA 5 mg\n020/003 EN: 22/97 / 12 E\nEXP 08/2028',
            guide,
            lang: 'fr',
            today: '2026-11-29'
        });
        assert.equal(validDraft.guideMatch?.method, 'registration');
        assert.equal(validDraft.fields.name.value, 'ZANITRA');
        assert.equal(validDraft.fields.name.confidence, 'high');
        assert.equal(validDraft.fields.expiryDate.value, '2028-08-31');
        assert.equal(validDraft.ocrWarning, null);

        // 3-lang parity
        const f3Keys = [
            'scanShowMoreBrandsBtn',
            'scanUnrecognizedTitle',
            'scanCropBoxBtn',
            'scanSecondPhotoBtn',
            'scanSearchByNameBtn',
            'scanCropHintToast',
            'scanRegTip',
            'scanRegToggleLink',
            'scanRegInputPlaceholder'
        ];
        for (const lang of SUPPORTED_LANGS) {
            const dict = getDict(lang);
            for (const k of f3Keys) {
                assert.equal(typeof dict[k], 'string', `Missing ${k} in ${lang}`);
                assert.ok(dict[k].trim().length > 0);
            }
        }
    } finally {
        dom.restore();
    }
});

test('F3.7 guide-match card does not repeat the substance name when title and INN are identical', () => {
    const dom = installFakeDom(['scan-review-body']);
    try {
        const draft = buildScanReviewDraft({ ocrText: 'D.E:25/05/16 D 066/268', guide, lang: 'ar' });
        assert.equal(draft.guideMatch?.matchedRegNumber, '268/16 D 066/05/25');
        scanState.draft = draft;
        renderScanReviewModal({ draft, lang: 'ar' });
        const html = dom.elements.get('scan-review-body').innerHTML;
        assert.ok(html.includes('Sulpiride'));
        assert.equal(/Sulpiride[^<]*<span[^>]*>\(sulpiride\)/i.test(html), false, 'name must not be repeated as "(sulpiride)"');
    } finally {
        dom.restore();
    }
});
