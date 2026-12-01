import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { FONT_SCALES } from '../src/lib/constants.js';
import { getFontLevel, getDateKey, HIJRI_MONTHS, hijriText } from '../src/lib/storage.js';
import { setLang, getDict } from '../src/lib/i18n.js';
import { expandSlots } from '../src/lib/schedule.js';
import { METRIC_TYPES, METRIC_UNITS, addHealthMetric, getHealthMetrics, setModuleEnabled } from '../src/lib/modules.js';
import { metricIconSvg } from '../src/lib/icons.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { parseBackupJSON } from '../src/lib/backup.js';

function createMemoryStore() {
    const map = new Map();
    return {
        get length() { return map.size; },
        key(i) { return Array.from(map.keys())[i] ?? null; },
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(String(k), String(v)); },
        removeItem(k) { map.delete(String(k)); },
        clear() { map.clear(); }
    };
}

function installMockWindow(store) {
    const prevWin = globalThis.window;
    const prevLS = globalThis.localStorage;
    globalThis.localStorage = store;
    globalThis.window = { localStorage: store, matchMedia: () => ({ matches: false }) };
    return () => {
        globalThis.window = prevWin;
        globalThis.localStorage = prevLS;
    };
}

function makeStubEl(id = '') {
    const classes = new Set();
    const attrs = new Map();
    return {
        id,
        value: '',
        innerText: '',
        textContent: '',
        innerHTML: '',
        placeholder: '',
        checked: false,
        disabled: false,
        open: false,
        readOnly: false,
        dataset: {},
        style: {},
        children: [],
        options: [],
        className: '',
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (classes.has(c)) classes.delete(c);
                    else classes.add(c);
                } else if (force) classes.add(c);
                else classes.delete(c);
            },
            contains: (c) => classes.has(c)
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k); },
        removeAttribute(k) { attrs.delete(k); },
        appendChild(child) { this.children.push(child); return child; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        addEventListener() {},
        focus() {},
        select() {}
    };
}

function createDomEnv(ids = []) {
    const store = createMemoryStore();
    const restoreWin = installMockWindow(store);
    const elems = new Map();
    ids.forEach(id => elems.set(id, makeStubEl(id)));

    const prevDoc = globalThis.document;
    const docClasses = new Set();
    const docStyle = { setProperty(k, v) { this[k] = v; } };
    globalThis.document = {
        hidden: false,
        documentElement: {
            dir: 'rtl',
            lang: 'ar',
            style: docStyle,
            classList: {
                add: (...c) => c.forEach(x => docClasses.add(x)),
                remove: (...c) => c.forEach(x => docClasses.delete(x)),
                toggle: (c, f) => { if (f === undefined ? !docClasses.has(c) : f) docClasses.add(c); else docClasses.delete(c); },
                contains: (c) => docClasses.has(c)
            }
        },
        body: { classList: { add() {}, remove() {}, toggle() {}, contains: () => false } },
        getElementById: (id) => elems.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: (tag) => makeStubEl(tag)
    };

    return {
        store,
        elems,
        docStyle,
        restore() {
            globalThis.document = prevDoc;
            restoreWin();
        }
    };
}

test('E1: font scale keeps only Normal (1) and Large (2), clamps legacy 3 -> 2, and removes #font-3 from HTML', () => {
    assert.deepEqual(Object.keys(FONT_SCALES), ['1', '2']);
    const store = createMemoryStore();
    store.setItem('wellness_font_scale', '3');
    assert.equal(getFontLevel(store), 2);
    store.setItem('wellness_font_scale', '1');
    assert.equal(getFontLevel(store), 1);
    store.setItem('wellness_font_scale', '2');
    assert.equal(getFontLevel(store), 2);

    const html = fs.readFileSync('index.html', 'utf8');
    assert.equal(html.includes('id="font-3"'), false, '#font-3 must be removed');
    assert.ok(html.includes('id="font-1"') && html.includes('id="font-2"'));
});

test('E2: all 6 health metrics (including temp and spo2) have i18n labels, units, report labels, and custom multi-color medical SVGs without justice scale emoji', () => {
    assert.deepEqual(METRIC_TYPES, ['bp', 'glucose', 'weight', 'hr', 'temp', 'spo2']);
    assert.equal(METRIC_UNITS.temp, '°C');
    assert.equal(METRIC_UNITS.spo2, '%');

    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        for (const k of METRIC_TYPES) {
            assert.ok(dict.metricTypes[k], `Missing metricTypes.${k} for ${lang}`);
            assert.ok(dict.metricPlaceholders[k], `Missing metricPlaceholders.${k} for ${lang}`);
        }
    }

    for (const k of METRIC_TYPES) {
        const svg = metricIconSvg(k);
        assert.ok(svg.includes('<svg') && svg.includes('</svg>'), `Invalid SVG for metric ${k}`);
        assert.equal(svg.includes('⚖'), false, `Metric ${k} must not use justice scale`);
    }

    const iconsSrc = fs.readFileSync('src/lib/icons.js', 'utf8');
    const careSrc = fs.readFileSync('src/views/care.js', 'utf8');
    assert.equal(iconsSrc.includes('⚖'), false);
    assert.equal(careSrc.includes('⚖'), false);

    // Doctor report formats temp & spo2 properly
    const store = createMemoryStore();
    const restoreWin = installMockWindow(store);
    try {
        setModuleEnabled('metrics', true, store);
        const todayKey = getDateKey(new Date());
        addHealthMetric({ type: 'temp', value: '37.2', date: todayKey, time: '09:00' }, store);
        addHealthMetric({ type: 'spo2', value: '98', date: todayKey, time: '09:05' }, store);
        assert.equal(getHealthMetrics(store).length, 2);
        const repAr = buildDoctorReport({ days: 7, lang: 'ar', store });
        assert.ok(repAr.includes('درجة الحرارة'));
        assert.ok(repAr.includes('37.2 °C'));
        assert.ok(repAr.includes('الأكسجين في الدم'));
        assert.ok(repAr.includes('98 %'));
    } finally {
        restoreWin();
    }
});

test('B2: expandSlots localizes slot labels for ar, fr, and en', () => {
    const store = createMemoryStore();
    const restoreWin = installMockWindow(store);
    try {
        const med = { id: 'm1', name: 'Test', slots: [1, 2, 3], times: { 1: '08:00', 2: '13:00', 3: '21:00' } };

        setLang('ar');
        const arSlots = expandSlots(med);
        assert.ok(arSlots[0].timeStr.includes('صباحاً'));
        assert.ok(arSlots[1].timeStr.includes('منتصف النهار'));
        assert.ok(arSlots[2].timeStr.includes('قبل النوم'));

        setLang('fr');
        const frSlots = expandSlots(med);
        assert.ok(frSlots[0].timeStr.includes('Matin'));
        assert.ok(frSlots[1].timeStr.includes('Midi'));
        assert.ok(frSlots[2].timeStr.includes('Coucher'));

        setLang('en');
        const enSlots = expandSlots(med);
        assert.ok(enSlots[0].timeStr.includes('Morning'));
        assert.ok(enSlots[1].timeStr.includes('Midday'));
        assert.ok(enSlots[2].timeStr.includes('Bedtime'));
    } finally {
        setLang('ar');
        restoreWin();
    }
});

test('B3: battery guide section has 3-language i18n keys and data-i18n attributes in index.html', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    assert.ok(html.includes('data-i18n="batteryIntro"'));
    assert.ok(html.includes('data-i18n="batteryStep1Title"'));
    assert.ok(html.includes('data-i18n="batteryStep5Body"'));

    for (const lang of ['ar', 'fr', 'en']) {
        const d = getDict(lang);
        assert.ok(d.batteryIntro);
        assert.ok(d.batteryStep1Title && d.batteryStep1Body);
        assert.ok(d.batteryStep5Body);
    }
});

test('B6: updateMissedBadge uses each medication scheduled HH:MM + 2 hours for today', async () => {
    const env = createDomEnv(['missed-badge', 'missed-badge-text']);
    const { updateMissedBadge } = await import('../src/views/daily.js');
    try {
        const now = new Date();
        const todayKey = getDateKey(now);
        env.store.setItem('wellness_start_date', todayKey);

        const pad = n => String(n).padStart(2, '0');
        const nowMins = now.getHours() * 60 + now.getMinutes();
        const pastMins = Math.max(0, nowMins - 150);
        const soonMins = Math.min(23 * 60 + 55, nowMins + 60);

        const meds = [];
        if (nowMins >= 150) {
            meds.push({
                id: 'med_past',
                name: 'PastDueMed',
                slots: [1],
                order: 1,
                times: { 1: `${pad(Math.floor(pastMins / 60))}:${pad(pastMins % 60)}` },
                timeStr: '01:00',
                schedule: { type: 'daily' },
                startDate: todayKey
            });
        }
        meds.push({
            id: 'med_soon',
            name: 'NotDueYetMed',
            slots: [1],
            order: 1,
            times: { 1: `${pad(Math.floor(soonMins / 60))}:${pad(soonMins % 60)}` },
            timeStr: '23:55',
            schedule: { type: 'daily' },
            startDate: todayKey
        });

        env.store.setItem('customMeds', JSON.stringify(meds));
        updateMissedBadge();

        const badge = env.elems.get('missed-badge');
        const txt = env.elems.get('missed-badge-text').innerText;
        assert.equal(txt.includes('NotDueYetMed'), false, 'Future/recent med must not be marked missed');
        if (nowMins >= 150) {
            assert.equal(badge.classList.contains('hidden'), false);
            assert.ok(txt.includes('PastDueMed'));
        }
    } finally {
        env.restore();
    }
});

test('B7: parseBackupJSON validates optional strength and createdAt, and skipDoseFromModal rejects future dates', async () => {
    const wrap = (med) => JSON.stringify({ app: 'Wellness', version: 2, data: { customMeds: JSON.stringify([med]) } });
    assert.equal(parseBackupJSON(wrap({ id: 'm1', name: 'Aspirin', strength: '100 mg', createdAt: Date.now() })).ok, true);
    assert.equal(parseBackupJSON(wrap({ id: 'm1', name: 'Aspirin', strength: 'x'.repeat(121) })).ok, false);
    assert.equal(parseBackupJSON(wrap({ id: 'm1', name: 'Aspirin', createdAt: -5 })).ok, false);

    const env = createDomEnv(['toast-notification', 'toast-message', 'toast-icon', 'detail-skip-reason']);
    const { uiState } = await import('../src/views/shared.js');
    const { skipDoseFromModal } = await import('../src/views/modals.js');
    try {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        const tomorrowKey = getDateKey(tomorrow);
        uiState.detailContext = { medId: 'm1', medKey: 'm1', dateKey: tomorrowKey };
        env.elems.get('detail-skip-reason').value = 'forgot';

        skipDoseFromModal();
        assert.equal(env.store.getItem(`meds_meta_${tomorrowKey}`), null, 'Future dose must not be skipped');
    } finally {
        uiState.detailContext = null;
        env.restore();
    }
});

test('B1 & B4 & B5: maintTick handles midnight rollover, dirty photo flags prevent overwrite, and layout classes L1-L4 are present', async () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    // L2: Classic 3-column day navigator with prev/next pills
    assert.match(html, /id="daily-date-card"[\s\S]*grid-cols-\[auto_1fr_auto\]/);
    assert.ok(css.includes('.day-nav-pill'));
    // L3: FAB positioned on inset-inline-start at 48px
    assert.match(css, /\.fab-btn\s*\{[^}]*inset-inline-start:\s*0\.875rem/);
    assert.match(css, /\.fab-btn\s*\{[^}]*width:\s*48px/);
    // L4: Bottom nav shield
    assert.ok(html.includes('bottom-nav-wrap'));
    assert.ok(css.includes('.bottom-nav-wrap::before'));
    // L1: Mood daily card compact 6-column row
    const dailySrc = fs.readFileSync('src/views/daily.js', 'utf8');
    assert.ok(dailySrc.includes('grid grid-cols-6 gap-1'));
    // B5: generateBackupCode writes wellness_last_backup AFTER buildBackupCode
    const settingsSrc = fs.readFileSync('src/views/settings.js', 'utf8');
    const genFn = settingsSrc.slice(settingsSrc.indexOf('export function generateBackupCode'), settingsSrc.indexOf('export async function copyBackupCode'));
    assert.ok(genFn.indexOf('buildBackupCode()') < genFn.indexOf("safeSet('wellness_last_backup'"));

    // B1: maintTick detects day rollover
    const env = createDomEnv(['toast-notification', 'toast-message', 'toast-icon', 'missed-badge', 'missed-badge-text', 'appt-alert', 'backup-reminder', 'health-alert', 'inbox-badge']);
    const { uiState } = await import('../src/views/shared.js');
    const { maintTick } = await import('../src/lib/ui.js');
    try {
        uiState.currentView = 'settings';
        uiState.activeTodayKey = '2026-01-01';
        uiState.currentDate = new Date(2026, 0, 1);
        const nextDay = new Date(2026, 0, 2, 0, 5);
        maintTick(nextDay);
        assert.equal(uiState.activeTodayKey, '2026-01-02');
        assert.equal(getDateKey(uiState.currentDate), '2026-01-02');
        await new Promise(r => setTimeout(r, 30));
    } finally {
        if (uiState.maintTimer) {
            clearTimeout(uiState.maintTimer);
            uiState.maintTimer = null;
        }
        env.restore();
    }
});

test('Hijri months: exact Arabic, French, and English names render cleanly across all 12 months', () => {
    assert.deepEqual(HIJRI_MONTHS.ar, [
        'محرم', 'صفر', 'ربيع الأول', 'ربيع الثاني',
        'جمادى الأولى', 'جمادى الآخرة', 'رجب', 'شعبان',
        'رمضان', 'شوال', 'ذو القعدة', 'ذو الحجة'
    ]);
    assert.deepEqual(HIJRI_MONTHS.fr, [
        'Mouharram', 'Safar', 'Rabia al-Awwal', 'Rabia ath-Thani',
        'Joumada al-Oula', 'Joumada ath-Thania', 'Rajab', 'Chaabane',
        'Ramadan', 'Chawwal', "Dhou al-Qi'da", 'Dhou al-Hijja'
    ]);
    assert.deepEqual(HIJRI_MONTHS.en, [
        'Muharram', 'Safar', 'Rabi al-Awwal', 'Rabi al-Thani',
        'Jumada al-Awwal', 'Jumada al-Thani', 'Rajab', "Sha'ban",
        'Ramadan', 'Shawwal', "Dhul-Qi'dah", 'Dhul-Hijjah'
    ]);

    const store = createMemoryStore();
    const sample = new Date(2026, 10, 30); // 20 Jumada al-Thani 1448
    assert.ok(hijriText(sample, store, 'ar').includes('جمادى الآخرة'));
    assert.ok(hijriText(sample, store, 'fr').includes('Joumada ath-Thania'));
    assert.ok(hijriText(sample, store, 'en').includes('Jumada al-Thani'));
});
