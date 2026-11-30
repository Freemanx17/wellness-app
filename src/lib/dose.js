import { DEFAULT_TIMES } from './constants.js';
import { markInboxReadByDedupeKey } from './inbox.js';
import { daysBetween, getDateKey, isValidHHMM, isValidYMD, readArr, readJSON, safeSet } from './storage.js';

export const MEAL_MODES = ['any', 'before', 'after', 'with'];
export const SKIP_REASONS = ['forgot', 'side_effects', 'out_of_stock', 'doctor_advice', 'other'];

export function currentHHMM(now = new Date()) {
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function getDoseScheduledHHMM(med) {
    if (!med || typeof med !== 'object') return null;
    if (isValidHHMM(med.time)) return med.time;
    const ord = [1, 2, 3].includes(med.order) ? med.order : null;
    if (ord && med.times && isValidHHMM(med.times[ord])) return med.times[ord];
    if (typeof med.timeStr === 'string') {
        const m = med.timeStr.match(/(\d{2}:\d{2})/);
        if (m && isValidHHMM(m[1])) return m[1];
    }
    if (ord && isValidHHMM(DEFAULT_TIMES[ord])) return DEFAULT_TIMES[ord];
    return null;
}

export function isDoseTimeInFuture(med, targetDate, now = new Date()) {
    const target = targetDate instanceof Date ? targetDate : new Date();
    const targetKey = getDateKey(target);
    const todayKey = getDateKey(now);
    if (targetKey > todayKey) return true;
    if (targetKey < todayKey) return false;
    const hhmm = getDoseScheduledHHMM(med);
    if (!hhmm) return false;
    const [hh, mm] = hhmm.split(':').map(Number);
    const schedMins = hh * 60 + mm;
    const nowMins = now.getHours() * 60 + now.getMinutes();
    return nowMins < schedMins;
}

export function canMarkDoseTaken(med, targetDate, isCurrentlyChecked = false, now = new Date()) {
    const target = targetDate instanceof Date ? targetDate : new Date();
    const targetKey = getDateKey(target);
    const todayKey = getDateKey(now);
    if (targetKey > todayKey) {
        return { allowed: false, reason: 'future_date', scheduledTime: getDoseScheduledHHMM(med) };
    }
    if (isCurrentlyChecked && targetKey < todayKey) {
        return { allowed: false, reason: 'past_locked', scheduledTime: getDoseScheduledHHMM(med) };
    }
    if (!isCurrentlyChecked && isDoseTimeInFuture(med, target, now)) {
        return { allowed: false, reason: 'future_time', scheduledTime: getDoseScheduledHHMM(med) };
    }
    return { allowed: true, reason: null, scheduledTime: getDoseScheduledHHMM(med) };
}

export function getDoseLogs(customStore) {
    const raw = readJSON('wellness_dose_logs', {}, customStore);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

export function getDoseMeta(dateKey, medKey, customStore) {
    const logs = getDoseLogs(customStore);
    const day = logs[dateKey];
    if (!day || typeof day !== 'object') return null;
    const entry = day[medKey];
    return entry && typeof entry === 'object' ? entry : null;
}

function adjustMedStock(medId, delta, customStore) {
    if (!medId || !delta) return;
    const meds = readArr('customMeds', customStore);
    let changed = false;
    const next = meds.map(m => {
        if (m.id !== medId) return m;
        if (typeof m.stock !== 'number' || !Number.isFinite(m.stock)) return m;
        changed = true;
        return { ...m, stock: Math.max(0, Math.round(m.stock + delta)) };
    });
    if (changed) {
        safeSet('customMeds', JSON.stringify(next), { store: customStore });
    }
}

export function applyDoseTaken(dateKey, medObj, taken, { takenAt, now = new Date(), store } = {}) {
    const medKey = medObj.key || medObj.id;
    const state = readJSON(`meds_${dateKey}`, {}, store);
    const wasTaken = !!state[medKey];
    const nextTaken = !!taken;

    state[medKey] = nextTaken;
    safeSet(`meds_${dateKey}`, JSON.stringify(state), { store });

    const logs = getDoseLogs(store);
    const dayLogs = logs[dateKey] && typeof logs[dateKey] === 'object' ? { ...logs[dateKey] } : {};
    if (nextTaken) {
        const hhmm = isValidHHMM(takenAt) ? takenAt : currentHHMM(now);
        dayLogs[medKey] = { status: 'taken', takenAt: hhmm };
        logs[dateKey] = dayLogs;
    } else {
        delete dayLogs[medKey];
        if (Object.keys(dayLogs).length) logs[dateKey] = dayLogs;
        else delete logs[dateKey];
    }
    safeSet('wellness_dose_logs', JSON.stringify(logs), { store });

    if (!wasTaken && nextTaken) adjustMedStock(medObj.id, -1, store);
    else if (wasTaken && !nextTaken) adjustMedStock(medObj.id, 1, store);

    if (nextTaken) markInboxReadByDedupeKey(`due_${dateKey}_${medKey}`, store);

    return nextTaken;
}

export function updateDoseTakenTime(dateKey, medKey, takenAt, customStore) {
    if (!isValidHHMM(takenAt)) return false;
    const logs = getDoseLogs(customStore);
    const dayLogs = logs[dateKey] && typeof logs[dateKey] === 'object' ? { ...logs[dateKey] } : {};
    dayLogs[medKey] = { ...(dayLogs[medKey] || {}), status: 'taken', takenAt };
    logs[dateKey] = dayLogs;
    return safeSet('wellness_dose_logs', JSON.stringify(logs), { store: customStore });
}

export function applyDoseSkipped(dateKey, medObj, reason = 'other', { now = new Date(), store } = {}) {
    const medKey = medObj.key || medObj.id;
    const state = readJSON(`meds_${dateKey}`, {}, store);
    const wasTaken = !!state[medKey];
    if (wasTaken) {
        state[medKey] = false;
        safeSet(`meds_${dateKey}`, JSON.stringify(state), { store });
        adjustMedStock(medObj.id, 1, store);
    }

    const logs = getDoseLogs(store);
    const dayLogs = logs[dateKey] && typeof logs[dateKey] === 'object' ? { ...logs[dateKey] } : {};
    dayLogs[medKey] = {
        status: 'skipped',
        reason: SKIP_REASONS.includes(reason) ? reason : 'other',
        at: currentHHMM(now)
    };
    logs[dateKey] = dayLogs;
    safeSet('wellness_dose_logs', JSON.stringify(logs), { store });
    markInboxReadByDedupeKey(`due_${dateKey}_${medKey}`, store);
    return dayLogs[medKey];
}

export function getInventoryStatus(med, now = new Date()) {
    const hasStock = typeof med.stock === 'number' && Number.isFinite(med.stock) && med.stock >= 0;
    const threshold = typeof med.lowStockAt === 'number' && Number.isFinite(med.lowStockAt) ? Math.max(0, med.lowStockAt) : 5;
    const isOut = hasStock && med.stock <= 0;
    const isLow = hasStock && med.stock > 0 && med.stock <= threshold;

    let daysToExpiry = null;
    if (isValidYMD(med.expiryDate)) {
        const [y, m, d] = med.expiryDate.split('-').map(Number);
        const expDate = new Date(y, m - 1, d);
        daysToExpiry = daysBetween(getDateKey(now), expDate);
    }
    const isExpired = daysToExpiry !== null && daysToExpiry < 0;
    const isExpiringSoon = daysToExpiry !== null && daysToExpiry >= 0 && daysToExpiry <= 14;

    return {
        hasStock,
        stock: hasStock ? med.stock : null,
        lowStockAt: threshold,
        isOut,
        isLow,
        expiryDate: med.expiryDate || '',
        daysToExpiry,
        isExpired,
        isExpiringSoon,
        hasAlert: isOut || isLow || isExpired || isExpiringSoon
    };
}

export function refillMedStock(medId, addQty, customStore) {
    const qty = Math.round(Number(addQty));
    if (!medId || !Number.isFinite(qty) || qty < 1 || qty > 10000) return null;
    const meds = readArr('customMeds', customStore);
    let updated = null;
    const next = meds.map(m => {
        if (m.id !== medId) return m;
        const base = typeof m.stock === 'number' && Number.isFinite(m.stock) ? Math.max(0, m.stock) : 0;
        updated = Math.min(100000, Math.round(base + qty));
        return { ...m, stock: updated };
    });
    if (updated === null) return null;
    safeSet('customMeds', JSON.stringify(next), { store: customStore });
    return updated;
}
