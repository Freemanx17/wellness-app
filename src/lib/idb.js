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
        try {
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => resolve(null);
        } catch {
            resolve(null);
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

const MIRROR_EXTRA_KEYS = new Set(['wellness_setup_done', 'wellness_pin_hash']);

function isMirrorKey(k) {
    return typeof k === 'string' && (KEY_RE.test(k) || MIRROR_EXTRA_KEYS.has(k));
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

    if (Object.keys(localData).length > 0) {
        await idbSyncSnapshot(localData);
    }
    return { migrated: true, restored: false };
}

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

export async function hashPin(pin) {
    const clean = String(pin || '').trim();
    const input = 'wellness_pin_v1:' + clean;
    try {
        if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
            const bytes = new TextEncoder().encode(input);
            const buf = await crypto.subtle.digest('SHA-256', bytes);
            const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
            return 'sha256:' + hex;
        }
    } catch {}
    return fallbackHash(input);
}

export async function verifyPin(pin, storedHash) {
    if (!storedHash || typeof storedHash !== 'string') return false;
    const clean = String(pin || '').trim();
    const input = 'wellness_pin_v1:' + clean;
    if (storedHash.startsWith('fb:')) {
        return fallbackHash(input) === storedHash;
    }
    const hashed = await hashPin(clean);
    return hashed === storedHash;
}
