import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TAB_GROUPS } from '../src/lib/constants.js';
import { getDict } from '../src/lib/i18n.js';
import { orderedWeekdays } from '../src/lib/schedule.js';
import { resetScrollLock, getScrollLockCount } from '../src/lib/scrollLock.js';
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
        contains: (c) => set.has(c),
        toString: () => Array.from(set).join(' ')
    };
}

function makeEl(id = '', tag = 'DIV', initialClass = '') {
    const attrs = {};
    const children = [];
    return {
        id,
        tagName: tag.toUpperCase(),
        innerHTML: '',
        innerText: '',
        textContent: '',
        value: '',
        readOnly: false,
        open: false,
        checked: false,
        disabled: false,
        placeholder: '',
        dataset: {},
        style: { setProperty() {}, right: '', insetInlineStart: '', opacity: '1', width: '', transform: '' },
        className: initialClass,
        classList: makeClassList(initialClass),
        scrollIntoViewCalls: 0,
        lastScrollOpts: null,
        children,
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        removeAttribute: (k) => { delete attrs[k]; },
        hasAttribute: (k) => Object.hasOwn(attrs, k),
        appendChild: (c) => { children.push(c); return c; },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        focus: () => {},
        scrollIntoView: function (opts) {
            this.scrollIntoViewCalls += 1;
            this.lastScrollOpts = opts;
        },
        get offsetWidth() { return 100; }
    };
}

test('D4: 3-language i18n parity and emoji-free Calendar/Care tab labels', () => {
    assert.deepEqual(TAB_GROUPS, {
        monthly: 'cal',
        weekly: 'cal',
        appointments: 'care',
        notes: 'care',
        metrics: 'care',
        mood: 'care',
        reports: 'care'
    });

    const expectedNavCare = { ar: 'الرعاية', fr: 'Soins', en: 'Care' };
    const tabKeys = ['tabMonthly', 'tabWeekly', 'tabAppointments', 'tabNotes', 'tabMetrics', 'tabMood', 'tabReports'];
    const d4Keys = ['todayTag', 'addItemBtn', 'noMedsDayShort', 'ariaCareView', 'ariaReportsView', 'statsCardTitle', 'reportCardTitle', 'addMetricSheetTitle'];

    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        assert.equal(dict.navAppointments, expectedNavCare[lang]);
        for (const k of [...tabKeys, ...d4Keys]) {
            assert.equal(typeof dict[k], 'string', `missing ${k} in ${lang}`);
            assert.ok(dict[k].length > 0, `empty ${k} in ${lang}`);
        }
        for (const k of tabKeys) {
            assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(dict[k]), false, `${k} in ${lang} should not contain emoji`);
        }
    }
});

test('D4: index.html removes 5 redundant back buttons, moves stats/report to #view-reports, and defines 3 Care .sheet modals', () => {
    const html = fs.readFileSync('index.html', 'utf8');

    const sliceView = (id, nextId) => html.slice(html.indexOf(`id="${id}"`), html.indexOf(`id="${nextId}"`));
    const weeklyHtml = sliceView('view-weekly', 'view-monthly');
    const monthlyHtml = sliceView('view-monthly', 'view-notes');
    const notesHtml = sliceView('view-notes', 'view-settings');
    const settingsHtml = sliceView('view-settings', 'view-appointments');
    const apptsHtml = sliceView('view-appointments', 'view-metrics');
    const metricsHtml = sliceView('view-metrics', 'view-reports');
    const reportsHtml = sliceView('view-reports', 'view-drug-guide');
    const guideHtml = sliceView('view-drug-guide', 'fab-add-med');

    for (const [name, chunk] of [
        ['view-weekly', weeklyHtml],
        ['view-monthly', monthlyHtml],
        ['view-notes', notesHtml],
        ['view-appointments', apptsHtml],
        ['view-metrics', metricsHtml]
    ]) {
        assert.equal(chunk.includes('data-view="daily"'), false, `${name} must not have redundant Back to Home button`);
    }
    assert.ok(guideHtml.includes('data-view="meds"'), '#view-drug-guide keeps its Back button to meds');

    assert.ok(monthlyHtml.includes('id="cal-prev-icon"'));
    assert.ok(monthlyHtml.includes('id="cal-next-icon"'));
    assert.ok(monthlyHtml.includes('rounded-full bg-[var(--bg-subtle)]'));

    assert.equal(settingsHtml.includes('id="sec-stats"'), false, 'stats accordion removed from settings');
    assert.equal(settingsHtml.includes('id="sec-report"'), false, 'report accordion removed from settings');

    assert.ok(reportsHtml.includes('id="stats-days"'));
    assert.ok(reportsHtml.includes('id="stats-box"'));
    assert.ok(reportsHtml.includes('id="report-days"'));
    assert.ok(reportsHtml.includes('id="report-box"'));
    assert.ok(reportsHtml.includes('data-action="make-report"'));
    assert.ok(reportsHtml.includes('id="btn-toggle-report-edit"'));

    assert.ok(apptsHtml.includes('data-action="open-appt-sheet"'));
    assert.ok(notesHtml.includes('data-action="open-note-sheet"'));
    assert.ok(metricsHtml.includes('data-action="open-metric-sheet"'));

    for (const modalId of ['appt-form-modal', 'note-form-modal', 'metric-form-modal']) {
        const start = html.indexOf(`id="${modalId}"`);
        assert.ok(start >= 0, `${modalId} exists`);
        const modalBlock = html.slice(start, start + 2600);
        assert.ok(modalBlock.includes('class="sheet"'));
        assert.ok(modalBlock.includes('class="sheet-handle"'));
        assert.ok(modalBlock.includes('class="sheet-header"'));
        assert.ok(modalBlock.includes('class="sheet-body'));
        assert.ok(modalBlock.includes('class="sheet-footer'));
        assert.ok(modalBlock.includes('class="field"'));
    }
});

test('D4: weekly accordion expands only today, Care sheets lock/unlock scroll, and openSettings(stats) routes to Care Reports', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevRaf = globalThis.requestAnimationFrame;

    const todayKey = getDateKey(new Date());
    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_modules: JSON.stringify({ metrics: true }),
        customMeds: JSON.stringify([
            {
                id: 'med_w1',
                name: 'ZANITRA',
                dose: '1 قرص',
                type: 'pill',
                slots: [1],
                order: 1,
                timeStr: 'صباحاً',
                schedule: { type: 'daily' },
                startDate: '2025-01-01'
            }
        ])
    });

    const elems = new Map();
    const registerEl = (id, tag = 'DIV', cls = '') => {
        const el = makeEl(id, tag, cls);
        elems.set(id, el);
        return el;
    };

    [
        ['view-daily', 'SECTION', 'hidden'],
        ['medications-container', 'DIV', ''],
        ['view-weekly', 'SECTION', 'hidden'],
        ['view-monthly', 'SECTION', 'hidden'],
        ['view-notes', 'SECTION', 'hidden'],
        ['view-appointments', 'SECTION', 'hidden'],
        ['view-metrics', 'SECTION', 'hidden'],
        ['view-reports', 'SECTION', 'hidden'],
        ['view-settings', 'SECTION', 'hidden'],
        ['reports-stats-card', 'DIV', 'card'],
        ['reports-doctor-card', 'DIV', 'card'],
        ['weekly-accordion', 'DIV', ''],
        ['calendar-grid', 'DIV', ''],
        ['calendar-month-year', 'H2', ''],
        ['appt-form-modal', 'DIV', 'hidden'],
        ['appt-form-title', 'H3', ''],
        ['appt-date-input', 'INPUT', 'field'],
        ['appt-time-input', 'INPUT', 'field'],
        ['appt-note-input', 'INPUT', 'field'],
        ['btn-save-appt', 'BUTTON', ''],
        ['btn-cancel-appt', 'BUTTON', ''],
        ['appt-list-container', 'DIV', ''],
        ['note-form-modal', 'DIV', 'hidden'],
        ['note-form-title', 'H3', ''],
        ['note-date-input', 'INPUT', 'field'],
        ['note-text-input', 'TEXTAREA', 'field'],
        ['btn-save-note', 'BUTTON', ''],
        ['btn-cancel-edit', 'BUTTON', ''],
        ['notes-list-container', 'DIV', ''],
        ['metric-form-modal', 'DIV', 'hidden'],
        ['metric-type-input', 'SELECT', 'field'],
        ['metric-value-input', 'INPUT', 'field'],
        ['metric-date-input', 'INPUT', 'field'],
        ['metric-time-input', 'INPUT', 'field'],
        ['metric-note-input', 'INPUT', 'field'],
        ['metrics-filter-type', 'SELECT', 'field'],
        ['metrics-summary-box', 'DIV', 'hidden'],
        ['metrics-list-container', 'DIV', ''],
        ['stats-days', 'SELECT', 'field'],
        ['stats-box', 'DIV', ''],
        ['report-days', 'SELECT', 'field'],
        ['report-box', 'TEXTAREA', 'field'],
        ['btn-toggle-report-edit', 'BUTTON', 'btn-secondary'],
        ['nav-daily', 'BUTTON', ''],
        ['nav-meds', 'BUTTON', ''],
        ['nav-monthly', 'BUTTON', ''],
        ['nav-appointments', 'BUTTON', ''],
        ['nav-settings', 'BUTTON', ''],
        ['nav-indicator', 'DIV', ''],
        ['fab-add-med', 'BUTTON', 'hidden']
    ].forEach(([id, tag, cls]) => registerEl(id, tag, cls));

    elems.get('stats-days').value = '30';
    elems.get('report-days').value = '30';

    const tabsSlots = {
        weekly: makeEl('', 'DIV', 'tabs-slot'),
        monthly: makeEl('', 'DIV', 'tabs-slot'),
        appointments: makeEl('', 'DIV', 'tabs-slot'),
        notes: makeEl('', 'DIV', 'tabs-slot'),
        metrics: makeEl('', 'DIV', 'tabs-slot'),
        reports: makeEl('', 'DIV', 'tabs-slot')
    };

    const docEl = makeEl('html', 'HTML');
    globalThis.localStorage = store;
    globalThis.requestAnimationFrame = (cb) => cb();
    globalThis.window = { localStorage: store, scrollTo() {}, scrollY: 0 };
    globalThis.document = {
        documentElement: docEl,
        body: makeEl('body', 'BODY'),
        getElementById: (id) => elems.get(id) || null,
        querySelector: (sel) => {
            const m = sel.match(/^#view-([a-z-]+) \.tabs-slot$/);
            return m ? (tabsSlots[m[1]] || null) : null;
        },
        querySelectorAll: () => [],
        createElement: (tag) => makeEl('', tag)
    };

    try {
        resetScrollLock(globalThis.document);
        const { renderWeeklyAccordion } = await import('../src/views/calendar.js');
        const care = await import('../src/views/care.js');
        const { openSettings, switchView } = await import('../src/lib/ui.js');

        // 1. Weekly accordion: only today's day is expanded by default
        renderWeeklyAccordion();
        const weeklyItems = elems.get('weekly-accordion').children;
        const weekOrder = orderedWeekdays(store);
        assert.equal(weeklyItems.length, weekOrder.length);
        const todayIdx = weekOrder.indexOf(new Date().getDay());
        weeklyItems.forEach((el, idx) => {
            assert.equal(el.tagName, 'DETAILS');
            assert.equal(Boolean(el.open), idx === todayIdx, `only today (${todayIdx}) should be open`);
            if (idx === todayIdx) {
                assert.ok(el.innerHTML.includes(getDict('ar').todayTag));
            }
            assert.ok(el.innerHTML.includes('<bdi>ZANITRA</bdi>'));
            assert.ok(el.innerHTML.includes('weekly-chev'));
        });

        // 2. Care .sheet workflows: Appointments, Notes, Metrics
        care.openApptSheet();
        assert.equal(elems.get('appt-form-modal').classList.contains('hidden'), false);
        assert.equal(getScrollLockCount(globalThis.document), 1);
        elems.get('appt-date-input').value = todayKey;
        elems.get('appt-time-input').value = '10:30';
        elems.get('appt-note-input').value = 'د. كريم';
        care.saveAppointment();
        assert.equal(elems.get('appt-form-modal').classList.contains('hidden'), true);
        assert.equal(getScrollLockCount(globalThis.document), 0);
        const apptListHtml = elems.get('appt-list-container').innerHTML;
        assert.ok(apptListHtml.includes('data-appt-id="appt_'));
        assert.ok(apptListHtml.includes('<bdi>د. كريم</bdi>'));

        care.openNoteSheet();
        assert.equal(elems.get('note-form-modal').classList.contains('hidden'), false);
        assert.equal(getScrollLockCount(globalThis.document), 1);
        elems.get('note-date-input').value = todayKey;
        elems.get('note-text-input').value = 'ملاحظة متابعة';
        care.saveStructuredNote();
        assert.equal(elems.get('note-form-modal').classList.contains('hidden'), true);
        assert.equal(getScrollLockCount(globalThis.document), 0);
        const notesListHtml = elems.get('notes-list-container').children.map(c => c.innerHTML).join('');
        assert.ok(notesListHtml.includes('<bdi>ملاحظة متابعة</bdi>'));

        care.openMetricSheet();
        assert.equal(elems.get('metric-form-modal').classList.contains('hidden'), false);
        assert.equal(getScrollLockCount(globalThis.document), 1);
        elems.get('metric-type-input').value = 'bp';
        elems.get('metric-value-input').value = '120/80';
        care.saveMetric();
        assert.equal(elems.get('metric-form-modal').classList.contains('hidden'), true);
        assert.equal(getScrollLockCount(globalThis.document), 0);
        assert.ok(elems.get('metrics-list-container').innerHTML.includes('<bdi>120/80 mmHg</bdi>'));

        // 3. Switch to reports view renders .segmented tabs with 4 Care tabs and sets Care nav active
        switchView('reports');
        assert.equal(elems.get('view-reports').classList.contains('hidden'), false);
        assert.ok(tabsSlots.reports.innerHTML.includes('class="segmented"'));
        assert.ok(tabsSlots.reports.innerHTML.includes('data-view="reports" class="segmented-btn is-active"'));
        assert.equal(elems.get('nav-appointments').getAttribute('aria-current'), 'page');

        // 4. openSettings('stats') routes to Care Reports view when #view-reports exists
        switchView('daily');
        openSettings('stats');
        assert.equal(elems.get('view-reports').classList.contains('hidden'), false);
        assert.equal(elems.get('view-settings').classList.contains('hidden'), true);
        assert.equal(elems.get('reports-stats-card').scrollIntoViewCalls, 1);
    } finally {
        resetScrollLock(globalThis.document);
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.requestAnimationFrame = prevRaf;
    }
});
