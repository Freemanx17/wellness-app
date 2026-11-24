import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBackupJSON, parseBackupJSON, validateBackup } from '../src/lib/backup.js';
import { applyDoseSkipped } from '../src/lib/dose.js';
import { isMirrorKey } from '../src/lib/idb.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { isValidHHMM, isValidYMD, resolveMedIdFromKey } from '../src/lib/storage.js';
import { createMemoryStore } from './helpers.js';

test('validateBackup and parseBackupJSON reject prototype pollution keys and oversized strings while accepting valid backups', () => {
    const validStore = createMemoryStore({
        wellness_first_use: '2026-11-01',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'دوليبيران', dose: '500mg', slots: [1, 2], order: 1 }
        ])
    });
    const validJson = buildBackupJSON(validStore);
    assert.equal(parseBackupJSON(validJson).ok, true);

    const pollutedTop = '{"app":"Wellness","version":4,"data":{"__proto__":{"admin":true},"customMeds":"[]"}}';
    assert.deepEqual(parseBackupJSON(pollutedTop), { ok: false, reason: 'invalid' });

    const pollutedNested = JSON.stringify({
        app: 'Wellness',
        version: 4,
        data: {
            wellness_modules: '{"__proto__":true,"water":true}'
        }
    });
    assert.deepEqual(parseBackupJSON(pollutedNested), { ok: false, reason: 'invalid' });

    const oversizedMed = validateBackup({
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'Med', dose: 'x'.repeat(250), slots: [1], order: 1 }
        ])
    });
    assert.equal(oversizedMed, null);
});

test('resolveMedIdFromKey and buildDoctorReport resolve multi-slot skipped doses to real medication name', () => {
    const meds = [
        { id: 'custom_1732450000000', name: 'ميتفورمين', dose: '500mg', slots: [1, 2], times: { 1: '08:00', 2: '13:00' }, order: 1, schedule: { type: 'daily' }, startDate: '2026-11-15' }
    ];
    assert.equal(resolveMedIdFromKey('custom_1732450000000', meds), 'custom_1732450000000');
    assert.equal(resolveMedIdFromKey('custom_1732450000000_2', meds), 'custom_1732450000000');
    assert.equal(resolveMedIdFromKey('custom_1732450000000__2', meds), 'custom_1732450000000');

    const store = createMemoryStore({
        wellness_first_use: '2026-11-15',
        customMeds: JSON.stringify(meds)
    });
    const now = new Date(2026, 10, 22, 14, 0);
    applyDoseSkipped('2026-11-21', { id: 'custom_1732450000000', key: 'custom_1732450000000_2' }, 'forgot', { now, store });

    const report = buildDoctorReport({ days: 7, now, store, lang: 'ar' });
    assert.match(report, /ميتفورمين — نسيان/);
    assert.equal(report.includes('custom_1732450000000_2'), false);
});

test('shared validators and isMirrorKey handle valid, invalid, and special mirror keys accurately', () => {
    assert.equal(isValidYMD('2026-02-28'), true);
    assert.equal(isValidYMD('2026-02-30'), false);
    assert.equal(isValidYMD('bad-date'), false);

    assert.equal(isValidHHMM('00:00'), true);
    assert.equal(isValidHHMM('23:59'), true);
    assert.equal(isValidHHMM('24:00'), false);
    assert.equal(isValidHHMM('12:60'), false);

    assert.equal(isMirrorKey('customMeds'), true);
    assert.equal(isMirrorKey('wellness_pin_hash'), true);
    assert.equal(isMirrorKey('wellness_pin_lockout'), true);
    assert.equal(isMirrorKey('wellness_setup_done'), true);
    assert.equal(isMirrorKey('wellness_inbox_synced'), false);
});

test('PIN lock overlay blocks hardware back and background actions, and bumpActivity throttles rapid scroll churn', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevMM = globalThis.matchMedia;

    const makeClassList = (initial = '') => {
        const set = new Set(initial.split(/\s+/).filter(Boolean));
        return {
            add: (...c) => c.forEach((x) => x && set.add(x)),
            remove: (...c) => c.forEach((x) => set.delete(x)),
            toggle: (x, force) => (force === undefined ? (set.has(x) ? (set.delete(x), false) : (set.add(x), true)) : (force ? (set.add(x), true) : (set.delete(x), false))),
            contains: (x) => set.has(x)
        };
    };

    const pinOverlay = { id: 'pin-lock-overlay', classList: makeClassList('') };
    const pinNew = { value: '1234' };
    const pinConf = { value: '1234' };
    const dailyView = { id: 'view-daily', classList: makeClassList('') };
    const settingsView = { id: 'view-settings', classList: makeClassList('hidden') };
    const elems = new Map([
        ['pin-lock-overlay', pinOverlay],
        ['pin-new-input', pinNew],
        ['pin-confirm-input', pinConf],
        ['view-daily', dailyView],
        ['view-settings', settingsView]
    ]);

    const docListeners = new Map();
    let matchMediaCalls = 0;

    globalThis.localStorage = createMemoryStore();
    globalThis.matchMedia = () => {
        matchMediaCalls++;
        return { matches: false, addEventListener() {} };
    };
    globalThis.document = {
        hidden: false,
        documentElement: { classList: makeClassList(''), style: { setProperty() {} } },
        getElementById: (id) => elems.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: (ev, fn) => {
            if (!docListeners.has(ev)) docListeners.set(ev, []);
            docListeners.get(ev).push(fn);
        }
    };
    globalThis.window = {
        addEventListener() {},
        scrollTo() {},
        matchMedia: globalThis.matchMedia,
        localStorage: globalThis.localStorage
    };

    const { bindEvents, handleHardwareBack } = await import('../src/lib/ui.js');
    const { clearBackupBoxes, uiState } = await import('../src/views/shared.js');
    const { bumpActivity } = await import('../src/views/settings.js');

    try {
        uiState.currentView = 'settings';
        // While PIN overlay is visible (not hidden), handleHardwareBack must return true without switching views
        assert.equal(handleHardwareBack(), true);
        assert.equal(uiState.currentView, 'settings');

        // Background click action & Escape must be blocked while PIN lock is visible
        bindEvents();
        let prevented = false;
        (docListeners.get('click') || []).forEach(fn => fn({
            target: { closest: () => ({ dataset: { action: 'switch-view', view: 'daily' } }) }
        }));
        assert.equal(uiState.currentView, 'settings');
        (docListeners.get('keydown') || []).forEach(fn => fn({
            key: 'Escape',
            target: {},
            preventDefault() { prevented = true; }
        }));
        assert.equal(prevented, false);

        // clearBackupBoxes clears PIN setup fields as well
        clearBackupBoxes();
        assert.equal(pinNew.value, '');
        assert.equal(pinConf.value, '');

        // bumpActivity throttles rapid repeated events within 5 seconds
        clearTimeout(uiState.idleTimer);
        uiState.idleTimer = null;
        uiState.lastActivityAt = 0;
        uiState.isIdle = false;
        matchMediaCalls = 0;
        bumpActivity();
        bumpActivity();
        bumpActivity();
        assert.equal(matchMediaCalls, 1);
    } finally {
        clearTimeout(uiState.idleTimer);
        uiState.idleTimer = null;
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.matchMedia = prevMM;
    }
});
