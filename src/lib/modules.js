import { getDateKey, isValidHHMM, isValidYMD, readArr, readJSON, safeSet } from './storage.js';

export const DEFAULT_MODULES = {
    water: false,
    metrics: false,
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

export const METRIC_TYPES = ['bp', 'glucose', 'weight', 'hr'];
export const METRIC_UNITS = {
    bp: 'mmHg',
    glucose: 'mg/dL',
    weight: 'kg',
    hr: 'bpm'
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
