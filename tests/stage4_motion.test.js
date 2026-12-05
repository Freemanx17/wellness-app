import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CONFETTI_DOSE_KEY, SOUND_CHECK_KEY } from '../src/lib/feedback.js';
import { getDateKey } from '../src/lib/storage.js';
import { launchConfetti, toggleMed } from '../src/views/daily.js';
import { uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

function makeClassList(initial = '') {
    const set = new Set(String(initial).split(/\s+/).filter(Boolean));
    return {
        add: (...cls) => cls.forEach(c => c && set.add(c)),
        remove: (...cls) => cls.forEach(c => set.delete(c)),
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
}

function makeRichEl(id = '', tag = 'DIV', initialClasses = '') {
    const attrs = {};
    const props = {};
    const children = [];
    const el = {
        id,
        tagName: tag.toUpperCase(),
        className: initialClasses,
        innerHTML: '',
        innerText: '',
        value: '',
        checked: false,
        dataset: {},
        children,
        classList: makeClassList(initialClasses),
        style: {
            setProperty: (k, v) => { props[k] = String(v); },
            getPropertyValue: (k) => props[k] || ''
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        removeAttribute: (k) => { delete attrs[k]; },
        getAttribute: (k) => attrs[k] ?? null,
        appendChild(c) {
            c.parentNode = el;
            children.push(c);
            return c;
        },
        remove() {
            if (el.parentNode && Array.isArray(el.parentNode.children)) {
                const idx = el.parentNode.children.indexOf(el);
                if (idx >= 0) el.parentNode.children.splice(idx, 1);
            }
            el.parentNode = null;
        },
        querySelector: () => null,
        querySelectorAll(sel) {
            if (sel === '.confetti-piece') return children.filter(c => c.className === 'confetti-piece');
            return [];
        },
        addEventListener() {}
    };
    return el;
}

test('Stage 4 Motion CSS & Source: directional cross-fade + transform, confetti physics, calm/reduced-motion safety, no forced reflow', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');
    const uiSrc = fs.readFileSync('src/lib/ui.js', 'utf8');

    // View transition keyframes & directional RTL/LTR rules
    assert.match(css, /@keyframes viewIn\s*\{[\s\S]*translate3d\(var\(--view-enter-x,\s*0px\),\s*var\(--view-enter-y,\s*6px\),\s*0\)/);
    assert.match(css, /\.view-enter\.view-enter-forward\s*\{[^}]*--view-enter-x:\s*14px;/);
    assert.match(css, /\.view-enter\.view-enter-backward\s*\{[^}]*--view-enter-x:\s*-14px;/);
    assert.match(css, /html\[dir="rtl"\]\s+\.view-enter\.view-enter-forward\s*\{[^}]*--view-enter-x:\s*-14px;/);
    assert.match(css, /html\[dir="rtl"\]\s+\.view-enter\.view-enter-backward\s*\{[^}]*--view-enter-x:\s*14px;/);

    // Confetti physics: drift, rotation, vertical fall, gradual fade, 3.6s duration
    assert.match(css, /@keyframes confetti-fall\s*\{[\s\S]*--confetti-drift[\s\S]*--confetti-rot[\s\S]*--confetti-fall-y[\s\S]*100%\s*\{[\s\S]*opacity:\s*0;/);
    assert.match(css, /\.confetti-piece\s*\{[^}]*animation:\s*confetti-fall\s+3\.6s/);

    // Both reduced-motion and Calm Mode suppress view transitions and confetti animations
    const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'), css.indexOf('html.calm .logo-pulse'));
    assert.ok(reducedBlock.includes('.view-enter') && reducedBlock.includes('.confetti-piece'));
    assert.match(css, /html\.calm\s+\.confetti-piece/);
    assert.match(css, /html\.calm\s+\.view-enter/);

    // switchView avoids forced synchronous layout reflow (offsetWidth)
    const switchStart = uiSrc.indexOf('export function switchView(');
    const switchEnd = uiSrc.indexOf('export function handleAppPause(');
    const switchSlice = uiSrc.slice(switchStart, switchEnd);
    assert.equal(switchSlice.includes('offsetWidth'), false, 'switchView must not trigger synchronous layout reflow');

    // Tap-only tab navigation preserved (only card swipe setupSwipeCards is called; no tab-swipe touch/pointer gesture switcher in ui.js)
    assert.equal(uiSrc.includes('touchend'), false);
    assert.equal(uiSrc.includes('pointermove'), false);
});

test('Stage 4 switchView: directional classes across primary tabs & sub-views, RTL/LTR safe, preserves form inputs and scroll rules', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevMM = globalThis.matchMedia;
    const prevView = uiState.currentView;

    const store = createMemoryStore({
        app_lang: 'ar',
        wellness_modules: JSON.stringify({ drugGuide: true, mood: true, metrics: true })
    });

    const viewIds = [
        'daily', 'weekly', 'monthly', 'notes', 'settings',
        'appointments', 'meds', 'metrics', 'mood', 'reports', 'drug-guide'
    ];
    const elems = new Map();
    const getEl = (id) => {
        if (!elems.has(id)) {
            const initial = id.startsWith('view-') && id !== 'view-daily' ? 'hidden' : '';
            elems.set(id, makeRichEl(id, 'DIV', initial));
        }
        return elems.get(id);
    };
    viewIds.forEach(v => getEl(`view-${v}`));

    // Inputs whose state must survive switching away and back
    const medsSearch = getEl('meds-search-input');
    medsSearch.value = 'أموكسيسيلين';
    const dgSearch = getEl('dg-search-input');
    dgSearch.value = 'paracetamol';

    const docEl = { dir: 'rtl', scrollTop: 220, classList: makeClassList('') };
    const scrollCalls = [];

    globalThis.localStorage = store;
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
    globalThis.document = {
        hidden: false,
        documentElement: docEl,
        getElementById: (id) => getEl(id),
        createElement: (tag) => makeRichEl('', tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {}
    };
    globalThis.window = {
        localStorage: store,
        scrollTo: (...args) => scrollCalls.push(args),
        addEventListener() {},
        removeEventListener() {}
    };

    try {
        const { switchView } = await import('../src/lib/ui.js');
        uiState.currentView = 'daily';

        // Forward across primary tabs: daily (0) -> meds (1)
        switchView('meds');
        const vMeds = getEl('view-meds');
        const vDaily = getEl('view-daily');
        assert.equal(vMeds.classList.contains('hidden'), false);
        assert.equal(vMeds.classList.contains('view-enter'), true);
        assert.equal(vMeds.classList.contains('view-enter-forward'), true);
        assert.equal(vMeds.classList.contains('view-enter-backward'), false);
        assert.equal(vDaily.classList.contains('hidden'), true);
        assert.equal(vDaily.classList.contains('view-enter'), false);
        assert.equal(medsSearch.value, 'أموكسيسيلين');
        assert.deepEqual(scrollCalls[0], [0, 0]);
        assert.equal(docEl.scrollTop, 0);

        // Sub-view forward inside same group: meds -> drug-guide
        switchView('drug-guide', { preserveScroll: true });
        const vGuide = getEl('view-drug-guide');
        assert.equal(vGuide.classList.contains('view-enter-forward'), true);
        assert.equal(dgSearch.value, 'paracetamol');
        assert.equal(scrollCalls.length, 1);

        // Forward to Care group: drug-guide (1) -> appointments (3) -> notes (sub 1)
        switchView('appointments');
        assert.equal(getEl('view-appointments').classList.contains('view-enter-forward'), true);
        switchView('notes');
        assert.equal(getEl('view-notes').classList.contains('view-enter-forward'), true);

        // Sub-view backward: notes -> appointments
        switchView('appointments');
        assert.equal(getEl('view-appointments').classList.contains('view-enter-backward'), true);

        // Primary backward: appointments (3) -> meds (1) preserves previous search input
        docEl.dir = 'ltr';
        switchView('meds');
        assert.equal(vMeds.classList.contains('view-enter'), true);
        assert.equal(vMeds.classList.contains('view-enter-backward'), true);
        assert.equal(vMeds.classList.contains('view-enter-forward'), false);
        assert.equal(medsSearch.value, 'أموكسيسيلين');

        // Clicking active tab does not drop view-enter or re-trigger forward/backward flicker
        switchView('meds', { preserveScroll: true });
        assert.equal(vMeds.classList.contains('hidden'), false);
        assert.equal(vMeds.classList.contains('view-enter'), true);
    } finally {
        uiState.currentView = prevView;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.matchMedia = prevMM;
    }
});

test('Stage 4 launchConfetti: 3.6s celebration (18 pieces), square & rectangle shapes, 6 joyful colors, drift/rotation, and leak-free DOM cleanup', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevSetTimeout = globalThis.setTimeout;
    const timeouts = [];
    let nextTimerId = 10;

    const docEl = makeRichEl('html', 'HTML');
    globalThis.document = {
        documentElement: docEl,
        createElement: (tag) => makeRichEl('', tag)
    };
    globalThis.window = {
        matchMedia: () => ({ matches: false })
    };
    globalThis.setTimeout = (fn, ms) => {
        const id = nextTimerId++;
        timeouts.push({ id, fn, ms });
        return id;
    };

    try {
        const host = makeRichEl('celebration-inner', 'DIV');
        const launched = launchConfetti(host);
        assert.equal(launched, true);
        assert.equal(host.children.length, 18);

        const shapes = new Set(host.children.map(c => c.dataset.shape));
        assert.deepEqual([...shapes].sort(), ['rect', 'square']);

        // Distinct width/height for squares vs rectangles
        const squares = host.children.filter(c => c.dataset.shape === 'square');
        const rects = host.children.filter(c => c.dataset.shape === 'rect');
        assert.ok(squares.length > 0 && rects.length > 0);
        assert.equal(squares[0].style.width, squares[0].style.height);
        assert.notEqual(rects[0].style.width, rects[0].style.height);

        // 6 cheerful colors represented
        const usedColors = new Set(host.children.map(c => c.style.background));
        for (const c of ['#facc15', '#fb923c', '#3b82f6', '#22c55e', '#ec4899', '#a855f7']) {
            assert.ok(usedColors.has(c), `Missing palette color ${c}`);
        }

        // Duration 3.6s and drift/rotation CSS variables present
        assert.equal(host.children[0].style.animationDuration, '3600ms');
        assert.ok(host.children[0].style.getPropertyValue('--confetti-drift').endsWith('px'));
        assert.ok(host.children[0].style.getPropertyValue('--confetti-rot').endsWith('deg'));
        assert.ok(host.children[0].style.getPropertyValue('--confetti-fall-y').endsWith('px'));
        assert.ok(timeouts.some(t => t.ms >= 3500 && t.ms <= 4000));

        // Repeated trigger cleans up both batches cleanly with zero leftover DOM nodes
        launchConfetti(host);
        assert.equal(host.children.length, 36);
        timeouts[0].fn();
        assert.equal(host.children.length, 18, 'First timer removes only first batch');
        timeouts[1].fn();
        assert.equal(host.children.length, 0, 'Second timer leaves zero confetti nodes in DOM');
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.setTimeout = prevSetTimeout;
    }
});

test('Stage 4 dose-check integration: regular dose triggers light 14/600ms confetti, last dose triggers single 18/3600ms celebration, respects toggle/Calm/reduced-motion', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevSetTimeout = globalThis.setTimeout;
    const prevAC = globalThis.AudioContext;
    const prevDate = new Date(uiState.currentDate);

    const now = new Date();
    const todayKey = getDateKey(now);
    const store = createMemoryStore({
        app_lang: 'ar',
        wellness_first_use: todayKey,
        [SOUND_CHECK_KEY]: '0',
        [CONFETTI_DOSE_KEY]: '1',
        customMeds: JSON.stringify([
            {
                id: 'm1',
                name: 'دواء صباحي',
                dose: '1 قرص',
                mode: 'daily',
                slots: [1],
                times: { 1: '00:01' },
                startDate: todayKey
            },
            {
                id: 'm2',
                name: 'دواء مسائي',
                dose: '1 قرص',
                mode: 'daily',
                slots: [1],
                times: { 1: '00:01' },
                startDate: todayKey
            }
        ])
    });

    const container = makeRichEl('medications-container', 'DIV');
    const celebration = makeRichEl('celebration-card', 'DIV');
    const celebrationInner = makeRichEl('celebration-inner', 'DIV');
    const cardHost1 = makeRichEl('card-host-1', 'DIV', 'dose-swipe-card');
    const wrap1 = makeRichEl('wrap-1', 'DIV', 'dose-swipe-wrap');
    wrap1.dataset.medKey = 'm1';
    wrap1.querySelector = (sel) => (sel === '.dose-swipe-card' ? cardHost1 : null);
    const cardHost2 = makeRichEl('card-host-2', 'DIV', 'dose-swipe-card');
    const wrap2 = makeRichEl('wrap-2', 'DIV', 'dose-swipe-wrap');
    wrap2.dataset.medKey = 'm2';
    wrap2.querySelector = (sel) => (sel === '.dose-swipe-card' ? cardHost2 : null);
    container.querySelectorAll = (sel) => (sel === '.dose-swipe-wrap' ? [wrap1, wrap2] : []);

    const elems = new Map([
        ['medications-container', container],
        ['celebration-card', celebration],
        ['celebration-inner', celebrationInner]
    ]);
    const docEl = makeRichEl('html', 'HTML');
    const timeouts = [];

    globalThis.localStorage = store;
    globalThis.AudioContext = undefined;
    globalThis.document = {
        documentElement: docEl,
        getElementById: (id) => elems.get(id) || null,
        createElement: (tag) => makeRichEl('', tag),
        querySelectorAll: () => []
    };
    globalThis.window = {
        localStorage: store,
        matchMedia: () => ({ matches: false })
    };
    globalThis.setTimeout = (fn, ms) => {
        timeouts.push({ fn, ms });
        return timeouts.length;
    };

    try {
        uiState.currentDate = new Date(now);

        // 1. Checking first dose (regular dose) triggers light 14/600ms confetti ONLY on cardHost1, NOT full celebration
        const ok1 = toggleMed('m1', now);
        assert.equal(ok1, true);
        assert.equal(cardHost1.children.length, 14);
        assert.equal(cardHost1.children[0].style.animationDuration, '600ms');
        assert.ok(timeouts.some(t => t.ms <= 700));
        assert.equal(celebrationInner.children.length, 0, 'Full celebration must not trigger on a regular dose');
        timeouts.forEach(t => t.fn());
        assert.equal(cardHost1.children.length, 0);

        // 2. Checking final dose completes the day -> triggers full celebration ONCE (18 pieces, 3600ms), without duplicate dose confetti
        timeouts.length = 0;
        const ok2 = toggleMed('m2', now);
        assert.equal(ok2, true);
        assert.equal(celebrationInner.children.length, 18, 'Full celebration must run once with 18 pieces');
        assert.equal(celebrationInner.children[0].style.animationDuration, '3600ms');
        assert.ok(timeouts.some(t => t.ms >= 3500 && t.ms <= 4000));
        assert.equal(cardHost2.children.length, 0, 'Final dose must not launch duplicate dose confetti alongside full celebration');
        assert.equal(container.querySelectorAll('.confetti-piece').length, 0);
        timeouts.forEach(t => t.fn());
        assert.equal(celebrationInner.children.length, 0);

        // 3. Disabling confetti-dose-toggle blocks dose confetti on regular dose
        timeouts.length = 0;
        store.setItem(CONFETTI_DOSE_KEY, '0');
        store.setItem(`meds_${todayKey}`, JSON.stringify({}));
        cardHost1.children.length = 0;
        celebrationInner.children.length = 0;
        const okDisabled = toggleMed('m1', now);
        assert.equal(okDisabled, true);
        assert.equal(cardHost1.children.length, 0);

        // 4. Re-enabling toggle + Calm Mode blocks both dose and full-day confetti
        store.setItem(CONFETTI_DOSE_KEY, '1');
        store.setItem(`meds_${todayKey}`, JSON.stringify({}));
        docEl.classList.add('calm');
        toggleMed('m1', now);
        toggleMed('m2', now);
        assert.equal(cardHost1.children.length, 0);
        assert.equal(celebrationInner.children.length, 0);
        docEl.classList.remove('calm');

        // 5. Reduced motion blocks both dose and full-day confetti
        store.setItem(`meds_${todayKey}`, JSON.stringify({}));
        globalThis.window = { localStorage: store, matchMedia: () => ({ matches: true }) };
        toggleMed('m1', now);
        toggleMed('m2', now);
        assert.equal(cardHost1.children.length, 0);
        assert.equal(celebrationInner.children.length, 0);
    } finally {
        uiState.currentDate = prevDate;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.setTimeout = prevSetTimeout;
        globalThis.AudioContext = prevAC;
    }
});

test('Stage 4 updateCalm: auto mode does not force calm mode during late night hours', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevIdle = uiState.isIdle;
    const docEl = makeRichEl('html', 'HTML');
    const store = createMemoryStore({ wellness_motion: 'auto' });

    globalThis.localStorage = store;
    globalThis.document = { documentElement: docEl };
    globalThis.window = { localStorage: store, matchMedia: () => ({ matches: false }) };
    uiState.isIdle = false;

    try {
        const { updateCalm } = await import('../src/views/settings.js');
        updateCalm();
        assert.equal(docEl.classList.contains('calm'), false);
    } finally {
        uiState.isIdle = prevIdle;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
    }
});

