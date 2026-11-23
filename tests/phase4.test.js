import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyBackupSnapshot,
    buildBackupJSON,
    parseBackupJSON,
    validateBackup
} from '../src/lib/backup.js';
import {
    applyDoseSkipped,
    applyDoseTaken,
    getDoseMeta,
    getInventoryStatus,
    updateDoseTakenTime
} from '../src/lib/dose.js';
import { hashPin, verifyPin } from '../src/lib/idb.js';
import { buildReminders } from '../src/lib/notifications.js';
import { buildDoctorReport, buildPrintableReportHtml } from '../src/lib/reports.js';
import { createMemoryStore } from './helpers.js';

test('applyDoseTaken decrements & restores stock and records actual intake time', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-20',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'دواء', dose: '1 قرص', slots: [1], order: 1, stock: 10, lowStockAt: 5, schedule: { type: 'daily' }, startDate: '2026-11-20' }
        ])
    });
    const med = { id: 'custom_1', key: 'custom_1' };

    const checked = applyDoseTaken('2026-11-22', med, true, { takenAt: '08:17', store });
    assert.equal(checked, true);
    assert.equal(JSON.parse(store.getItem('customMeds'))[0].stock, 9);
    assert.deepEqual(getDoseMeta('2026-11-22', 'custom_1', store), { status: 'taken', takenAt: '08:17' });

    assert.equal(updateDoseTakenTime('2026-11-22', 'custom_1', '08:45', store), true);
    assert.equal(getDoseMeta('2026-11-22', 'custom_1', store).takenAt, '08:45');

    const unchecked = applyDoseTaken('2026-11-22', med, false, { store });
    assert.equal(unchecked, false);
    assert.equal(JSON.parse(store.getItem('customMeds'))[0].stock, 10);
    assert.equal(getDoseMeta('2026-11-22', 'custom_1', store), null);
});

test('applyDoseSkipped logs reason without marking dose taken and restores stock if previously taken', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-20',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'دواء', dose: '1 قرص', slots: [1], order: 1, stock: 5, schedule: { type: 'daily' }, startDate: '2026-11-20' }
        ])
    });
    const med = { id: 'custom_1', key: 'custom_1' };

    applyDoseTaken('2026-11-22', med, true, { store });
    assert.equal(JSON.parse(store.getItem('customMeds'))[0].stock, 4);

    const skipped = applyDoseSkipped('2026-11-22', med, 'side_effects', { store });
    assert.equal(skipped.status, 'skipped');
    assert.equal(skipped.reason, 'side_effects');
    assert.equal(JSON.parse(store.getItem('meds_2026-11-22')).custom_1, false);
    assert.equal(JSON.parse(store.getItem('customMeds'))[0].stock, 5);
});

test('getInventoryStatus detects out-of-stock, low-stock, expired, and expiring-soon states', () => {
    const now = new Date(2026, 10, 22);
    const low = getInventoryStatus({ stock: 3, lowStockAt: 5, expiryDate: '2026-11-30' }, now);
    assert.equal(low.isLow, true);
    assert.equal(low.isOut, false);
    assert.equal(low.isExpiringSoon, true);
    assert.equal(low.daysToExpiry, 8);
    assert.equal(low.hasAlert, true);

    const outExp = getInventoryStatus({ stock: 0, lowStockAt: 5, expiryDate: '2026-11-20' }, now);
    assert.equal(outExp.isOut, true);
    assert.equal(outExp.isExpired, true);
    assert.equal(outExp.hasAlert, true);

    const healthy = getInventoryStatus({ stock: 20, lowStockAt: 5, expiryDate: '2027-05-01' }, now);
    assert.equal(healthy.hasAlert, false);
});

test('PIN hashing and verification roundtrip succeeds and rejects wrong PIN', async () => {
    const hash = await hashPin('4829');
    assert.ok(hash.startsWith('sha256:') || hash.startsWith('fb:'));
    assert.equal(await verifyPin('4829', hash), true);
    assert.equal(await verifyPin('0000', hash), false);
});

test('JSON backup export/import validates wellness_dose_logs and excludes PIN hash', () => {
    const store = createMemoryStore({
        wellness_pin_hash: 'sha256:secret',
        wellness_first_use: '2026-11-18',
        customMeds: JSON.stringify([{ id: 'custom_1', name: 'A', dose: '1', slots: [1], order: 1 }]),
        wellness_dose_logs: JSON.stringify({
            '2026-11-21': { custom_1: { status: 'skipped', reason: 'forgot', at: '09:00' } }
        })
    });

    const json = buildBackupJSON(store);
    const parsedWrap = JSON.parse(json);
    assert.equal(parsedWrap.app, 'Wellness');
    assert.equal(parsedWrap.data.wellness_pin_hash, undefined);

    const res = parseBackupJSON(json);
    assert.equal(res.ok, true);
    assert.ok(res.data.wellness_dose_logs);

    assert.equal(validateBackup({ wellness_dose_logs: JSON.stringify({ bad: {} }) }), null);

    const targetStore = createMemoryStore({ wellness_pin_hash: 'sha256:keep_me' });
    assert.equal(applyBackupSnapshot(res.data, targetStore), true);
    assert.equal(targetStore.getItem('wellness_pin_hash'), 'sha256:keep_me');
});

test('buildReminders adds MED_DOSE actionTypeId/extra and skips explicitly skipped doses', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-22',
        wellness_rem2: '0',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'دواء', dose: '1', slots: [1], times: { 1: '10:00' }, order: 1, schedule: { type: 'daily' }, startDate: '2026-11-22' }
        ]),
        wellness_dose_logs: JSON.stringify({
            '2026-11-22': { custom_1: { status: 'skipped', reason: 'doctor_advice', at: '09:00' } }
        })
    });

    const now = new Date(2026, 10, 22, 8, 0);
    const reminders = buildReminders({ now, store });
    const todayMed = reminders.find(r => r.extra && r.extra.dateKey === '2026-11-22');
    assert.equal(todayMed, undefined);

    const tomorrowMed = reminders.find(r => r.extra && r.extra.dateKey === '2026-11-23');
    assert.ok(tomorrowMed);
    assert.equal(tomorrowMed.actionTypeId, 'MED_DOSE');
    assert.equal(tomorrowMed.extra.medKey, 'custom_1');
});

test('Doctor report includes skipped dose reasons and printable HTML escapes unsafe tags', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-18',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'أسبرين', dose: '1 قرص', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-18' }
        ]),
        'meds_2026-11-21': JSON.stringify({ custom_1: false }),
        wellness_dose_logs: JSON.stringify({
            '2026-11-21': { custom_1: { status: 'skipped', reason: 'out_of_stock', at: '08:30' } }
        })
    });

    const report = buildDoctorReport({ days: 2, now: new Date(2026, 10, 22, 9, 0), store });
    assert.match(report, /الجرعات المتخطّاة وأسبابها/);
    assert.match(report, /أسبرين — نفاد الدواء/);

    const html = buildPrintableReportHtml('<script>alert(1)</script>', 'en');
    assert.match(html, /dir="ltr"/);
    assert.doesNotMatch(html, /<script>alert/);
    assert.match(html, /&lt;script&gt;/);
});
