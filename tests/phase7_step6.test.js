import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { t } from '../src/lib/i18n.js';
import { setModuleEnabled } from '../src/lib/modules.js';
import {
    addSelectedDrugToMeds,
    combineDrugGuideSearch,
    handleDrugGuideSearchInput,
    initDrugGuideView,
    MAX_SEARCH_RESULTS,
    openDrugGuideDetail,
    PRODUCTS_PAGE_SIZE,
    renderDrugGuideDetail,
    renderDrugGuideResults,
    resetDrugGuideViewState,
    SEARCH_DEBOUNCE_MS,
    showMoreDrugGuideProducts
} from '../src/views/drugGuide.js';
import { openAddFromDrugGuide } from '../src/views/modals.js';
import { formatNomenclatureEdition } from '../src/views/settings.js';
import { uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

function makeFixtureGuide(drugCount = 45, productCountPerFirstDrug = 25) {
    const dictionaries = {
        classes: {
            analgesic: ['مسكن', 'Antalgique', 'Analgesic'],
            unclassified: ['غير مصنّف', 'non classé', 'not classified']
        },
        uses: {
            pain_mild: ['ألم خفيف', 'Douleur légère', 'Mild pain']
        },
        flags: {
            liver_limit: ['تنبيه حول الجرعة الكبدية', 'Attention hépatique', 'Liver caution']
        },
        status: {
            liste1: ['القائمة 1', 'LISTE I', 'LIST I'],
            unspecified: ['غير مذكورة', 'non précisée', 'not specified']
        },
        productFields: ['registrationNumber', 'brandName', 'formRef', 'dosageRaw', 'packaging', 'labRef', 'countryRef', 'type', 'origin', 'list', 'retail', 'hospital'],
        refs: {
            forms: ['COMPRIME', 'SIROP'],
            labs: ['LAB_TEST'],
            countries: ['ALGERIE']
        }
    };

    const drugs = [];
    for (let i = 0; i < drugCount; i++) {
        const isFirst = i === 0;
        const products = isFirst
            ? Array.from({ length: productCountPerFirstDrug }, (_, pIdx) => [
                `16/09/${String(pIdx + 1).padStart(3, '0')}`,
                pIdx < 12 ? 'DOLIPRANE' : 'PARALGAN',
                pIdx % 2 === 0 ? 0 : 1,
                '500 mg',
                'B/16',
                0,
                0,
                pIdx % 2 === 0 ? 'RE' : 'GE',
                pIdx % 2 === 0 ? 'I' : 'F',
                'LISTE I',
                1,
                0
            ])
            : [[
                `18/09/${String(i).padStart(3, '0')}`,
                `PARA-${i}`,
                0,
                '500 mg',
                'B/10',
                0,
                0,
                'GE',
                'F',
                '',
                1,
                0
            ]];

        drugs.push({
            id: `dz-para-${i}`,
            inn: `paracetamol ${i}`,
            name: isFirst
                ? { ar: 'باراسيتامول', fr: 'Paracétamol', en: 'Paracetamol' }
                : { ar: '', fr: `Paracétamol FR ${i}`, en: `Paracetamol EN ${i}` },
            atc: 'N02BE01',
            class: isFirst ? 'analgesic' : 'unclassified',
            uses: isFirst ? ['pain_mild'] : [],
            status: isFirst ? 'liste1' : 'unspecified',
            forms: [{ type: 'pill', strengths: ['500 mg', '1000 mg'] }],
            brands: isFirst ? ['DOLIPRANE', 'PARALGAN'] : [`PARA-${i}`],
            flags: isFirst ? ['liver_limit'] : [],
            q: `paracetamol باراسيتامول doliprane para-${i}`,
            official: null,
            products,
            descriptionSource: isFirst ? 'ai-assisted' : null,
            source: 'test',
            reviewStatus: 'unreviewed',
            reviewedBy: null,
            verifiedAt: null
        });
    }

    return {
        meta: {
            schema: 1,
            version: '2026.11.25',
            date: '2026-11-25',
            count: drugs.length,
            productCount: drugs.reduce((acc, d) => acc + d.products.length, 0),
            nomenclature: { edition: 'août 2026' },
            disclaimer: {
                ar: 'معلومة عامة وليست وصفة طبية.',
                fr: 'Information générale.',
                en: 'General information.'
            }
        },
        dictionaries,
        drugs
    };
}

function makeSimpleDoc(ids = []) {
    const els = new Map();
    const makeNode = (id = '') => {
        const classes = new Set();
        const attrs = new Map();
        return {
            id,
            innerHTML: '',
            innerText: '',
            value: '',
            checked: false,
            className: '',
            options: [],
            style: {},
            classList: {
                add: (...c) => c.forEach((x) => classes.add(x)),
                remove: (...c) => c.forEach((x) => classes.delete(x)),
                toggle: (x, f) => (f === undefined ? (classes.has(x) ? (classes.delete(x), false) : (classes.add(x), true)) : (f ? (classes.add(x), true) : (classes.delete(x), false))),
                contains: (x) => classes.has(x)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.get(k) ?? null; },
            addEventListener() {},
            appendChild() {}
        };
    };
    ids.forEach((id) => els.set(id, makeNode(id)));
    return {
        els,
        doc: {
            getElementById: (id) => els.get(id) || null,
            createElement: () => makeNode('')
        }
    };
}

test('Phone UX fixes (labels, nomenclature edition, FAB layering, header subtitle & backdrop)', () => {
    // 1) Group count label
    assert.ok(t('drugGuideSubstancesLabel', {}, 'ar').includes('عدد المجموعات (تجميع تقريبي للمواد)'));
    assert.ok(t('drugGuideSubstancesLabel', {}, 'fr').toLowerCase().includes('groupe'));
    assert.ok(t('drugGuideSubstancesLabel', {}, 'en').toLowerCase().includes('group'));

    // 2) Localized nomenclature edition
    assert.equal(formatNomenclatureEdition('août 2026', 'ar'), 'أوت 2026');
    assert.equal(formatNomenclatureEdition('août 2026', 'fr'), 'août 2026');
    assert.equal(formatNomenclatureEdition('août 2026', 'en'), 'August 2026');

    // 3) FAB inside @layer components so .hidden hides it outside daily/meds
    const css = fs.readFileSync(path.resolve('src/styles/input.css'), 'utf8');
    assert.match(css, /@layer\s+components\s*\{[\s\S]*\.fab-btn\s*\{/);
    assert.match(css, /\.header-backdrop\s*\{[^}]*background-color:\s*var\(--bg-app\)[^}]*safe-area-inset-top/);

    // 4 & 5) Header subtitle not truncated and header has backdrop
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    const headerSubMatch = html.match(/<p[^>]*id="header-sub"[^>]*>/);
    assert.ok(headerSubMatch);
    assert.equal(headerSubMatch[0].includes('truncate'), false);
    assert.match(html, /<header[^>]*header-backdrop/);

    // 6) Settings section title (D5: clean text without emoji prefix, paired with SVG icon)
    assert.equal(t('secDrugGuide', {}, 'ar'), 'معلومات الدليل');
    assert.ok(html.includes('id="icon-drugGuide"') && html.includes('>معلومات الدليل<'));
});

test('Drug Guide search caps results at 30, uses fallback name when Arabic missing, and debounces at 250ms', async () => {
    const prevDoc = globalThis.document;
    const prevLs = globalThis.localStorage;
    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    globalThis.localStorage = store;

    const { els, doc } = makeSimpleDoc(['dg-results-list', 'dg-search-disclaimer', 'dg-search-input']);
    globalThis.document = doc;

    try {
        resetDrugGuideViewState();
        const guide = makeFixtureGuide(45, 25);

        // Fail state returns calm unavailable message
        const failRes = await initDrugGuideView({
            store,
            lang: 'ar',
            loader: async () => { throw new Error('missing'); }
        });
        assert.deepEqual(failRes, { available: false });
        assert.ok(els.get('dg-results-list').innerHTML.includes('الدليل غير متاح'));

        // Successful load clears error and caps at 30
        const okRes = await initDrugGuideView({
            store,
            lang: 'ar',
            forceReload: true,
            loader: async () => guide
        });
        assert.deepEqual(okRes, { available: true, count: 45 });

        // Max 30 results cap even when 45 match
        const combined = combineDrugGuideSearch(guide, 'paracetamol', 50);
        assert.equal(combined.length, 30);
        assert.equal(MAX_SEARCH_RESULTS, 30);

        const hits = renderDrugGuideResults({ guide, store, lang: 'ar', query: 'paracetamol' });
        assert.equal(hits.length, 30);
        const cardCount = (els.get('dg-results-list').innerHTML.match(/data-action="dg-open-drug"/g) || []).length;
        assert.equal(cardCount, 30);

        // Fallback name to fr when ar is empty
        assert.ok(els.get('dg-results-list').innerHTML.includes('Paracétamol FR 1'));
        assert.ok(els.get('dg-results-list').innerHTML.includes('غير مراجَع'));
        assert.ok(els.get('dg-results-list').innerHTML.includes('هوية فقط'));

        // Search by registration number & brand works via searchProducts
        const regHits = combineDrugGuideSearch(guide, '16/09/015');
        assert.equal(regHits.length, 1);
        assert.equal(regHits[0].drug.id, 'dz-para-0');

        // 250ms debounce check
        assert.equal(SEARCH_DEBOUNCE_MS, 250);
        handleDrugGuideSearchInput('doliprane', { guide, store, lang: 'ar', delay: 15 });
        await new Promise((r) => setTimeout(r, 35));
        assert.ok(els.get('dg-results-list').innerHTML.includes('باراسيتامول'));
    } finally {
        resetDrugGuideViewState();
        globalThis.document = prevDoc;
        globalThis.localStorage = prevLs;
    }
});

test('Substance detail paginates presentations at 20, shows raw type/origin and official list label, and escapes XSS', () => {
    const prevDoc = globalThis.document;
    const prevLs = globalThis.localStorage;
    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    globalThis.localStorage = store;

    const { els, doc } = makeSimpleDoc([
        'dg-results-list',
        'dg-search-disclaimer',
        'drug-guide-detail-modal',
        'dg-detail-disclaimer',
        'dg-detail-title',
        'dg-detail-inn',
        'dg-detail-body'
    ]);
    globalThis.document = doc;

    try {
        resetDrugGuideViewState();
        const guide = makeFixtureGuide(3, 25);
        // Inject XSS payloads into fixture
        guide.drugs[1].name.fr = '<img src=x onerror=alert(1)>';
        guide.drugs[1].products[0][1] = '<script>alert(2)</script>';
        guide.dictionaries.refs.labs[0] = '<b>EVIL_LAB</b>';

        // Described drug (25 presentations -> 20 first, then +5 on Show More)
        openDrugGuideDetail('dz-para-0', { guide, lang: 'ar' });
        const body0 = els.get('dg-detail-body').innerHTML;
        assert.equal(PRODUCTS_PAGE_SIZE, 20);
        assert.ok(els.get('dg-detail-disclaimer').innerText.includes('معلومة عامة'));
        assert.ok(body0.includes('الأوصاف مساعِدة وغير مراجَعة'));
        assert.ok(body0.includes('القائمة المطبوعة في الملف الرسمي'));
        assert.ok(body0.includes('القائمة 1'));
        assert.ok(body0.includes('type: RE · origin: I'));
        assert.ok(body0.includes('dg-show-more'));
        assert.equal((body0.match(/data-action="dg-add-product-to-meds"/g) || []).length, 20);

        showMoreDrugGuideProducts();
        const body0All = els.get('dg-detail-body').innerHTML;
        assert.equal((body0All.match(/data-action="dg-add-product-to-meds"/g) || []).length, 25);
        assert.equal(body0All.includes('dg-show-more'), false);

        // Identity-only drug + XSS check
        openDrugGuideDetail('dz-para-1', { guide, lang: 'ar' });
        const body1 = els.get('dg-detail-body').innerHTML;
        assert.ok(body1.includes('هوية فقط'));
        assert.equal(body1.includes('الفئة:'), false);
        assert.equal(body1.includes('الاستخدامات:'), false);
        assert.equal(body1.includes('<script>'), false);
        assert.equal(body1.includes('<b>EVIL_LAB</b>'), false);
        assert.ok(body1.includes('&lt;script&gt;alert(2)&lt;/script&gt;'));
        assert.ok(body1.includes('&lt;b&gt;EVIL_LAB&lt;/b&gt;'));

        renderDrugGuideResults({ guide, store, lang: 'ar', query: 'paracetamol' });
        const searchHtml = els.get('dg-results-list').innerHTML;
        assert.equal(searchHtml.includes('<img src=x'), false);
        assert.ok(searchHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
    } finally {
        resetDrugGuideViewState();
        globalThis.document = prevDoc;
        globalThis.localStorage = prevLs;
    }
});

test('Add to my meds fills ONLY name, form type, and strength, leaving dose, repeat, and times empty with prescription alert', () => {
    const prevDoc = globalThis.document;
    const prevLs = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;

    const { els, doc } = makeSimpleDoc([
        'add-modal',
        'add-modal-title',
        'btn-save-med',
        'custom-name',
        'custom-type',
        'custom-strength',
        'custom-dose',
        'add-guide-prescription-alert',
        'custom-duration',
        'custom-duration-days',
        'custom-start',
        'custom-month-day',
        'custom-every',
        'custom-meal',
        'custom-stock',
        'custom-low-stock',
        'custom-expiry',
        'custom-confirm',
        'add-slots-box',
        'add-times-box',
        'add-days-box',
        'add-month-box',
        'add-every-box',
        'add-mode-daily',
        'add-mode-days',
        'add-mode-monthly',
        'add-mode-interval'
    ]);
    globalThis.document = doc;

    try {
        resetDrugGuideViewState();
        const guide = makeFixtureGuide(2, 2);

        let capturedPayload = null;
        openDrugGuideDetail('dz-para-0', { guide, lang: 'ar' });
        addSelectedDrugToMeds({
            guide,
            lang: 'ar',
            onAddMed: (payload) => {
                capturedPayload = payload;
                openAddFromDrugGuide(payload);
            }
        });

        assert.deepEqual(capturedPayload, {
            name: 'باراسيتامول',
            type: 'pill',
            strength: '500 mg'
        });

        assert.equal(els.get('custom-name').value, 'باراسيتامول');
        assert.equal(els.get('custom-type').value, 'pill');
        assert.equal(els.get('custom-strength').value, '500 mg');
        assert.equal(els.get('custom-dose').value, '');
        assert.deepEqual(uiState.addSlots, []);
        assert.deepEqual(uiState.addTimes, {});
        assert.equal(uiState.addMode, null);
        assert.equal(els.get('add-guide-prescription-alert').classList.contains('hidden'), false);
        assert.equal(els.get('add-guide-prescription-alert').innerText, 'أدخل الجرعة من وصفة طبيبك');
        for (const mode of ['daily', 'days', 'monthly', 'interval']) {
            assert.equal(els.get(`add-mode-${mode}`).getAttribute('aria-pressed'), 'false');
        }
        assert.equal(els.get('add-modal').classList.contains('hidden'), false);
    } finally {
        resetDrugGuideViewState();
        globalThis.document = prevDoc;
        globalThis.localStorage = prevLs;
    }
});
