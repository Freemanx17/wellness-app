import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    decodeBackupCode,
    parseBackupJSON,
    validateBackup
} from '../src/lib/backup.js';
import { NOTIFY_TEXT, setLang, SUPPORTED_LANGS } from '../src/lib/i18n.js';
import {
    addInboxItem,
    getInbox,
    inboxKeysFromNotification,
    resolveInboxItemText
} from '../src/lib/inbox.js';
import { CURRENT_SCHEMA_VERSION, getSchemaVersion, runMigrations } from '../src/lib/migrations.js';
import {
    buildReminders,
    doSync,
    NOTIFY_TEXT as NOTIF_REEXPORT,
    scheduleSnoozeReminder
} from '../src/lib/notifications.js';
import { getDateKey, setStorageHooks } from '../src/lib/storage.js';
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

test('B2: NOTIFY_TEXT is shared canonically and resolveInboxItemText translates all key types across ar, fr, en with legacy fallback', () => {
    assert.strictEqual(NOTIFY_TEXT, NOTIF_REEXPORT);

    const samples = [
        {
            titleKey: 'medDue',
            bodyKey: 'medDueBody',
            params: { name: 'Metformin', dose: '500mg', confirm: true }
        },
        {
            titleKey: 'medAgain',
            bodyKey: 'medTimedBody',
            params: { name: 'Metformin', dose: '500mg', time: '08:00', confirm: true }
        },
        {
            titleKey: 'apptToday',
            bodyKey: 'apptBody',
            params: { time: '14:30' }
        },
        {
            titleKey: 'apptTomorrow',
            bodyKey: 'apptBody',
            params: { note: 'Dr. Karim', time: '09:00' }
        },
        {
            titleKey: 'waterTitle',
            bodyKey: 'waterBody',
            params: { cupMl: 300 }
        },
        {
            titleKey: 'inventoryAlert',
            bodyKey: 'inventoryBody',
            params: { name: 'Aspirin', stockLow: 3, expiringDays: 5 }
        },
        {
            titleKey: 'inventoryAlert',
            bodyKey: 'inventoryBody',
            params: { name: 'Vitamin D', stockOut: true, expired: true }
        }
    ];

    for (const lang of SUPPORTED_LANGS) {
        for (const item of samples) {
            const res = resolveInboxItemText(item, lang);
            assert.ok(res.title.length > 0, `Missing title in ${lang} for ${item.titleKey}`);
            assert.ok(res.body.length > 0, `Missing body in ${lang} for ${item.bodyKey}`);
            if (lang !== 'ar') {
                assert.equal(HAS_ARABIC_RE.test(res.title), false, `Arabic leaked in ${lang} title: ${res.title}`);
                assert.equal(HAS_ARABIC_RE.test(res.body), false, `Arabic leaked in ${lang} body: ${res.body}`);
            }
        }
    }

    // Verify specific English outputs
    const medRes = resolveInboxItemText(samples[0], 'en');
    assert.equal(medRes.title, NOTIFY_TEXT.en.medDue);
    assert.ok(medRes.body.includes('Metformin — 500mg') && medRes.body.includes('Sensitive dose'));

    const waterRes = resolveInboxItemText(samples[4], 'fr');
    assert.equal(waterRes.title, NOTIFY_TEXT.fr.waterTitle);
    assert.ok(waterRes.body.includes('300'));

    // Legacy item with no keys renders its stored strings untouched
    const legacy = { title: 'إشعار قديم مخصص', body: 'نص قديم محفوظ قبل التحديث' };
    assert.deepEqual(resolveInboxItemText(legacy, 'en'), legacy);
});

test('B2: buildReminders enriches extra metadata and inboxKeysFromNotification extracts keys cleanly', () => {
    const now = new Date(2026, 10, 22, 7, 0);
    const dk = getDateKey(now);
    const store = createMemoryStore({
        wellness_first_use: dk,
        wellness_lang: 'ar',
        wellness_modules: JSON.stringify({ water: true }),
        wellness_water_cfg: JSON.stringify({ goalMl: 2000, cupMl: 300, remind: true, everyHours: 2, startTime: '08:00', endTime: '12:00' }),
        customMeds: JSON.stringify([
            { id: 'm1', name: 'Insulin', dose: '10u', confirm: true, slots: [1], times: { 1: '08:00' }, order: 1, schedule: { type: 'daily' }, startDate: dk }
        ]),
        wellness_appointments: JSON.stringify([
            { id: 'a1', date: dk, time: '15:00', note: 'Lab test' }
        ])
    });

    const list = buildReminders({ now, store, lang: 'ar' });
    const medItem = list.find(r => r.extra?.type === 'med' && !r.extra?.isSecondReminder);
    const rem2Item = list.find(r => r.extra?.type === 'med' && r.extra?.isSecondReminder);
    const apptItem = list.find(r => r.extra?.type === 'appt');
    const waterItem = list.find(r => r.extra?.type === 'water');

    assert.ok(medItem && rem2Item && apptItem && waterItem);
    assert.deepEqual(inboxKeysFromNotification(medItem), {
        titleKey: 'medDue',
        bodyKey: 'medDueBody',
        params: { name: 'Insulin', dose: '10u', confirm: true }
    });
    assert.equal(inboxKeysFromNotification(rem2Item).titleKey, 'medAgain');
    assert.equal(inboxKeysFromNotification(apptItem).bodyKey, 'apptBody');
    assert.equal(inboxKeysFromNotification(apptItem).params.note, 'Lab test');
    assert.equal(inboxKeysFromNotification(apptItem).params.time, '15:00');
    assert.deepEqual(inboxKeysFromNotification(waterItem), {
        titleKey: 'waterTitle',
        bodyKey: 'waterBody',
        params: { cupMl: 300 }
    });
});

test('B2: setLang triggers onSync and doSync reschedules notifications, action types, and active snoozes in the new language', async () => {
    const now = new Date(2026, 10, 22, 7, 0);
    const dk = getDateKey(now);
    const store = createMemoryStore({
        wellness_first_use: dk,
        wellness_lang: 'ar',
        wellness_notify: '1',
        customMeds: JSON.stringify([
            { id: 'm1', name: 'Warfarin', dose: '5mg', confirm: true, slots: [1], times: { 1: '23:55' }, order: 1, schedule: { type: 'daily' }, startDate: dk }
        ])
    });

    // 1. Verify setLang triggers storage onSync hook
    let syncHits = 0;
    setStorageHooks({ onSync: () => { syncHits++; } });
    setLang('en', store);
    setStorageHooks({ onSync: null });
    assert.equal(syncHits, 1, 'setLang must trigger onSync');

    // 2. Schedule a snooze while in Arabic, then switch to English and verify snooze re-translates
    setLang('ar', store);
    await scheduleSnoozeReminder(
        { type: 'med', medId: 'm1', medKey: 'm1', dateKey: dk, medName: 'Warfarin', medDose: '5mg', confirm: true },
        10,
        null,
        { store, forceEnv: 'none', nowMs: now.getTime(), lang: 'ar' }
    );
    const snoozedRaw = JSON.parse(store.getItem('wellness_snoozed'));
    assert.equal(snoozedRaw.length, 1);
    assert.equal(snoozedRaw[0].body, undefined, 'snooze with medName should not persist translated body');

    setLang('en', store);
    const enReminders = buildReminders({ now, store });
    const enSnooze = enReminders.find(r => r.extra?.snoozed);
    assert.ok(enSnooze);
    assert.equal(enSnooze.title, NOTIFY_TEXT.en.medDue);
    assert.ok(enSnooze.body.includes('Sensitive dose'));
    assert.equal(HAS_ARABIC_RE.test(enSnooze.title), false);
    assert.equal(HAS_ARABIC_RE.test(enSnooze.body), false);

    // 3. Verify doSync under Capacitor cancels previous pending alerts and schedules in active English
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const scheduledBatches = [];
    const cancelled = [];
    const registeredActions = [];

    globalThis.localStorage = store;
    globalThis.window = {
        Capacitor: {
            Plugins: {
                LocalNotifications: {
                    registerActionTypes: async (arg) => { registeredActions.push(arg); },
                    getPending: async () => ({ notifications: [{ id: 1000 }] }),
                    cancel: async (arg) => { cancelled.push(arg); },
                    schedule: async (arg) => { scheduledBatches.push(arg); }
                }
            }
        }
    };

    try {
        await doSync();
        assert.equal(cancelled.length, 1);
        assert.equal(registeredActions.length, 1);
        assert.equal(registeredActions[0].types[0].actions[0].title, NOTIFY_TEXT.en.actionTaken);
        assert.ok(scheduledBatches.length >= 1);
        for (const n of scheduledBatches[0].notifications) {
            assert.equal(HAS_ARABIC_RE.test(n.title), false, `Scheduled Capacitor title leaked Arabic: ${n.title}`);
            assert.equal(HAS_ARABIC_RE.test(n.body), false, `Scheduled Capacitor body leaked Arabic: ${n.body}`);
        }
    } finally {
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
    }
});

test('B2 integration: inbox entries created in Arabic re-render dynamically in English/French while preserving legacy entries', async () => {
    const now = new Date();
    const todayKey = getDateKey(now);
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrowKey = getDateKey(tomorrow);
    const expSoon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
    const expSoonKey = getDateKey(expSoon);

    const legacyItem = {
        id: 'inb_legacy_keep',
        dedupeKey: 'legacy_custom_1',
        type: 'info',
        title: 'تنبيه قديم قبل التحديث',
        body: 'رسالة تاريخية محفوظة كما هي',
        createdAt: Date.now() - 100000,
        read: false,
        target: null
    };

    const env = setupFullAppDom({
        wellness_lang: 'ar',
        wellness_first_use: todayKey,
        wellness_setup_done: '1',
        wellness_inbox: JSON.stringify([legacyItem]),
        customMeds: JSON.stringify([
            {
                id: 'm_due',
                name: 'Metformin',
                dose: '500mg',
                confirm: true,
                slots: [1],
                times: { 1: '00:00' },
                order: 1,
                schedule: { type: 'daily' },
                startDate: todayKey,
                stock: 2,
                lowStockAt: 5,
                expiryDate: expSoonKey
            }
        ]),
        wellness_appointments: JSON.stringify([
            { id: 'a_tmr', date: tomorrowKey, time: '10:30', note: 'Cardiology' }
        ])
    });

    try {
        await env.boot();
        const modals = await import('../src/views/modals.js');
        const settings = await import('../src/views/settings.js');

        // 1. Sync state while in Arabic and also record a delivered water notification
        await modals.syncStateToInbox();
        modals.recordNotificationToInbox({
            id: 7001,
            title: NOTIFY_TEXT.ar.waterTitle,
            body: 'اشرب كوباً من الماء (250 مل)',
            extra: { type: 'water', dateKey: todayKey, slotMin: 480, cupMl: 250 }
        });

        const stored = getInbox();
        const keyEntries = stored.filter(x => x.id !== 'inb_legacy_keep');
        assert.ok(keyEntries.length >= 4, 'Expected med, appt, inventory, and water inbox items');
        for (const entry of keyEntries) {
            assert.ok(entry.titleKey, `Expected titleKey on ${entry.dedupeKey}`);
            assert.ok(entry.bodyKey, `Expected bodyKey on ${entry.dedupeKey}`);
            assert.equal(entry.title, undefined, `Must not store translated title on ${entry.dedupeKey}`);
            assert.equal(entry.body, undefined, `Must not store translated body on ${entry.dedupeKey}`);
        }

        // 2. Open inbox modal, then switch language to English -> modal re-renders immediately
        env.byId.get('inbox-modal').classList.remove('hidden');
        modals.renderInboxList();
        assert.ok(env.byId.get('inbox-list').innerHTML.includes('حان موعد دوائك'));

        settings.setAppLang('en');
        const enHtml = env.byId.get('inbox-list').innerHTML;
        assert.ok(enHtml.includes('Time for your medication'));
        assert.ok(enHtml.includes('Sensitive dose'));
        assert.ok(enHtml.includes('Medical visit tomorrow'));
        assert.ok(enHtml.includes('Cardiology — 10:30'));
        assert.ok(enHtml.includes('Inventory &amp; Expiry Alert'));
        assert.ok(enHtml.includes('Time to drink water'));
        // Legacy Arabic item remains intact
        assert.ok(enHtml.includes('تنبيه قديم قبل التحديث'));
        assert.ok(enHtml.includes('رسالة تاريخية محفوظة كما هي'));

        // Verify none of the key-based entries rendered Arabic in English mode
        for (const entry of keyEntries) {
            const res = resolveInboxItemText(entry, 'en');
            assert.equal(HAS_ARABIC_RE.test(res.title), false);
            assert.equal(HAS_ARABIC_RE.test(res.body), false);
        }

        // 3. Switch to French -> re-renders cleanly in French
        settings.setAppLang('fr');
        const frHtml = env.byId.get('inbox-list').innerHTML;
        assert.ok(frHtml.includes('Heure de votre médicament'));
        assert.ok(frHtml.includes('Rendez-vous demain'));
        assert.ok(frHtml.includes('Alerte stock &amp; expiration'));
    } finally {
        await env.cleanup();
    }
});

test('B2 compatibility: migration v7 normalizes inbox without deleting legacy fields and backup roundtrips key-based + legacy entries', () => {
    const store = createMemoryStore({
        wellness_schema_version: '6',
        wellness_lang: 'en',
        wellness_first_use: '2026-11-01',
        wellness_inbox: JSON.stringify([
            {
                id: 'inb_key_1',
                dedupeKey: 'due_2026-11-20_m1',
                type: 'med',
                titleKey: '  medDue  ',
                bodyKey: 'medDueBody',
                params: { name: 'Metformin', dose: '500mg', confirm: true },
                createdAt: 1700000000000,
                read: false
            },
            {
                id: 'inb_legacy_1',
                dedupeKey: 'old_1',
                type: 'info',
                title: 'إشعار قديم',
                body: 'تفاصيل قديمة',
                titleKey: '',
                params: {},
                createdAt: 1699999000000,
                read: true
            }
        ])
    });

    const mig = runMigrations(store);
    assert.equal(mig.fromVersion, 6);
    assert.equal(mig.toVersion, CURRENT_SCHEMA_VERSION);
    assert.equal(getSchemaVersion(store), CURRENT_SCHEMA_VERSION);

    const afterMig = JSON.parse(store.getItem('wellness_inbox'));
    assert.equal(afterMig[0].titleKey, 'medDue');
    assert.equal(afterMig[1].title, 'إشعار قديم');
    assert.equal(afterMig[1].body, 'تفاصيل قديمة');
    assert.equal(afterMig[1].titleKey, undefined);
    assert.equal(afterMig[1].params, undefined);

    // Backup JSON and Code roundtrip
    const jsonStr = buildBackupJSON(store);
    const codeStr = buildBackupCode(store);

    const parsedJson = parseBackupJSON(jsonStr);
    assert.equal(parsedJson.ok, true);
    assert.ok(validateBackup(parsedJson.data));

    const decoded = decodeBackupCode(codeStr);
    assert.equal(decoded.ok, true);

    const restored = createMemoryStore();
    assert.equal(applyBackupSnapshot(decoded.data, restored), true);
    assert.equal(getSchemaVersion(restored), CURRENT_SCHEMA_VERSION);

    const restoredInbox = getInbox(restored);
    assert.equal(restoredInbox.length, 2);
    assert.equal(restoredInbox[0].titleKey, 'medDue');
    assert.equal(resolveInboxItemText(restoredInbox[0], 'en').title, NOTIFY_TEXT.en.medDue);
    assert.equal(resolveInboxItemText(restoredInbox[1], 'en').title, 'إشعار قديم');

    // Invalid params rejected by validateBackup
    const badBackup = {
        wellness_inbox: JSON.stringify([{ id: 'bad_1', titleKey: 'medDue', params: { nested: { a: 1 } } }])
    };
    assert.equal(validateBackup(badBackup), null);
});
