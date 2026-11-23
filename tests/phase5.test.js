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
import { refillMedStock } from '../src/lib/dose.js';
import { addHealthMetric, getMetricsSummary } from '../src/lib/modules.js';
import { BLOOD_TYPES, getMedProfile, hasMedProfileData, saveMedProfile } from '../src/lib/profile.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { createMemoryStore } from './helpers.js';

test('saveMedProfile & getMedProfile sanitize blood types, trim strings, and detect populated data', () => {
    const store = createMemoryStore();
    assert.equal(hasMedProfileData(getMedProfile(store)), false);
    assert.ok(BLOOD_TYPES.includes('O+'));

    const saved = saveMedProfile({
        bloodType: 'INVALID',
        allergies: '  البنسلين  ',
        conditions: '  ضغط الدم  ',
        emergencyName: '  د. أحمد  ',
        emergencyPhone: '  0550123456  '
    }, store);

    assert.equal(saved.bloodType, '');
    assert.equal(saved.allergies, 'البنسلين');
    assert.equal(saved.conditions, 'ضغط الدم');
    assert.equal(saved.emergencyName, 'د. أحمد');
    assert.equal(saved.emergencyPhone, '0550123456');
    assert.equal(hasMedProfileData(saved), true);

    const updated = saveMedProfile({ ...saved, bloodType: 'AB+' }, store);
    assert.equal(updated.bloodType, 'AB+');
    assert.equal(getMedProfile(store).bloodType, 'AB+');
});

test('refillMedStock increments stock from numeric or null baseline and rejects invalid inputs', () => {
    const store = createMemoryStore({
        customMeds: JSON.stringify([
            { id: 'c1', name: 'دواء 1', stock: 4 },
            { id: 'c2', name: 'دواء 2', stock: null }
        ])
    });

    assert.equal(refillMedStock('c1', 20, store), 24);
    assert.equal(refillMedStock('c2', 15, store), 15);
    assert.equal(refillMedStock('c1', 0, store), null);
    assert.equal(refillMedStock('c1', -5, store), null);
    assert.equal(refillMedStock('missing', 10, store), null);

    const meds = JSON.parse(store.getItem('customMeds'));
    assert.equal(meds[0].stock, 24);
    assert.equal(meds[1].stock, 15);
});

test('getMetricsSummary computes latest, average, min and max for numeric metrics and systolic/diastolic BP averages', () => {
    const store = createMemoryStore();
    assert.equal(getMetricsSummary('glucose', store), null);

    addHealthMetric({ type: 'glucose', value: '110', date: '2026-11-20', time: '08:00' }, store);
    addHealthMetric({ type: 'glucose', value: '140', date: '2026-11-21', time: '08:00' }, store);
    addHealthMetric({ type: 'glucose', value: '125', date: '2026-11-22', time: '08:00' }, store);

    const gSum = getMetricsSummary('glucose', store);
    assert.equal(gSum.count, 3);
    assert.equal(gSum.latest.value, '125');
    assert.equal(gSum.avgText, '125');
    assert.equal(gSum.min, 110);
    assert.equal(gSum.max, 140);

    addHealthMetric({ type: 'bp', value: '120/80', date: '2026-11-21', time: '09:00' }, store);
    addHealthMetric({ type: 'bp', value: '130/84', date: '2026-11-22', time: '09:00' }, store);

    const bpSum = getMetricsSummary('bp', store);
    assert.equal(bpSum.count, 2);
    assert.equal(bpSum.latest.value, '130/84');
    assert.equal(bpSum.avgText, '125/82');
});

test('Doctor report includes medical profile section in Arabic and English when populated', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-20',
        wellness_med_profile: JSON.stringify({
            bloodType: 'A+',
            allergies: 'Penicillin',
            conditions: 'Hypertension',
            emergencyName: 'Karim',
            emergencyPhone: '0550112233'
        })
    });

    const ar = buildDoctorReport({ days: 7, now: new Date(2026, 10, 22, 10, 0), store, lang: 'ar' });
    assert.match(ar, /البطاقة الطبية/);
    assert.match(ar, /فصيلة الدم: A\+/);
    assert.match(ar, /الحساسية: Penicillin/);

    const en = buildDoctorReport({ days: 7, now: new Date(2026, 10, 22, 10, 0), store, lang: 'en' });
    assert.match(en, /Medical Profile/);
    assert.match(en, /Blood Type: A\+/);
    assert.match(en, /Emergency Contact: Karim — 0550112233/);
});

test('Backup export/import preserves valid wellness_med_profile and rejects invalid profile payloads', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-20',
        wellness_med_profile: JSON.stringify({
            bloodType: 'O-',
            allergies: 'Aspirin',
            conditions: 'Asthma',
            emergencyName: 'Nadia',
            emergencyPhone: '0661001122'
        })
    });

    const json = buildBackupJSON(store);
    const parsedJson = parseBackupJSON(json);
    assert.equal(parsedJson.ok, true);

    const code = buildBackupCode(store);
    const parsedCode = decodeBackupCode(code);
    assert.equal(parsedCode.ok, true);

    const restored = createMemoryStore();
    assert.equal(applyBackupSnapshot(parsedCode.data, restored), true);
    assert.deepEqual(getMedProfile(restored), {
        bloodType: 'O-',
        allergies: 'Aspirin',
        conditions: 'Asthma',
        emergencyName: 'Nadia',
        emergencyPhone: '0661001122'
    });

    assert.equal(validateBackup({ wellness_med_profile: 'not-json' }), null);
    assert.equal(validateBackup({ wellness_med_profile: JSON.stringify(['bad']) }), null);
    assert.equal(validateBackup({ wellness_med_profile: JSON.stringify({ bloodType: 'Z+' }) }), null);
});
