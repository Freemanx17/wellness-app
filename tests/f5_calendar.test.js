import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMemoryStore } from './helpers.js';
import { dayRingModel } from '../src/lib/schedule.js';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';
import { getDateKey } from '../src/lib/storage.js';
import { registerShellHandlers, uiState } from '../src/views/shared.js';
import {
    closeCalendarDaySheet,
    formatCalendarDayAria,
    openCalendarDayInDaily,
    openCalendarDaySheet,
    renderCalendar
} from '../src/views/calendar.js';

function makeEl(id, tagName = 'DIV', initialClass = '') {
    const classes = new Set(initialClass.split(/\s+/).filter(Boolean));
    const attrs = {};
    let html = '';
    const el = {
        id,
        tagName: tagName.toUpperCase(),
        get innerHTML() { return html; },
        set innerHTML(v) {
            html = String(v ?? '');
            if (html === '') el.children.length = 0;
        },
        innerText: '',
        type: '',
        dataset: {},
        style: {},
        children: [],
        classList: {
            add: (...names) => names.forEach(n => classes.add(n)),
            remove: (...names) => names.forEach(n => classes.delete(n)),
            contains: (n) => classes.has(n),
            toggle: (n, force) => (force === undefined
                ? (classes.has(n) ? (classes.delete(n), false) : (classes.add(n), true))
                : (force ? (classes.add(n), true) : (classes.delete(n), false)))
        },
        get className() { return [...classes].join(' '); },
        set className(v) {
            classes.clear();
            String(v || '').split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
        },
        setAttribute(k, v) { attrs[k] = String(v); },
        getAttribute(k) { return attrs[k] ?? null; },
        appendChild(child) {
            el.children.push(child);
            return child;
        },
        focus() {},
        querySelector() { return null; },
        querySelectorAll() { return []; }
    };
    return el;
}

test('F5: dayRingModel pure function computes empty, scheduled, partial, complete, missed, today, and monthly states', () => {
    const empty = dayRingModel({ total: 0, done: 0 });
    assert.deepEqual(empty, {
        status: 'empty',
        ratio: 0,
        pct: 0,
        deg: 0,
        done: 0,
        total: 0,
        isToday: false,
        isPast: false,
        isFuture: false,
        isMonthly: false
    });

    const scheduled = dayRingModel({ total: 4, done: 0, dateKey: '2026-11-30', todayKey: '2026-11-27' });
    assert.equal(scheduled.status, 'scheduled');
    assert.equal(scheduled.ratio, 0);
    assert.equal(scheduled.deg, 0);
    assert.equal(scheduled.isFuture, true);
    assert.equal(scheduled.isPast, false);
    assert.equal(scheduled.isToday, false);

    const partial = dayRingModel({ total: 4, done: 3, isToday: true, isMonthly: true });
    assert.equal(partial.status, 'partial');
    assert.equal(partial.ratio, 0.75);
    assert.equal(partial.pct, 75);
    assert.equal(partial.deg, 270);
    assert.equal(partial.isToday, true);
    assert.equal(partial.isMonthly, true);

    const complete = dayRingModel({ total: 4, done: 4, dateKey: '2026-11-26', todayKey: '2026-11-27' });
    assert.equal(complete.status, 'complete');
    assert.equal(complete.ratio, 1);
    assert.equal(complete.pct, 100);
    assert.equal(complete.deg, 360);
    assert.equal(complete.isPast, true);

    const missed = dayRingModel({ total: 4, done: 1, dateKey: '2026-11-25', todayKey: '2026-11-27' });
    assert.equal(missed.status, 'missed');
    assert.equal(missed.ratio, 0.25);
    assert.equal(missed.pct, 25);
    assert.equal(missed.deg, 90);
    assert.equal(missed.isPast, true);

    // Date-object input with store injection
    const store = createMemoryStore({
        wellness_first_use: '2026-11-01',
        customMeds: JSON.stringify([
            {
                id: 'm_a',
                name: 'دواء 1',
                dose: '1 قرص',
                type: 'pill',
                slots: [1, 2],
                order: 1,
                schedule: { type: 'daily' },
                startDate: '2026-11-01'
            },
            {
                id: 'm_monthly',
                name: 'حقنة شهرية',
                dose: '1 حقنة',
                type: 'injection',
                slots: [1],
                order: 1,
                schedule: { type: 'monthly', dayOfMonth: 27 },
                startDate: '2026-11-01'
            }
        ]),
        'meds_2026-11-27': JSON.stringify({ m_a: true, m_a_2: true })
    });
    const fromDate = dayRingModel({
        date: new Date(2026, 10, 27),
        todayKey: '2026-11-27',
        startDate: '2026-11-01',
        store
    });
    assert.equal(fromDate.total, 3);
    assert.equal(fromDate.done, 2);
    assert.equal(fromDate.status, 'partial');
    assert.equal(fromDate.deg, 240);
    assert.equal(fromDate.isToday, true);
    assert.equal(fromDate.isMonthly, true);
});

test('F5: formatCalendarDayAria produces localized count + status labels without relying on color alone', () => {
    const partial = dayRingModel({ total: 4, done: 3, isToday: true });
    const arAria = formatCalendarDayAria(27, 'نوفمبر', partial, 'ar');
    assert.ok(arAria.includes('27 نوفمبر: 3 من 4'));
    assert.ok(arAria.includes(t('legendPartial', {}, 'ar')));
    assert.ok(arAria.includes(t('calendarTodayNote', {}, 'ar')));

    const frAria = formatCalendarDayAria(27, 'Novembre', partial, 'fr');
    assert.ok(frAria.includes('27 Novembre : 3 sur 4'));

    const enAria = formatCalendarDayAria(27, 'November', partial, 'en');
    assert.ok(enAria.includes('27 November: 3 of 4'));

    const missed = dayRingModel({ total: 2, done: 0, isPast: true });
    assert.ok(formatCalendarDayAria(20, 'نوفمبر', missed, 'ar').includes(t('calendarDoseMissed', {}, 'ar')));

    const empty = dayRingModel({ total: 0, done: 0 });
    assert.equal(formatCalendarDayAria(5, 'نوفمبر', empty, 'ar'), '5 نوفمبر: بلا جرعات');
});

test('F5: renderCalendar renders <= 42 cells, zero inline SVGs, CSS conic rings, corner dose badges, today pulse, and honors week start', () => {
    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    const prevCalDate = uiState.calendarDate;

    const now = new Date();
    const y = now.getFullYear();
    const m = now.getMonth();
    const todayD = now.getDate();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const todayKey = getDateKey(now);
    const yesterday = new Date(y, m, Math.max(1, todayD - 1));
    const yesterdayKey = getDateKey(yesterday);
    const tomorrow = todayD < daysInMonth ? new Date(y, m, todayD + 1) : null;
    const tomorrowKey = tomorrow ? getDateKey(tomorrow) : null;

    const elems = new Map([
        ['calendar-grid', makeEl('calendar-grid', 'DIV')],
        ['calendar-month-year', makeEl('calendar-month-year', 'H2')],
        ['calendar-weekdays', makeEl('calendar-weekdays', 'DIV')]
    ]);

    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_week_start: '6',
        wellness_first_use: `${y}-01-01`,
        customMeds: JSON.stringify([
            {
                id: 'm1',
                name: 'ZANITRA',
                dose: '1 قرص',
                type: 'pill',
                slots: [1, 2],
                order: 1,
                schedule: { type: 'daily' },
                startDate: `${y}-01-01`
            },
            {
                id: 'm2',
                name: 'حقنة شهرية',
                dose: '1 حقنة',
                type: 'injection',
                slots: [1],
                order: 1,
                schedule: { type: 'monthly', dayOfMonth: todayD },
                startDate: `${y}-01-01`
            }
        ]),
        [`meds_${todayKey}`]: JSON.stringify({ m1: true }) // 1 of 3 done today -> partial conic-gradient
    });

    globalThis.localStorage = store;
    globalThis.document = {
        getElementById: (id) => elems.get(id) || null,
        createElement: (tag) => makeEl('', tag)
    };

    try {
        for (const ws of ['6', '0', '1']) {
            store.setItem('wellness_week_start', ws);
            uiState.calendarDate = new Date(y, m, 1);
            renderCalendar();

            const grid = elems.get('calendar-grid');
            assert.ok(grid.children.length <= 42, `Calendar grid must not exceed 42 cells (got ${grid.children.length})`);

            const dayButtons = grid.children.filter(c => c.tagName === 'BUTTON');
            assert.equal(dayButtons.length, new Date(y, m + 1, 0).getDate());

            const combinedHtml = dayButtons.map(c => c.innerHTML).join('\n');
            assert.equal(combinedHtml.toLowerCase().includes('<svg'), false, 'Calendar day cells must not render heavy inline SVG');

            const todayBtn = dayButtons.find(c => c.dataset.dateKey === todayKey);
            assert.ok(todayBtn);
            assert.ok(todayBtn.classList.contains('cal-day-today'));
            assert.equal(todayBtn.getAttribute('aria-current'), 'date');
            assert.equal(todayBtn.dataset.status, 'partial');
            assert.ok(todayBtn.innerHTML.includes('cal-day-ring--partial'));
            assert.ok(todayBtn.innerHTML.includes('--ring-deg:120deg'));
            assert.ok(todayBtn.innerHTML.includes('cal-day-badge'));
            assert.ok(todayBtn.innerHTML.includes('>3<'));
            assert.ok(todayBtn.innerHTML.includes('cal-day-monthly-dot'));
            assert.ok(todayBtn.getAttribute('aria-label').includes('1 من 3'));

            if (yesterdayKey !== todayKey) {
                const pastBtn = dayButtons.find(c => c.dataset.dateKey === yesterdayKey);
                assert.equal(pastBtn.dataset.status, 'missed');
                assert.ok(pastBtn.innerHTML.includes('cal-day-ring--missed'));
            }
            if (tomorrowKey && tomorrowKey !== todayKey) {
                const futureBtn = dayButtons.find(c => c.dataset.dateKey === tomorrowKey);
                assert.equal(futureBtn.dataset.status, 'scheduled');
                assert.ok(futureBtn.innerHTML.includes('cal-day-ring--scheduled'));
            }

            // Always verify a future month renders scheduled gray rings and <= 42 cells
            uiState.calendarDate = new Date(y, m + 1, 1);
            renderCalendar();
            assert.ok(grid.children.length <= 42);
            const nextMonthFirstBtn = grid.children.find(c => c.tagName === 'BUTTON');
            assert.equal(nextMonthFirstBtn.dataset.status, 'scheduled');
            assert.ok(nextMonthFirstBtn.innerHTML.includes('cal-day-ring--scheduled'));
        }
    } finally {
        uiState.calendarDate = prevCalDate;
        globalThis.document = prevDoc;
        globalThis.localStorage = prevStore;
    }
});

test('F5: tapping a day opens bottom sheet with day doses and Open Day button navigates to daily view', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCurDate = uiState.currentDate;
    const prevSelectedKey = uiState.calendarSelectedDateKey;

    const modalEl = makeEl('calendar-day-modal', 'DIV', 'hidden');
    const titleEl = makeEl('calendar-day-title', 'H3');
    const subEl = makeEl('calendar-day-subtitle', 'P');
    const bodyEl = makeEl('calendar-day-body', 'DIV');
    const openBtn = makeEl('calendar-day-open-btn', 'BUTTON');
    const mainAppEl = makeEl('main-app', 'MAIN');

    const elems = new Map([
        ['calendar-day-modal', modalEl],
        ['calendar-day-title', titleEl],
        ['calendar-day-subtitle', subEl],
        ['calendar-day-body', bodyEl],
        ['calendar-day-open-btn', openBtn],
        ['main-app', mainAppEl]
    ]);

    const todayKey = getDateKey(new Date());
    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_first_use: '2025-01-01',
        customMeds: JSON.stringify([
            {
                id: 'med_s1',
                name: 'PANADOL',
                dose: '1 قرص',
                type: 'pill',
                slots: [1, 3],
                order: 1,
                timeStr: 'صباحاً',
                schedule: { type: 'daily' },
                startDate: '2025-01-01'
            }
        ]),
        [`meds_${todayKey}`]: JSON.stringify({ med_s1: true }),
        wellness_dose_logs: JSON.stringify({
            [todayKey]: { med_s1: { status: 'taken', takenAt: '08:15' } }
        })
    });

    let switchedTo = null;
    registerShellHandlers({
        switchView: (v) => { switchedTo = v; }
    });

    globalThis.localStorage = store;
    globalThis.requestAnimationFrame = (cb) => cb();
    globalThis.window = { scrollY: 0, scrollTo: () => {} };
    globalThis.document = {
        body: { style: {}, classList: makeEl('body').classList },
        documentElement: { lang: 'ar', dir: 'rtl', classList: makeEl('html').classList },
        activeElement: null,
        getElementById: (id) => elems.get(id) || null
    };

    try {
        openCalendarDaySheet(todayKey);
        assert.equal(modalEl.classList.contains('hidden'), false);
        assert.equal(openBtn.dataset.dateKey, todayKey);
        assert.ok(subEl.innerText.includes('1 من 2 جرعات'));
        assert.ok(bodyEl.innerHTML.includes('PANADOL'));
        assert.ok(bodyEl.innerHTML.includes(t('calendarDoseTaken', {}, 'ar')));
        assert.ok(bodyEl.innerHTML.includes('08:15'));
        assert.ok(bodyEl.innerHTML.includes(t('calendarDoseScheduled', {}, 'ar')));

        // Empty past day before startDate
        openCalendarDaySheet('2024-05-10');
        assert.ok(bodyEl.innerHTML.includes(t('calendarDayEmpty', {}, 'ar')));

        // Open day button navigates to daily view for selected day
        openCalendarDayInDaily('2026-11-27');
        assert.equal(modalEl.classList.contains('hidden'), true);
        assert.equal(getDateKey(uiState.currentDate), '2026-11-27');
        assert.equal(switchedTo, 'daily');

        closeCalendarDaySheet();
        assert.equal(modalEl.classList.contains('hidden'), true);
    } finally {
        uiState.currentDate = prevCurDate;
        uiState.calendarSelectedDateKey = prevSelectedKey;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.requestAnimationFrame = prevRaf;
    }
});

test('F5: HTML, CSS, and i18n contracts satisfy conic-gradient, calm disable, legend chips, bottom sheet, and 3 languages', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    assert.ok(html.includes('id="calendar-legend"'));
    assert.ok(html.includes('id="calendar-day-modal"'));
    assert.ok(html.includes('id="calendar-day-open-btn"'));
    assert.ok(html.includes('data-action="open-calendar-day"'));
    assert.ok(html.includes('data-action="close-calendar-day"'));
    assert.ok(html.includes('id="calendar-day-close-icon"'));
    assert.equal(html.includes('✕'), false);

    assert.ok(css.includes('.cal-day-ring--partial'));
    assert.ok(css.includes('conic-gradient('));
    assert.ok(css.includes('@keyframes calTodayPulse'));
    assert.ok(css.includes('html.calm') && css.includes('.cal-day-today .cal-day-ring'));

    const keys = [
        'legendPartial', 'legendEmpty', 'legendTodayRing',
        'calendarDayAria', 'calendarDayAriaEmpty', 'calendarDayOpenBtn',
        'calendarDayEmpty', 'calendarDaySummary', 'calendarDoseTaken',
        'calendarDoseMissed', 'calendarDoseSkipped', 'calendarDoseScheduled',
        'calendarMonthlyBadge', 'calendarTodayNote'
    ];
    for (const lang of SUPPORTED_LANGS) {
        const dict = getDict(lang);
        for (const k of keys) {
            assert.equal(typeof dict[k], 'string', `Missing i18n key "${k}" in "${lang}"`);
            assert.ok(dict[k].trim().length > 0);
        }
    }
});
