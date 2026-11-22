import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBackupSnapshot, buildBackupCode, decodeBackupCode, validateBackup } from '../src/lib/backup.js';
import { createMemoryStore } from './helpers.js';

test('buildBackupCode and decodeBackupCode preserve Arabic data and legacy keys', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-01',
        wellness_user_name: 'أحمد',
        darkMode: 'true',
        wellness_hijri_offset: '-1',
        wellness_font_scale: '2',
        wellness_notify: '1',
        wellness_rem2: '1',
        wellness_motion: 'auto',
        customMeds: JSON.stringify([{ id: 'custom_1', name: 'بنادول', dose: 'قرص واحد' }]),
        'meds_2026-11-21': JSON.stringify({ custom_1: true }),
        wellness_appointments: JSON.stringify([{ id: 'appt_1', date: '2026-11-25', time: '09:30', note: 'طبيب العيون' }]),
        wellness_structured_notes: JSON.stringify([{ id: 'note_1', date: '2026-11-21', text: 'صداع خفيف' }])
    });

    const code = buildBackupCode(store);
    const decoded = decodeBackupCode(code);
    assert.equal(decoded.ok, true);
    assert.equal(decoded.data.wellness_user_name, 'أحمد');
    assert.equal(decoded.data.darkMode, 'true');
    assert.equal(JSON.parse(decoded.data.customMeds)[0].name, 'بنادول');
});

test('validateBackup ignores unknown keys and rejects invalid types or formats', () => {
    const valid = validateBackup({
        darkMode: 'false',
        unknown_key: 'ignored'
    });
    assert.deepEqual(valid, { darkMode: 'false' });

    assert.equal(validateBackup({ darkMode: 'yes' }), null);
    assert.equal(validateBackup({ wellness_hijri_offset: '9' }), null);
    assert.equal(validateBackup({ wellness_font_scale: '5' }), null);
    assert.equal(validateBackup({ customMeds: 'not-json' }), null);
    assert.equal(validateBackup({ customMeds: JSON.stringify([{ wrong: 1 }]) }), null);
    assert.equal(validateBackup({ 'meds_2026-11-21': '[]' }), null);
});

test('decodeBackupCode rejects empty or corrupted input', () => {
    assert.deepEqual(decodeBackupCode(''), { ok: false, reason: 'empty' });
    assert.deepEqual(decodeBackupCode('!!!not-base64!!!'), { ok: false, reason: 'invalid' });
});

test('applyBackupSnapshot rolls back if storage write fails', () => {
    const store = createMemoryStore({ wellness_user_name: 'سالم' });
    const failingStore = {
        get length() { return store.length; },
        key(i) { return store.key(i); },
        getItem(k) { return store.getItem(k); },
        clear() { store.clear(); },
        setItem(k, v) {
            if (k === 'fail_key') throw new Error('QuotaExceeded');
            store.setItem(k, v);
        }
    };

    // Simulate rollback on error during restore
    const ok = applyBackupSnapshot({ wellness_user_name: 'جديد', fail_key: 'x' }, failingStore);
    assert.equal(ok, false);
    assert.equal(store.getItem('wellness_user_name'), 'سالم');
});
