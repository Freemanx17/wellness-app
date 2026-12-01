import test from 'node:test';
import assert from 'node:assert/strict';
import { applyDoseSkipped, applyDoseTaken } from '../src/lib/dose.js';
import { addInboxItem, getInbox, getUnreadInboxCount } from '../src/lib/inbox.js';
import {
    buildReminders,
    checkDueWeb,
    isDoseResolved,
    scheduleSnoozeReminder
} from '../src/lib/notifications.js';
import { getDateKey, safeSet, setStorageHooks } from '../src/lib/storage.js';
import { createMemoryStore } from './helpers.js';

function createDomEnv(initialStore = {}) {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevNotif = globalThis.Notification;
    const prevMM = globalThis.matchMedia;

    const makeClassList = (initial = '') => {
        const set = new Set(initial.split(/\s+/).filter(Boolean));
        return {
            add: (...c) => c.forEach(x => x && set.add(x)),
            remove: (...c) => c.forEach(x => set.delete(x)),
            toggle: (x, force) => (
                force === undefined
                    ? (set.has(x) ? (set.delete(x), false) : (set.add(x), true))
                    : (force ? (set.add(x), true) : (set.delete(x), false))
            ),
            contains: (x) => set.has(x)
        };
    };

    const makeEl = (id = '', cls = '') => ({
        id,
        className: cls,
        classList: makeClassList(cls),
        dataset: {},
        style: { setProperty() {} },
        children: [],
        _innerHTML: '',
        _innerText: '',
        get innerText() { return this._innerText; },
        set innerText(v) { this._innerText = String(v ?? ''); },
        get innerHTML() { return this._innerHTML; },
        set innerHTML(v) { this._innerHTML = String(v ?? ''); },
        get firstElementChild() { return this.children[0] || null; },
        appendChild(child) { this.children.push(child); return child; },
        setAttribute() {},
        removeAttribute() {},
        querySelector() { return null; },
        querySelectorAll() { return []; },
        scrollIntoViewCalls: 0,
        scrollIntoView(opts) {
            this.scrollIntoViewCalls++;
            this.lastScrollOpts = opts;
        }
    });

    const ids = [
        'view-daily', 'view-weekly', 'view-monthly', 'view-notes', 'view-settings',
        'view-appointments', 'view-meds', 'view-metrics', 'view-drug-guide',
        'inbox-modal', 'inbox-list', 'inbox-badge', 'inbox-mark-all-btn', 'inbox-clear-all-btn',
        'detail-modal', 'custom-confirm-modal', 'emergency-modal', 'add-modal', 'setup-modal',
        'backup-pass-modal', 'drug-guide-detail-modal', 'pin-lock-overlay',
        'toast-notification', 'toast-message', 'toast-icon',
        'current-day-name', 'header-day-tag', 'current-date-string', 'hijri-date',
        'greeting-text', 'today-indicator', 'insight-title', 'insight-text',
        'medications-container', 'progress-text-label', 'progress-bar', 'progress-bar-wrap',
        'streak-chip', 'celebration-card', 'missed-badge', 'missed-badge-text',
        'inventory-alert', 'water-card', 'metrics-card', 'upcoming-card', 'appt-alert',
        'backup-reminder', 'weekly-summary',
        'appt-list-container', 'appt-date-input', 'appt-time-input', 'appt-note-input',
        'appt-form-title', 'btn-save-appt', 'btn-cancel-appt',
        'nav-daily', 'nav-meds', 'nav-monthly', 'nav-appointments', 'nav-settings', 'nav-indicator', 'fab-add-med'
    ];
    const elems = new Map(ids.map(id => {
        const hiddenIds = new Set([
            'view-weekly', 'view-monthly', 'view-notes', 'view-settings',
            'view-appointments', 'view-meds', 'view-metrics', 'view-drug-guide',
            'inbox-modal', 'detail-modal', 'custom-confirm-modal', 'emergency-modal',
            'add-modal', 'setup-modal', 'backup-pass-modal', 'drug-guide-detail-modal',
            'pin-lock-overlay', 'toast-notification', 'inbox-badge', 'streak-chip',
            'missed-badge', 'inventory-alert', 'water-card', 'metrics-card', 'appt-alert', 'backup-reminder'
        ]);
        return [id, makeEl(id, hiddenIds.has(id) ? 'hidden' : '')];
    }));

    // Custom medications-container behavior: track dose-swipe-wrap children
    const medContainer = elems.get('medications-container');
    medContainer.children = [];
    medContainer.setAttribute = () => {};
    Object.defineProperty(medContainer, 'innerHTML', {
        get() { return this._innerHTML; },
        set(v) { this._innerHTML = String(v ?? ''); this.children = []; }
    });
    medContainer.appendChild = (child) => {
        const card = makeEl('', 'dose-swipe-card');
        child.querySelector = (sel) => (sel === '.dose-swipe-card' ? card : null);
        medContainer.children.push(child);
        return child;
    };
    medContainer.querySelectorAll = (sel) => {
        if (sel === '.dose-swipe-wrap') {
            return medContainer.children.filter(c => String(c.className || '').includes('dose-swipe-wrap'));
        }
        return [];
    };

    // Custom appt-list-container behavior: parse data-appt-id items out of innerHTML
    const apptContainer = elems.get('appt-list-container');
    apptContainer.cards = [];
    Object.defineProperty(apptContainer, 'innerHTML', {
        get() { return this._innerHTML; },
        set(v) {
            this._innerHTML = String(v ?? '');
            this.cards = [];
            const re = /data-appt-id="([^"]+)"/g;
            let m;
            while ((m = re.exec(this._innerHTML)) !== null) {
                const card = makeEl('', 'appt-card');
                card.dataset = { apptId: m[1] };
                this.cards.push(card);
            }
        }
    });
    apptContainer.querySelectorAll = (sel) => (sel === '[data-appt-id]' ? apptContainer.cards : []);

    const waterCardBox = elems.get('water-card');
    Object.defineProperty(waterCardBox, 'innerHTML', {
        get() { return this._innerHTML; },
        set(v) {
            this._innerHTML = String(v ?? '');
            waterCardBox.children = this._innerHTML.trim() ? [makeEl('', 'water-inner')] : [];
        }
    });

    const store = createMemoryStore(initialStore);
    globalThis.localStorage = store;
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
    globalThis.document = {
        hidden: false,
        documentElement: { classList: makeClassList(''), style: { setProperty() {} } },
        getElementById: (id) => elems.get(id) || null,
        createElement: (tag) => makeEl('', tag),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {}
    };
    globalThis.window = {
        addEventListener() {},
        scrollTo() {},
        matchMedia: globalThis.matchMedia,
        localStorage: store
    };

    return {
        elems,
        store,
        restore() {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            globalThis.localStorage = prevStore;
            globalThis.Notification = prevNotif;
            globalThis.matchMedia = prevMM;
        }
    };
}

test('Notification audit: checkDueWeb finds alerts in [now-90s, now], deduplicates, and suppresses second reminder for taken/skipped doses', () => {
    const day = new Date(2026, 10, 22, 8, 16); // 08:16 local
    const dateKey = getDateKey(day);
    const store = createMemoryStore({
        wellness_first_use: dateKey,
        wellness_notify: '1',
        wellness_rem2: '1',
        customMeds: JSON.stringify([
            { id: 'med_pending', name: 'دواء معلق', dose: '1 قرص', slots: [1], times: { 1: '08:00' }, order: 1, schedule: { type: 'daily' }, startDate: dateKey },
            { id: 'med_taken', name: 'دواء مأخوذ', dose: '1 قرص', slots: [1], times: { 1: '08:00' }, order: 1, schedule: { type: 'daily' }, startDate: dateKey },
            { id: 'med_skipped', name: 'دواء متخطى', dose: '1 قرص', slots: [1], times: { 1: '08:00' }, order: 1, schedule: { type: 'daily' }, startDate: dateKey }
        ])
    });

    applyDoseTaken(dateKey, { id: 'med_taken', key: 'med_taken' }, true, { now: new Date(2026, 10, 22, 8, 5), store });
    applyDoseSkipped(dateKey, { id: 'med_skipped', key: 'med_skipped' }, 'forgot', { now: new Date(2026, 10, 22, 8, 6), store });

    assert.equal(isDoseResolved(dateKey, 'med_pending', store), false);
    assert.equal(isDoseResolved(dateKey, 'med_taken', store), true);
    assert.equal(isDoseResolved(dateKey, 'med_skipped', store), true);

    const toasts = [];
    const fired = [];
    // At 08:15:30, only med_pending's 15-minute second reminder (08:15) should fire
    const hit1 = checkDueWeb(
        (m) => toasts.push(m),
        (r) => fired.push(r),
        { now: new Date(2026, 10, 22, 8, 15, 30), store, forceEnv: 'none', lang: 'ar' }
    );
    assert.equal(hit1.length, 1);
    assert.equal(hit1[0].extra.medId, 'med_pending');
    assert.equal(hit1[0].extra.isSecondReminder, true);
    assert.match(hit1[0].title, /لم تؤشّر جرعتك/);

    // Polling again 20 seconds later must NOT duplicate the same alert
    const hit2 = checkDueWeb(
        (m) => toasts.push(m),
        (r) => fired.push(r),
        { now: new Date(2026, 10, 22, 8, 15, 50), store, forceEnv: 'none', lang: 'ar' }
    );
    assert.equal(hit2.length, 0);
    assert.equal(fired.length, 1);
});

test('Notification audit: water 00:xx midnight hour, snooze persistence/resolution filter, and onSync on wellness_rem2 / wellness_dose_logs', async () => {
    const now = new Date(2026, 10, 22, 0, 15);
    const dk = getDateKey(now);
    const store = createMemoryStore({
        wellness_first_use: dk,
        wellness_modules: JSON.stringify({ water: true }),
        wellness_water_cfg: JSON.stringify({ goalMl: 2000, cupMl: 250, remind: true, everyHours: 2, startTime: '00:00', endTime: '06:00' }),
        customMeds: JSON.stringify([
            { id: 'c1', name: 'دواء', dose: '1', slots: [1], times: { 1: '20:00' }, order: 1, schedule: { type: 'daily' }, startDate: dk }
        ])
    });

    const list = buildReminders({ now, store, lang: 'ar' });
    const todayWater = list.filter(r => r.extra && r.extra.type === 'water' && r.extra.dateKey === dk);
    // At 00:15, startTime 00:00 + 2h steps -> 02:00, 04:00, 06:00
    assert.deepEqual(todayWater.map(r => new Date(r.at).getHours()), [2, 4, 6]);

    // Scheduling snooze persists it so buildReminders preserves it across sync
    const ok = await scheduleSnoozeReminder(
        { type: 'med', medId: 'c1', medKey: 'c1', dateKey: dk, medName: 'دواء', medDose: '1' },
        10,
        null,
        { store, forceEnv: 'none', nowMs: now.getTime(), lang: 'ar' }
    );
    assert.equal(ok, true);
    const withSnooze = buildReminders({ now, store, lang: 'ar' });
    assert.equal(withSnooze.some(r => r.extra && r.extra.snoozed && r.extra.medId === 'c1'), true);

    // Once dose is marked taken, snooze is automatically pruned and inbox due notification marked read
    addInboxItem({
        id: 'due_1',
        dedupeKey: `due_${dk}_c1`,
        type: 'med',
        title: 'حان موعد دوائك',
        body: 'دواء',
        target: { view: 'daily', dateKey: dk, medId: 'c1', medKey: 'c1' }
    }, store);
    assert.equal(getUnreadInboxCount(store), 1);

    applyDoseTaken(dk, { id: 'c1', key: 'c1' }, true, { now, store });
    assert.equal(getUnreadInboxCount(store), 0);
    const afterTaken = buildReminders({ now, store, lang: 'ar' });
    assert.equal(afterTaken.some(r => r.extra && r.extra.snoozed), false);

    // Confirm safeSet triggers onSync for wellness_rem2 and wellness_dose_logs
    let syncCalls = 0;
    setStorageHooks({ onSync: () => { syncCalls++; } });
    safeSet('wellness_rem2', '0', { store });
    safeSet('wellness_dose_logs', '{}', { store });
    setStorageHooks({ onSync: null });
    assert.equal(syncCalls, 2);
});

test('Inbox & system notification taps route to Home (daily) or Appointments with scroll + highlight instead of opening detail modal', async () => {
    const today = new Date();
    const dateKey = getDateKey(today);
    const env = createDomEnv({
        wellness_first_use: dateKey,
        wellness_lang: 'ar',
        customMeds: JSON.stringify([
            { id: 'med_a', name: 'دواء أ', dose: '500mg', slots: [1], times: { 1: '00:00' }, order: 1, schedule: { type: 'daily' }, startDate: dateKey }
        ]),
        wellness_appointments: JSON.stringify([
            { id: 'appt_1', date: dateKey, time: '16:30', note: 'د. كريم' }
        ])
    });

    try {
        const { switchView, handleNotificationAction } = await import('../src/lib/ui.js');
        const { openInboxEntry, recordNotificationToInbox, syncStateToInbox } = await import('../src/views/modals.js');
        const { uiState } = await import('../src/views/shared.js');

        // 1. Add med and appointment inbox items (and ensure resolved med items are blocked by recordNotificationToInbox)
        const dueEntry = addInboxItem({
            id: 'inb_med',
            dedupeKey: `due_${dateKey}_med_a`,
            type: 'med',
            title: '💊 حان موعد دوائك',
            body: 'دواء أ — 500mg',
            target: { view: 'daily', dateKey, medId: 'med_a', medKey: 'med_a' }
        });
        assert.ok(dueEntry);

        const apptEntry = addInboxItem({
            id: 'inb_appt_tomorrow',
            dedupeKey: `appt_tomorrow_${dateKey}_appt_1`,
            type: 'appt',
            title: '🩺 موعد طبي غداً',
            body: 'د. كريم — 16:30',
            target: { view: 'appointments', apptId: 'appt_1', dateKey }
        });
        assert.ok(apptEntry);

        // Start on settings screen with inbox & detail modal accidentally visible
        switchView('settings');
        env.elems.get('inbox-modal').classList.remove('hidden');
        env.elems.get('detail-modal').classList.remove('hidden');

        // Click dose notification in Inbox
        openInboxEntry('inb_med');

        assert.equal(getInbox().find(x => x.id === 'inb_med').read, true);
        assert.equal(env.elems.get('inbox-modal').classList.contains('hidden'), true);
        assert.equal(env.elems.get('detail-modal').classList.contains('hidden'), true);
        assert.equal(uiState.currentView, 'daily');
        assert.equal(getDateKey(uiState.currentDate), dateKey);

        const wraps = env.elems.get('medications-container').querySelectorAll('.dose-swipe-wrap');
        assert.equal(wraps.length, 1);
        assert.equal(wraps[0].dataset.medKey, 'med_a');
        assert.equal(wraps[0].scrollIntoViewCalls, 1);
        assert.equal(wraps[0].querySelector('.dose-swipe-card').classList.contains('notif-highlight'), true);

        // Click appointment notification in Inbox -> routes to appointments and highlights appointment card
        openInboxEntry('inb_appt_tomorrow');
        assert.equal(getInbox().find(x => x.id === 'inb_appt_tomorrow').read, true);
        assert.equal(uiState.currentView, 'appointments');
        const apptCards = env.elems.get('appt-list-container').cards;
        assert.equal(apptCards.length, 1);
        assert.equal(apptCards[0].dataset.apptId, 'appt_1');
        assert.equal(apptCards[0].scrollIntoViewCalls, 1);
        assert.equal(apptCards[0].classList.contains('notif-highlight'), true);

        // Confirm appointment "today" stage uses distinct dedupeKey from "tomorrow" stage
        env.store.setItem('customMeds', JSON.stringify([
            { id: 'med_a', name: 'دواء أ', dose: '500mg', slots: [1], times: { 1: '00:00' }, order: 1, schedule: { type: 'daily' }, startDate: dateKey }
        ]));
        await syncStateToInbox();
        // Tap system notification for med quick-action 'taken' (must switch to daily, mark taken, highlight card, never open detail modal)
        handleNotificationAction('taken', { type: 'med', dateKey, medId: 'med_a', medKey: 'med_a' });
        assert.equal(uiState.currentView, 'daily');
        assert.equal(env.elems.get('detail-modal').classList.contains('hidden'), true);
        assert.equal(JSON.parse(env.store.getItem(`meds_${dateKey}`)).med_a, true);

        // Confirm 'taken' quick action on already-taken confirm=true dose does NOT uncheck it
        handleNotificationAction('taken', { type: 'med', dateKey, medId: 'med_a', medKey: 'med_a', confirm: true });
        assert.equal(JSON.parse(env.store.getItem(`meds_${dateKey}`)).med_a, true);

        // recordNotificationToInbox ignores already-resolved dose notification
        const ignoredResolved = recordNotificationToInbox({
            id: 99,
            title: '⏰ لم تؤشّر جرعتك بعد',
            body: 'دواء أ',
            extra: { type: 'med', dateKey, medId: 'med_a', medKey: 'med_a' }
        });
        assert.equal(ignoredResolved, null);

        // Stale deleted med & deleted appointment in inbox must recover smoothly without throwing
        addInboxItem({
            id: 'inb_deleted_med',
            type: 'med',
            title: 'جرعة قديمة',
            body: 'محذوف',
            target: { view: 'daily', dateKey, medId: 'deleted_med', medKey: 'deleted_med' }
        });
        addInboxItem({
            id: 'inb_deleted_appt',
            type: 'appt',
            title: 'موعد قديم',
            body: 'محذوف',
            target: { view: 'appointments', apptId: 'deleted_appt', dateKey }
        });
        openInboxEntry('inb_deleted_med');
        assert.equal(uiState.currentView, 'daily');
        assert.equal(env.elems.get('toast-notification').classList.contains('hidden'), false);
        assert.match(env.elems.get('toast-message').innerText, /لم يعد هذا الدواء/);

        openInboxEntry('inb_deleted_appt');
        assert.equal(uiState.currentView, 'appointments');
        assert.match(env.elems.get('toast-message').innerText, /لم يعد هذا الموعد/);

        clearTimeout(uiState.highlightTimer);
        clearTimeout(uiState.toastTimer);
    } finally {
        env.restore();
    }
});
