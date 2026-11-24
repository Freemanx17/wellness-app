import { KEY_RE } from './constants.js';
import { getStore } from './storage.js';

const DB_NAME = 'wellness_db';
const DB_VERSION = 1;
const STORE_NAME = 'kv';

export function isIndexedDBAvailable() {
    return typeof indexedDB !== 'undefined';
}

function openDB() {
    if (!isIndexedDBAvailable()) return Promise.resolve(null);
    return new Promise((resolve) => {
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(val);
        };
        const timer = setTimeout(() => finish(null), 3000);
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            };
            req.onsuccess = () => {
                if (settled) {
                    try { req.result.close(); } catch {}
                    return;
                }
                finish(req.result);
            };
            req.onerror = () => finish(null);
            req.onblocked = () => finish(null);
        } catch {
            finish(null);
        }
    });
}

export async function idbWrite(key, value) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).put(String(value), key);
            tx.oncomplete = () => { db.close(); resolve(true); };
            tx.onerror = () => { db.close(); resolve(false); };
        } catch {
            try { db.close(); } catch {}
            resolve(false);
        }
    });
}

export async function idbDelete(key) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            tx.objectStore(STORE_NAME).delete(key);
            tx.oncomplete = () => { db.close(); resolve(true); };
            tx.onerror = () => { db.close(); resolve(false); };
        } catch {
            try { db.close(); } catch {}
            resolve(false);
        }
    });
}

export async function idbGetAll() {
    const db = await openDB();
    if (!db) return {};
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const out = {};
            const req = store.openCursor();
            req.onsuccess = () => {
                const cursor = req.result;
                if (cursor) {
                    out[cursor.key] = cursor.value;
                    cursor.continue();
                } else {
                    db.close();
                    resolve(out);
                }
            };
            req.onerror = () => { db.close(); resolve({}); };
        } catch {
            try { db.close(); } catch {}
            resolve({});
        }
    });
}

export async function idbSyncSnapshot(data) {
    const db = await openDB();
    if (!db) return false;
    return new Promise((resolve) => {
        try {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.clear();
            Object.entries(data || {}).forEach(([k, v]) => {
                if (typeof v === 'string') store.put(v, k);
            });
            tx.oncomplete = () => { db.close(); resolve(true); };
            tx.onerror = () => { db.close(); resolve(false); };
        } catch {
            try { db.close(); } catch {}
            resolve(false);
        }
    });
}

const MIRROR_EXTRA_KEYS = new Set(['wellness_setup_done', 'wellness_pin_hash', 'wellness_pin_lockout']);

export function isMirrorKey(k) {
    return typeof k === 'string' && (KEY_RE.test(k) || MIRROR_EXTRA_KEYS.has(k));
}

function parseLockoutJSON(raw) {
    if (!raw || typeof raw !== 'string') return { failures: 0, lockedUntil: 0 };
    try {
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { failures: 0, lockedUntil: 0 };
        const failures = Number.isInteger(obj.failures) && obj.failures >= 0 ? obj.failures : 0;
        const lockedUntil = typeof obj.lockedUntil === 'number' && Number.isFinite(obj.lockedUntil) && obj.lockedUntil >= 0 ? obj.lockedUntil : 0;
        return { failures, lockedUntil };
    } catch {
        return { failures: 0, lockedUntil: 0 };
    }
}

export async function initStorageMirror(customStore) {
    const store = getStore(customStore);
    if (!store || !isIndexedDBAvailable()) return { migrated: false, restored: false };

    const idbData = await idbGetAll();
    const localData = {};
    for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (isMirrorKey(k)) {
            const val = store.getItem(k);
            if (val !== null) localData[k] = val;
        }
    }

    const hasCoreLocal = !!(localData.customMeds || Object.keys(localData).some(k => k.startsWith('meds_')));
    const idbKeys = Object.keys(idbData).filter(isMirrorKey);

    if (!hasCoreLocal && idbKeys.length > 0) {
        for (const k of idbKeys) {
            try {
                if (store.getItem(k) === null) store.setItem(k, idbData[k]);
            } catch {}
        }
        return { migrated: true, restored: true };
    }

    if (typeof idbData.wellness_pin_hash === 'string' && !localData.wellness_pin_hash) {
        try {
            store.setItem('wellness_pin_hash', idbData.wellness_pin_hash);
            localData.wellness_pin_hash = idbData.wellness_pin_hash;
        } catch {}
    }

    if (typeof idbData.wellness_pin_lockout === 'string') {
        const idbLock = parseLockoutJSON(idbData.wellness_pin_lockout);
        const locLock = parseLockoutJSON(localData.wellness_pin_lockout);
        if (idbLock.failures > locLock.failures || idbLock.lockedUntil > locLock.lockedUntil) {
            try {
                store.setItem('wellness_pin_lockout', idbData.wellness_pin_lockout);
                localData.wellness_pin_lockout = idbData.wellness_pin_lockout;
            } catch {}
        }
    }

    if (Object.keys(localData).length > 0) {
        await idbSyncSnapshot(localData);
    }
    return { migrated: true, restored: false };
}

export const PIN_HASH_VERSION = 'pbkdf2_v1';
export const PIN_PBKDF2_ITERATIONS = 150000;
export const PIN_LOCKOUT_KEY = 'wellness_pin_lockout';
export const PIN_LOCKOUT_THRESHOLD = 5;
export const PIN_LOCKOUT_DELAYS_MS = [30 * 1000, 120 * 1000, 600 * 1000];

function fallbackHash(str) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 'fb:' + (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

function bytesToHex(bytes) {
    return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
    if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
        return null;
    }
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}

function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
        diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
}

function getWebCrypto() {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (!c || !c.subtle || typeof c.getRandomValues !== 'function' || typeof TextEncoder === 'undefined') {
        return null;
    }
    return c;
}

async function legacySha256Pin(cleanPin) {
    const c = getWebCrypto();
    const input = 'wellness_pin_v1:' + cleanPin;
    if (!c) return fallbackHash(input);
    const bytes = new TextEncoder().encode(input);
    const buf = await c.subtle.digest('SHA-256', bytes);
    return 'sha256:' + bytesToHex(new Uint8Array(buf));
}

async function derivePbkdf2Hex(cleanPin, saltBytes, iterations) {
    const c = getWebCrypto();
    if (!c) throw new Error('WebCrypto PBKDF2 unavailable');
    const key = await c.subtle.importKey(
        'raw',
        new TextEncoder().encode('wellness_pin_v2:' + cleanPin),
        'PBKDF2',
        false,
        ['deriveBits']
    );
    const bits = await c.subtle.deriveBits(
        { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
        key,
        256
    );
    return bytesToHex(new Uint8Array(bits));
}

export function isLegacyPinHash(storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    return !storedHash.startsWith(`${PIN_HASH_VERSION}:`);
}

export async function hashPin(pin, opts = {}) {
    const clean = String(pin || '').trim();
    const c = getWebCrypto();
    if (!c) throw new Error('WebCrypto unavailable');
    const iterations = Math.max(PIN_PBKDF2_ITERATIONS, Number(opts.iterations) || PIN_PBKDF2_ITERATIONS);
    const saltBytes = opts.saltBytes instanceof Uint8Array && opts.saltBytes.length >= 16
        ? opts.saltBytes
        : c.getRandomValues(new Uint8Array(16));
    const hashHex = await derivePbkdf2Hex(clean, saltBytes, iterations);
    return `${PIN_HASH_VERSION}:${iterations}:${bytesToHex(saltBytes)}:${hashHex}`;
}

export async function verifyPin(pin, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    const clean = String(pin || '').trim();
    if (storedHash.startsWith('fb:')) {
        return constantTimeEqual(fallbackHash('wellness_pin_v1:' + clean), storedHash);
    }
    if (storedHash.startsWith('sha256:')) {
        try {
            const legacy = await legacySha256Pin(clean);
            return constantTimeEqual(legacy, storedHash);
        } catch {
            return false;
        }
    }
    if (storedHash.startsWith(`${PIN_HASH_VERSION}:`)) {
        const parts = storedHash.split(':');
        if (parts.length !== 4) return false;
        const iterations = Number(parts[1]);
        if (!Number.isInteger(iterations) || iterations < PIN_PBKDF2_ITERATIONS || iterations > 2000000) return false;
        const saltBytes = hexToBytes(parts[2]);
        const expectedHex = parts[3].toLowerCase();
        if (!saltBytes || saltBytes.length < 8 || !/^[0-9a-f]{64}$/.test(expectedHex)) return false;
        try {
            const derivedHex = await derivePbkdf2Hex(clean, saltBytes, iterations);
            return constantTimeEqual(derivedHex, expectedHex);
        } catch {
            return false;
        }
    }
    return false;
}

export async function verifyAndMigratePin(pin, storedHash, customStore) {
    const valid = await verifyPin(pin, storedHash);
    if (!valid) return { valid: false, migrated: false, hash: storedHash || '' };
    if (!isLegacyPinHash(storedHash)) {
        return { valid: true, migrated: false, hash: storedHash };
    }
    const upgraded = await hashPin(pin);
    const store = getStore(customStore);
    if (store) {
        try { store.setItem('wellness_pin_hash', upgraded); } catch {}
    }
    if (!customStore) {
        await idbWrite('wellness_pin_hash', upgraded);
    }
    return { valid: true, migrated: true, hash: upgraded };
}

export function getPinLockoutState(customStore, now = Date.now()) {
    const store = getStore(customStore);
    const raw = store ? store.getItem(PIN_LOCKOUT_KEY) : null;
    const { failures, lockedUntil } = parseLockoutJSON(raw);
    const remainingMs = Math.max(0, lockedUntil - now);
    return {
        failures,
        lockedUntil,
        remainingMs,
        isLocked: remainingMs > 0
    };
}

export async function recordPinFailure(customStore, now = Date.now()) {
    const store = getStore(customStore);
    const prev = getPinLockoutState(customStore, now);
    const failures = prev.failures + 1;
    let lockedUntil = 0;
    if (failures >= PIN_LOCKOUT_THRESHOLD) {
        const step = Math.min(PIN_LOCKOUT_DELAYS_MS.length - 1, failures - PIN_LOCKOUT_THRESHOLD);
        lockedUntil = now + PIN_LOCKOUT_DELAYS_MS[step];
    }
    const serialized = JSON.stringify({ failures, lockedUntil });
    if (store) {
        try { store.setItem(PIN_LOCKOUT_KEY, serialized); } catch {}
    }
    if (!customStore) {
        await idbWrite(PIN_LOCKOUT_KEY, serialized);
    }
    const remainingMs = Math.max(0, lockedUntil - now);
    return {
        failures,
        lockedUntil,
        remainingMs,
        isLocked: remainingMs > 0
    };
}

export async function resetPinLockout(customStore) {
    const store = getStore(customStore);
    if (store) {
        try { store.removeItem(PIN_LOCKOUT_KEY); } catch {}
    }
    if (!customStore) {
        await idbDelete(PIN_LOCKOUT_KEY);
    }
}

