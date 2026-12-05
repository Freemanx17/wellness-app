import { formatMedNotifyBody, getDict, getLang, getNotifyText, SUPPORTED_LANGS, t } from './i18n.js';
import { daysWord, readArr, safeSet } from './storage.js';

export const MAX_INBOX_ITEMS = 50;
const UNSAFE_PARAM_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PARAM_KEYS = 12;
const MAX_PARAM_STR_LEN = 200;

export function sanitizeInboxParams(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out = {};
    let count = 0;
    for (const key of Object.keys(raw)) {
        if (count >= MAX_PARAM_KEYS) break;
        if (UNSAFE_PARAM_KEYS.has(key) || key.length > 40) continue;
        const val = raw[key];
        if (typeof val === 'string') {
            const trimmed = val.trim();
            if (trimmed) {
                out[key] = trimmed.slice(0, MAX_PARAM_STR_LEN);
                count++;
            }
        } else if (typeof val === 'number' && Number.isFinite(val)) {
            out[key] = val;
            count++;
        } else if (typeof val === 'boolean') {
            out[key] = val;
            count++;
        }
    }
    return count > 0 ? out : null;
}

export function isValidInboxParams(raw) {
    if (raw === undefined || raw === null) return true;
    if (typeof raw !== 'object' || Array.isArray(raw)) return false;
    const keys = Object.keys(raw);
    if (keys.length > MAX_PARAM_KEYS) return false;
    for (const key of keys) {
        if (UNSAFE_PARAM_KEYS.has(key) || key.length > 40) return false;
        const val = raw[key];
        const ok = (typeof val === 'string' && val.length <= MAX_PARAM_STR_LEN)
            || (typeof val === 'number' && Number.isFinite(val))
            || typeof val === 'boolean';
        if (!ok) return false;
    }
    return true;
}

export function normalizeInboxEntry(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { item, changed: false };
    let changed = false;
    const next = { ...item };

    if ('titleKey' in next) {
        if (typeof next.titleKey === 'string' && next.titleKey.trim()) {
            const cleaned = next.titleKey.trim().slice(0, 80);
            if (cleaned !== next.titleKey) { next.titleKey = cleaned; changed = true; }
        } else {
            delete next.titleKey;
            changed = true;
        }
    }

    if ('bodyKey' in next) {
        if (typeof next.bodyKey === 'string' && next.bodyKey.trim()) {
            const cleaned = next.bodyKey.trim().slice(0, 80);
            if (cleaned !== next.bodyKey) { next.bodyKey = cleaned; changed = true; }
        } else {
            delete next.bodyKey;
            changed = true;
        }
    }

    if ('params' in next) {
        const sanitized = sanitizeInboxParams(next.params);
        if (sanitized) {
            if (JSON.stringify(sanitized) !== JSON.stringify(next.params)) {
                next.params = sanitized;
                changed = true;
            }
        } else {
            delete next.params;
            changed = true;
        }
    }

    return { item: next, changed };
}

export function inboxKeysFromNotification(item = {}) {
    const extra = item && typeof item.extra === 'object' && item.extra ? item.extra : null;
    if (!extra) return null;

    if (extra.type === 'med' && extra.medName) {
        const params = { name: String(extra.medName) };
        if (extra.medDose && extra.medDose !== '-') params.dose = String(extra.medDose);
        if (extra.confirm) params.confirm = true;
        return {
            titleKey: extra.isSecondReminder ? 'medAgain' : 'medDue',
            bodyKey: 'medDueBody',
            params
        };
    }

    if (extra.type === 'appt') {
        const stageMap = {
            tomorrow: 'apptTomorrow',
            today: 'apptToday',
            hour: 'apptHour',
            '15m': 'appt15'
        };
        const titleKey = stageMap[extra.stage] || 'apptToday';
        if (extra.stage || extra.apptNote || extra.apptTime) {
            const params = {};
            if (extra.apptNote) params.note = String(extra.apptNote);
            if (extra.apptTime) params.time = String(extra.apptTime);
            return {
                titleKey,
                bodyKey: 'apptBody',
                params: Object.keys(params).length ? params : null
            };
        }
    }

    if (extra.type === 'water') {
        const ml = Number(extra.cupMl);
        return {
            titleKey: 'waterTitle',
            bodyKey: 'waterBody',
            params: { cupMl: Number.isFinite(ml) && ml > 0 ? Math.round(ml) : 250 }
        };
    }

    return null;
}

function interpolateTemplate(tpl, params) {
    if (!params) return tpl;
    return tpl.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? String(params[k]) : ''));
}

function resolveTitleKey(titleKey, params, activeLang, L) {
    if (!titleKey) return '';
    if (titleKey === 'inventoryAlert') return t('inventoryAlertTitle', {}, activeLang);
    if (typeof L[titleKey] === 'string') return interpolateTemplate(L[titleKey], params);
    const dict = getDict(activeLang);
    if (dict && typeof dict[titleKey] === 'string') return t(titleKey, params || {}, activeLang);
    return '';
}

function resolveBodyKey(bodyKey, params, activeLang, L) {
    if (!bodyKey) return '';
    const p = params || {};
    if (bodyKey === 'medDueBody') {
        return formatMedNotifyBody(String(p.name || ''), String(p.dose || ''), Boolean(p.confirm), activeLang);
    }
    if (bodyKey === 'medTimedBody') {
        const name = String(p.name || '').trim();
        const dose = p.dose && p.dose !== '-' ? String(p.dose).trim() : '';
        const time = typeof p.time === 'string' && p.time.trim() ? p.time.trim() : '';
        const base = dose ? `${name} — ${dose}` : name;
        const withTime = time ? `${base} (${time})` : base;
        return withTime + (p.confirm ? L.sensitiveSuffix : '');
    }
    if (bodyKey === 'apptBody') {
        const note = String(p.note || '').trim() || L.defaultAppt;
        const time = typeof p.time === 'string' && p.time.trim() ? p.time.trim() : '';
        return time ? `${note} — ${time}` : note;
    }
    if (bodyKey === 'waterBody') {
        const ml = Number.isFinite(Number(p.cupMl)) ? Number(p.cupMl) : 250;
        return L.waterBody.replace('{ml}', String(ml));
    }
    if (bodyKey === 'inventoryBody') {
        const parts = [];
        if (p.stockOut) {
            parts.push(t('stockOutBadge', {}, activeLang));
        } else if (typeof p.stockLow === 'number' && Number.isFinite(p.stockLow)) {
            parts.push(t('stockLowBadge', { n: p.stockLow }, activeLang));
        }
        if (p.expired) {
            parts.push(t('expiredBadge', {}, activeLang));
        } else if (typeof p.expiringDays === 'number' && Number.isFinite(p.expiringDays)) {
            parts.push(t('expiringSoonBadge', { days: daysWord(p.expiringDays, activeLang) }, activeLang));
        }
        const name = String(p.name || '').trim();
        return parts.length ? `${name}: ${parts.join(' • ')}` : name;
    }
    if (typeof L[bodyKey] === 'string') return interpolateTemplate(L[bodyKey], p);
    const dict = getDict(activeLang);
    if (dict && typeof dict[bodyKey] === 'string') return t(bodyKey, p, activeLang);
    return '';
}

export function resolveInboxItemText(item, lang, customStore) {
    if (!item || typeof item !== 'object') return { title: '', body: '' };
    const activeLang = SUPPORTED_LANGS.includes(lang) ? lang : getLang(customStore);
    const L = getNotifyText(activeLang, customStore);
    const params = item.params && typeof item.params === 'object' ? item.params : null;

    const derivedTitle = typeof item.titleKey === 'string' && item.titleKey.trim()
        ? resolveTitleKey(item.titleKey.trim(), params, activeLang, L)
        : '';
    const derivedBody = typeof item.bodyKey === 'string' && item.bodyKey.trim()
        ? resolveBodyKey(item.bodyKey.trim(), params, activeLang, L)
        : '';

    return {
        title: derivedTitle || String(item.title || '').trim(),
        body: derivedBody || String(item.body || '').trim()
    };
}

export function getInbox(customStore) {
    return readArr('wellness_inbox', customStore)
        .filter(item => item && typeof item === 'object' && typeof item.id === 'string')
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function getUnreadInboxCount(customStore) {
    return getInbox(customStore).reduce((acc, item) => acc + (item.read ? 0 : 1), 0);
}

export function addInboxItem({ id, dedupeKey = '', type = 'info', title = '', body = '', titleKey = '', bodyKey = '', params = null, createdAt, read = false, target = null } = {}, customStore) {
    const cleanTitleKey = typeof titleKey === 'string' ? titleKey.trim().slice(0, 80) : '';
    const cleanBodyKey = typeof bodyKey === 'string' ? bodyKey.trim().slice(0, 80) : '';
    const cleanParams = sanitizeInboxParams(params);
    const cleanTitle = String(title || '').trim();
    const cleanBody = String(body || '').trim();
    if (!cleanTitleKey && !cleanBodyKey && !cleanTitle && !cleanBody) return null;

    const list = getInbox(customStore);
    if (dedupeKey && list.some(x => x.dedupeKey === dedupeKey)) {
        return null;
    }

    const hasKeys = Boolean(cleanTitleKey || cleanBodyKey);
    const entry = {
        id: id || ('inb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
        dedupeKey: String(dedupeKey || ''),
        type: String(type || 'info'),
        ...(cleanTitleKey ? { titleKey: cleanTitleKey } : {}),
        ...(cleanBodyKey ? { bodyKey: cleanBodyKey } : {}),
        ...(cleanParams ? { params: cleanParams } : {}),
        ...(!hasKeys ? { title: cleanTitle, body: cleanBody } : {
            ...(!cleanTitleKey && cleanTitle ? { title: cleanTitle } : {}),
            ...(!cleanBodyKey && cleanBody ? { body: cleanBody } : {})
        }),
        createdAt: typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : Date.now(),
        read: !!read,
        target: target && typeof target === 'object' ? target : null
    };

    const next = [entry, ...list].slice(0, MAX_INBOX_ITEMS);
    safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return entry;
}

export function markInboxRead(id, customStore) {
    if (!id) return false;
    const list = getInbox(customStore);
    let changed = false;
    const next = list.map(item => {
        if (item.id === id && !item.read) {
            changed = true;
            return { ...item, read: true };
        }
        return item;
    });
    if (changed) safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return changed;
}

export function markInboxReadByDedupeKey(dedupeKey, customStore) {
    if (!dedupeKey) return false;
    const list = getInbox(customStore);
    let changed = false;
    const next = list.map(item => {
        if (item.dedupeKey === dedupeKey && !item.read) {
            changed = true;
            return { ...item, read: true };
        }
        return item;
    });
    if (changed) safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return changed;
}

export function markAllInboxRead(customStore) {
    const list = getInbox(customStore);
    if (!list.some(item => !item.read)) return false;
    const next = list.map(item => ({ ...item, read: true }));
    safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return true;
}

export function deleteInboxItem(id, customStore) {
    if (!id) return false;
    const list = getInbox(customStore);
    const next = list.filter(item => item.id !== id);
    if (next.length === list.length) return false;
    safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return true;
}

export function clearInbox(customStore) {
    return safeSet('wellness_inbox', '[]', { store: customStore });
}
