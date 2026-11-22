import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBackupCode, decodeBackupCode, validateBackup } from '../src/lib/backup.js';
import { getLang, setLang, t } from '../src/lib/i18n.js';
import { buildReminders } from '../src/lib/notifications.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { createMemoryStore } from './helpers.js';

test('i18n defaults to ar and resolves interpolated translations for ar, fr, and en', () => {
    const store = createMemoryStore();
    assert.equal(getLang(store), 'ar');

    assert.equal(t('medsCountLabel', { n: 3 }, 'ar'), '3 أدوية');
    assert.equal(t('medsCountLabel', { n: 3 }, 'fr'), '3 médicament(s)');
    assert.equal(t('medsCountLabel', { n: 3 }, 'en'), '3 meds');

    assert.equal(setLang('fr', store), 'fr');
    assert.equal(getLang(store), 'fr');

    assert.equal(setLang('invalid', store), 'ar');
    assert.equal(getLang(store), 'ar');
});

test('doctor report and notifications support fr and en while keeping ar default', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-10',
        wellness_user_name: 'Karim',
        customMeds: JSON.stringify([
            {
                id: 'custom_1',
                name: 'Vitamin D',
                dose: '1 tab',
                slots: [1],
                times: { 1: '08:00' },
                order: 1,
                schedule: { type: 'daily' },
                days: [0, 1, 2, 3, 4, 5, 6]
            }
        ])
    });

    const now = new Date(2026, 10, 20, 7, 0, 0);
    const frReport = buildDoctorReport({ days: 7, now, store, lang: 'fr' });
    assert.ok(frReport.includes("Rapport d'observance — Karim"));

    const enReport = buildDoctorReport({ days: 7, now, store, lang: 'en' });
    assert.ok(enReport.includes('Medication Adherence Report — Karim'));

    const enReminders = buildReminders({ now, store, lang: 'en' });
    assert.ok(enReminders.some(r => r.title.includes('Time for your medication')));
});

test('backup validation accepts wellness_lang and wellness_high_contrast and preserves legacy backups', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-01',
        wellness_lang: 'en',
        wellness_high_contrast: '1'
    });
    const code = buildBackupCode(store);
    const decoded = decodeBackupCode(code);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.data.wellness_lang, 'en');
    assert.equal(decoded.data.wellness_high_contrast, '1');

    assert.equal(validateBackup({ wellness_lang: 'de' }), null);
    assert.equal(validateBackup({ wellness_high_contrast: '2' }), null);

    // Legacy backup without Phase 2 keys must still decode cleanly
    const legacy = validateBackup({
        wellness_first_use: '2026-10-01',
        darkMode: 'true'
    });
    assert.deepEqual(legacy, {
        wellness_first_use: '2026-10-01',
        darkMode: 'true'
    });
});
