import { KEY_RE } from './constants.js';
import { getStore } from './storage.js';

export function buildBackupCode(customStore) {
    const store = getStore(customStore);
    const data = {};
    if (store) {
        for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (k !== null && KEY_RE.test(k)) data[k] = store.getItem(k);
        }
    }
    const bytes = new TextEncoder().encode(JSON.stringify(data));
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin);
}

export function buildBackupJSON(customStore) {
    const store = getStore(customStore);
    const data = {};
    if (store) {
        for (let i = 0; i < store.length; i++) {
            const k = store.key(i);
            if (k !== null && KEY_RE.test(k)) data[k] = store.getItem(k);
        }
    }
    return JSON.stringify({
        app: 'Wellness',
        version: 4,
        exportedAt: new Date().toISOString(),
        data
    }, null, 2);
}

export function validateBackup(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const clean = {};
    for (const k of Object.keys(raw)) {
        if (!KEY_RE.test(k)) continue;
        const v = raw[k];
        if (typeof v !== 'string') return null;

        if (k === 'darkMode') {
            if (v !== 'true' && v !== 'false') return null;
        } else if (k === 'wellness_hijri_offset') {
            if (!/^-?[0-3]$/.test(v)) return null;
        } else if (k === 'wellness_motion') {
            if (!['auto', 'full', 'low'].includes(v)) return null;
        } else if (k === 'wellness_notify' || k === 'wellness_rem2' || k === 'wellness_high_contrast') {
            if (!/^[01]$/.test(v)) return null;
        } else if (k === 'wellness_lang') {
            if (!['ar', 'fr', 'en'].includes(v)) return null;
        } else if (k === 'wellness_font_scale') {
            if (!/^[1-3]$/.test(v)) return null;
        } else if (k === 'wellness_user_name') {
            if (v.length > 30) return null;
        } else if (k === 'wellness_first_use') {
            if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
        } else if (k === 'wellness_last_backup') {
            if (!/^\d{10,15}$/.test(v)) return null;
        } else {
            let parsed;
            try { parsed = JSON.parse(v); } catch { return null; }
            if (k === 'customMeds') {
                if (!Array.isArray(parsed) || !parsed.every(m => m && typeof m.id === 'string' && typeof m.name === 'string')) return null;
            } else if (k === 'wellness_structured_notes') {
                if (!Array.isArray(parsed) || !parsed.every(n => n && typeof n.id === 'string' && typeof n.date === 'string' && typeof n.text === 'string')) return null;
            } else if (k === 'wellness_appointments') {
                if (!Array.isArray(parsed) || !parsed.every(a => a && typeof a.id === 'string' && typeof a.date === 'string')) return null;
            } else if (k === 'wellness_health_metrics') {
                if (!Array.isArray(parsed) || !parsed.every(m => m && typeof m.id === 'string' && typeof m.type === 'string' && typeof m.value === 'string' && typeof m.date === 'string')) return null;
            } else if (k === 'wellness_modules') {
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.values(parsed).every(x => typeof x === 'boolean')) return null;
            } else if (k === 'wellness_water_logs') {
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.entries(parsed).every(([dk, val]) => /^\d{4}-\d{2}-\d{2}$/.test(dk) && typeof val === 'number' && Number.isFinite(val) && val >= 0)) return null;
            } else if (k === 'wellness_dose_logs') {
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
                const ok = Object.entries(parsed).every(([dk, dayMap]) =>
                    /^\d{4}-\d{2}-\d{2}$/.test(dk) &&
                    dayMap && typeof dayMap === 'object' && !Array.isArray(dayMap) &&
                    Object.values(dayMap).every(entry =>
                        entry && typeof entry === 'object' && !Array.isArray(entry) &&
                        ['taken', 'skipped'].includes(entry.status)
                    )
                );
                if (!ok) return null;
            } else if (k === 'wellness_inbox') {
                if (!Array.isArray(parsed) || !parsed.every(n => n && typeof n.id === 'string')) return null;
            } else {
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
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

export function parseBackupJSON(rawText) {
    const txt = String(rawText || '').trim();
    if (!txt) return { ok: false, reason: 'empty' };
    if (txt.length > 3000000) return { ok: false, reason: 'invalid' };
    try {
        const parsed = JSON.parse(txt);
        const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.data && typeof parsed.data === 'object'
            ? parsed.data
            : parsed;
        const data = validateBackup(raw);
        if (!data) return { ok: false, reason: 'invalid' };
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
        for (const k in data) store.setItem(k, data[k]);
        if (snapshot.wellness_pin_hash) {
            store.setItem('wellness_pin_hash', snapshot.wellness_pin_hash);
        }
        return true;
    } catch {
        store.clear();
        for (const k in snapshot) store.setItem(k, snapshot[k]);
        return false;
    }
}
