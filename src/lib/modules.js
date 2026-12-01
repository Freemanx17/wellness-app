import { getDateKey, isValidHHMM, isValidYMD, readArr, readJSON, safeGet, safeSet } from './storage.js';

export const DEFAULT_MODULES = {
    dailyMessage: true,
    water: false,
    metrics: false,
    mood: true,
    drugGuide: false,
    scanner: false,
    streak: true,
    weeklySummary: true,
    upcoming: true
};

export const MODULE_KEYS = Object.keys(DEFAULT_MODULES);

export const DEFAULT_WATER_CFG = {
    goalMl: 2000,
    cupMl: 250,
    remind: false,
    everyHours: 2,
    startTime: '08:00',
    endTime: '21:00'
};

export const METRIC_TYPES = ['bp', 'glucose', 'weight', 'hr', 'temp', 'spo2'];
export const METRIC_UNITS = {
    bp: 'mmHg',
    glucose: 'mg/dL',
    weight: 'kg',
    hr: 'bpm',
    temp: '°C',
    spo2: '%'
};

export function getModules(customStore) {
    const raw = readJSON('wellness_modules', {}, customStore);
    const out = { ...DEFAULT_MODULES };
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const k of MODULE_KEYS) {
            if (typeof raw[k] === 'boolean') out[k] = raw[k];
        }
    }
    return out;
}

export function isModuleEnabled(key, customStore) {
    const mods = getModules(customStore);
    if (key === 'scanner') return !!mods.scanner && !!mods.drugGuide;
    return !!mods[key];
}

export function setModuleEnabled(key, enabled, customStore) {
    if (!MODULE_KEYS.includes(key)) return getModules(customStore);
    const next = { ...getModules(customStore), [key]: !!enabled };
    if (key === 'scanner' && enabled && !next.drugGuide) {
        next.scanner = false;
    }
    if (key === 'drugGuide' && !enabled) {
        next.scanner = false;
    }
    safeSet('wellness_modules', JSON.stringify(next), { store: customStore });
    return next;
}

function clampInt(val, min, max, fallback) {
    const n = parseInt(val, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
}

function validTime(val, fallback) {
    return isValidHHMM(val) ? val : fallback;
}

export function getWaterConfig(customStore) {
    const raw = readJSON('wellness_water_cfg', {}, customStore);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ...DEFAULT_WATER_CFG };
    }
    return {
        goalMl: clampInt(raw.goalMl, 500, 6000, DEFAULT_WATER_CFG.goalMl),
        cupMl: clampInt(raw.cupMl, 50, 1000, DEFAULT_WATER_CFG.cupMl),
        remind: typeof raw.remind === 'boolean' ? raw.remind : DEFAULT_WATER_CFG.remind,
        everyHours: clampInt(raw.everyHours, 1, 6, DEFAULT_WATER_CFG.everyHours),
        startTime: validTime(raw.startTime, DEFAULT_WATER_CFG.startTime),
        endTime: validTime(raw.endTime, DEFAULT_WATER_CFG.endTime)
    };
}

export function saveWaterConfig(cfg, customStore) {
    const merged = {
        ...getWaterConfig(customStore),
        ...(cfg && typeof cfg === 'object' ? cfg : {})
    };
    const clean = {
        goalMl: clampInt(merged.goalMl, 500, 6000, DEFAULT_WATER_CFG.goalMl),
        cupMl: clampInt(merged.cupMl, 50, 1000, DEFAULT_WATER_CFG.cupMl),
        remind: !!merged.remind,
        everyHours: clampInt(merged.everyHours, 1, 6, DEFAULT_WATER_CFG.everyHours),
        startTime: validTime(merged.startTime, DEFAULT_WATER_CFG.startTime),
        endTime: validTime(merged.endTime, DEFAULT_WATER_CFG.endTime)
    };
    safeSet('wellness_water_cfg', JSON.stringify(clean), { store: customStore });
    return clean;
}

export function getWaterLogs(customStore) {
    const raw = readJSON('wellness_water_logs', {}, customStore);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
        if (isValidYMD(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
            out[k] = Math.round(v);
        }
    }
    return out;
}

export function getWaterForDate(dateOrKey, customStore) {
    const key = typeof dateOrKey === 'string' ? dateOrKey : getDateKey(dateOrKey);
    const logs = getWaterLogs(customStore);
    return logs[key] || 0;
}

export function addWater(dateOrKey, deltaMl, customStore) {
    const key = typeof dateOrKey === 'string' ? dateOrKey : getDateKey(dateOrKey);
    const logs = getWaterLogs(customStore);
    const prev = logs[key] || 0;
    const next = Math.max(0, Math.min(10000, Math.round(prev + deltaMl)));
    logs[key] = next;
    safeSet('wellness_water_logs', JSON.stringify(logs), { store: customStore });
    return next;
}

export function getHealthMetrics(customStore) {
    return readArr('wellness_health_metrics', customStore)
        .filter(m => m && typeof m.id === 'string' && METRIC_TYPES.includes(m.type) && typeof m.value === 'string' && typeof m.date === 'string')
        .sort((a, b) => {
            const cmpDate = b.date.localeCompare(a.date);
            if (cmpDate !== 0) return cmpDate;
            return String(b.time || '').localeCompare(String(a.time || ''));
        });
}

export function addHealthMetric({ type, value, date, time, note = '' }, customStore) {
    if (!METRIC_TYPES.includes(type) || !String(value || '').trim() || !isValidYMD(String(date || ''))) {
        return null;
    }
    const list = getHealthMetrics(customStore);
    const entry = {
        id: 'metric_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        type,
        value: String(value).trim().slice(0, 30),
        unit: METRIC_UNITS[type],
        date,
        time: validTime(time, '09:00'),
        note: String(note || '').trim().slice(0, 140)
    };
    list.unshift(entry);
    safeSet('wellness_health_metrics', JSON.stringify(list), { store: customStore });
    return entry;
}

export function deleteHealthMetric(id, customStore) {
    const next = getHealthMetrics(customStore).filter(m => m.id !== id);
    safeSet('wellness_health_metrics', JSON.stringify(next), { store: customStore });
    return next;
}

export function getMetricsSummary(type, customStore) {
    if (!METRIC_TYPES.includes(type)) return null;
    const items = getHealthMetrics(customStore).filter(m => m.type === type);
    if (!items.length) return null;
    const latest = items[0];
    if (type === 'bp') {
        const pairs = items
            .map(m => String(m.value).match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/))
            .filter(Boolean)
            .map(match => [Number(match[1]), Number(match[2])])
            .filter(([s, d]) => Number.isFinite(s) && Number.isFinite(d));
        if (!pairs.length) return { type, count: items.length, latest, unit: METRIC_UNITS.bp };
        const avgSys = Math.round(pairs.reduce((acc, [s]) => acc + s, 0) / pairs.length);
        const avgDia = Math.round(pairs.reduce((acc, [, d]) => acc + d, 0) / pairs.length);
        return {
            type,
            count: items.length,
            latest,
            unit: METRIC_UNITS.bp,
            avgText: `${avgSys}/${avgDia}`
        };
    }
    const nums = items
        .map(m => parseFloat(String(m.value).replace(',', '.')))
        .filter(n => Number.isFinite(n));
    if (!nums.length) return { type, count: items.length, latest, unit: METRIC_UNITS[type] };
    const sum = nums.reduce((a, b) => a + b, 0);
    const avg = Math.round((sum / nums.length) * 10) / 10;
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    return {
        type,
        count: items.length,
        latest,
        unit: METRIC_UNITS[type],
        avgText: String(avg),
        min,
        max
    };
}

export const MOOD_LOG_KEY = 'wellness_mood_log';
export const MOOD_PROMPT_DISMISSED_KEY = 'wellness_mood_prompt_dismissed';
export const MOOD_STATES = ['happy', 'neutral', 'sad', 'frustrated', 'very_bad', 'exhausted'];

function moodTsFromDateTime(dateStr, timeStr) {
    if (!isValidYMD(String(dateStr || ''))) return null;
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const cleanTime = isValidHHMM(timeStr) ? timeStr : '12:00';
    const [hh, mm] = cleanTime.split(':').map(Number);
    return new Date(y, m - 1, d, hh, mm, 0, 0).getTime();
}

export function normalizeMoodEntry(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (typeof raw.mood !== 'string' || !MOOD_STATES.includes(raw.mood)) return null;

    let ts = null;
    if (typeof raw.ts === 'number' && Number.isFinite(raw.ts) && raw.ts > 0) {
        ts = Math.round(raw.ts);
    } else if (typeof raw.ts === 'string' && raw.ts.trim()) {
        const asNum = Number(raw.ts);
        if (Number.isFinite(asNum) && asNum > 0) {
            ts = Math.round(asNum);
        } else {
            const parsed = Date.parse(raw.ts);
            if (Number.isFinite(parsed) && parsed > 0) ts = Math.round(parsed);
        }
    } else if (isValidYMD(String(raw.date || ''))) {
        ts = moodTsFromDateTime(raw.date, raw.time);
    }

    if (!ts || !Number.isFinite(ts) || ts <= 0) return null;

    const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
    const id = rawId && rawId.length <= 120
        ? rawId
        : `mood_${ts}_${Math.floor(Math.random() * 1000)}`;
    const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 300) : '';
    return { id, ts, mood: raw.mood, note };
}

export function getMoodLog(customStore) {
    return readArr(MOOD_LOG_KEY, customStore)
        .map(normalizeMoodEntry)
        .filter(Boolean)
        .sort((a, b) => b.ts - a.ts);
}

export function addMoodEntry({ mood, date, time, ts, note = '' } = {}, customStore) {
    if (!MOOD_STATES.includes(mood)) return null;
    let resolvedTs = null;
    if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        resolvedTs = Math.round(ts);
    } else if (isValidYMD(String(date || ''))) {
        resolvedTs = moodTsFromDateTime(date, time);
    } else {
        resolvedTs = Date.now();
    }
    if (!resolvedTs || !Number.isFinite(resolvedTs) || resolvedTs <= 0) return null;

    const list = getMoodLog(customStore);
    const entry = {
        id: 'mood_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        ts: resolvedTs,
        mood,
        note: String(note || '').trim().slice(0, 300)
    };
    list.unshift(entry);
    list.sort((a, b) => b.ts - a.ts);
    safeSet(MOOD_LOG_KEY, JSON.stringify(list), { store: customStore });
    return entry;
}

export function deleteMoodEntry(id, customStore) {
    const next = getMoodLog(customStore).filter(m => m.id !== id);
    safeSet(MOOD_LOG_KEY, JSON.stringify(next), { store: customStore });
    return next;
}

export function hasMoodForDate(dateOrKey, customStore) {
    const key = typeof dateOrKey === 'string' ? dateOrKey : getDateKey(dateOrKey);
    if (!isValidYMD(key)) return false;
    return getMoodLog(customStore).some(m => getDateKey(new Date(m.ts)) === key);
}

export function isMoodPromptDismissed(dateOrKey, customStore) {
    const key = typeof dateOrKey === 'string' ? dateOrKey : getDateKey(dateOrKey);
    if (!isValidYMD(key)) return false;
    return safeGet(MOOD_PROMPT_DISMISSED_KEY, '', customStore) === key;
}

export function dismissMoodPromptToday(dateOrKey, customStore) {
    const key = typeof dateOrKey === 'string' ? dateOrKey : getDateKey(dateOrKey);
    if (!isValidYMD(key)) return '';
    safeSet(MOOD_PROMPT_DISMISSED_KEY, key, { store: customStore });
    return key;
}

export function getMoodDayBuckets(days = 30, { now = new Date(), store } = {}) {
    const countDays = Math.max(1, Math.min(365, parseInt(days, 10) || 30));
    const log = getMoodLog(store);
    const byDate = new Map();
    for (const item of log) {
        const dk = getDateKey(new Date(item.ts));
        const cur = byDate.get(dk);
        if (!cur) {
            byDate.set(dk, { mood: item.mood, count: 1 });
        } else {
            cur.count += 1;
        }
    }
    const buckets = [];
    for (let i = countDays - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const dateKey = getDateKey(d);
        const info = byDate.get(dateKey);
        buckets.push({
            dateKey,
            mood: info ? info.mood : null,
            count: info ? info.count : 0
        });
    }
    return buckets;
}

export function computeMoodCounts(days = 30, { now = new Date(), store } = {}) {
    const countDays = Math.max(1, Math.min(365, parseInt(days, 10) || 30));
    const todayKey = getDateKey(now);
    const startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (countDays - 1));
    const startKey = getDateKey(startDate);
    const counts = {
        happy: 0,
        neutral: 0,
        sad: 0,
        frustrated: 0,
        very_bad: 0,
        exhausted: 0,
        total: 0
    };
    for (const item of getMoodLog(store)) {
        const dk = getDateKey(new Date(item.ts));
        if (dk >= startKey && dk <= todayKey && Object.prototype.hasOwnProperty.call(counts, item.mood)) {
            counts[item.mood] += 1;
            counts.total += 1;
        }
    }
    return counts;
}

export function hasConsecutiveMoodDays(log, targetMood = 'very_bad', streakDays = 3) {
    if (!Array.isArray(log) || streakDays <= 0) return false;
    const daySet = new Set();
    for (const item of log) {
        if (!item || item.mood !== targetMood || typeof item.ts !== 'number' || !Number.isFinite(item.ts)) continue;
        daySet.add(getDateKey(new Date(item.ts)));
    }
    const sorted = Array.from(daySet).sort();
    if (sorted.length < streakDays) return false;
    if (streakDays === 1) return sorted.length >= 1;
    let run = 1;
    for (let i = 1; i < sorted.length; i++) {
        const [py, pm, pd] = sorted[i - 1].split('-').map(Number);
        const [cy, cm, cd] = sorted[i].split('-').map(Number);
        const diff = Math.round((Date.UTC(cy, cm - 1, cd) - Date.UTC(py, pm - 1, pd)) / 86400000);
        if (diff === 1) {
            run += 1;
            if (run >= streakDays) return true;
        } else {
            run = 1;
        }
    }
    return false;
}
