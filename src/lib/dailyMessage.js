import { getDateKey, isValidYMD, readJSON, safeSet } from './storage.js';

export const DAILY_MSG_URL = 'assets/data/daily-messages.json';
export const DAILY_MSG_STATE_KEY = 'wellness_daily_msg_state';
export const DAILY_MSG_THEMES_KEY = 'wellness_daily_msg_themes';
export const DAILY_MSG_MAX_SHOWS_PER_DAY = 3;
export const DAILY_MSG_THEMES = ['healing', 'ease', 'patience', 'trust', 'comfort', 'gratitude'];

export const DAILY_MSG_THEME_I18N = {
    healing: 'themeHealing',
    ease: 'themeEase',
    patience: 'themePatience',
    trust: 'themeTrust',
    comfort: 'themeComfort',
    gratitude: 'themeGratitude'
};

export const SURAH_NAMES = {
    1: { ar: 'الفاتحة', fr: 'Al-Fatiha', en: 'Al-Fatihah' },
    2: { ar: 'البقرة', fr: 'Al-Baqara', en: 'Al-Baqarah' },
    3: { ar: 'آل عمران', fr: 'Al-Imran', en: "Ali 'Imran" },
    6: { ar: 'الأنعام', fr: "Al-An'am", en: "Al-An'am" },
    9: { ar: 'التوبة', fr: 'At-Tawba', en: 'At-Tawbah' },
    10: { ar: 'يونس', fr: 'Yunus', en: 'Yunus' },
    11: { ar: 'هود', fr: 'Hud', en: 'Hud' },
    12: { ar: 'يوسف', fr: 'Yusuf', en: 'Yusuf' },
    13: { ar: 'الرعد', fr: "Ar-Ra'd", en: "Ar-Ra'd" },
    16: { ar: 'النحل', fr: 'An-Nahl', en: 'An-Nahl' },
    17: { ar: 'الإسراء', fr: 'Al-Isra', en: 'Al-Isra' },
    18: { ar: 'الكهف', fr: 'Al-Kahf', en: 'Al-Kahf' },
    20: { ar: 'طه', fr: 'Ta-Ha', en: 'Ta-Ha' },
    21: { ar: 'الأنبياء', fr: 'Al-Anbiya', en: 'Al-Anbiya' },
    25: { ar: 'الفرقان', fr: 'Al-Furqan', en: 'Al-Furqan' },
    26: { ar: 'الشعراء', fr: "Ash-Shu'ara", en: "Ash-Shu'ara" },
    29: { ar: 'العنكبوت', fr: 'Al-Ankabut', en: 'Al-Ankabut' },
    31: { ar: 'لقمان', fr: 'Luqman', en: 'Luqman' },
    33: { ar: 'الأحزاب', fr: 'Al-Ahzab', en: 'Al-Ahzab' },
    39: { ar: 'الزمر', fr: 'Az-Zumar', en: 'Az-Zumar' },
    42: { ar: 'الشورى', fr: 'Ash-Shura', en: 'Ash-Shura' },
    48: { ar: 'الفتح', fr: 'Al-Fath', en: 'Al-Fath' },
    64: { ar: 'التغابن', fr: 'At-Taghabun', en: 'At-Taghabun' },
    65: { ar: 'الطلاق', fr: 'At-Talaq', en: 'At-Talaq' },
    70: { ar: 'المعارج', fr: "Al-Ma'arij", en: "Al-Ma'arij" },
    73: { ar: 'المزمل', fr: 'Al-Muzzammil', en: 'Al-Muzzammil' },
    93: { ar: 'الضحى', fr: 'Ad-Duha', en: 'Ad-Duha' },
    94: { ar: 'الشرح', fr: 'Ash-Sharh', en: 'Ash-Sharh' }
};

const SURAH_BY_AR = Object.fromEntries(
    Object.values(SURAH_NAMES).map(entry => [entry.ar, entry])
);

export function getLocalizedSurahName(msg, lang = 'ar') {
    if (!msg || typeof msg !== 'object') return '';
    const suraNum = Number(msg.sura);
    const entry = (Number.isInteger(suraNum) && SURAH_NAMES[suraNum])
        || (typeof msg.surah === 'string' && SURAH_BY_AR[msg.surah.trim()])
        || null;
    if (entry) {
        return entry[lang] || entry.ar;
    }
    return typeof msg.surah === 'string' ? msg.surah.trim() : '';
}

export function toEpochDay(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    if (Number.isNaN(d.getTime())) return null;
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

export function normalizeDailyMsgState(raw, fallbackDateKey = getDateKey(new Date())) {
    const safeFallback = isValidYMD(String(fallbackDateKey || '')) ? fallbackDateKey : getDateKey(new Date());
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { date: safeFallback, shown: 0, dismissed: false };
    }
    const date = isValidYMD(String(raw.date || '')) ? raw.date : safeFallback;
    if (date !== safeFallback) {
        return { date: safeFallback, shown: 0, dismissed: false };
    }
    const shownRaw = Number(raw.shown);
    const shown = Number.isInteger(shownRaw) && shownRaw >= 0 && shownRaw <= 100 ? shownRaw : 0;
    const dismissed = typeof raw.dismissed === 'boolean' ? raw.dismissed : false;
    return { date, shown, dismissed };
}

export function isValidDailyMsgStateObj(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
    return isValidYMD(String(raw.date || ''))
        && Number.isInteger(raw.shown)
        && raw.shown >= 0
        && raw.shown <= 100
        && typeof raw.dismissed === 'boolean';
}

export function normalizeDailyMsgThemes(raw) {
    if (!Array.isArray(raw)) return [...DAILY_MSG_THEMES];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
        if (typeof item === 'string' && DAILY_MSG_THEMES.includes(item) && !seen.has(item)) {
            seen.add(item);
            out.push(item);
        }
    }
    return out.length ? out : [...DAILY_MSG_THEMES];
}

export function isValidDailyMsgThemesArr(raw) {
    return Array.isArray(raw)
        && raw.length >= 1
        && raw.length <= DAILY_MSG_THEMES.length
        && raw.every(th => typeof th === 'string' && DAILY_MSG_THEMES.includes(th));
}

export function getDailyMsgState(date = new Date(), customStore) {
    const todayKey = getDateKey(date instanceof Date ? date : new Date(date));
    const raw = readJSON(DAILY_MSG_STATE_KEY, null, customStore);
    return normalizeDailyMsgState(raw, todayKey);
}

export function saveDailyMsgState(state, customStore) {
    const clean = {
        date: isValidYMD(String(state?.date || '')) ? state.date : getDateKey(new Date()),
        shown: Number.isInteger(state?.shown) && state.shown >= 0 && state.shown <= 100 ? state.shown : 0,
        dismissed: !!state?.dismissed
    };
    safeSet(DAILY_MSG_STATE_KEY, JSON.stringify(clean), { store: customStore });
    return clean;
}

export function getDailyMsgThemes(customStore) {
    const raw = readJSON(DAILY_MSG_THEMES_KEY, null, customStore);
    return normalizeDailyMsgThemes(raw);
}

export function setDailyMsgThemes(themes, customStore) {
    const clean = normalizeDailyMsgThemes(themes);
    safeSet(DAILY_MSG_THEMES_KEY, JSON.stringify(clean), { store: customStore });
    return clean;
}

export function toggleDailyMsgTheme(theme, enabled, customStore) {
    if (!DAILY_MSG_THEMES.includes(theme)) {
        return { changed: false, themes: getDailyMsgThemes(customStore), reason: 'invalid' };
    }
    const cur = getDailyMsgThemes(customStore);
    if (enabled) {
        if (cur.includes(theme)) return { changed: false, themes: cur };
        const next = DAILY_MSG_THEMES.filter(th => cur.includes(th) || th === theme);
        setDailyMsgThemes(next, customStore);
        return { changed: true, themes: next };
    }
    if (!cur.includes(theme)) return { changed: false, themes: cur };
    const next = cur.filter(th => th !== theme);
    if (next.length === 0) {
        return { changed: false, themes: cur, reason: 'last_theme' };
    }
    setDailyMsgThemes(next, customStore);
    return { changed: true, themes: next };
}

export function shouldShowDailyMessage(date = new Date(), customStore) {
    const st = getDailyMsgState(date, customStore);
    return !st.dismissed && st.shown < DAILY_MSG_MAX_SHOWS_PER_DAY;
}

export function recordDailyMessageShown(date = new Date(), customStore) {
    const d = date instanceof Date ? date : new Date(date);
    const todayKey = getDateKey(d);
    const raw = readJSON(DAILY_MSG_STATE_KEY, null, customStore);
    const st = normalizeDailyMsgState(raw, todayKey);
    if (st.dismissed || st.shown >= DAILY_MSG_MAX_SHOWS_PER_DAY) {
        if (!raw || raw.date !== todayKey) {
            saveDailyMsgState(st, customStore);
        }
        return { visible: false, state: st };
    }
    const next = { date: todayKey, shown: st.shown + 1, dismissed: false };
    saveDailyMsgState(next, customStore);
    return { visible: true, state: next };
}

export function dismissDailyMessageToday(date = new Date(), customStore) {
    const d = date instanceof Date ? date : new Date(date);
    const todayKey = getDateKey(d);
    const st = getDailyMsgState(d, customStore);
    const next = {
        date: todayKey,
        shown: Math.max(1, st.shown),
        dismissed: true
    };
    return saveDailyMsgState(next, customStore);
}

export function pickDailyMessage(items, date = new Date(), allowedThemes = null) {
    if (!Array.isArray(items) || items.length === 0) return null;
    const validItems = items.filter(it =>
        it && typeof it === 'object'
        && typeof it.text === 'string' && it.text.trim().length > 0
        && typeof it.surah === 'string' && it.surah.trim().length > 0
        && Number.isInteger(Number(it.aya)) && Number(it.aya) > 0
    );
    if (!validItems.length) return null;

    let pool = validItems;
    if (Array.isArray(allowedThemes)) {
        if (allowedThemes.length === 0) return null;
        pool = validItems.filter(it => allowedThemes.includes(it.theme));
        if (!pool.length) return null;
    }

    const dayIndex = toEpochDay(date);
    if (dayIndex === null) return null;
    const idx = ((dayIndex % pool.length) + pool.length) % pool.length;
    return pool[idx];
}

export async function loadDailyMessages({ fetchFn, url = DAILY_MSG_URL } = {}) {
    const fetcher = fetchFn || (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
    if (!fetcher) return null;
    try {
        const res = await fetcher(url);
        if (!res || !res.ok) return null;
        let parsed;
        if (typeof res.text === 'function') {
            const rawText = await res.text();
            if (!rawText || rawText.trim().startsWith('<')) return null;
            parsed = JSON.parse(rawText);
        } else if (typeof res.json === 'function') {
            parsed = await res.json();
        } else {
            return null;
        }
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.items)) return null;
        const clean = parsed.items.filter(it =>
            it && typeof it === 'object'
            && typeof it.text === 'string' && it.text.trim().length > 0
            && typeof it.surah === 'string' && it.surah.trim().length > 0
            && Number.isInteger(Number(it.aya)) && Number(it.aya) > 0
        );
        return clean.length ? clean : null;
    } catch {
        return null;
    }
}
