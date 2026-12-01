import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict, setLang } from '../src/lib/i18n.js';
import { medFormIconSvg } from '../src/lib/icons.js';
import { MED_TYPES } from '../src/lib/constants.js';
import { METRIC_TYPES } from '../src/lib/modules.js';
import { renderMedTypePicker, selectMedType } from '../src/views/modals.js';
import {
    renderMetricsFilterChips,
    renderMetricTypePicker,
    selectMetricsFilter,
    selectMetricType
} from '../src/views/care.js';
import {
    closeMedsSortMenu,
    getMedsSort,
    renderMedsSortDropdown,
    selectMedsSortOption,
    toggleMedsSortMenu
} from '../src/views/meds.js';
import {
    isOnlineForDrugGuide,
    selectReportDays,
    selectStatsDays,
    syncReportsPeriodUI
} from '../src/views/settings.js';
import { bindEvents } from '../src/lib/ui.js';
import { uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('src/styles/input.css', 'utf8');
const dailyJs = fs.readFileSync('src/views/daily.js', 'utf8');
const settingsJs = fs.readFileSync('src/views/settings.js', 'utf8');
const uiJs = fs.readFileSync('src/lib/ui.js', 'utf8');

function makeNode(id = '', extra = {}) {
    const classes = new Set(extra.classes || []);
    const attrs = new Map(Object.entries(extra.attrs || {}));
    const node = {
        id,
        innerHTML: '',
        innerText: '',
        value: extra.value ?? '',
        placeholder: '',
        dataset: { ...(extra.dataset || {}) },
        style: {},
        children: extra.children || [],
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            toggle: (x, f) => (f === undefined ? (classes.has(x) ? (classes.delete(x), false) : (classes.add(x), true)) : (f ? (classes.add(x), true) : (classes.delete(x), false))),
            contains: (x) => classes.has(x)
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        querySelectorAll(sel) {
            if (sel === '.segmented-btn') return node.children;
            return [];
        }
    };
    return node;
}

test('Phase 4.1: compact Neumorphic capsule action buttons replace underlined text links', () => {
    // Weekly details & health metrics management in daily.js use .action-pill-btn (not underline)
    assert.ok(dailyJs.includes('data-action="open-settings" data-section="stats" class="action-pill-btn"'));
    assert.ok(dailyJs.includes('data-action="switch-view" data-view="metrics" class="action-pill-btn"'));
    assert.equal(dailyJs.includes('data-section="stats" class="t-caption'), false);
    assert.equal(dailyJs.includes('data-view="metrics" class="t-caption'), false);

    // Registration number toggle in index.html uses .action-pill-btn + dedicated icon & chevron slots
    assert.ok(html.includes('id="scan-capture-reg-toggle"'));
    const regBtnMatch = html.match(/<button[^>]*id="scan-capture-reg-toggle"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(regBtnMatch, 'scan-capture-reg-toggle button must exist');
    assert.ok(regBtnMatch[0].includes('action-pill-btn'));
    assert.ok(regBtnMatch[0].includes('id="scan-reg-toggle-icon"'));
    assert.ok(regBtnMatch[0].includes('id="scan-reg-toggle-chev"'));
    assert.ok(regBtnMatch[0].includes('data-i18n="scanRegToggleLink"'));
    assert.equal(regBtnMatch[0].includes('underline'), false);

    // i18n labels for detailsLink & openMetricsBtn have no raw trailing arrows across ar/fr/en
    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        assert.equal(/[←→]/.test(dict.detailsLink), false, `${lang}.detailsLink should not contain arrow`);
        assert.equal(/[←→]/.test(dict.openMetricsBtn), false, `${lang}.openMetricsBtn should not contain arrow`);
    }
});

test('Phase 4.2: Wi-Fi-only option and restriction are completely removed while Drug Guide stays intact', () => {
    const bannedPatterns = [
        'dg-wifi-only',
        'dg-toggle-wifi-only',
        'wellness_dg_wifi_only',
        'drugGuideWifiOnlyLabel',
        'drugGuideUpdateWifiBlocked',
        'isDrugGuideWifiOnlyEnabled',
        'toggleDrugGuideWifiOnly',
        'isWifiOrAllowedNetwork'
    ];
    for (const pat of bannedPatterns) {
        assert.equal(settingsJs.includes(pat), false, `settings.js must not contain ${pat}`);
        assert.equal(uiJs.includes(pat), false, `ui.js must not contain ${pat}`);
        assert.equal(html.includes(pat), false, `index.html must not contain ${pat}`);
    }
    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        assert.equal('drugGuideWifiOnlyLabel' in dict, false);
        assert.equal('drugGuideUpdateWifiBlocked' in dict, false);
    }
    // Network check permits cellular & saveData, blocks only offline
    assert.deepEqual(isOnlineForDrugGuide({ onLine: true, connection: { type: 'cellular', saveData: true } }), { allowed: true });
    assert.deepEqual(isOnlineForDrugGuide({ onLine: false }), { allowed: false, reason: 'offline' });
    assert.deepEqual(isOnlineForDrugGuide({ onLine: true, connection: { type: 'none' } }), { allowed: false, reason: 'offline' });
});

test('Phase 4.3: all 5 upgraded Neumorphic menus sync 2-way with their underlying select controls', () => {
    const prevDoc = globalThis.document;
    const prevLs = globalThis.localStorage;
    const store = createMemoryStore();
    globalThis.localStorage = store;
    setLang('ar');

    const statsBtns = ['7', '30', '90'].map(v => makeNode('', { dataset: { value: v }, classes: v === '30' ? ['segmented-btn', 'is-active'] : ['segmented-btn'] }));
    const reportBtns = ['7', '30', '90'].map(v => makeNode('', { dataset: { value: v }, classes: v === '30' ? ['segmented-btn', 'is-active'] : ['segmented-btn'] }));

    const els = new Map([
        ['custom-type', makeNode('custom-type', { value: 'pill' })],
        ['custom-type-picker', makeNode('custom-type-picker')],
        ['metric-type-input', makeNode('metric-type-input', { value: 'bp' })],
        ['metric-type-picker', makeNode('metric-type-picker')],
        ['metric-value-input', makeNode('metric-value-input')],
        ['metric-type-preview', makeNode('metric-type-preview')],
        ['metrics-filter-type', makeNode('metrics-filter-type', { value: 'all' })],
        ['metrics-filter-chips', makeNode('metrics-filter-chips')],
        ['metrics-list-container', makeNode('metrics-list-container')],
        ['metrics-summary-box', makeNode('metrics-summary-box')],
        ['stats-days', makeNode('stats-days', { value: '30' })],
        ['stats-days-segmented', makeNode('stats-days-segmented', { children: statsBtns })],
        ['stats-box', makeNode('stats-box')],
        ['report-days', makeNode('report-days', { value: '30' })],
        ['report-days-segmented', makeNode('report-days-segmented', { children: reportBtns })],
        ['meds-sort-select', makeNode('meds-sort-select', { value: 'newest' })],
        ['meds-sort-trigger', makeNode('meds-sort-trigger', { attrs: { 'aria-expanded': 'false' } })],
        ['meds-sort-label', makeNode('meds-sort-label')],
        ['meds-sort-menu', makeNode('meds-sort-menu', { classes: ['hidden'] })],
        ['meds-list', makeNode('meds-list')]
    ]);
    globalThis.document = {
        getElementById: (id) => els.get(id) || null,
        querySelector: () => null
    };

    try {
        // 1) Medication form tile grid
        renderMedTypePicker('pill', 'ar');
        const medKeys = Object.keys(MED_TYPES);
        assert.equal(medKeys.length, 8);
        for (const k of medKeys) {
            assert.ok(els.get('custom-type-picker').innerHTML.includes(`data-value="${k}"`));
            assert.ok(medFormIconSvg(k).includes('<svg'));
        }
        selectMedType('syrup');
        assert.equal(els.get('custom-type').value, 'syrup');
        assert.ok(els.get('custom-type-picker').innerHTML.includes('data-value="syrup" class="med-type-tile is-active"'));

        // 2) Health metric type visual grid
        renderMetricTypePicker('bp', 'ar');
        for (const k of METRIC_TYPES) {
            assert.ok(els.get('metric-type-picker').innerHTML.includes(`data-value="${k}"`));
        }
        selectMetricType('glucose');
        assert.equal(els.get('metric-type-input').value, 'glucose');
        assert.ok(els.get('metric-type-picker').innerHTML.includes('data-value="glucose" class="metric-type-tile is-active"'));

        // 3) Saved metrics filter rail
        uiState.metricsFilter = 'all';
        renderMetricsFilterChips('ar');
        const filterHtml = els.get('metrics-filter-chips').innerHTML;
        assert.ok(filterHtml.includes('data-value="all"'));
        assert.ok(filterHtml.includes('class="metric-filter-chip-icon"'));
        assert.equal((filterHtml.match(/class="metric-filter-chip-icon"/g) || []).length, METRIC_TYPES.length + 1);
        selectMetricsFilter('hr');
        assert.equal(uiState.metricsFilter, 'hr');
        assert.equal(els.get('metrics-filter-type').value, 'hr');
        assert.ok(els.get('metrics-filter-chips').innerHTML.includes('data-value="hr" aria-pressed="true"'));

        // 4) Adherence stats & doctor report period segmented controls
        syncReportsPeriodUI();
        selectStatsDays('7');
        assert.equal(els.get('stats-days').value, '7');
        assert.equal(statsBtns[0].classList.contains('is-active'), true);
        assert.equal(statsBtns[0].getAttribute('aria-pressed'), 'true');
        assert.equal(statsBtns[1].classList.contains('is-active'), false);

        selectReportDays('90');
        assert.equal(els.get('report-days').value, '90');
        assert.equal(reportBtns[2].classList.contains('is-active'), true);
        assert.equal(reportBtns[2].getAttribute('aria-pressed'), 'true');
        assert.equal(reportBtns[1].classList.contains('is-active'), false);

        // 5) Medications sort custom Neumorphic popover dropdown
        const arDict = getDict('ar');
        renderMedsSortDropdown('newest', 'ar');
        const sortMenuHtml = els.get('meds-sort-menu').innerHTML;
        assert.ok(sortMenuHtml.includes('class="neu-dropdown-option-icon"'));
        assert.ok(sortMenuHtml.includes('class="neu-dropdown-option-check"'));
        assert.equal(sortMenuHtml.includes('neu-dropdown-opt-icon'), false);
        assert.equal(sortMenuHtml.includes('neu-dropdown-opt-check'), false);
        assert.equal(els.get('meds-sort-label').innerText, arDict.medsSortNewest);
        assert.equal(toggleMedsSortMenu(), true);
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), false);
        assert.equal(els.get('meds-sort-trigger').getAttribute('aria-expanded'), 'true');
        selectMedsSortOption('name');
        assert.equal(getMedsSort(), 'name');
        assert.equal(els.get('meds-sort-select').value, 'name');
        assert.equal(els.get('meds-sort-label').innerText, arDict.medsSortName);
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), true);
        assert.equal(els.get('meds-sort-trigger').getAttribute('aria-expanded'), 'false');
        assert.equal(closeMedsSortMenu(), false);
    } finally {
        uiState.metricsFilter = 'all';
        globalThis.document = prevDoc;
        globalThis.localStorage = prevLs;
    }
});

test('Phase 4.3b: meds sort dropdown closes on Escape key and outside click via bindEvents', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevLs = globalThis.localStorage;
    globalThis.localStorage = createMemoryStore();
    setLang('ar');

    const docListeners = new Map();
    const els = new Map([
        ['meds-sort-select', makeNode('meds-sort-select', { value: 'newest' })],
        ['meds-sort-trigger', makeNode('meds-sort-trigger', { attrs: { 'aria-expanded': 'false' } })],
        ['meds-sort-label', makeNode('meds-sort-label')],
        ['meds-sort-menu', makeNode('meds-sort-menu', { classes: ['hidden'] })]
    ]);

    globalThis.document = {
        _wellnessEventsBound: false,
        hidden: false,
        documentElement: makeNode('html'),
        getElementById: (id) => els.get(id) || null,
        querySelector: () => null,
        addEventListener: (ev, fn) => {
            if (!docListeners.has(ev)) docListeners.set(ev, []);
            docListeners.get(ev).push(fn);
        }
    };
    globalThis.window = {
        addEventListener: () => {}
    };

    try {
        bindEvents();
        const clickHandlers = docListeners.get('click') || [];
        const keydownHandlers = docListeners.get('keydown') || [];
        assert.ok(clickHandlers.length > 0);
        assert.ok(keydownHandlers.length > 0);

        // 1) Click inside dropdown keeps it open; click outside closes it
        toggleMedsSortMenu(true);
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), false);
        const insideTarget = { closest: (sel) => (sel === '#meds-sort-dropdown' ? {} : null) };
        clickHandlers.forEach(fn => fn({ target: insideTarget }));
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), false);

        const outsideTarget = { closest: () => null };
        clickHandlers.forEach(fn => fn({ target: outsideTarget }));
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), true);
        assert.equal(els.get('meds-sort-trigger').getAttribute('aria-expanded'), 'false');

        // 2) Pressing Escape closes open sort menu and calls preventDefault()
        toggleMedsSortMenu(true);
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), false);
        let prevented = false;
        keydownHandlers.forEach(fn => fn({ key: 'Escape', preventDefault: () => { prevented = true; } }));
        assert.equal(prevented, true);
        assert.equal(els.get('meds-sort-menu').classList.contains('hidden'), true);
        assert.equal(els.get('meds-sort-trigger').getAttribute('aria-expanded'), 'false');
    } finally {
        clearTimeout(uiState.idleTimer);
        uiState.idleTimer = null;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevLs;
    }
});

test('Phase 4.4: all modal/card close buttons use unified circular Neumorphic .close-circle-btn', () => {
    const closeActionsInHtml = [
        'dismiss-tip',
        'dg-close-detail',
        'close-add-modal',
        'close-detail-modal',
        'close-backup-pass',
        'close-inbox',
        'close-emergency-card',
        'close-scanner-capture',
        'scan-crop-cancel',
        'close-scan-review',
        'close-appt-sheet',
        'close-note-sheet',
        'close-metric-sheet',
        'close-mood-sheet',
        'close-calendar-day',
        'close-profile-sheet',
        'close-media-viewer'
    ];
    for (const act of closeActionsInHtml) {
        const re = new RegExp(`<button[^>]*data-action="${act}"[^>]*>`);
        const m = html.match(re);
        assert.ok(m, `Expected close button for data-action="${act}"`);
        assert.ok(m[0].includes('close-circle-btn'), `Close button "${act}" must include close-circle-btn`);
        assert.ok(m[0].includes('icon-btn'), `Close button "${act}" must preserve icon-btn`);
    }
    assert.ok(dailyJs.includes('data-action="dismiss-mood-prompt"') && dailyJs.includes('close-circle-btn close-circle-btn--sm'));
    assert.ok(dailyJs.includes('data-action="dismiss-daily-message"') && dailyJs.includes('close-circle-btn close-circle-btn--sm'));
    assert.equal(html.includes('✕'), false);
});

test('Phase 4.5: elevated floating rounded header capsule and full theme/a11y CSS coverage', () => {
    const headerMatch = html.match(/<header[^>]*>[\s\S]*?<\/header>/);
    assert.ok(headerMatch, 'Expected <header> element');
    assert.ok(headerMatch[0].includes('header-backdrop'));
    assert.ok(headerMatch[0].includes('header-capsule'));
    assert.ok(headerMatch[0].includes('header-inbox-btn'));
    assert.equal(headerMatch[0].includes('border-b border-'), false);

    // Ensure CSS defines all Phase 4 tokens across Light, Dark, High-Contrast, Calm, and Reduced-Motion
    const requiredSelectors = [
        '.header-capsule',
        'html.dark .header-capsule',
        'html.high-contrast .header-capsule',
        '.close-circle-btn',
        'html.dark .close-circle-btn::before',
        'html.high-contrast .close-circle-btn::before',
        '.action-pill-btn',
        'html.dark .action-pill-btn',
        'html.high-contrast .action-pill-btn',
        '.med-type-grid',
        '.med-type-tile',
        '.metric-type-grid',
        '.metric-type-tile',
        '.metrics-filter-rail',
        '.metric-filter-chip',
        '.metric-filter-chip-icon',
        '.period-segmented',
        '.neu-dropdown-trigger',
        '.neu-dropdown-menu',
        '.neu-dropdown-option',
        '.neu-dropdown-option-icon',
        '.neu-dropdown-option-check',
        'html.high-contrast .neu-dropdown-option.is-active .neu-dropdown-option-icon'
    ];
    for (const sel of requiredSelectors) {
        assert.ok(css.includes(sel), `input.css must define ${sel}`);
    }

    // Ensure both prefers-reduced-motion and html.calm disable :active scale on Phase 4 buttons
    // and preserve centering on .close-circle-btn::before without scale
    const reducedBlockMatch = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\n\}/);
    assert.ok(reducedBlockMatch, 'Expected @media (prefers-reduced-motion: reduce) block');
    const reducedBlock = reducedBlockMatch[0];
    for (const sel of [
        '.header-inbox-btn:active:not(:disabled)',
        '.action-pill-btn:active:not(:disabled)',
        '.med-type-tile:active:not(:disabled)',
        '.metric-type-tile:active:not(:disabled)',
        '.neu-dropdown-trigger:active:not(:disabled)',
        '.close-circle-btn:active:not(:disabled)::before'
    ]) {
        assert.ok(reducedBlock.includes(sel), `prefers-reduced-motion block must cover ${sel}`);
    }
    assert.ok(reducedBlock.includes('transform: translate(-50%, -50%) !important;'));

    for (const sel of [
        'html.calm .header-inbox-btn:active:not(:disabled)',
        'html.calm .action-pill-btn:active:not(:disabled)',
        'html.calm .med-type-tile:active:not(:disabled)',
        'html.calm .metric-type-tile:active:not(:disabled)',
        'html.calm .neu-dropdown-trigger:active:not(:disabled)',
        'html.calm .chip:active:not(:disabled)',
        'html.calm .segmented-btn:active:not(:disabled)',
        'html.calm .close-circle-btn:active:not(:disabled)::before'
    ]) {
        assert.ok(css.includes(sel), `input.css must define ${sel}`);
    }
    assert.ok(css.includes('html.calm .close-circle-btn:active:not(:disabled)::before {\n    transform: translate(-50%, -50%) !important;'));
});
