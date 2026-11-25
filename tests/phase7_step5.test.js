import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    decodeBackupCode,
    validateBackup
} from '../src/lib/backup.js';
import { SECTIONS } from '../src/lib/constants.js';
import {
    canonical,
    loadDrugGuide,
    sha256Hex
} from '../src/lib/drugGuide.js';
import { SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { DEFAULT_MODULES, getModules, isModuleEnabled, setModuleEnabled } from '../src/lib/modules.js';
import { renderDrugGuideInfo, updateDrugGuideSectionVisibility } from '../src/views/settings.js';
import { createMemoryStore } from './helpers.js';

function makeMinimalGuide(version = '2026.11.25', count = 100) {
    const dictionaries = {
        classes: { unclassified: ['غير مصنّف', 'non classé', 'not classified'] },
        uses: {},
        flags: {},
        status: { unspecified: ['غير مذكورة', 'non précisée', 'not specified'] },
        productFields: ['registrationNumber', 'brandName', 'formRef', 'dosageRaw', 'packaging', 'labRef', 'countryRef', 'type', 'origin', 'list', 'retail', 'hospital'],
        refs: { forms: ['COMPRIME'], labs: ['LAB'], countries: ['ALGERIE'] }
    };
    const drugs = Array.from({ length: count }, (_, i) => ({
        id: `dz-test-${i}`,
        inn: `test-${i}`,
        name: { ar: `دواء ${i}`, fr: `Test ${i}`, en: `test ${i}` },
        atc: null,
        class: 'unclassified',
        uses: [],
        status: 'unspecified',
        forms: [{ type: 'pill', strengths: ['500 mg'] }],
        brands: ['BRAND'],
        flags: [],
        q: `test ${i}`,
        official: null,
        products: [],
        descriptionSource: null,
        source: 'test',
        reviewStatus: 'unreviewed',
        reviewedBy: null,
        verifiedAt: null
    }));
    return { dictionaries, drugs, version };
}

test('drugGuide module defaults to false and stays hidden until enabled', () => {
    assert.equal(DEFAULT_MODULES.drugGuide, false);
    const store = createMemoryStore();
    assert.equal(getModules(store).drugGuide, false);
    assert.equal(isModuleEnabled('drugGuide', store), false);
    assert.ok(SECTIONS.includes('drugGuide'));

    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    assert.match(html, /id="settings-drug-guide-item"[^>]*class="[^"]*\bhidden\b/);
    assert.ok(html.includes('id="drug-guide-info-box"'));

    for (const lang of SUPPORTED_LANGS) {
        assert.ok(t('modDrugGuideTitle', {}, lang).length > 0);
        assert.ok(t('modDrugGuideDesc', {}, lang).length > 0);
        assert.ok(t('drugGuideUnavailable', {}, lang).length > 0);
        assert.ok(t('drugGuideUnreviewedNotice', {}, lang).length > 0);
    }
    assert.ok(t('modDrugGuideDesc', {}, 'ar').includes('الذكاء الاصطناعي'));
    assert.ok(t('modDrugGuideDesc', {}, 'ar').includes('غير مراجَعة'));
});

test('loadDrugGuide never reads or writes localStorage and fails gracefully when file is missing', async () => {
    const prevLocalStorage = globalThis.localStorage;
    const prevFetch = globalThis.fetch;
    const prevIdb = globalThis.indexedDB;

    let lsReads = 0;
    let lsWrites = 0;
    globalThis.localStorage = {
        getItem() { lsReads++; return null; },
        setItem() { lsWrites++; },
        removeItem() { lsWrites++; },
        clear() { lsWrites++; },
        key() { lsReads++; return null; },
        get length() { lsReads++; return 0; }
    };
    globalThis.indexedDB = undefined;
    globalThis.fetch = async () => ({ ok: false, status: 404, async json() { throw new Error('404'); } });

    try {
        await assert.rejects(() => loadDrugGuide(), /http-404/);
        assert.equal(lsReads, 0);
        assert.equal(lsWrites, 0);
    } finally {
        globalThis.localStorage = prevLocalStorage;
        globalThis.fetch = prevFetch;
        globalThis.indexedDB = prevIdb;
    }
});

test('loadDrugGuide selects newer stored vs bundled copy via latest.json without touching localStorage', async () => {
    const prevLocalStorage = globalThis.localStorage;
    const prevFetch = globalThis.fetch;
    const prevIdb = globalThis.indexedDB;

    const { dictionaries, drugs } = makeMinimalGuide();
    const checksum = await sha256Hex(canonical({ dictionaries, drugs }));
    const storedGuide = {
        meta: { schema: 1, version: '2026.11.20', date: '2026-11-20', count: drugs.length, productCount: 0, checksum: { value: checksum } },
        dictionaries,
        drugs
    };

    const idbData = new Map([['current', storedGuide]]);
    globalThis.indexedDB = {
        open() {
            const req = {
                result: {
                    objectStoreNames: { contains: () => true },
                    transaction: () => ({
                        objectStore: () => ({
                            get: (k) => {
                                const gr = { result: idbData.get(k) ?? null };
                                queueMicrotask(() => gr.onsuccess && gr.onsuccess());
                                return gr;
                            }
                        })
                    }),
                    close() {}
                }
            };
            queueMicrotask(() => req.onsuccess && req.onsuccess());
            return req;
        }
    };

    const bundledGuide = {
        meta: { schema: 1, version: '2026.11.25', date: '2026-11-25', count: drugs.length, productCount: 0, checksum: { value: checksum } },
        dictionaries,
        drugs
    };

    let lsTouched = false;
    globalThis.localStorage = {
        getItem() { lsTouched = true; return null; },
        setItem() { lsTouched = true; },
        removeItem() { lsTouched = true; },
        clear() { lsTouched = true; },
        key() { lsTouched = true; return null; },
        get length() { lsTouched = true; return 0; }
    };

    // Case 1: bundled latest.json (2026.11.25) > stored (2026.11.20) -> loads bundled
    globalThis.fetch = async (url) => ({
        ok: true,
        status: 200,
        async json() {
            return url.endsWith('latest.json') ? { version: '2026.11.25' } : bundledGuide;
        }
    });

    try {
        const res1 = await loadDrugGuide();
        assert.equal(res1.meta.version, '2026.11.25');

        // Case 2: bundled latest.json (2026.11.15) < stored (2026.11.20) -> keeps stored
        globalThis.fetch = async (url) => ({
            ok: true,
            status: 200,
            async json() {
                if (url.endsWith('latest.json')) return { version: '2026.11.15' };
                throw new Error('should-not-fetch-bundled-guide');
            }
        });
        const res2 = await loadDrugGuide();
        assert.equal(res2.meta.version, '2026.11.20');
        assert.equal(lsTouched, false);
    } finally {
        globalThis.localStorage = prevLocalStorage;
        globalThis.fetch = prevFetch;
        globalThis.indexedDB = prevIdb;
    }
});

test('backup and restore never include or touch drug guide data or wellness_drug_guide DB', () => {
    const idbSource = fs.readFileSync(path.resolve('src/lib/idb.js'), 'utf8');
    assert.match(idbSource, /const DB_VERSION = 1;/);
    assert.equal(idbSource.includes('wellness_drug_guide'), false);

    const store = createMemoryStore({
        wellness_first_use: '2026-11-01',
        wellness_user_name: 'أمين',
        customMeds: JSON.stringify([{ id: 'm1', name: 'دواء', dose: '1', slots: [1], order: 1 }])
    });
    setModuleEnabled('drugGuide', true, store);

    const jsonText = buildBackupJSON(store);
    const parsedJson = JSON.parse(jsonText);
    assert.equal('wellness_drug_guide' in parsedJson.data, false);
    assert.equal('drugGuide' in parsedJson.data, false);
    assert.equal(JSON.parse(parsedJson.data.wellness_modules).drugGuide, true);

    const code = buildBackupCode(store);
    const decoded = decodeBackupCode(code);
    assert.equal(decoded.ok, true);
    assert.equal('wellness_drug_guide' in decoded.data, false);

    // Extra guide keys in untrusted backup payload are ignored and not restored
    const validated = validateBackup({
        wellness_user_name: 'أمين',
        wellness_drug_guide: JSON.stringify({ fake: true })
    });
    assert.deepEqual(validated, { wellness_user_name: 'أمين' });

    const target = createMemoryStore();
    assert.equal(applyBackupSnapshot(decoded.data, target), true);
    assert.equal(target.getItem('wellness_drug_guide'), null);
});

test('settings Drug Guide info panel renders metadata safely, stays hidden when off, and handles missing file calmly', async () => {
    const prevDoc = globalThis.document;
    const prevLs = globalThis.localStorage;

    const store = createMemoryStore();
    globalThis.localStorage = store;

    const makeBox = (cls = '') => {
        const classes = new Set(cls.split(/\s+/).filter(Boolean));
        const attrs = new Map();
        return {
            innerHTML: '',
            style: { transform: '' },
            classList: {
                add: (...c) => c.forEach((x) => classes.add(x)),
                remove: (...c) => c.forEach((x) => classes.delete(x)),
                toggle: (x, force) => (force === undefined ? (classes.has(x) ? (classes.delete(x), false) : (classes.add(x), true)) : (force ? (classes.add(x), true) : (classes.delete(x), false))),
                contains: (x) => classes.has(x)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.get(k) ?? null; }
        };
    };

    const itemEl = makeBox('hidden');
    const secEl = makeBox('hidden');
    const chevEl = makeBox('');
    const btnEl = makeBox('');
    const infoBox = makeBox('');

    const els = {
        'settings-drug-guide-item': itemEl,
        'sec-drugGuide': secEl,
        'chev-drugGuide': chevEl,
        'drug-guide-info-box': infoBox
    };

    globalThis.document = {
        getElementById: (id) => els[id] || null,
        querySelector: (sel) => (sel.includes('drugGuide') ? btnEl : null)
    };

    try {
        // 1. Module OFF by default -> section stays hidden and loader is NOT called
        updateDrugGuideSectionVisibility();
        assert.equal(itemEl.classList.contains('hidden'), true);
        let loaderCalled = false;
        const offRes = await renderDrugGuideInfo({
            store,
            loader: async () => { loaderCalled = true; return null; }
        });
        assert.equal(offRes, null);
        assert.equal(loaderCalled, false);

        // 2. Module ON + file missing -> calm unavailable message, no crash
        setModuleEnabled('drugGuide', true, store);
        updateDrugGuideSectionVisibility();
        assert.equal(itemEl.classList.contains('hidden'), false);

        const failRes = await renderDrugGuideInfo({
            store,
            lang: 'ar',
            loader: async () => { throw new Error('http-404'); }
        });
        assert.deepEqual(failRes, { available: false });
        assert.ok(infoBox.innerHTML.includes('الدليل غير متاح'));

        // 3. Module ON + valid metadata -> renders version, date, counts, edition, disclaimer, unreviewed line
        const okRes = await renderDrugGuideInfo({
            store,
            lang: 'ar',
            loader: async () => ({
                meta: {
                    version: '2026.11.25',
                    date: '2026-11-25',
                    count: 1033,
                    productCount: 5425,
                    nomenclature: { edition: 'août 2026' },
                    disclaimer: {
                        ar: 'معلومة عامة وليست وصفة طبية. راجع طبيبك أو صيدلانيك.',
                        fr: 'Information générale.',
                        en: 'General information.'
                    }
                }
            })
        });
        assert.deepEqual(okRes, { available: true, version: '2026.11.25' });
        assert.ok(infoBox.innerHTML.includes('2026.11.25'));
        assert.ok(infoBox.innerHTML.includes('1033'));
        assert.ok(infoBox.innerHTML.includes('5425'));
        assert.ok(infoBox.innerHTML.includes('août 2026'));
        assert.ok(infoBox.innerHTML.includes('معلومة عامة وليست وصفة طبية'));
        assert.ok(infoBox.innerHTML.includes('الأوصاف مساعِدة وغير مراجَعة طبياً'));

        // 4. Disabling module hides section again
        setModuleEnabled('drugGuide', false, store);
        updateDrugGuideSectionVisibility();
        assert.equal(itemEl.classList.contains('hidden'), true);
    } finally {
        globalThis.document = prevDoc;
        globalThis.localStorage = prevLs;
    }
});
