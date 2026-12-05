import test from 'node:test';
import assert from 'node:assert/strict';

import { getDict, setLang, t } from '../src/lib/i18n.js';
import { buildPrintableReportHtml } from '../src/lib/reports.js';
import { safeSet, setStorageHooks } from '../src/lib/storage.js';
import { openCalendarDaySheet } from '../src/views/calendar.js';
import { renderDailyView } from '../src/views/daily.js';
import {
    checkDrugGuideUpdatesNow,
    formatNomenclatureEdition,
    renderDrugGuideUpdateBox,
    resetDrugGuideUpdateState
} from '../src/views/settings.js';
import { uiState } from '../src/views/shared.js';

const ARABIC_RE = /[\u0600-\u06FF]/;
const EASTERN_ARABIC_DIGITS_RE = /[\u0660-\u0669]/;

function makeMemoryStorage() {
    const map = new Map();
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(String(k), String(v)); },
        removeItem(k) { map.delete(k); },
        clear() { map.clear(); }
    };
}

function makeEl(id = '', tag = 'DIV') {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    let html = '';
    return {
        id,
        tagName: tag,
        innerText: '',
        textContent: '',
        get innerHTML() { return html; },
        set innerHTML(v) {
            html = String(v);
            if (html === '') children.length = 0;
        },
        value: '',
        style: {},
        dataset: {},
        children,
        className: '',
        classList: {
            add(...c) { c.forEach((x) => classes.add(x)); },
            remove(...c) { c.forEach((x) => classes.delete(x)); },
            toggle(c, force) {
                const on = force !== undefined ? !!force : !classes.has(c);
                if (on) classes.add(c);
                else classes.delete(c);
                return on;
            },
            contains(c) { return classes.has(c); }
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        appendChild(child) { children.push(child); return child; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        focus() {}
    };
}

function installFakeDom(elementsMap) {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const docEl = makeEl('html', 'HTML');
    const body = makeEl('body', 'BODY');
    globalThis.document = {
        documentElement: docEl,
        body,
        hidden: false,
        title: '',
        getElementById(id) { return elementsMap.get(id) || null; },
        createElement(tag) { return makeEl('', tag.toUpperCase()); },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    globalThis.window = globalThis.window || {
        scrollY: 0,
        scrollTo() {},
        matchMedia: () => ({ matches: false })
    };
    return () => {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
    };
}

test('Stage 3 (B3/B4): safeSet error hook passes localizable i18n key without hardcoded Arabic', () => {
    const throwingStore = {
        getItem() { return null; },
        setItem() { throw new Error('QuotaExceededError'); },
        removeItem() {}
    };
    let receivedKey = null;
    setStorageHooks({ onError: (msg) => { receivedKey = msg; } });
    try {
        const ok = safeSet('test_key', 'value', { store: throwingStore });
        assert.equal(ok, false);
        assert.equal(receivedKey, 'toastStorageError');
    } finally {
        setStorageHooks({ onError: null });
    }

    const ar = t('toastStorageError', {}, 'ar');
    const fr = t('toastStorageError', {}, 'fr');
    const en = t('toastStorageError', {}, 'en');
    assert.ok(ARABIC_RE.test(ar));
    assert.equal(ARABIC_RE.test(fr), false, `French storage error leaked Arabic: ${fr}`);
    assert.equal(ARABIC_RE.test(en), false, `English storage error leaked Arabic: ${en}`);
    assert.notEqual(fr, 'toastStorageError');
    assert.notEqual(en, 'toastStorageError');
});

test('Stage 3 (B3/B4): calendar day sheet title uses localized comma separator without Arabic comma in fr/en', () => {
    const prevStorage = globalThis.localStorage;
    globalThis.localStorage = makeMemoryStorage();
    const modal = makeEl('calendar-day-modal');
    modal.classList.add('hidden');
    const titleEl = makeEl('calendar-day-title', 'H3');
    const subEl = makeEl('calendar-day-subtitle', 'P');
    const bodyEl = makeEl('calendar-day-body', 'DIV');
    const openBtn = makeEl('calendar-day-open-btn', 'BUTTON');
    const els = new Map([
        ['calendar-day-modal', modal],
        ['calendar-day-title', titleEl],
        ['calendar-day-subtitle', subEl],
        ['calendar-day-body', bodyEl],
        ['calendar-day-open-btn', openBtn]
    ]);
    const restoreDom = installFakeDom(els);

    try {
        setLang('ar');
        openCalendarDaySheet('2026-11-23');
        assert.ok(titleEl.innerText.includes('، '), `Arabic title should include Arabic comma: ${titleEl.innerText}`);

        setLang('fr');
        openCalendarDaySheet('2026-11-23');
        assert.ok(titleEl.innerText.includes(', '), `French title should include ASCII comma: ${titleEl.innerText}`);
        assert.equal(titleEl.innerText.includes('،'), false);
        assert.equal(ARABIC_RE.test(titleEl.innerText), false, `French title leaked Arabic: ${titleEl.innerText}`);

        setLang('en');
        openCalendarDaySheet('2026-11-23');
        assert.ok(titleEl.innerText.includes(', '), `English title should include ASCII comma: ${titleEl.innerText}`);
        assert.equal(titleEl.innerText.includes('،'), false);
        assert.equal(ARABIC_RE.test(titleEl.innerText), false, `English title leaked Arabic: ${titleEl.innerText}`);
    } finally {
        restoreDom();
        globalThis.localStorage = prevStorage;
    }
});

test('Stage 3 (B3/B4): daily card course day counter localizes cleanly across ar, fr, and en', () => {
    const prevStorage = globalThis.localStorage;
    const prevDate = uiState.currentDate;
    globalThis.localStorage = makeMemoryStorage();
    globalThis.localStorage.setItem('wellness_first_use', '2026-11-01');
    globalThis.localStorage.setItem('customMeds', JSON.stringify([{
        id: 'custom_course_1',
        name: 'Amoxicilline',
        dose: '500mg',
        type: 'pill',
        slots: [{ order: 1, time: '08:00' }],
        schedule: { type: 'daily' },
        startDate: '2026-11-20',
        durationDays: 7,
        order: 1
    }]));

    const container = makeEl('medications-container');
    const els = new Map([
        ['medications-container', container],
        ['current-day-name', makeEl('current-day-name')],
        ['current-date-string', makeEl('current-date-string')],
        ['hijri-date', makeEl('hijri-date')],
        ['greeting-text', makeEl('greeting-text')],
        ['day-strip', makeEl('day-strip')],
        ['progress-text', makeEl('progress-text')],
        ['progress-pct', makeEl('progress-pct')],
        ['progress-bar', makeEl('progress-bar')],
        ['streak-chip', makeEl('streak-chip')],
        ['completion-banner', makeEl('completion-banner')]
    ]);
    const restoreDom = installFakeDom(els);

    try {
        uiState.currentDate = new Date(2026, 10, 21, 10, 0);

        setLang('ar');
        renderDailyView();
        const arHtml = container.children.map((c) => c.innerHTML).join('\n');
        assert.ok(arHtml.includes('اليوم 2 من 7'), `Expected Arabic course day text in: ${arHtml}`);

        setLang('fr');
        renderDailyView();
        const frHtml = container.children.map((c) => c.innerHTML).join('\n');
        assert.ok(frHtml.includes('Jour 2 sur 7'), `Expected French course day text in: ${frHtml}`);
        assert.equal(ARABIC_RE.test(frHtml), false, 'French daily card leaked Arabic');

        setLang('en');
        renderDailyView();
        const enHtml = container.children.map((c) => c.innerHTML).join('\n');
        assert.ok(enHtml.includes('Day 2 of 7'), `Expected English course day text in: ${enHtml}`);
        assert.equal(ARABIC_RE.test(enHtml), false, 'English daily card leaked Arabic');
    } finally {
        uiState.currentDate = prevDate;
        restoreDom();
        globalThis.localStorage = prevStorage;
    }
});

test('Stage 3 (B3/B4): nomenclature months, drug guide status banner, and dir=auto timestamps localize dynamically', async () => {
    assert.equal(formatNomenclatureEdition('août 2026', 'ar'), 'أوت 2026');
    assert.equal(formatNomenclatureEdition('août 2026', 'fr'), 'août 2026');
    assert.equal(formatNomenclatureEdition('août 2026', 'en'), 'August 2026');
    assert.equal(formatNomenclatureEdition('décembre 2026', 'ar'), 'ديسمبر 2026');
    assert.equal(formatNomenclatureEdition('décembre 2026', 'en'), 'December 2026');
    assert.equal(formatNomenclatureEdition('March 2027', 'fr'), 'mars 2027');

    const prevStorage = globalThis.localStorage;
    const store = makeMemoryStorage();
    store.setItem('wellness_modules', JSON.stringify({ drugGuide: true }));
    globalThis.localStorage = store;
    const box = makeEl('drug-guide-update-box');
    const restoreDom = installFakeDom(new Map([['drug-guide-update-box', box]]));

    try {
        resetDrugGuideUpdateState();
        setLang('ar');
        await checkDrugGuideUpdatesNow({
            store,
            lang: 'ar',
            env: { onLine: true },
            loader: async () => ({ meta: { version: '1.0.0' } }),
            checkManifestFn: async () => ({ status: 'up-to-date', version: '1.0.0' })
        });
        assert.ok(box.innerHTML.includes(t('drugGuideUpToDate', {}, 'ar')));
        assert.ok(box.innerHTML.includes('dir="auto"'));

        // Switch language and re-render update box without re-checking: status text updates dynamically
        setLang('en');
        renderDrugGuideUpdateBox({ store, lang: 'en' });
        assert.ok(box.innerHTML.includes(t('drugGuideUpToDate', {}, 'en')));
        assert.equal(ARABIC_RE.test(box.innerHTML), false, `English drug guide box leaked Arabic: ${box.innerHTML}`);

        setLang('fr');
        renderDrugGuideUpdateBox({ store, lang: 'fr' });
        assert.ok(box.innerHTML.includes(t('drugGuideUpToDate', {}, 'fr')));
        assert.equal(ARABIC_RE.test(box.innerHTML), false, `French drug guide box leaked Arabic: ${box.innerHTML}`);
    } finally {
        resetDrugGuideUpdateState();
        restoreDom();
        globalThis.localStorage = prevStorage;
    }
});

test('Stage 3 (B3/B4): printable report uses consistent Latin digits in Arabic and i18n dictionary maintains 3-language parity', () => {
    const arHtml = buildPrintableReportHtml('test report', 'ar');
    assert.equal(EASTERN_ARABIC_DIGITS_RE.test(arHtml), false, 'Arabic printable report should use Western numerals');

    const shareAr = t('reportShareTitle', {}, 'ar');
    const shareFr = t('reportShareTitle', {}, 'fr');
    const shareEn = t('reportShareTitle', {}, 'en');
    assert.ok(ARABIC_RE.test(shareAr));
    assert.equal(ARABIC_RE.test(shareFr), false);
    assert.equal(ARABIC_RE.test(shareEn), false);

    const arDict = getDict('ar');
    const frDict = getDict('fr');
    const enDict = getDict('en');
    const arKeys = Object.keys(arDict).sort();
    assert.deepEqual(Object.keys(frDict).sort(), arKeys);
    assert.deepEqual(Object.keys(enDict).sort(), arKeys);
    for (const k of arKeys) {
        if (typeof arDict[k] === 'string') {
            assert.equal(ARABIC_RE.test(frDict[k]), false, `French key ${k} contains Arabic: ${frDict[k]}`);
            assert.equal(ARABIC_RE.test(enDict[k]), false, `English key ${k} contains Arabic: ${enDict[k]}`);
        }
    }
});
