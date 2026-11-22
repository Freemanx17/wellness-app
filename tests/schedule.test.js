import test from 'node:test';
import assert from 'node:assert/strict';
import {
    computeStats,
    computeStreak,
    expandSlots,
    getMedsForDate,
    getMedsForWeekday,
    medOccursOn,
    nextOccurrence
} from '../src/lib/schedule.js';
import { createMemoryStore } from './helpers.js';

test('medOccursOn handles daily, startDate, and durationDays boundaries', () => {
    const med = {
        id: 'custom_1',
        name: 'فيتامين د',
        schedule: { type: 'daily' },
        startDate: '2026-11-10',
        durationDays: 5
    };
    assert.equal(medOccursOn(med, new Date(2026, 10, 9)), false);
    assert.equal(medOccursOn(med, new Date(2026, 10, 10)), true);
    assert.equal(medOccursOn(med, new Date(2026, 10, 14)), true);
    assert.equal(medOccursOn(med, new Date(2026, 10, 15)), false);
});

test('medOccursOn handles weekdays schedule', () => {
    const med = {
        id: 'custom_2',
        name: 'جرعة أسبوعية',
        schedule: { type: 'weekdays' },
        days: [1, 4],
        startDate: '2026-11-01'
    };
    assert.equal(medOccursOn(med, new Date(2026, 10, 2)), true); // Monday
    assert.equal(medOccursOn(med, new Date(2026, 10, 3)), false); // Tuesday
    assert.equal(medOccursOn(med, new Date(2026, 10, 5)), true); // Thursday
});

test('medOccursOn handles monthly schedule including short months (day 31)', () => {
    const med = {
        id: 'custom_3',
        name: 'حقنة شهرية',
        schedule: { type: 'monthly', dayOfMonth: 31 },
        startDate: '2024-01-01'
    };
    assert.equal(medOccursOn(med, new Date(2024, 0, 31)), true);
    assert.equal(medOccursOn(med, new Date(2024, 1, 29)), true); // 2024 leap year Feb
    assert.equal(medOccursOn(med, new Date(2024, 1, 28)), false);
    assert.equal(medOccursOn(med, new Date(2026, 1, 28)), true); // 2026 non-leap Feb
    assert.equal(medOccursOn(med, new Date(2026, 3, 30)), true); // April has 30 days
});

test('medOccursOn handles interval schedule', () => {
    const med = {
        id: 'custom_4',
        name: 'دواء كل 3 أيام',
        schedule: { type: 'interval', every: 3 },
        startDate: '2026-11-01'
    };
    assert.equal(medOccursOn(med, new Date(2026, 10, 1)), true);
    assert.equal(medOccursOn(med, new Date(2026, 10, 2)), false);
    assert.equal(medOccursOn(med, new Date(2026, 10, 3)), false);
    assert.equal(medOccursOn(med, new Date(2026, 10, 4)), true);
    assert.equal(medOccursOn(med, new Date(2026, 10, 7)), true);
});

test('expandSlots creates independent keys for multi-slot medications', () => {
    const expanded = expandSlots({
        id: 'custom_10',
        name: 'مضاد',
        dose: 'قرص',
        slots: [1, 3],
        times: { 1: '07:30', 3: '22:00' }
    });
    assert.equal(expanded.length, 2);
    assert.equal(expanded[0].key, 'custom_10');
    assert.equal(expanded[0].time, '07:30');
    assert.equal(expanded[1].key, 'custom_10_3');
    assert.equal(expanded[1].time, '22:00');
});

test('getMedsForDate respects START_DATE and sorts by slot order', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-10',
        customMeds: JSON.stringify([
            { id: 'custom_a', name: 'دواء مسائي', dose: '1', slots: [3], order: 3, schedule: { type: 'daily' }, startDate: '2026-11-10' },
            { id: 'custom_b', name: 'دواء صباحي', dose: '1', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-10' }
        ])
    });

    assert.equal(getMedsForDate(new Date(2026, 10, 9), { store }).length, 0);
    const list = getMedsForDate(new Date(2026, 10, 10), { store });
    assert.equal(list.length, 2);
    assert.equal(list[0].id, 'custom_b');
    assert.equal(list[1].id, 'custom_a');
});

test('getMedsForWeekday excludes monthly/interval and expired meds', () => {
    const store = createMemoryStore({
        customMeds: JSON.stringify([
            { id: 'custom_d', name: 'يومي', dose: '1', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-01' },
            { id: 'custom_m', name: 'شهري', dose: '1', slots: [1], order: 1, schedule: { type: 'monthly', dayOfMonth: 15 }, startDate: '2026-11-01' },
            { id: 'custom_exp', name: 'منتهي', dose: '1', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-01', durationDays: 3 }
        ])
    });
    const list = getMedsForWeekday(1, { store, now: new Date(2026, 10, 10) });
    assert.deepEqual(list.map(x => x.id), ['custom_d']);
});

test('computeStreak counts consecutive complete days and allows incomplete today', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-18',
        customMeds: JSON.stringify([
            { id: 'custom_s', name: 'دواء', dose: '1', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-18' }
        ]),
        'meds_2026-11-19': JSON.stringify({ custom_s: true }),
        'meds_2026-11-20': JSON.stringify({ custom_s: true }),
        'meds_2026-11-21': JSON.stringify({ custom_s: true })
    });
    const streak = computeStreak({ now: new Date(2026, 10, 22), store });
    assert.equal(streak, 3);
});

test('nextOccurrence advances to next scheduled day when all slots today are taken', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-20',
        customMeds: JSON.stringify([
            { id: 'custom_n', name: 'دواء', dose: '1', slots: [1, 3], order: 1, schedule: { type: 'interval', every: 2 }, startDate: '2026-11-20' }
        ]),
        'meds_2026-11-22': JSON.stringify({ custom_n: true, custom_n_3: false })
    });

    const partial = nextOccurrence('custom_n', { now: new Date(2026, 10, 22), store });
    assert.equal(partial.i, 0);

    store.setItem('meds_2026-11-22', JSON.stringify({ custom_n: true, custom_n_3: true }));
    const done = nextOccurrence('custom_n', { now: new Date(2026, 10, 22), store });
    assert.equal(done.i, 2);
});

test('computeStats calculates totals and best streak accurately', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-19',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'أ', dose: '1', slots: [1], order: 1, schedule: { type: 'daily' }, startDate: '2026-11-19' }
        ]),
        'meds_2026-11-19': JSON.stringify({ custom_1: true }),
        'meds_2026-11-20': JSON.stringify({ custom_1: true }),
        'meds_2026-11-21': JSON.stringify({ custom_1: false })
    });
    const st = computeStats(3, { now: new Date(2026, 10, 22), store });
    assert.equal(st.T, 3);
    assert.equal(st.D, 2);
    assert.equal(st.best, 2);
});
