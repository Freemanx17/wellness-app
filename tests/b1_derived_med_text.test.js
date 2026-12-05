import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getDict, SUPPORTED_LANGS } from '../src/lib/i18n.js';
import {
    describeMedSchedule,
    formatMedTimeStr,
    getMedSub,
    getMedWarning
} from '../src/lib/schedule.js';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    decodeBackupCode,
    parseBackupJSON,
    validateBackup
} from '../src/lib/backup.js';
import { CURRENT_SCHEMA_VERSION, getSchemaVersion, runMigrations } from '../src/lib/migrations.js';
import { getDateKey } from '../src/lib/storage.js';
import { createMemoryStore } from './helpers.js';

const HAS_ARABIC_RE = /[\u0600-\u06FF]/;

function setupFullAppDom(initialStore = {}) {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    const prevGlobals = {
        localStorage: globalThis.localStorage,
        document: globalThis.document,
        window: globalThis.window,
        matchMedia: globalThis.matchMedia,
        setInterval: globalThis.setInterval,
        setTimeout: globalThis.setTimeout
    };

    const timers = [];
    const origSetInterval = globalThis.setInterval;
    const origSetTimeout = globalThis.setTimeout;
    globalThis.setInterval = (...args) => {
        const id = origSetInterval(...args);
        timers.push(['i', id]);
        return id;
    };
    globalThis.setTimeout = (fn, ms, ...args) => {
        if (ms > 1000) return 0;
        const id = origSetTimeout(fn, ms, ...args);
        timers.push(['t', id]);
        return id;
    };

    const store = createMemoryStore(initialStore);
    globalThis.localStorage = store;

    function makeClassList(initial = '') {
        const set = new Set(initial.split(/\s+/).filter(Boolean));
        return {
            add: (...c) => c.forEach((x) => x && set.add(x)),
            remove: (...c) => c.forEach((x) => set.delete(x)),
            toggle: (x, force) => (force === undefined
                ? (set.has(x) ? (set.delete(x), false) : (set.add(x), true))
                : (force ? (set.add(x), true) : (set.delete(x), false))),
            contains: (x) => set.has(x),
            toString: () => [...set].join(' ')
        };
    }

    function makeEl(id = '', tag = 'DIV', initialClasses = '') {
        let classStr = initialClasses;
        const attrs = new Map();
        const listeners = new Map();
        const children = [];
        let htmlVal = '';
        return {
            id,
            tagName: tag.toUpperCase(),
            get innerHTML() { return htmlVal; },
            set innerHTML(v) {
                htmlVal = String(v);
                if (htmlVal === '') children.length = 0;
            },
            innerText: '',
            textContent: '',
            value: '',
            checked: false,
            disabled: false,
            open: false,
            placeholder: '',
            options: [{ value: '', textContent: '' }],
            dataset: {},
            children,
            style: { setProperty() {}, right: '', insetInlineStart: '', opacity: '1', width: '', transform: '' },
            classList: makeClassList(initialClasses),
            get className() { return classStr; },
            set className(v) { classStr = String(v); },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
            removeAttribute(k) { attrs.delete(k); },
            hasAttribute(k) { return attrs.has(k); },
            addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
            dispatchEvent(ev) { (listeners.get(ev.type) || []).forEach((fn) => fn(ev)); },
            querySelector() { return makeEl('', 'DIV'); },
            querySelectorAll() { return []; },
            closest() { return null; },
            matches() { return false; },
            appendChild(c) { children.push(c); return c; },
            focus() {},
            select() {},
            click() {},
            get offsetWidth() { return 100; }
        };
    }

    const byId = new Map();
    for (const m of html.matchAll(/<([a-zA-Z0-9]+)[^>]*\bid="([^"]+)"([^>]*)>/g)) {
        const [, tag, id] = m;
        const cls = (m[0].match(/\bclass="([^"]*)"/) || [])[1] || '';
        byId.set(id, makeEl(id, tag, cls));
    }

    const winListeners = new Map();
    globalThis.document = {
        documentElement: makeEl('html', 'HTML'),
        body: makeEl('body', 'BODY'),
        hidden: false,
        getElementById: (id) => byId.get(id) || null,
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: (tag) => makeEl('', tag),
        addEventListener() {}
    };
    globalThis.window = {
        addEventListener: (ev, fn) => { if (!winListeners.has(ev)) winListeners.set(ev, []); winListeners.get(ev).push(fn); },
        scrollTo() {},
        Capacitor: undefined,
        localStorage: store
    };
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

    return {
        store,
        byId,
        async boot() {
            await import('../src/main.js');
            for (const fn of (winListeners.get('DOMContentLoaded') || [])) {
                await fn();
            }
        },
        async cleanup() {
            for (const [kind, id] of timers) {
                if (kind === 'i') clearInterval(id);
                else clearTimeout(id);
            }
            await new Promise((r) => origSetTimeout(r, 20));
            globalThis.localStorage = prevGlobals.localStorage;
            globalThis.document = prevGlobals.document;
            globalThis.window = prevGlobals.window;
            globalThis.matchMedia = prevGlobals.matchMedia;
            globalThis.setInterval = prevGlobals.setInterval;
            globalThis.setTimeout = prevGlobals.setTimeout;
        }
    };
}

test('B1: 3-language i18n parity for all schedule description keys', () => {
    const keys = [
        'schedDaily', 'schedWeekdays', 'schedMonthly', 'schedMonthlyShortNote',
        'schedInterval', 'schedIntervalTwo', 'schedIntervalMany',
        'schedDurWithRange', 'schedDurOnly', 'schedOngoingFrom', 'schedListSep'
    ];
    for (const lang of SUPPORTED_LANGS) {
        const dict = getDict(lang);
        for (const k of keys) {
            assert.equal(typeof dict[k], 'string', `${lang}.${k} must be a string`);
            assert.ok(dict[k].length > 0, `${lang}.${k} must not be empty`);
            if (lang !== 'ar') {
                assert.equal(HAS_ARABIC_RE.test(dict[k]), false, `${lang}.${k} must not contain Arabic`);
            }
        }
    }
});

test('B1: describeMedSchedule renders all schedule types and durations across ar, fr, en', () => {
    const dailyWithRange = {
        id: 'm_daily',
        schedule: { type: 'daily' },
        startDate: '2026-11-10',
        durationDays: 5,
        desc: 'نص عربي قديم'
    };
    const weekdaysOnlyDur = {
        id: 'm_weekdays',
        schedule: { type: 'weekdays' },
        days: [1, 4],
        durationDays: 14
    };
    const monthly31Ongoing = {
        id: 'm_monthly',
        schedule: { type: 'monthly', dayOfMonth: 31 },
        startDate: '2026-11-01'
    };
    const intervalTwo = {
        id: 'm_iv2',
        schedule: { type: 'interval', every: 2 },
        startDate: '2026-11-01'
    };
    const intervalThree = {
        id: 'm_iv3',
        schedule: { type: 'interval', every: 3 }
    };
    const intervalTwelve = {
        id: 'm_iv12',
        schedule: { type: 'interval', every: 12 }
    };
    const legacyOnly = {
        id: 'm_legacy',
        desc: 'Legacy custom note'
    };

    for (const lang of ['ar', 'fr', 'en']) {
        const d1 = describeMedSchedule(dailyWithRange, lang, { weekStart: 0 });
        const d2 = describeMedSchedule(weekdaysOnlyDur, lang, { weekStart: 0 });
        const d3 = describeMedSchedule(monthly31Ongoing, lang, { weekStart: 0 });
        const d4 = describeMedSchedule(intervalTwo, lang, { weekStart: 0 });
        const d5 = describeMedSchedule(intervalThree, lang, { weekStart: 0 });
        const d6 = describeMedSchedule(intervalTwelve, lang, { weekStart: 0 });

        assert.ok(d1.includes('10/11/2026') && d1.includes('14/11/2026'));
        assert.ok(d2.includes(getDict(lang).dayNames[1]) && d2.includes(getDict(lang).dayNames[4]));
        assert.ok(d3.includes('31') && d3.includes(getDict(lang).schedMonthlyShortNote.trim()));
        assert.ok(d4.length > 0 && d5.includes('3') && d6.includes('12'));

        if (lang !== 'ar') {
            for (const out of [d1, d2, d3, d4, d5, d6]) {
                assert.equal(HAS_ARABIC_RE.test(out), false, `Unexpected Arabic in ${lang}: ${out}`);
            }
        }
    }

    assert.equal(describeMedSchedule(dailyWithRange, 'en').includes('نص عربي قديم'), false);
    assert.equal(describeMedSchedule(legacyOnly, 'en'), 'Legacy custom note');
});

test('B1: formatMedTimeStr, getMedSub, and getMedWarning derive localized strings and respect legacy fallbacks', () => {
    const structuredWithStaleAr = {
        slots: [1, 3],
        order: 1,
        confirm: true,
        sub: getDict('ar').customMedSub,
        timeStr: 'صباحاً + قبل النوم',
        warning: '⚠️ جرعة حساسة — أعد التأكيد قبل التسجيل'
    };

    assert.equal(formatMedTimeStr(structuredWithStaleAr, 'en'), 'Morning + Bedtime');
    assert.equal(formatMedTimeStr(structuredWithStaleAr, 'fr'), 'Matin + Coucher');
    assert.equal(getMedSub(structuredWithStaleAr, 'en'), getDict('en').customMedSub);
    assert.equal(getMedSub(structuredWithStaleAr, 'fr'), getDict('fr').customMedSub);
    assert.equal(getMedWarning(structuredWithStaleAr, 'en'), getDict('en').sensitiveWarning);
    assert.equal(getMedWarning(structuredWithStaleAr, 'fr'), getDict('fr').sensitiveWarning);

    const nonSensitive = { slots: [2], confirm: false, warning: '⚠️ جرعة حساسة — أعد التأكيد قبل التسجيل' };
    assert.equal(getMedWarning(nonSensitive, 'en'), '');

    const legacyGenericWarnNoBool = { warning: getDict('ar').sensitiveWarning, sub: 'Personal note', timeStr: '09:00 custom' };
    assert.equal(getMedWarning(legacyGenericWarnNoBool, 'en'), getDict('en').sensitiveWarning);
    assert.equal(getMedSub(legacyGenericWarnNoBool, 'en'), 'Personal note');
    assert.equal(formatMedTimeStr(legacyGenericWarnNoBool, 'en'), '09:00 custom');

    const legacyCustomWarn = { warning: 'Take with food only' };
    assert.equal(getMedWarning(legacyCustomWarn, 'fr'), 'Take with food only');
});

test('B1 integration: saving med in Arabic omits stored translated fields and renders cleanly in English/French', async () => {
    const todayKey = getDateKey(new Date());
    const env = setupFullAppDom({
        wellness_lang: 'ar',
        wellness_first_use: todayKey,
        wellness_setup_done: '1'
    });

    try {
        await env.boot();
        const modals = await import('../src/views/modals.js');
        const medsView = await import('../src/views/meds.js');
        const calendarView = await import('../src/views/calendar.js');
        const dailyView = await import('../src/views/daily.js');
        const settingsView = await import('../src/views/settings.js');
        const { uiState } = await import('../src/views/shared.js');

        // 1. Add daily sensitive medication while active language is Arabic
        modals.openAddModal();
        env.byId.get('custom-name').value = 'Metformin';
        env.byId.get('custom-strength').value = '500mg';
        env.byId.get('custom-dose').value = '1 tab';
        env.byId.get('custom-type').value = 'pill';
        env.byId.get('custom-meal').value = 'after';
        env.byId.get('custom-duration').value = 'custom';
        env.byId.get('custom-duration-days').value = '10';
        env.byId.get('custom-start').value = todayKey;
        env.byId.get('custom-confirm').checked = true;
        modals.setAddMode('daily');
        modals.saveCustomMed();

        // 2. Add interval medication while active language is Arabic
        modals.openAddModal();
        env.byId.get('custom-name').value = 'Vitamin B12';
        env.byId.get('custom-dose').value = '1 amp';
        env.byId.get('custom-type').value = 'injection';
        env.byId.get('custom-meal').value = 'any';
        env.byId.get('custom-duration').value = '0';
        env.byId.get('custom-start').value = todayKey;
        env.byId.get('custom-every').value = '3';
        env.byId.get('custom-confirm').checked = false;
        modals.setAddMode('interval');
        modals.saveCustomMed();

        const storedMeds = JSON.parse(env.store.getItem('customMeds'));
        assert.equal(storedMeds.length, 2);
        for (const m of storedMeds) {
            assert.equal(m.desc, undefined, 'desc must not be saved');
            assert.equal(m.sub, undefined, 'sub must not be saved');
            assert.equal(m.warning, undefined, 'warning must not be saved');
            assert.equal(m.timeStr, undefined, 'timeStr must not be saved');
        }
        assert.equal(storedMeds[0].confirm, true);
        assert.equal(storedMeds[0].schedule.type, 'daily');
        assert.equal(storedMeds[1].schedule.type, 'interval');
        assert.equal(storedMeds[1].schedule.every, 3);

        // 3. Switch language to English and verify all views render without Arabic characters
        settingsView.setAppLang('en');

        uiState.medsFilter = 'all';
        uiState.medsSearchQuery = '';
        medsView.renderMedsList();
        const medsListHtml = env.byId.get('meds-list').innerHTML;
        assert.ok(medsListHtml.includes('Metformin'));
        assert.ok(medsListHtml.includes('Daily'));
        assert.ok(medsListHtml.includes('Every 3 days'));
        assert.equal(HAS_ARABIC_RE.test(medsListHtml), false, 'English meds-list must have zero Arabic');

        // 4. Search using derived English schedule summary
        uiState.medsSearchQuery = 'every 3 days';
        medsView.renderMedsList();
        const searchHtml = env.byId.get('meds-list').innerHTML;
        assert.ok(searchHtml.includes('Vitamin B12'));
        assert.equal(searchHtml.includes('Metformin'), false);
        uiState.medsSearchQuery = '';

        // 5. Open detail modal for sensitive daily med in English
        modals.openDetailModal(storedMeds[0].id, storedMeds[0].id);
        assert.equal(HAS_ARABIC_RE.test(env.byId.get('modal-sub').innerText), false);
        assert.equal(HAS_ARABIC_RE.test(env.byId.get('modal-time').innerText), false);
        assert.equal(HAS_ARABIC_RE.test(env.byId.get('modal-instructions').innerText), false);
        assert.equal(HAS_ARABIC_RE.test(env.byId.get('modal-warning').innerText), false);
        assert.ok(env.byId.get('modal-instructions').innerText.includes('Daily'));
        assert.equal(env.byId.get('modal-warning').innerText, getDict('en').sensitiveWarning);

        // 6. Daily view renders warning & slots in English without Arabic
        dailyView.renderDailyView();
        const dailyNotesHtml = env.byId.get('medications-container').children.map(c => c.innerHTML).join('\n');
        assert.ok(dailyNotesHtml.includes(getDict('en').sensitiveWarning));
        assert.equal(HAS_ARABIC_RE.test(dailyNotesHtml), false, 'English daily cards must have zero Arabic');

        // 7. Weekly calendar accordion renders interval summary note in English without Arabic
        calendarView.renderWeeklyAccordion();
        const weeklyHtml = env.byId.get('weekly-accordion').children.map(c => c.innerHTML).join('\n');
        assert.ok(weeklyHtml.includes('Every 3 days'));
        assert.equal(HAS_ARABIC_RE.test(weeklyHtml), false, 'English weekly accordion must have zero Arabic');

        // 8. Switch to French and verify dynamic re-translation
        settingsView.setAppLang('fr');
        modals.openDetailModal(storedMeds[0].id, storedMeds[0].id);
        assert.ok(env.byId.get('modal-instructions').innerText.includes('Quotidien'));
        assert.equal(env.byId.get('modal-warning').innerText, getDict('fr').sensitiveWarning);
        assert.equal(HAS_ARABIC_RE.test(env.byId.get('modal-instructions').innerText), false);
    } finally {
        await env.cleanup();
    }
});

test('B1 compatibility: pre-B1 Arabic stored meds migrate to v6 keeping legacy fields, pass backup roundtrip, and render in English', () => {
    const preB1Med = {
        id: 'custom_old_ar',
        name: 'Glucophage',
        dose: '1 tab',
        type: 'pill',
        slots: [1, 3],
        order: 1,
        days: [0, 1, 2, 3, 4, 5, 6],
        schedule: { type: 'daily' },
        startDate: '2026-11-01',
        durationDays: 10,
        meal: 'after',
        sub: getDict('ar').customMedSub,
        timeStr: 'صباحاً + قبل النوم',
        warning: getDict('ar').sensitiveWarning,
        desc: 'يؤخذ يومياً، لمدة 10 أيام (من 01/11/2026 إلى 10/11/2026).'
    };

    const legacyStore = createMemoryStore({
        wellness_lang: 'en',
        wellness_first_use: '2026-11-01',
        customMeds: JSON.stringify([preB1Med])
    });

    const migRes = runMigrations(legacyStore);
    assert.equal(migRes.toVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(getSchemaVersion(legacyStore), CURRENT_SCHEMA_VERSION);

    const migratedMeds = JSON.parse(legacyStore.getItem('customMeds'));
    assert.equal(migratedMeds[0].confirm, true, 'v6 migration infers confirm=true from legacy warning');
    assert.equal(migratedMeds[0].desc, preB1Med.desc, 'legacy desc field is preserved');
    assert.equal(migratedMeds[0].sub, preB1Med.sub, 'legacy sub field is preserved');
    assert.equal(migratedMeds[0].warning, preB1Med.warning, 'legacy warning field is preserved');
    assert.equal(migratedMeds[0].timeStr, preB1Med.timeStr, 'legacy timeStr field is preserved');

    // Display helpers derive English from structured fields instead of stale Arabic strings
    assert.equal(HAS_ARABIC_RE.test(describeMedSchedule(migratedMeds[0], 'en')), false);
    assert.equal(formatMedTimeStr(migratedMeds[0], 'en'), 'Morning + Bedtime');
    assert.equal(getMedSub(migratedMeds[0], 'en'), getDict('en').customMedSub);
    assert.equal(getMedWarning(migratedMeds[0], 'en'), getDict('en').sensitiveWarning);

    // Backup roundtrip works for both migrated legacy and clean post-B1 meds
    const cleanPostB1Med = {
        id: 'custom_new_b1',
        slots: [2],
        name: 'Zinc',
        dose: '1 tab',
        order: 2,
        days: [0, 1, 2, 3, 4, 5, 6],
        schedule: { type: 'daily' },
        startDate: '2026-11-15',
        durationDays: null,
        meal: 'any',
        confirm: false
    };
    legacyStore.setItem('customMeds', JSON.stringify([migratedMeds[0], cleanPostB1Med]));

    const jsonText = buildBackupJSON(legacyStore);
    const codeText = buildBackupCode(legacyStore);

    const parsedJson = parseBackupJSON(jsonText);
    assert.equal(parsedJson.ok, true);
    assert.ok(validateBackup(parsedJson.data));

    const decodedCode = decodeBackupCode(codeText);
    assert.equal(decodedCode.ok, true);

    const restoredStore = createMemoryStore();
    assert.equal(applyBackupSnapshot(decodedCode.data, restoredStore), true);
    assert.equal(getSchemaVersion(restoredStore), CURRENT_SCHEMA_VERSION);
    const restoredMeds = JSON.parse(restoredStore.getItem('customMeds'));
    assert.equal(restoredMeds.length, 2);
    assert.equal(restoredMeds[0].confirm, true);
    assert.equal(restoredMeds[0].desc, preB1Med.desc);
    assert.equal(restoredMeds[1].desc, undefined);

    // Pre-v6 backup (schema v5 with unmigrated preB1Med) upgrades to v6 on restore
    const preV6Backup = createMemoryStore({
        wellness_schema_version: '5',
        wellness_lang: 'en',
        wellness_first_use: '2026-11-01',
        customMeds: JSON.stringify([preB1Med])
    });
    const decodedPreV6 = decodeBackupCode(buildBackupCode(preV6Backup));
    assert.equal(decodedPreV6.ok, true);
    const upgradedStore = createMemoryStore();
    assert.equal(applyBackupSnapshot(decodedPreV6.data, upgradedStore), true);
    assert.equal(getSchemaVersion(upgradedStore), CURRENT_SCHEMA_VERSION);
    const upgradedMeds = JSON.parse(upgradedStore.getItem('customMeds'));
    assert.equal(upgradedMeds[0].confirm, true);
    assert.equal(upgradedMeds[0].desc, preB1Med.desc);
});
