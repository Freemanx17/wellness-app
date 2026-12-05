import { KEY_RE } from './constants.js';
import { isValidDailyMsgStateObj, isValidDailyMsgThemesArr } from './dailyMessage.js';
import { isValidInboxParams } from './inbox.js';
import { MAX_MEDIA_JSON_BYTES, validateBackupMediaItems } from './media.js';
import { runMigrations } from './migrations.js';
import { MOOD_STATES } from './modules.js';
import { BLOOD_TYPES } from './profile.js';
import { getStore, isValidHHMM, isValidYMD } from './storage.js';

const UNSAFE_KEYS = ['__proto__', 'constructor', 'prototype'];

function collectBackupData(customStore) {
    const store = getStore(customStore);
    const data = {};
    if (store) {
        for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (k !== null && KEY_RE.test(k)) data[k] = store.getItem(k);
        }
    }
    return data;
}

export function buildBackupCode(customStore) {
    const data = collectBackupData(customStore);
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin);
}

export function buildBackupJSON(customStore, opts = {}) {
    const data = collectBackupData(customStore);
    const payload = {
        app: 'Wellness',
        version: 4,
        exportedAt: new Date().toISOString(),
        data
    };
    if (opts && opts.includeMedia === true && Array.isArray(opts.mediaItems)) {
        const cleanMedia = validateBackupMediaItems(opts.mediaItems);
        if (!cleanMedia) throw new Error('Invalid backup media items');
        payload.media = cleanMedia;
    }
    return JSON.stringify(payload, null, 2);
}

function isPlainObj(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
    for (const uk of UNSAFE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(x, uk)) return false;
    }
    return true;
}

function optStrMax(val, maxLen) {
    return val === undefined || (typeof val === 'string' && val.length <= maxLen);
}

function isValidMed(m) {
    if (!isPlainObj(m)) return false;
    if (typeof m.id !== 'string' || !m.id.trim() || m.id.length > 100) return false;
    if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 120) return false;
    if (!optStrMax(m.type, 40) || !optStrMax(m.meal, 20) || !optStrMax(m.strength, 120) || !optStrMax(m.dose, 200) || !optStrMax(m.sub, 200) || !optStrMax(m.timeStr, 200) || !optStrMax(m.warning, 500) || !optStrMax(m.desc, 1000)) return false;
    if (m.confirm !== undefined && typeof m.confirm !== 'boolean') return false;
    if (m.createdAt !== undefined && (typeof m.createdAt !== 'number' || !Number.isFinite(m.createdAt) || m.createdAt <= 0)) return false;
    if (m.slots !== undefined) {
        if (!Array.isArray(m.slots) || m.slots.length === 0 || !m.slots.every(sl => Number.isInteger(sl) && sl >= 1 && sl <= 3)) return false;
    }
    if (m.order !== undefined && (!Number.isInteger(m.order) || m.order < 1 || m.order > 3)) return false;
    if (m.times !== undefined) {
        if (!isPlainObj(m.times) || !Object.values(m.times).every(isValidHHMM)) return false;
    }
    if (m.days !== undefined) {
        if (!Array.isArray(m.days) || !m.days.every(d => Number.isInteger(d) && d >= 0 && d <= 6)) return false;
    }
    if (m.schedule !== undefined) {
        if (!isPlainObj(m.schedule)) return false;
        if (!['daily', 'weekdays', 'monthly', 'interval'].includes(m.schedule.type)) return false;
        if (m.schedule.type === 'monthly' && (!Number.isInteger(m.schedule.dayOfMonth) || m.schedule.dayOfMonth < 1 || m.schedule.dayOfMonth > 31)) return false;
        if (m.schedule.type === 'interval' && (!Number.isInteger(m.schedule.every) || m.schedule.every < 1 || m.schedule.every > 365)) return false;
    }
    if (m.startDate !== undefined && m.startDate !== '' && !isValidYMD(m.startDate)) return false;
    if (m.durationDays !== undefined && m.durationDays !== null && (!Number.isInteger(m.durationDays) || m.durationDays < 1 || m.durationDays > 3650)) return false;
    if (m.stock !== undefined && m.stock !== null && (typeof m.stock !== 'number' || !Number.isFinite(m.stock) || m.stock < 0 || m.stock > 100000)) return false;
    if (m.lowStockAt !== undefined && m.lowStockAt !== null && (typeof m.lowStockAt !== 'number' || !Number.isFinite(m.lowStockAt) || m.lowStockAt < 0 || m.lowStockAt > 10000)) return false;
    if (m.expiryDate !== undefined && m.expiryDate !== '' && !isValidYMD(m.expiryDate)) return false;
    return true;
}

export function validateBackup(raw) {
    if (!isPlainObj(raw)) return null;
    const clean = {};
    for (const k of Object.keys(raw)) {
        if (!KEY_RE.test(k)) continue;
        const v = raw[k];
        if (typeof v !== 'string') return null;

        if (k === 'darkMode') {
            if (v !== 'true' && v !== 'false') return null;
        } else if (k === 'wellness_hijri_offset') {
            if (!/^-?[0-3]$/.test(v)) return null;
        } else if (k === 'wellness_week_start') {
            if (!['6', '0', '1'].includes(v)) return null;
        } else if (k === 'wellness_meds_sort') {
            if (!['newest', 'oldest', 'name', 'nextDose'].includes(v)) return null;
        } else if (k === 'wellness_motion') {
            if (!['auto', 'full', 'low'].includes(v)) return null;
        } else if (k === 'wellness_notify' || k === 'wellness_rem2' || k === 'wellness_high_contrast' || k === 'wellness_sound_check' || k === 'wellness_confetti_dose') {
            if (!/^[01]$/.test(v)) return null;
        } else if (k === 'wellness_lang') {
            if (!['ar', 'fr', 'en'].includes(v)) return null;
        } else if (k === 'wellness_font_scale') {
            if (!/^[1-3]$/.test(v)) return null;
        } else if (k === 'wellness_user_name') {
            if (v.length > 30) return null;
        } else if (k === 'wellness_first_use') {
            if (!isValidYMD(v)) return null;
        } else if (k === 'wellness_last_backup') {
            if (!/^\d{10,15}$/.test(v)) return null;
        } else if (k === 'wellness_schema_version') {
            if (!/^\d{1,4}$/.test(v)) return null;
        } else if (k === 'wellness_mood_prompt_dismissed') {
            if (v !== '' && !isValidYMD(v)) return null;
        } else {
            let parsed;
            try { parsed = JSON.parse(v); } catch { return null; }
            if (k === 'customMeds') {
                if (!Array.isArray(parsed) || !parsed.every(isValidMed)) return null;
            } else if (k === 'wellness_structured_notes') {
                if (!Array.isArray(parsed) || !parsed.every(n => isPlainObj(n) && typeof n.id === 'string' && n.id.length <= 120 && isValidYMD(n.date) && typeof n.text === 'string' && n.text.length <= 5000)) return null;
            } else if (k === 'wellness_appointments') {
                if (!Array.isArray(parsed) || !parsed.every(a => isPlainObj(a) && typeof a.id === 'string' && a.id.length <= 120 && isValidYMD(a.date) && (a.time === undefined || a.time === '' || isValidHHMM(a.time)) && optStrMax(a.note, 500))) return null;
            } else if (k === 'wellness_health_metrics') {
                if (!Array.isArray(parsed) || !parsed.every(m => isPlainObj(m) && typeof m.id === 'string' && m.id.length <= 120 && typeof m.type === 'string' && m.type.trim().length > 0 && m.type.length <= 40 && typeof m.value === 'string' && m.value.trim().length > 0 && m.value.length <= 60 && isValidYMD(m.date) && (m.time === undefined || m.time === '' || isValidHHMM(m.time)) && optStrMax(m.unit, 30) && optStrMax(m.note, 300))) return null;
            } else if (k === 'wellness_mood_log') {
                if (!Array.isArray(parsed) || !parsed.every(m => isPlainObj(m) && typeof m.id === 'string' && m.id.trim().length > 0 && m.id.length <= 120 && typeof m.ts === 'number' && Number.isFinite(m.ts) && m.ts > 0 && MOOD_STATES.includes(m.mood) && optStrMax(m.note, 500))) return null;
            } else if (k === 'wellness_daily_msg_state') {
                if (!isPlainObj(parsed) || !isValidDailyMsgStateObj(parsed)) return null;
            } else if (k === 'wellness_daily_msg_themes') {
                if (!isValidDailyMsgThemesArr(parsed)) return null;
            } else if (k === 'wellness_modules') {
                if (!isPlainObj(parsed) || !Object.values(parsed).every(x => typeof x === 'boolean')) return null;
            } else if (k === 'wellness_water_logs') {
                if (!isPlainObj(parsed) || !Object.entries(parsed).every(([dk, val]) => isValidYMD(dk) && typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 50000)) return null;
            } else if (k === 'wellness_dose_logs') {
                if (!isPlainObj(parsed)) return null;
                const ok = Object.entries(parsed).every(([dk, dayMap]) =>
                    isValidYMD(dk) &&
                    isPlainObj(dayMap) &&
                    Object.values(dayMap).every(entry =>
                        isPlainObj(entry) &&
                        ['taken', 'skipped'].includes(entry.status) &&
                        (entry.takenAt === undefined || isValidHHMM(entry.takenAt))
                    )
                );
                if (!ok) return null;
            } else if (k === 'wellness_inbox') {
                if (!Array.isArray(parsed) || !parsed.every(n => isPlainObj(n) && typeof n.id === 'string' && n.id.length <= 160 && (n.createdAt === undefined || (typeof n.createdAt === 'number' && Number.isFinite(n.createdAt))) && optStrMax(n.title, 300) && optStrMax(n.body, 1000) && optStrMax(n.titleKey, 80) && optStrMax(n.bodyKey, 80) && isValidInboxParams(n.params) && (n.read === undefined || typeof n.read === 'boolean'))) return null;
            } else if (k === 'wellness_med_profile') {
                if (!isPlainObj(parsed)) return null;
                if (parsed.bloodType !== undefined && !BLOOD_TYPES.includes(parsed.bloodType)) return null;
                if (['allergies', 'conditions', 'emergencyName', 'emergencyPhone'].some(f => parsed[f] !== undefined && (typeof parsed[f] !== 'string' || parsed[f].length > 300))) return null;
            } else if (k.startsWith('meds_')) {
                if (!isValidYMD(k.slice(5)) || !isPlainObj(parsed) || !Object.values(parsed).every(x => typeof x === 'boolean')) return null;
            } else {
                if (!isPlainObj(parsed)) return null;
            }
        }
        clean[k] = v;
    }
    return Object.keys(clean).length ? clean : null;
}

export function decodeBackupCode(rawCode) {
    const code = String(rawCode || '').replace(/\s+/g, '');
    if (!code) return { ok: false, reason: 'empty' };
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(code) || code.length > 3000000) {
        return { ok: false, reason: 'invalid' };
    }
    try {
        const bin = atob(code);
        const bytes = Uint8Array.from(bin, ch => ch.charCodeAt(0));
        const raw = JSON.parse(new TextDecoder().decode(bytes));
        const data = validateBackup(raw);
        if (!data) return { ok: false, reason: 'invalid' };
        return { ok: true, data };
    } catch {
        return { ok: false, reason: 'invalid' };
    }
}

export const ENC_BACKUP_FORMAT = 'wellness-enc-v1';
export const ENC_PBKDF2_ITERATIONS = 150000;

function bytesToBase64(bytes) {
    let bin = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
}

function base64ToBytes(b64) {
    if (typeof b64 !== 'string' || !b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
    try {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    } catch {
        return null;
    }
}

function getCryptoApi() {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (!c || !c.subtle || typeof c.getRandomValues !== 'function' || typeof TextEncoder === 'undefined') {
        return null;
    }
    return c;
}

async function deriveBackupAesKey(password, saltBytes, iterations, usages) {
    const c = getCryptoApi();
    if (!c) throw new Error('WebCrypto unavailable');
    const baseKey = await c.subtle.importKey(
        'raw',
        new TextEncoder().encode(String(password)),
        'PBKDF2',
        false,
        ['deriveKey']
    );
    return c.subtle.deriveKey(
        { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        usages
    );
}

export function isEncryptedBackupPayload(rawText) {
    const txt = String(rawText || '').trim();
    if (!txt || txt.length > MAX_MEDIA_JSON_BYTES || !txt.startsWith('{')) return false;
    try {
        const parsed = JSON.parse(txt);
        return isPlainObj(parsed) && parsed.app === 'Wellness' && parsed.format === ENC_BACKUP_FORMAT;
    } catch {
        return false;
    }
}

export async function encryptBackupJSON(rawPlainJson, password) {
    const pwd = String(password || '');
    if (!pwd) throw new Error('Password required');
    const c = getCryptoApi();
    if (!c) throw new Error('WebCrypto unavailable');
    const salt = c.getRandomValues(new Uint8Array(16));
    const iv = c.getRandomValues(new Uint8Array(12));
    const key = await deriveBackupAesKey(pwd, salt, ENC_PBKDF2_ITERATIONS, ['encrypt']);
    const aad = new TextEncoder().encode(`Wellness:${ENC_BACKUP_FORMAT}`);
    const cipherBuf = await c.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad },
        key,
        new TextEncoder().encode(String(rawPlainJson || ''))
    );
    return JSON.stringify({
        app: 'Wellness',
        format: ENC_BACKUP_FORMAT,
        kdf: 'PBKDF2',
        hash: 'SHA-256',
        iterations: ENC_PBKDF2_ITERATIONS,
        cipher: 'AES-GCM',
        salt: bytesToBase64(salt),
        iv: bytesToBase64(iv),
        ciphertext: bytesToBase64(new Uint8Array(cipherBuf))
    }, null, 2);
}

export async function buildEncryptedBackupJSON(password, customStore, opts = {}) {
    const plainJson = buildBackupJSON(customStore, opts);
    return encryptBackupJSON(plainJson, password);
}

export async function decryptBackupJSON(rawText, password) {
    const txt = String(rawText || '').trim();
    if (!txt) return { ok: false, reason: 'empty' };
    if (txt.length > MAX_MEDIA_JSON_BYTES) return { ok: false, reason: 'invalid' };
    let parsed;
    try {
        parsed = JSON.parse(txt);
    } catch {
        return { ok: false, reason: 'invalid' };
    }
    if (
        !isPlainObj(parsed) ||
        parsed.app !== 'Wellness' ||
        parsed.format !== ENC_BACKUP_FORMAT ||
        parsed.kdf !== 'PBKDF2' ||
        parsed.cipher !== 'AES-GCM' ||
        !Number.isInteger(parsed.iterations) ||
        parsed.iterations < 100000 ||
        parsed.iterations > 2000000
    ) {
        return { ok: false, reason: 'invalid' };
    }
    const salt = base64ToBytes(parsed.salt);
    const iv = base64ToBytes(parsed.iv);
    const ciphertext = base64ToBytes(parsed.ciphertext);
    if (!salt || salt.length < 8 || !iv || iv.length !== 12 || !ciphertext || ciphertext.length < 16) {
        return { ok: false, reason: 'invalid' };
    }
    const pwd = String(password || '');
    if (!pwd) return { ok: false, reason: 'password_required' };
    const c = getCryptoApi();
    if (!c) return { ok: false, reason: 'unsupported' };
    let plainBytes;
    try {
        const key = await deriveBackupAesKey(pwd, salt, parsed.iterations, ['decrypt']);
        const aad = new TextEncoder().encode(`Wellness:${ENC_BACKUP_FORMAT}`);
        const buf = await c.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, ciphertext);
        plainBytes = new Uint8Array(buf);
    } catch {
        return { ok: false, reason: 'wrong_password' };
    }
    try {
        const plainText = new TextDecoder().decode(plainBytes);
        return parseBackupJSON(plainText);
    } catch {
        return { ok: false, reason: 'invalid' };
    }
}

export function parseBackupJSON(rawText) {
    const txt = String(rawText || '').trim();
    if (!txt) return { ok: false, reason: 'empty' };
    if (txt.length > MAX_MEDIA_JSON_BYTES) return { ok: false, reason: 'invalid' };
    try {
        const parsed = JSON.parse(txt);
        if (!isPlainObj(parsed)) return { ok: false, reason: 'invalid' };
        if (parsed.app !== undefined && parsed.app !== 'Wellness') return { ok: false, reason: 'invalid' };
        if (parsed.format === ENC_BACKUP_FORMAT) return { ok: false, reason: 'encrypted' };
        if (parsed.version !== undefined && (typeof parsed.version !== 'number' || !Number.isFinite(parsed.version) || parsed.version < 1 || parsed.version > 20)) {
            return { ok: false, reason: 'invalid' };
        }
        let raw = parsed;
        if ('data' in parsed) {
            if (!isPlainObj(parsed.data)) return { ok: false, reason: 'invalid' };
            raw = parsed.data;
        }
        const data = validateBackup(raw);
        if (!data) return { ok: false, reason: 'invalid' };
        if ('media' in parsed) {
            const media = validateBackupMediaItems(parsed.media);
            if (!media) return { ok: false, reason: 'invalid' };
            return { ok: true, data, media };
        }
        return { ok: true, data };
    } catch {
        return { ok: false, reason: 'invalid' };
    }
}

export function applyBackupSnapshot(data, customStore) {
    const store = getStore(customStore);
    if (!store) return false;
    const snapshot = {};
    for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k !== null) snapshot[k] = store.getItem(k);
    }
    try {
        store.clear();
        for (const k of Object.keys(data)) store.setItem(k, data[k]);
        if (snapshot.wellness_pin_hash) {
            store.setItem('wellness_pin_hash', snapshot.wellness_pin_hash);
        }
        if (snapshot.wellness_pin_lockout) {
            store.setItem('wellness_pin_lockout', snapshot.wellness_pin_lockout);
        }
        runMigrations(store);
        return true;
    } catch {
        try {
            store.clear();
            for (const k of Object.keys(snapshot)) store.setItem(k, snapshot[k]);
        } catch {}
        return false;
    }
}
