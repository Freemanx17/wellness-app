import test from 'node:test';
import assert from 'node:assert/strict';
import {
    applyBackupSnapshot,
    buildEncryptedBackupJSON,
    decryptBackupJSON,
    isEncryptedBackupPayload,
    parseBackupJSON
} from '../src/lib/backup.js';
import { getDict } from '../src/lib/i18n.js';
import {
    getPinLockoutState,
    hashPin,
    isLegacyPinHash,
    PIN_HASH_VERSION,
    PIN_PBKDF2_ITERATIONS,
    recordPinFailure,
    resetPinLockout,
    verifyAndMigratePin,
    verifyPin
} from '../src/lib/idb.js';
import { createMemoryStore } from './helpers.js';

test('hashPin uses PBKDF2 with random per-user salt and >=150k iterations', async () => {
    const h1 = await hashPin('4829');
    const h2 = await hashPin('4829');

    assert.notEqual(h1, h2);
    const parts = h1.split(':');
    assert.equal(parts.length, 4);
    assert.equal(parts[0], PIN_HASH_VERSION);
    assert.ok(Number(parts[1]) >= 150000);
    assert.equal(parts[1], String(PIN_PBKDF2_ITERATIONS));
    assert.match(parts[2], /^[0-9a-f]{32}$/);
    assert.match(parts[3], /^[0-9a-f]{64}$/);
    assert.equal(isLegacyPinHash(h1), false);

    assert.equal(await verifyPin('4829', h1), true);
    assert.equal(await verifyPin('4829', h2), true);
    assert.equal(await verifyPin('1111', h1), false);
});

test('verifyAndMigratePin verifies legacy sha256 PIN and upgrades it in storage seamlessly', async () => {
    const clean = '2580';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('wellness_pin_v1:' + clean));
    const legacyHex = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
    const legacyHash = `sha256:${legacyHex}`;

    assert.equal(isLegacyPinHash(legacyHash), true);
    assert.equal(await verifyPin(clean, legacyHash), true);

    const store = createMemoryStore({ wellness_pin_hash: legacyHash });

    // Wrong PIN must not migrate
    const bad = await verifyAndMigratePin('9999', store.getItem('wellness_pin_hash'), store);
    assert.equal(bad.valid, false);
    assert.equal(bad.migrated, false);
    assert.equal(store.getItem('wellness_pin_hash'), legacyHash);

    // Correct PIN migrates cleanly
    const ok = await verifyAndMigratePin(clean, store.getItem('wellness_pin_hash'), store);
    assert.equal(ok.valid, true);
    assert.equal(ok.migrated, true);
    assert.ok(ok.hash.startsWith(`${PIN_HASH_VERSION}:`));
    assert.equal(store.getItem('wellness_pin_hash'), ok.hash);
    assert.equal(await verifyPin(clean, store.getItem('wellness_pin_hash')), true);
});

test('PIN lockout applies escalating delays (30s -> 2m -> 10m) after 5 failures and persists across restarts', async () => {
    const store = createMemoryStore();
    let now = 1_000_000;

    for (let i = 1; i <= 4; i++) {
        const s = await recordPinFailure(store, now);
        assert.equal(s.failures, i);
        assert.equal(s.isLocked, false);
    }

    // 5th failure -> 30 seconds
    const lock1 = await recordPinFailure(store, now);
    assert.equal(lock1.failures, 5);
    assert.equal(lock1.isLocked, true);
    assert.equal(lock1.remainingMs, 30_000);

    // Simulate app restart reading persisted lockout 10s later
    const persisted = getPinLockoutState(store, now + 10_000);
    assert.equal(persisted.failures, 5);
    assert.equal(persisted.isLocked, true);
    assert.equal(persisted.remainingMs, 20_000);

    // 6th failure after cooldown -> 2 minutes
    now += 31_000;
    const lock2 = await recordPinFailure(store, now);
    assert.equal(lock2.failures, 6);
    assert.equal(lock2.remainingMs, 120_000);

    // 7th and 8th failures -> 10 minutes
    now += 121_000;
    const lock3 = await recordPinFailure(store, now);
    assert.equal(lock3.failures, 7);
    assert.equal(lock3.remainingMs, 600_000);

    now += 601_000;
    const lock4 = await recordPinFailure(store, now);
    assert.equal(lock4.failures, 8);
    assert.equal(lock4.remainingMs, 600_000);

    // Reset on unlock
    await resetPinLockout(store);
    const cleared = getPinLockoutState(store, now);
    assert.equal(cleared.failures, 0);
    assert.equal(cleared.isLocked, false);
});

test('Encrypted JSON backup roundtrip succeeds with right password and rejects wrong/tampered inputs safely', async () => {
    const sourceStore = createMemoryStore({
        wellness_first_use: '2026-11-01',
        wellness_user_name: 'Amine',
        customMeds: JSON.stringify([
            { id: 'custom_1', name: 'Paracetamol', dose: '500mg', slots: [1], order: 1 }
        ]),
        wellness_pin_hash: 'pbkdf2_v1:150000:00:11',
        wellness_pin_lockout: JSON.stringify({ failures: 2, lockedUntil: 0 })
    });

    const encJson = await buildEncryptedBackupJSON('StrongPass!2026', sourceStore);
    assert.equal(isEncryptedBackupPayload(encJson), true);

    // Plain parse signals encrypted rather than failing silently or crashing
    assert.deepEqual(parseBackupJSON(encJson), { ok: false, reason: 'encrypted' });

    // Empty password rejected cleanly
    assert.deepEqual(await decryptBackupJSON(encJson, ''), { ok: false, reason: 'password_required' });

    // Wrong password rejected cleanly without crashing
    assert.deepEqual(await decryptBackupJSON(encJson, 'WrongPassword'), { ok: false, reason: 'wrong_password' });

    // Tampered ciphertext rejected cleanly
    const parsedEnc = JSON.parse(encJson);
    const chars = parsedEnc.ciphertext.split('');
    chars[0] = chars[0] === 'A' ? 'B' : 'A';
    parsedEnc.ciphertext = chars.join('');
    assert.deepEqual(await decryptBackupJSON(JSON.stringify(parsedEnc), 'StrongPass!2026'), { ok: false, reason: 'wrong_password' });

    // Valid decryption restores data while preserving local PIN & lockout on target store
    const dec = await decryptBackupJSON(encJson, 'StrongPass!2026');
    assert.equal(dec.ok, true);
    assert.equal(dec.data.wellness_user_name, 'Amine');
    assert.equal(dec.data.wellness_pin_hash, undefined);
    assert.equal(dec.data.wellness_pin_lockout, undefined);

    const targetStore = createMemoryStore({
        wellness_pin_hash: 'pbkdf2_v1:keep',
        wellness_pin_lockout: JSON.stringify({ failures: 3, lockedUntil: 0 })
    });
    assert.equal(applyBackupSnapshot(dec.data, targetStore), true);
    assert.equal(targetStore.getItem('wellness_user_name'), 'Amine');
    assert.equal(targetStore.getItem('wellness_pin_hash'), 'pbkdf2_v1:keep');
    assert.equal(JSON.parse(targetStore.getItem('wellness_pin_lockout')).failures, 3);
});

test('i18n dictionaries (ar, fr, en) share the exact same key set', () => {
    const arKeys = Object.keys(getDict('ar')).sort();
    const frKeys = Object.keys(getDict('fr')).sort();
    const enKeys = Object.keys(getDict('en')).sort();
    assert.deepEqual(frKeys, arKeys);
    assert.deepEqual(enKeys, arKeys);
});
