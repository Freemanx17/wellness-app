import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict } from '../src/lib/i18n.js';
import { getDateKey } from '../src/lib/storage.js';

function createMemoryStore(initial = {}) {
    const data = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
    return {
        get length() { return data.size; },
        key: (i) => Array.from(data.keys())[i] ?? null,
        getItem: (k) => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k)
    };
}

function makeClassList(initial = '') {
    const set = new Set(String(initial).split(/\s+/).filter(Boolean));
    return {
        add: (...cls) => cls.forEach(c => set.add(c)),
        remove: (...cls) => cls.forEach(c => set.delete(c)),
        toggle: (c, force) => {
            if (force === undefined) {
                if (set.has(c)) { set.delete(c); return false; }
                set.add(c); return true;
            }
            if (force) { set.add(c); return true; }
            set.delete(c); return false;
        },
        contains: (c) => set.has(c),
        toString: () => Array.from(set).join(' ')
    };
}

function makeEl(id = '', initialClass = '') {
    const attrs = {};
    return {
        id,
        innerHTML: '',
        innerText: '',
        className: initialClass,
        classList: makeClassList(initialClass),
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null
    };
}

function setupMedsDom(initialStore = {}) {
    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    const prevWin = globalThis.window;

    const ids = [
        'meds-tools-row', 'meds-drug-guide-entry', 'meds-scanner-entry',
        'meds-filter-all', 'meds-filter-active', 'meds-filter-alerts',
        'meds-list'
    ];
    const hiddenIds = new Set(['meds-tools-row', 'meds-drug-guide-entry', 'meds-scanner-entry']);
    const elems = new Map(ids.map(id => [id, makeEl(id, hiddenIds.has(id) ? 'hidden' : '')]));

    const store = createMemoryStore(initialStore);
    globalThis.localStorage = store;
    globalThis.document = {
        documentElement: { classList: makeClassList('') },
        getElementById: (id) => elems.get(id) || null
    };
    globalThis.window = { localStorage: store };

    return {
        elems,
        store,
        restore() {
            globalThis.document = prevDoc;
            globalThis.localStorage = prevStore;
            globalThis.window = prevWin;
        }
    };
}

test('D3: 3-language parity for scannerCompactBtn and clean medSearchPlaceholder', () => {
    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        assert.equal(typeof dict.scannerCompactBtn, 'string');
        assert.ok(dict.scannerCompactBtn.length > 0);
        assert.equal(dict.medSearchPlaceholder.includes('🔍'), false);
    }
});

test('D3: index.html #view-meds removes redundant top Add button, merges tools row, and uses scrollable .chip filters', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const medsHtml = html.slice(html.indexOf('id="view-meds"'), html.indexOf('id="view-weekly"'));

    assert.equal(medsHtml.includes('data-action="open-add-modal"'), false, 'Top redundant Add Med button must be removed from #view-meds');
    assert.ok(medsHtml.includes('id="meds-tools-row"'));
    assert.ok(medsHtml.includes('id="meds-drug-guide-entry"'));
    assert.ok(medsHtml.includes('id="meds-scanner-entry"'));
    assert.ok(medsHtml.includes('id="meds-search-input"'));
    assert.ok(medsHtml.includes('overflow-x-auto'));
    assert.ok(medsHtml.includes('class="chip is-active"'));
});

test('D3: meds.js syncs tools row visibility, renders color-backed 3-line cards, chip states, and searches strength', async () => {
    const todayKey = getDateKey(new Date());
    const pastDate = '2024-01-01';
    const env = setupMedsDom({
        wellness_lang: 'ar',
        wellness_modules: JSON.stringify({ drugGuide: false, scanner: false }),
        customMeds: JSON.stringify([
            {
                id: 'm1',
                name: 'ZANITRA',
                strength: '5 mg',
                dose: '1 قرص',
                type: 'pill',
                slots: [1],
                order: 1,
                meal: 'after',
                schedule: { type: 'daily' },
                startDate: todayKey,
                stock: 20,
                lowStockThreshold: 5,
                desc: 'يومياً، مستمر'
            },
            {
                id: 'm2',
                name: 'أموكسيسيلين',
                dose: '5 ml',
                type: 'syrup',
                slots: [2],
                order: 2,
                schedule: { type: 'daily' },
                startDate: pastDate,
                durationDays: 7,
                desc: 'يومياً، 7 أيام'
            }
        ])
    });

    try {
        const { renderMedsList, setMedsFilter } = await import('../src/views/meds.js');
        const { uiState } = await import('../src/views/shared.js');
        uiState.medsFilter = 'all';
        uiState.medsSearchQuery = '';

        // 1. Both guide and scanner disabled -> tools row stays hidden
        renderMedsList();
        assert.equal(env.elems.get('meds-tools-row').classList.contains('hidden'), true);

        // 2. Drug guide enabled only -> tools row becomes visible
        env.store.setItem('wellness_modules', JSON.stringify({ drugGuide: true, scanner: false }));
        renderMedsList();
        assert.equal(env.elems.get('meds-drug-guide-entry').classList.contains('hidden'), false);
        assert.equal(env.elems.get('meds-scanner-entry').classList.contains('hidden'), true);
        assert.equal(env.elems.get('meds-tools-row').classList.contains('hidden'), false);

        // 3. Med cards use med-icon-badge + med-type-pill, <bdi>, strength badge, and archived details without emoji
        const listHtml = env.elems.get('meds-list').innerHTML;
        assert.ok(listHtml.includes('med-icon-badge med-type-pill'));
        assert.ok(listHtml.includes('<bdi>ZANITRA</bdi>'));
        assert.ok(listHtml.includes('<bdi>5 mg</bdi>'));
        assert.ok(listHtml.includes('<details'));
        assert.equal(listHtml.includes('📦'), false);

        // 4. Filter chips toggle .chip.is-active & aria-pressed
        setMedsFilter('active');
        assert.equal(env.elems.get('meds-filter-active').className, 'chip is-active');
        assert.equal(env.elems.get('meds-filter-active').getAttribute('aria-pressed'), 'true');
        assert.equal(env.elems.get('meds-filter-all').className, 'chip');
        assert.equal(env.elems.get('meds-filter-all').getAttribute('aria-pressed'), 'false');

        // 5. Search by strength matches m1
        uiState.medsSearchQuery = '5 mg';
        setMedsFilter('all');
        assert.ok(env.elems.get('meds-list').innerHTML.includes('ZANITRA'));
        assert.equal(env.elems.get('meds-list').innerHTML.includes('أموكسيسيلين'), false);
    } finally {
        env.restore();
    }
});
