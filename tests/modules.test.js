import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBackupCode, decodeBackupCode, validateBackup } from '../src/lib/backup.js';
import {
    addHealthMetric,
    addWater,
    deleteHealthMetric,
    getHealthMetrics,
    getModules,
    getWaterConfig,
    getWaterForDate,
    isModuleEnabled,
    saveWaterConfig,
    setModuleEnabled
} from '../src/lib/modules.js';
import { buildReminders } from '../src/lib/notifications.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { createMemoryStore } from './helpers.js';

test('modules default optional features to false and hiding preserves saved data', () => {
    const store = createMemoryStore();
    const defaults = getModules(store);
    assert.equal(defaults.water, false);
    assert.equal(defaults.metrics, false);
    assert.equal(defaults.streak, true);

    setModuleEnabled('water', true, store);
    setModuleEnabled('metrics', true, store);
    addWater('2026-11-22', 500, store);
    addHealthMetric({ type: 'bp', value: '120/80', date: '2026-11-22', time: '09:00' }, store);

    // Disable both modules
    setModuleEnabled('water', false, store);
    setModuleEnabled('metrics', false, store);
    assert.equal(isModuleEnabled('water', store), false);
    assert.equal(isModuleEnabled('metrics', store), false);

    // Data must still be preserved
    assert.equal(getWaterForDate('2026-11-22', store), 500);
    assert.equal(getHealthMetrics(store).length, 1);

    // Re-enabling restores access immediately
    setModuleEnabled('water', true, store);
    assert.equal(getWaterForDate('2026-11-22', store), 500);
});

test('water tracking clamps values and schedules notifications only when module and reminder are enabled', () => {
    const store = createMemoryStore({ wellness_first_use: '2026-11-22' });
    const now = new Date(2026, 10, 22, 7, 0, 0);

    saveWaterConfig({ goalMl: 2500, cupMl: 250, remind: true, everyHours: 3, startTime: '08:00', endTime: '20:00' }, store);
    const cfg = getWaterConfig(store);
    assert.equal(cfg.goalMl, 2500);
    assert.equal(cfg.everyHours, 3);

    // Module OFF => zero water reminders
    const offReminders = buildReminders({ now, store });
    assert.equal(offReminders.filter(r => r.id >= 7000).length, 0);

    // Module ON => water reminders scheduled
    setModuleEnabled('water', true, store);
    const onReminders = buildReminders({ now, store });
    const waterReminders = onReminders.filter(r => r.id >= 7000);
    assert.ok(waterReminders.length > 0 && waterReminders.length <= 20);

    assert.equal(addWater('2026-11-22', 250, store), 250);
    assert.equal(addWater('2026-11-22', -500, store), 0);
});

test('health metrics appear in doctor report only when metrics module is enabled', () => {
    const store = createMemoryStore({ wellness_first_use: '2026-11-20' });
    const now = new Date(2026, 10, 22, 10, 0, 0);

    const added = addHealthMetric({ type: 'glucose', value: '104', date: '2026-11-21', time: '08:30', note: 'صائم' }, store);
    assert.ok(added && added.id);

    const hiddenReport = buildDoctorReport({ days: 5, now, store, lang: 'ar' });
    assert.equal(hiddenReport.includes('104 mg/dL'), false);

    setModuleEnabled('metrics', true, store);
    const visibleReport = buildDoctorReport({ days: 5, now, store, lang: 'ar' });
    assert.ok(visibleReport.includes('104 mg/dL'));
    assert.ok(visibleReport.includes('صائم'));

    deleteHealthMetric(added.id, store);
    assert.equal(getHealthMetrics(store).length, 0);
});

test('backup preserves and validates Phase 3 keys safely', () => {
    const store = createMemoryStore({ wellness_first_use: '2026-11-22' });
    setModuleEnabled('water', true, store);
    saveWaterConfig({ goalMl: 2200, cupMl: 300, remind: false, everyHours: 2, startTime: '09:00', endTime: '20:00' }, store);
    addWater('2026-11-22', 600, store);
    addHealthMetric({ type: 'weight', value: '70', date: '2026-11-22', time: '07:30' }, store);

    const decoded = decodeBackupCode(buildBackupCode(store));
    assert.equal(decoded.ok, true);
    assert.ok(decoded.data.wellness_modules);
    assert.ok(decoded.data.wellness_water_cfg);
    assert.ok(decoded.data.wellness_water_logs);
    assert.ok(decoded.data.wellness_health_metrics);

    assert.equal(validateBackup({ wellness_modules: JSON.stringify({ water: 'yes' }) }), null);
    assert.equal(validateBackup({ wellness_water_logs: JSON.stringify({ '2026-11-22': -10 }) }), null);
    assert.equal(validateBackup({ wellness_health_metrics: JSON.stringify([{ bad: 1 }]) }), null);
});
