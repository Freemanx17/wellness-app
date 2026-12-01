import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Phase 2 Floating Capsule Navigation: semantic HTML structure, 48dp targets, and zero hardcoded inline styles', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const navStart = html.indexOf('<nav aria-label="التنقل الرئيسي"');
    const navEnd = html.indexOf('</nav>', navStart);
    assert.ok(navStart > 0 && navEnd > navStart, 'Bottom navigation landmark must exist');
    const navHtml = html.slice(navStart, navEnd + 6);

    assert.ok(navHtml.includes('class="bottom-nav-wrap'));
    assert.ok(navHtml.includes('class="nav-capsule'));
    assert.ok(navHtml.includes('id="nav-indicator" class="nav-indicator"'));
    assert.equal(navHtml.includes('style='), false, 'Floating capsule nav should rely on CSS classes, not inline styles');

    for (const view of ['daily', 'meds', 'monthly', 'appointments', 'settings']) {
        assert.match(navHtml, new RegExp(`id="nav-${view}"[^>]*data-action="switch-view"[^>]*data-view="${view}"[^>]*class="nav-item min-h-\\[48px\\]"`));
    }
    assert.equal((navHtml.match(/class="nav-icon"/g) || []).length, 5);
    assert.equal((navHtml.match(/class="nav-label"/g) || []).length, 5);
});

test('Phase 2 Floating Capsule Navigation: Light, Dark, High-Contrast, RTL/LTR, Safe-Area, Calm Mode, and Reduced Motion CSS', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    for (const pattern of [
        /\.bottom-nav-wrap\s*\{[^}]*env\(safe-area-inset-bottom/,
        /\.bottom-nav-wrap::before\s*\{[^}]*env\(safe-area-inset-bottom/,
        /\.fab-btn\s*\{[^}]*bottom:\s*calc\(80px \+ env\(safe-area-inset-bottom/,
        /\.nav-capsule\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-floating\)/,
        /html\.dark\s+\.nav-capsule\s*\{/,
        /html\.calm\s+\.nav-capsule\s*\{/,
        /\.nav-indicator\s*\{[^}]*width:\s*calc\(\(100% - 12px\) \/ 5\)/,
        /\.nav-indicator\s*\{[^}]*transform:\s*translate3d\(/,
        /html\[dir="ltr"\]\s+\.nav-indicator\s*\{[^}]*--nav-dir:\s*1;/,
        /html\[dir="rtl"\]\s+\.nav-indicator\s*\{[^}]*--nav-dir:\s*-1;/,
        /html\.high-contrast\s+\.nav-indicator\s*\{[^}]*box-shadow:\s*none;/,
        /\.nav-item\s*\{[^}]*min-height:\s*48px;/,
        /\.nav-item:hover:not\(\.is-active\):not\(\[aria-current="page"\]\)\s*\{[^}]*color:\s*var\(--color-primary-text\)/,
        /\.nav-item\.is-active,\s*\.nav-item\[aria-current="page"\]\s*\{[^}]*color:\s*var\(--color-on-primary\)/,
        /\.nav-item\.is-active\s+\.nav-icon,\s*\.nav-item\[aria-current="page"\]\s+\.nav-icon\s*\{/,
        /html\.high-contrast\s+\.bottom-nav-wrap\s*>\s*div\s*\{[^}]*background:\s*var\(--bg-surface\)/,
        /html\.high-contrast\s+\.bottom-nav-wrap\s+\[data-action="switch-view"\]:not\(\[aria-current="page"\]\)\s*\{[^}]*color:\s*var\(--text-main\)/,
        /html\.high-contrast\s+\.bottom-nav-wrap\s+\[aria-current="page"\],\s*html\.dark\.high-contrast\s+\.bottom-nav-wrap\s+\[aria-current="page"\]/
    ]) {
        assert.match(css, pattern, `Missing Floating Capsule CSS rule matching ${pattern}`);
    }

    // Reduced motion and Calm Mode must suppress indicator transition without cancelling its positioning transform
    const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'), css.indexOf('html.calm .logo-pulse'));
    assert.match(reducedBlock, /\.nav-indicator\s*\{\s*transition:\s*none !important;\s*\}/);
    assert.equal(reducedBlock.includes('.nav-indicator,\n') || reducedBlock.includes('.nav-indicator { transition: none !important; transform: none'), false);
    assert.match(css, /html\.calm\s+\.nav-indicator/);
});

test('Phase 2 Floating Capsule Navigation: gliding indicator tracks all 5 tabs and sub-views accurately in RTL and LTR', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevMM = globalThis.matchMedia;

    const data = new Map([
        ['app_lang', 'ar'],
        ['wellness_modules', JSON.stringify({ drugGuide: true, mood: true, metrics: true })]
    ]);
    const store = {
        get length() { return data.size; },
        key: (i) => Array.from(data.keys())[i] ?? null,
        getItem: (k) => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k)
    };

    const makeClassList = (initial = '') => {
        const set = new Set(String(initial).split(/\s+/).filter(Boolean));
        return {
            add: (...cls) => cls.forEach((c) => set.add(c)),
            remove: (...cls) => cls.forEach((c) => set.delete(c)),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (set.has(c)) { set.delete(c); return false; }
                    set.add(c); return true;
                }
                if (force) { set.add(c); return true; }
                set.delete(c); return false;
            },
            contains: (c) => set.has(c)
        };
    };

    const makeEl = (id = '') => {
        const attrs = {};
        const props = {};
        return {
            id,
            className: '',
            innerHTML: '',
            innerText: '',
            offsetWidth: 320,
            children: [],
            dataset: {},
            style: {
                right: '',
                insetInlineStart: '',
                transform: '',
                setProperty: (k, v) => { props[k] = String(v); },
                getPropertyValue: (k) => props[k] || ''
            },
            classList: makeClassList(''),
            setAttribute: (k, v) => { attrs[k] = String(v); },
            removeAttribute: (k) => { delete attrs[k]; },
            getAttribute: (k) => attrs[k] ?? null,
            appendChild(c) { this.children.push(c); return c; },
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener() {}
        };
    };

    const ids = [
        'nav-indicator', 'nav-daily', 'nav-meds', 'nav-monthly', 'nav-appointments', 'nav-settings', 'fab-add-med',
        'view-daily', 'view-weekly', 'view-monthly', 'view-notes', 'view-settings', 'view-appointments', 'view-meds',
        'view-metrics', 'view-mood', 'view-reports', 'view-drug-guide',
        'export-code-box', 'export-output', 'export-code-status', 'import-code-input'
    ];
    const elems = new Map(ids.map((id) => [id, makeEl(id)]));
    const getOrCreateEl = (id) => {
        if (!elems.has(id)) elems.set(id, makeEl(id));
        return elems.get(id);
    };
    const docEl = { dir: 'rtl', scrollTop: 0, classList: makeClassList('') };

    globalThis.localStorage = store;
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
    globalThis.document = {
        hidden: false,
        documentElement: docEl,
        getElementById: (id) => getOrCreateEl(id),
        createElement: () => makeEl(''),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {}
    };
    globalThis.window = {
        scrollTo() {},
        location: { hash: '' },
        addEventListener() {},
        removeEventListener() {}
    };

    try {
        const { switchView } = await import('../src/lib/ui.js');
        const indicator = elems.get('nav-indicator');
        const fab = elems.get('fab-add-med');

        // RTL checks across all 5 primary views + secondary mapped views
        docEl.dir = 'rtl';
        const rtlCases = [
            ['daily', 'daily', 0, 'translate3d(0%, 0, 0)', false],
            ['meds', 'meds', 1, 'translate3d(-100%, 0, 0)', false],
            ['drug-guide', 'meds', 1, 'translate3d(-100%, 0, 0)', true],
            ['monthly', 'monthly', 2, 'translate3d(-200%, 0, 0)', true],
            ['weekly', 'monthly', 2, 'translate3d(-200%, 0, 0)', true],
            ['appointments', 'appointments', 3, 'translate3d(-300%, 0, 0)', true],
            ['notes', 'appointments', 3, 'translate3d(-300%, 0, 0)', true],
            ['settings', 'settings', 4, 'translate3d(-400%, 0, 0)', true]
        ];

        for (const [targetView, expectedTab, expectedIdx, expectedTransform, expectFabHidden] of rtlCases) {
            switchView(targetView, { preserveScroll: true });
            assert.equal(indicator.style.getPropertyValue('--nav-index'), String(expectedIdx));
            assert.equal(indicator.dataset.activeIndex, String(expectedIdx));
            assert.equal(indicator.style.transform, expectedTransform, `RTL ${targetView}`);
            assert.equal(elems.get('nav-' + expectedTab).getAttribute('aria-current'), 'page');
            assert.ok(elems.get('nav-' + expectedTab).className.includes('is-active'));
            assert.equal(fab.classList.contains('hidden'), expectFabHidden, `FAB visibility on ${targetView}`);
        }

        // LTR checks (English / French)
        docEl.dir = 'ltr';
        const ltrCases = [
            ['daily', 0, 'translate3d(0%, 0, 0)'],
            ['meds', 1, 'translate3d(100%, 0, 0)'],
            ['monthly', 2, 'translate3d(200%, 0, 0)'],
            ['appointments', 3, 'translate3d(300%, 0, 0)'],
            ['settings', 4, 'translate3d(400%, 0, 0)']
        ];
        for (const [targetView, expectedIdx, expectedTransform] of ltrCases) {
            switchView(targetView, { preserveScroll: true });
            assert.equal(indicator.style.getPropertyValue('--nav-index'), String(expectedIdx));
            assert.equal(indicator.style.transform, expectedTransform, `LTR ${targetView}`);
        }
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.matchMedia = prevMM;
    }
});
