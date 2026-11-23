import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyBackupSnapshot,
    buildBackupJSON,
    decodeBackupCode,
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
import {
    addInboxItem,
    clearInbox,
    deleteInboxItem,
    getInbox,
    getUnreadInboxCount,
    markAllInboxRead,
    markInboxRead,
    MAX_INBOX_ITEMS
} from '../src/lib/inbox.js';
import { buildReminders } from '../src/lib/notifications.js';
import { buildDoctorReport, buildPrintableReportHtml } from '../src/lib/reports.js';
import { expandSlots, medOccursOn } from '../src/lib/schedule.js';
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

test('Notification inbox orders newest first, deduplicates keys, evicts oldest past 50 items, and supports read/delete/clear', () => {
    const store = createMemoryStore();
    assert.equal(MAX_INBOX_ITEMS, 50);

    for (let i = 1; i <= 52; i++) {
        addInboxItem({
            id: `n_${i}`,
            dedupeKey: `key_${i}`,
            type: 'med',
            title: `تنبيه ${i}`,
            body: `جرعة ${i}`,
            createdAt: 1000 + i,
            target: { view: 'daily', dateKey: '2026-11-22', medId: 'custom_1' }
        }, store);
    }

    const list = getInbox(store);
    assert.equal(list.length, 50);
    assert.equal(list[0].id, 'n_52');
    assert.equal(list[49].id, 'n_3');
    assert.equal(list.some(x => x.id === 'n_1' || x.id === 'n_2'), false);
    assert.equal(getUnreadInboxCount(store), 50);

    const dup = addInboxItem({
        id: 'n_dup',
        dedupeKey: 'key_52',
        type: 'med',
        title: 'مكرر',
        body: 'مكرر',
        createdAt: 9999
    }, store);
    assert.equal(dup, null);
    assert.equal(getInbox(store).length, 50);

    assert.equal(markInboxRead('n_52', store), true);
    assert.equal(getUnreadInboxCount(store), 49);

    assert.equal(markAllInboxRead(store), true);
    assert.equal(getUnreadInboxCount(store), 0);

    assert.equal(deleteInboxItem('n_51', store), true);
    assert.equal(getInbox(store).length, 49);

    clearInbox(store);
    assert.equal(getInbox(store).length, 0);
});

test('Backup validates and restores wellness_inbox notifications', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-22',
        wellness_inbox: JSON.stringify([
            { id: 'inb_1', type: 'appt', title: 'موعد', body: '10:00', createdAt: 1700000000000, read: false, target: { view: 'appointments' } }
        ])
    });

    const json = buildBackupJSON(store);
    const parsed = parseBackupJSON(json);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.data.wellness_inbox);
    assert.equal(validateBackup({ wellness_inbox: 'not-an-array' }), null);

    const target = createMemoryStore();
    assert.equal(applyBackupSnapshot(parsed.data, target), true);
    assert.equal(getInbox(target).length, 1);
    assert.equal(getInbox(target)[0].id, 'inb_1');
});

test('parseBackupJSON and validateBackup reject wrong-app, invalid numbers, bad dates, and corrupted inputs without crashing', () => {
    assert.equal(parseBackupJSON('not json at all %PDF-1.4').ok, false);
    assert.equal(parseBackupJSON(JSON.stringify({ app: 'OtherApp', data: { wellness_user_name: 'Ali' } })).ok, false);
    assert.equal(parseBackupJSON(JSON.stringify({ unknownKey: '123' })).ok, false);
    assert.equal(parseBackupJSON(JSON.stringify({ wellness_first_use: '2026-02-31' })).ok, false);

    // Invalid slot, negative stock, zero interval, out-of-range monthly day, non-boolean med state
    assert.equal(validateBackup({
        customMeds: JSON.stringify([{ id: 'c1', name: 'Med', slots: [99] }])
    }), null);
    assert.equal(validateBackup({
        customMeds: JSON.stringify([{ id: 'c1', name: 'Med', stock: -5 }])
    }), null);
    assert.equal(validateBackup({
        customMeds: JSON.stringify([{ id: 'c1', name: 'Med', schedule: { type: 'interval', every: 0 } }])
    }), null);
    assert.equal(validateBackup({
        customMeds: JSON.stringify([{ id: 'c1', name: 'Med', schedule: { type: 'monthly', dayOfMonth: 45 } }])
    }), null);
    assert.equal(validateBackup({
        'meds_2026-11-22': JSON.stringify({ c1: 'yes' })
    }), null);

    // Runtime schedule guards stay crash-free even on corrupted storage objects
    assert.equal(expandSlots({ id: 'x', name: 'X', slots: 'bad', order: 99 }).length, 1);
    assert.equal(medOccursOn({ id: 'x', schedule: { type: 'interval', every: 0 }, startDate: '2026-11-22' }, new Date(2026, 10, 22)), false);
    assert.equal(medOccursOn({ id: 'x', schedule: { type: 'monthly', dayOfMonth: 'NaN' } }, new Date(2026, 10, 22)), false);

    // Pasted Base64 backup code uses the exact same strict validation
    const badB64 = Buffer.from(JSON.stringify({ customMeds: JSON.stringify([{ id: 'c1', name: 'Med', slots: [99] }]) })).toString('base64');
    assert.equal(decodeBackupCode(badB64).ok, false);
});


