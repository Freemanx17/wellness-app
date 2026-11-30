import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    decodeBackupCode,
    parseBackupJSON,
    validateBackup
} from '../src/lib/backup.js';
import {
    CURRENT_SCHEMA_VERSION,
    getSchemaVersion,
    migrations,
    runMigrations,
    SCHEMA_VERSION_KEY
} from '../src/lib/migrations.js';
import { createMemoryStore } from './helpers.js';

test('getSchemaVersion defaults to 0 on empty/legacy/invalid stores and runMigrations executes sequentially', () => {
    const store = createMemoryStore();
    assert.equal(getSchemaVersion(store), 0);

    const log = [];
    const customMigrations = [
        { version: 3, up(s) { log.push(3); s.setItem('step3', 'done'); } },
        { version: 1, up(s) { log.push(1); s.setItem('step1', 'done'); } },
        { version: 2, up(s) { log.push(2); s.setItem('step2', 'done'); } }
    ];

    const res1 = runMigrations(store, { migrations: customMigrations });
    assert.deepEqual(res1, { fromVersion: 0, toVersion: 3, applied: [1, 2, 3] });
    assert.deepEqual(log, [1, 2, 3]);
    assert.equal(getSchemaVersion(store), 3);
    assert.equal(store.getItem('step1'), 'done');
    assert.equal(store.getItem('step2'), 'done');
    assert.equal(store.getItem('step3'), 'done');

    const res2 = runMigrations(store, { migrations: customMigrations });
    assert.deepEqual(res2, { fromVersion: 3, toVersion: 3, applied: [] });
    assert.deepEqual(log, [1, 2, 3]);
});

test('migration v1 normalizes legacy customMeds and wellness_notes without losing any data', () => {
    const legacyStore = createMemoryStore({
        wellness_first_use: '2026-10-01',
        wellness_user_name: 'فاطمة',
        wellness_pin_hash: 'pbkdf2_v1:150000:abcd:ef01',
        wellness_notes: 'صداع خفيف بعد الظهر',
        customMeds: JSON.stringify([
            { id: 'custom_legacy_1', name: 'دوليبيران', dose: '500mg', order: 1 },
            { id: 'custom_legacy_2', name: 'فيتامين D', dose: 'قرص', days: [1, 4] }
        ]),
        'meds_2026-10-05': JSON.stringify({ custom_legacy_1: true }),
        wellness_appointments: JSON.stringify([{ id: 'appt_1', date: '2026-12-01', time: '10:00', note: 'مراجعة' }])
    });

    const res = runMigrations(legacyStore);
    assert.equal(res.fromVersion, 0);
    assert.equal(res.toVersion, CURRENT_SCHEMA_VERSION);
    assert.deepEqual(res.applied, migrations.map(m => m.version));
    assert.equal(legacyStore.getItem(SCHEMA_VERSION_KEY), String(CURRENT_SCHEMA_VERSION));

    const meds = JSON.parse(legacyStore.getItem('customMeds'));
    assert.equal(meds.length, 2);
    assert.equal(meds[0].name, 'دوليبيران');
    assert.equal(meds[0].dose, '500mg');
    assert.deepEqual(meds[0].slots, [1]);
    assert.equal(meds[0].times[1], '08:00');
    assert.equal(meds[0].schedule.type, 'daily');
    assert.equal(meds[0].meal, 'any');

    assert.equal(meds[1].name, 'فيتامين D');
    assert.deepEqual(meds[1].slots, [2]);
    assert.equal(meds[1].order, 2);
    assert.equal(meds[1].schedule.type, 'weekdays');
    assert.deepEqual(meds[1].days, [1, 4]);

    const notes = JSON.parse(legacyStore.getItem('wellness_structured_notes'));
    assert.equal(notes.length, 1);
    assert.equal(notes[0].date, '2026-10-01');
    assert.equal(notes[0].text, 'صداع خفيف بعد الظهر');

    assert.equal(legacyStore.getItem('wellness_user_name'), 'فاطمة');
    assert.equal(legacyStore.getItem('meds_2026-10-05'), JSON.stringify({ custom_legacy_1: true }));
    assert.equal(legacyStore.getItem('wellness_appointments'), JSON.stringify([{ id: 'appt_1', date: '2026-12-01', time: '10:00', note: 'مراجعة' }]));
    assert.equal(legacyStore.getItem('wellness_pin_hash'), 'pbkdf2_v1:150000:abcd:ef01');
});

test('legacy backup without wellness_schema_version restores cleanly and migrates without data loss', () => {
    const oldBackupStore = createMemoryStore({
        wellness_first_use: '2026-09-15',
        wellness_user_name: 'يوسف',
        darkMode: 'true',
        customMeds: JSON.stringify([
            { id: 'custom_old_1', name: 'أسبرين', dose: '100mg', order: 2 }
        ]),
        'meds_2026-09-20': JSON.stringify({ custom_old_1: true }),
        wellness_structured_notes: JSON.stringify([{ id: 'n1', date: '2026-09-20', text: 'حالة مستقرة' }]),
        wellness_appointments: JSON.stringify([{ id: 'a1', date: '2026-12-10', time: '09:30', note: 'تحاليل' }])
    });

    const jsonBackup = buildBackupJSON(oldBackupStore);
    const codeBackup = buildBackupCode(oldBackupStore);

    const parsedJson = parseBackupJSON(jsonBackup);
    assert.equal(parsedJson.ok, true);
    assert.equal(parsedJson.data[SCHEMA_VERSION_KEY], undefined);

    const targetFromJson = createMemoryStore({ wellness_pin_hash: 'keep_local_pin' });
    assert.equal(applyBackupSnapshot(parsedJson.data, targetFromJson), true);
    assert.equal(getSchemaVersion(targetFromJson), CURRENT_SCHEMA_VERSION);
    assert.equal(targetFromJson.getItem('wellness_user_name'), 'يوسف');
    assert.equal(targetFromJson.getItem('wellness_pin_hash'), 'keep_local_pin');
    assert.equal(JSON.parse(targetFromJson.getItem('customMeds'))[0].schedule.type, 'daily');
    assert.equal(JSON.parse(targetFromJson.getItem('wellness_structured_notes'))[0].text, 'حالة مستقرة');
    assert.equal(JSON.parse(targetFromJson.getItem('wellness_appointments'))[0].note, 'تحاليل');

    const decodedCode = decodeBackupCode(codeBackup);
    assert.equal(decodedCode.ok, true);
    const targetFromCode = createMemoryStore();
    assert.equal(applyBackupSnapshot(decodedCode.data, targetFromCode), true);
    assert.equal(getSchemaVersion(targetFromCode), CURRENT_SCHEMA_VERSION);
    assert.equal(JSON.parse(targetFromCode.getItem('meds_2026-09-20')).custom_old_1, true);

    assert.equal(validateBackup({ wellness_schema_version: '1' }).wellness_schema_version, '1');
    assert.equal(validateBackup({ wellness_schema_version: 'abc' }), null);
});

test('split src/views modules and slim src/lib/ui.js load cleanly in ESM', async () => {
    const mods = await Promise.all([
        import('../src/views/shared.js'),
        import('../src/views/daily.js'),
        import('../src/views/meds.js'),
        import('../src/views/calendar.js'),
        import('../src/views/care.js'),
        import('../src/views/settings.js'),
        import('../src/views/modals.js'),
        import('../src/lib/ui.js')
    ]);
    assert.equal(typeof mods[7].initApp, 'function');
    assert.equal(typeof mods[7].switchView, 'function');
    assert.equal(typeof mods[7].renderDailyView, 'function');
    assert.equal(typeof mods[7].handleHardwareBack, 'function');
});

test('full app boot via src/main.js DOMContentLoaded executes initApp and all views/modals without ReferenceError', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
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

    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        key: (i) => [...store.keys()][i] ?? null,
        get length() { return store.size; }
    };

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
        return {
            id,
            tagName: tag.toUpperCase(),
            innerHTML: '',
            innerText: '',
            textContent: '',
            value: '',
            checked: false,
            disabled: false,
            placeholder: '',
            options: [{ value: '', textContent: '' }],
            dataset: {},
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
            appendChild(c) { return c; },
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

    const docListeners = new Map();
    const winListeners = new Map();
    globalThis.document = {
        documentElement: makeEl('html', 'HTML'),
        body: makeEl('body', 'BODY'),
        hidden: false,
        getElementById: (id) => byId.get(id) || null,
        querySelector: () => makeEl(),
        querySelectorAll: () => [],
        createElement: (tag) => makeEl('', tag),
        addEventListener: (ev, fn) => { if (!docListeners.has(ev)) docListeners.set(ev, []); docListeners.get(ev).push(fn); }
    };
    globalThis.window = {
        addEventListener: (ev, fn) => { if (!winListeners.has(ev)) winListeners.set(ev, []); winListeners.get(ev).push(fn); },
        scrollTo() {},
        Capacitor: undefined,
        localStorage: globalThis.localStorage
    };
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });

    try {
        await import('../src/main.js');
        for (const fn of (winListeners.get('DOMContentLoaded') || [])) {
            await fn();
        }

        const ui = await import('../src/lib/ui.js');
        const settings = await import('../src/views/settings.js');
        const modals = await import('../src/views/modals.js');
        const daily = await import('../src/views/daily.js');
        const meds = await import('../src/views/meds.js');
        const calendar = await import('../src/views/calendar.js');
        const care = await import('../src/views/care.js');
        const { SECTIONS } = await import('../src/lib/constants.js');
        const { MODULE_KEYS } = await import('../src/lib/modules.js');

        assert.ok(byId.get('header-logo-icon').innerHTML.includes('<svg'));
        assert.ok(byId.get('fab-add-med').innerHTML.includes('<svg'));

        for (const m of MODULE_KEYS) settings.toggleModule(m, true);

        modals.openAddModal();
        byId.get('custom-name').value = 'باراسيتامول';
        byId.get('custom-dose').value = '500mg';
        byId.get('custom-type').value = 'pill';
        byId.get('custom-meal').value = 'any';
        byId.get('custom-duration').value = '0';
        byId.get('custom-stock').value = '10';
        byId.get('custom-low-stock').value = '3';
        modals.saveCustomMed();
        const savedMeds = JSON.parse(globalThis.localStorage.getItem('customMeds'));
        assert.equal(savedMeds.length, 1);

        const medId = savedMeds[0].id;
        const medKey = `${medId}__2`;
        daily.toggleMed(medKey);
        modals.openDetailModal(medId, medKey);
        modals.openEditMed(medId);
        modals.closeTopModal();

        byId.get('note-date-input').value = '2026-11-23';
        byId.get('note-text-input').value = 'اختبار ملاحظة';
        care.saveStructuredNote();
        byId.get('appt-date-input').value = '2026-12-01';
        byId.get('appt-time-input').value = '10:00';
        byId.get('appt-note-input').value = 'اختبار موعد';
        care.saveAppointment();
        byId.get('metric-type-input').value = 'bp';
        byId.get('metric-value-input').value = '120/80';
        care.saveMetric();

        for (const v of ['daily', 'meds', 'monthly', 'weekly', 'appointments', 'notes', 'metrics', 'settings']) {
            ui.switchView(v);
        }
        for (const s of SECTIONS) settings.toggleSection(s, true);
        for (const l of ['fr', 'en', 'ar']) settings.setAppLang(l);
        meds.setMedsFilter('alerts');
        calendar.changeMonth(1);
        calendar.changeMonth(-1);

        settings.generateBackupCode();
        const code = byId.get('export-code-box').value;
        assert.ok(code.length > 10 && decodeBackupCode(code).ok);
        byId.get('import-code-box').value = code;
        settings.restoreFromCode();
        settings.makeReport();
        assert.ok(byId.get('report-box').value.length > 0);

        modals.openInboxModal();
        modals.openEmergencyCard();
        modals.openSetup();
        modals.renderSetup(1);
        modals.renderSetup(2);
        modals.closeTopModal();

        const clickHandlers = docListeners.get('click') || [];
        const fireClick = (dataset) => {
            const fakeEl = { dataset, closest: () => fakeEl };
            clickHandlers.forEach((fn) => fn({ target: fakeEl }));
        };
        fireClick({ action: 'switch-view', view: 'daily' });
        fireClick({ action: 'change-day', delta: '-1' });
        fireClick({ action: 'go-today' });
        fireClick({ action: 'open-add-modal' });
        fireClick({ action: 'close-add-modal' });

        ui.handleAppPause();
        ui.handleAppResume();
        ui.handleHardwareBack();
    } finally {
        for (const [kind, id] of timers) {
            if (kind === 'i') clearInterval(id);
            else clearTimeout(id);
        }
        await new Promise((r) => origSetTimeout(r, 30));
        globalThis.localStorage = prevGlobals.localStorage;
        globalThis.document = prevGlobals.document;
        globalThis.window = prevGlobals.window;
        globalThis.matchMedia = prevGlobals.matchMedia;
        globalThis.setInterval = prevGlobals.setInterval;
        globalThis.setTimeout = prevGlobals.setTimeout;
    }
});
