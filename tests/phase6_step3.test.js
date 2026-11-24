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
    assert.deepEqual(res.applied, [1]);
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
