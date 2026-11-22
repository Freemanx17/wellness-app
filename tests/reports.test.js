import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReminders } from '../src/lib/notifications.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { createMemoryStore } from './helpers.js';

test('buildDoctorReport formats adherence, appointments, notes, and disclaimer', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-18',
        wellness_user_name: 'خالد',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'دواء الضغط', dose: '1 قرص', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-18' }
        ]),
        'meds_2026-11-20': JSON.stringify({ custom_1: true }),
        'meds_2026-11-21': JSON.stringify({ custom_1: false }),
        wellness_appointments: JSON.stringify([
            { id: 'appt_1', date: '2026-11-25', time: '10:00', note: 'مراجعة دورية' }
        ]),
        wellness_structured_notes: JSON.stringify([
            { id: 'note_1', date: '2026-11-21', text: 'شعور بتحسن ملحوظ' }
        ])
    });

    const report = buildDoctorReport({
        days: 2,
        now: new Date(2026, 10, 22, 9, 0),
        store
    });

    assert.match(report, /تقرير الالتزام الدوائي — خالد/);
    assert.match(report, /50% \(1 من 2 جرعة\)/);
    assert.match(report, /دواء الضغط: 50%/);
    assert.match(report, /مراجعة دورية/);
    assert.match(report, /شعور بتحسن ملحوظ/);
    assert.match(report, /لا يغني عن التقييم الطبي/);
});

test('buildReminders schedules meds, optional second reminders, and appointments', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-22',
        wellness_rem2: '1',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'دواء', dose: '1 قرص', slots: [1], times: { 1: '10:00' }, order: 1, schedule: { type: 'daily' }, startDate: '2026-11-22', confirm: true }
        ]),
        wellness_appointments: JSON.stringify([
            { id: 'appt_1', date: '2026-11-23', time: '11:00', note: 'فحص' }
        ])
    });

    const now = new Date(2026, 10, 22, 8, 0);
    const reminders = buildReminders({ now, store });

    const medReminders = reminders.filter(r => r.id >= 1000 && r.id < 3000);
    const secondReminders = reminders.filter(r => r.id >= 3000 && r.id < 5000);
    const apptReminders = reminders.filter(r => r.id >= 5000);

    assert.equal(medReminders.length, 30);
    assert.match(medReminders[0].body, /جرعة حساسة/);
    assert.equal(secondReminders.length, 7);
    assert.equal(apptReminders.length, 4);

    store.setItem('wellness_rem2', '0');
    const noSecond = buildReminders({ now, store });
    assert.equal(noSecond.filter(r => r.id >= 3000 && r.id < 5000).length, 0);
});
