import { DEFAULT_TIMES } from './constants.js';
import { DAILY_MSG_STATE_KEY, DAILY_MSG_THEMES, DAILY_MSG_THEMES_KEY, normalizeDailyMsgState, normalizeDailyMsgThemes } from './dailyMessage.js';
import { MEAL_MODES } from './dose.js';
import { normalizeInboxEntry } from './inbox.js';
import { MOOD_LOG_KEY, MOOD_PROMPT_DISMISSED_KEY, normalizeMoodEntry } from './modules.js';
import { getDateKey, getStore, isValidHHMM, isValidYMD } from './storage.js';

export const SCHEMA_VERSION_KEY = 'wellness_schema_version';
export const CURRENT_SCHEMA_VERSION = 7;

function normalizeLegacyMed(med) {
    if (!med || typeof med !== 'object' || Array.isArray(med)) return { med, changed: false };
    let changed = false;
    const next = { ...med };

    if (!Array.isArray(next.slots) || next.slots.length === 0) {
        const fallbackOrder = Number.isInteger(next.order) && next.order >= 1 && next.order <= 3 ? next.order : 2;
        next.slots = [fallbackOrder];
        changed = true;
    }

    if (!Number.isInteger(next.order) || next.order < 1 || next.order > 3) {
        next.order = next.slots[0];
        changed = true;
    }

    const baseTimes = next.times && typeof next.times === 'object' && !Array.isArray(next.times) ? { ...next.times } : {};
    let timesChanged = !next.times || typeof next.times !== 'object' || Array.isArray(next.times);
    next.slots.forEach(sl => {
        if (!isValidHHMM(baseTimes[sl])) {
            baseTimes[sl] = DEFAULT_TIMES[sl] || '08:00';
            timesChanged = true;
        }
    });
    if (timesChanged) {
        next.times = baseTimes;
        changed = true;
    }

    if (!next.schedule || typeof next.schedule !== 'object' || Array.isArray(next.schedule)) {
        const hasPartialWeekdays = Array.isArray(next.days) && next.days.length > 0 && next.days.length < 7;
        next.schedule = hasPartialWeekdays ? { type: 'weekdays' } : { type: 'daily' };
        changed = true;
    }

    if (!Array.isArray(next.days) || next.days.length === 0) {
        next.days = [0, 1, 2, 3, 4, 5, 6];
        changed = true;
    }

    if (typeof next.meal !== 'string' || !MEAL_MODES.includes(next.meal)) {
        next.meal = 'any';
        changed = true;
    }

    if (typeof next.confirm !== 'boolean' && typeof next.warning === 'string') {
        const w = next.warning.trim();
        if (w && (w.includes('حساسة') || w.includes('sensible') || w.includes('Sensitive') || w.includes('⚠️'))) {
            next.confirm = true;
            changed = true;
        }
    }

    return { med: next, changed };
}

export const migrations = [
    {
        version: 1,
        name: 'normalize_legacy_meds_and_notes',
        up(store) {
            const rawMeds = store.getItem('customMeds');
            if (typeof rawMeds === 'string' && rawMeds.trim()) {
                try {
                    const parsed = JSON.parse(rawMeds);
                    if (Array.isArray(parsed)) {
                        let anyChanged = false;
                        const normalized = parsed.map(item => {
                            const res = normalizeLegacyMed(item);
                            if (res.changed) anyChanged = true;
                            return res.med;
                        });
                        if (anyChanged) {
                            store.setItem('customMeds', JSON.stringify(normalized));
                        }
                    }
                } catch {}
            }

            const legacyNotes = store.getItem('wellness_notes');
            const structuredNotes = store.getItem('wellness_structured_notes');
            if (typeof legacyNotes === 'string' && legacyNotes.trim() && !structuredNotes) {
                const firstUse = store.getItem('wellness_first_use');
                const dateKey = firstUse && /^\d{4}-\d{2}-\d{2}$/.test(firstUse) ? firstUse : getDateKey(new Date());
                const migratedNotes = [{
                    id: 'note_legacy_1',
                    date: dateKey,
                    text: legacyNotes.trim().slice(0, 5000),
                    createdAt: Date.now()
                }];
                store.setItem('wellness_structured_notes', JSON.stringify(migratedNotes));
            }
        }
    },
    {
        version: 2,
        name: 'normalize_week_start_and_meds_sort',
        up(store) {
            const rawWeekStart = store.getItem('wellness_week_start');
            if (rawWeekStart !== null && !['6', '0', '1'].includes(String(rawWeekStart))) {
                store.setItem('wellness_week_start', '0');
            }
            const rawSort = store.getItem('wellness_meds_sort');
            if (rawSort !== null && !['newest', 'oldest', 'name', 'nextDose'].includes(String(rawSort))) {
                store.setItem('wellness_meds_sort', 'newest');
            }
        }
    },
    {
        version: 3,
        name: 'normalize_sound_and_confetti_prefs',
        up(store) {
            const rawSound = store.getItem('wellness_sound_check');
            if (rawSound !== null && rawSound !== '0' && rawSound !== '1') {
                store.setItem('wellness_sound_check', '1');
            }
            const rawConfetti = store.getItem('wellness_confetti_dose');
            if (rawConfetti !== null && rawConfetti !== '0' && rawConfetti !== '1') {
                store.setItem('wellness_confetti_dose', '1');
            }
        }
    },
    {
        version: 4,
        name: 'normalize_mood_log',
        up(store) {
            const rawMood = store.getItem(MOOD_LOG_KEY);
            if (typeof rawMood === 'string' && rawMood.trim()) {
                try {
                    const parsed = JSON.parse(rawMood);
                    if (Array.isArray(parsed)) {
                        const normalized = parsed
                            .map(normalizeMoodEntry)
                            .filter(Boolean)
                            .sort((a, b) => b.ts - a.ts);
                        const nextJson = JSON.stringify(normalized);
                        if (nextJson !== rawMood) {
                            store.setItem(MOOD_LOG_KEY, nextJson);
                        }
                    } else {
                        store.setItem(MOOD_LOG_KEY, '[]');
                    }
                } catch {
                    store.setItem(MOOD_LOG_KEY, '[]');
                }
            }
            const rawDismissed = store.getItem(MOOD_PROMPT_DISMISSED_KEY);
            if (rawDismissed !== null && rawDismissed !== '' && !isValidYMD(String(rawDismissed))) {
                store.setItem(MOOD_PROMPT_DISMISSED_KEY, '');
            }
        }
    },
    {
        version: 5,
        name: 'normalize_daily_message_state',
        up(store) {
            const rawState = store.getItem(DAILY_MSG_STATE_KEY);
            if (typeof rawState === 'string' && rawState.trim()) {
                try {
                    const parsed = JSON.parse(rawState);
                    const dateHint = parsed && typeof parsed === 'object' && isValidYMD(String(parsed.date || ''))
                        ? parsed.date
                        : getDateKey(new Date());
                    const normalized = normalizeDailyMsgState(parsed, dateHint);
                    const nextJson = JSON.stringify(normalized);
                    if (nextJson !== rawState) {
                        store.setItem(DAILY_MSG_STATE_KEY, nextJson);
                    }
                } catch {
                    store.setItem(DAILY_MSG_STATE_KEY, JSON.stringify({ date: getDateKey(new Date()), shown: 0, dismissed: false }));
                }
            }
            const rawThemes = store.getItem(DAILY_MSG_THEMES_KEY);
            if (typeof rawThemes === 'string' && rawThemes.trim()) {
                try {
                    const parsed = JSON.parse(rawThemes);
                    const normalized = normalizeDailyMsgThemes(parsed);
                    const nextJson = JSON.stringify(normalized);
                    if (nextJson !== rawThemes) {
                        store.setItem(DAILY_MSG_THEMES_KEY, nextJson);
                    }
                } catch {
                    store.setItem(DAILY_MSG_THEMES_KEY, JSON.stringify(DAILY_MSG_THEMES));
                }
            }
        }
    },
    {
        version: 6,
        name: 'normalize_meds_structured_fields_keep_legacy_fallback',
        up(store) {
            const rawMeds = store.getItem('customMeds');
            if (typeof rawMeds === 'string' && rawMeds.trim()) {
                try {
                    const parsed = JSON.parse(rawMeds);
                    if (Array.isArray(parsed)) {
                        let anyChanged = false;
                        const normalized = parsed.map(item => {
                            const res = normalizeLegacyMed(item);
                            if (res.changed) anyChanged = true;
                            return res.med;
                        });
                        if (anyChanged) {
                            store.setItem('customMeds', JSON.stringify(normalized));
                        }
                    }
                } catch {}
            }
        }
    },
    {
        version: 7,
        name: 'normalize_inbox_multilingual_entries',
        up(store) {
            const rawInbox = store.getItem('wellness_inbox');
            if (typeof rawInbox === 'string' && rawInbox.trim()) {
                try {
                    const parsed = JSON.parse(rawInbox);
                    if (Array.isArray(parsed)) {
                        let anyChanged = false;
                        const normalized = parsed.map(item => {
                            const res = normalizeInboxEntry(item);
                            if (res.changed) anyChanged = true;
                            return res.item;
                        });
                        if (anyChanged) {
                            store.setItem('wellness_inbox', JSON.stringify(normalized));
                        }
                    }
                } catch {}
            }
        }
    }
];

export function getSchemaVersion(customStore) {
    const store = getStore(customStore);
    if (!store) return 0;
    try {
        const raw = store.getItem(SCHEMA_VERSION_KEY);
        if (raw === null || raw === undefined || raw === '') return 0;
        const n = parseInt(raw, 10);
        return Number.isInteger(n) && n >= 0 ? n : 0;
    } catch {
        return 0;
    }
}

export function runMigrations(customStore, opts = {}) {
    const store = getStore(customStore);
    if (!store) return { fromVersion: 0, toVersion: 0, applied: [] };

    const list = (Array.isArray(opts.migrations) ? opts.migrations : migrations)
        .filter(m => m && Number.isInteger(m.version) && m.version > 0)
        .sort((a, b) => a.version - b.version);

    const fromVersion = getSchemaVersion(store);
    let current = fromVersion;
    const applied = [];

    for (const m of list) {
        if (m.version <= current) continue;
        if (typeof m.up === 'function') {
            m.up(store);
        }
        store.setItem(SCHEMA_VERSION_KEY, String(m.version));
        current = m.version;
        applied.push(m.version);
    }

    return {
        fromVersion,
        toVersion: current,
        applied
    };
}
