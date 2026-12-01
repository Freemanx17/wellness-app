import { DAY_NAMES, FONT_SCALES, MED_TYPES } from './constants.js';

let storageHooks = {
    onSync: null,
    onError: null,
    onMirror: null
};

export function setStorageHooks(hooks) {
    storageHooks = { ...storageHooks, ...hooks };
}

export function getStore(customStore) {
    if (customStore) return customStore;
    return typeof globalThis !== 'undefined' ? globalThis.localStorage : undefined;
}

export function readJSON(key, fallback, customStore) {
    try {
        const s = getStore(customStore);
        if (!s) return fallback;
        const raw = s.getItem(key);
        if (raw === null) return fallback;
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
    } catch {
        return fallback;
    }
}

export function readArr(key, customStore) {
    const v = readJSON(key, [], customStore);
    return Array.isArray(v) ? v : [];
}

export function safeSet(key, value, { store: customStore, silent = false } = {}) {
    try {
        const s = getStore(customStore);
        if (!s) return false;
        s.setItem(key, value);
        if (!customStore && typeof storageHooks.onMirror === 'function') {
            storageHooks.onMirror(key, String(value));
        }
        if (!silent && /^(customMeds|wellness_appointments|wellness_notify|wellness_rem2|meds_|wellness_dose_logs|wellness_modules|wellness_water_cfg)/.test(key) && typeof storageHooks.onSync === 'function') {
            storageHooks.onSync();
        }
        return true;
    } catch {
        if (!silent && typeof storageHooks.onError === 'function') {
            storageHooks.onError('تعذّر الحفظ: ذاكرة التخزين ممتلئة أو غير متاحة. ولّد نسخة احتياطية أولاً.');
        }
        return false;
    }
}

export function safeGet(key, fallback = null, customStore) {
    try {
        const s = getStore(customStore);
        if (!s) return fallback;
        const v = s.getItem(key);
        return v === null || v === undefined ? fallback : v;
    } catch {
        return fallback;
    }
}

export function safeRemove(key, customStore) {
    try {
        const s = getStore(customStore);
        if (!s) return false;
        s.removeItem(key);
        return true;
    } catch {
        return false;
    }
}

export function isValidYMD(str) {
    if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isValidHHMM(str) {
    if (typeof str !== 'string' || !/^\d{2}:\d{2}$/.test(str)) return false;
    const [h, m] = str.split(':').map(Number);
    return h >= 0 && h <= 23 && m >= 0 && m <= 59;
}

export function resolveMedIdFromKey(medKey, medsList = []) {
    const raw = String(medKey || '');
    if (!raw) return '';
    const hasList = Array.isArray(medsList) && medsList.length > 0;
    if (hasList && medsList.some(m => m && m.id === raw)) return raw;
    const legacyBase = raw.split('__')[0];
    if (legacyBase !== raw && (!hasList || medsList.some(m => m && m.id === legacyBase))) {
        return legacyBase;
    }
    const slotStripped = raw.replace(/_[123]$/, '');
    if (slotStripped !== raw && (!hasList || medsList.some(m => m && m.id === slotStripped))) {
        return slotStripped;
    }
    return legacyBase;
}

export function getDateKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function daysBetween(startKey, date) {
    const [y, m, d] = startKey.split('-').map(Number);
    const a = Date.UTC(y, m - 1, d);
    const b = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    return Math.round((b - a) / 86400000);
}

export function isFutureDate(date, now = new Date()) {
    return getDateKey(date) > getDateKey(now);
}

export function fmtKey(key) {
    const [y, m, d] = key.split('-');
    return `${d}/${m}/${y}`;
}

export function dayLabel(d, dayNames = DAY_NAMES) {
    return `${dayNames[d.getDay()]} ${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function esc(str) {
    return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function relDays(i, lang = 'ar') {
    if (lang === 'fr') {
        if (i === 0) return "Aujourd'hui";
        if (i === 1) return 'Demain';
        if (i === 2) return 'Dans 2 jours';
        return `Dans ${i} jours`;
    }
    if (lang === 'en') {
        if (i === 0) return 'Today';
        if (i === 1) return 'Tomorrow';
        if (i === 2) return 'In 2 days';
        return `In ${i} days`;
    }
    if (i === 0) return 'اليوم';
    if (i === 1) return 'غداً';
    if (i === 2) return 'بعد يومين';
    if (i <= 10) return `بعد ${i} أيام`;
    return `بعد ${i} يوماً`;
}

export function daysWord(n, lang = 'ar') {
    if (lang === 'fr') return n === 1 ? '1 jour' : `${n} jours`;
    if (lang === 'en') return n === 1 ? '1 day' : `${n} days`;
    if (n === 1) return 'يوم واحد';
    if (n === 2) return 'يومان';
    if (n <= 10) return `${n} أيام`;
    return `${n} يوماً`;
}

export function getStartDate(customStore, now = new Date()) {
    try {
        const s = getStore(customStore);
        const v = s ? s.getItem('wellness_first_use') : null;
        if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    } catch {}
    const k = getDateKey(now);
    try {
        const s = getStore(customStore);
        if (s) s.setItem('wellness_first_use', k);
    } catch {}
    return k;
}

export function setStartDate(key, customStore) {
    return safeSet('wellness_first_use', key, { store: customStore });
}

export function guessType(m) {
    const t = ((m.name || '') + ' ' + (m.dose || '')).toLowerCase();
    if (/كريم|مرهم|crème|creme|cream|pommade|\bgel\b|على الجلد/.test(t)) return 'ointment';
    if (/شراب|سيروب|sirop|syrup|مشروب|ملعقة|\bml\b/.test(t)) return 'syrup';
    if (/حقنة|\binj|ampoule|أمبول/.test(t)) return 'injection';
    if (/قطر|gouttes|drops|collyre/.test(t)) return 'drops';
    if (/بخاخ|spray/.test(t)) return 'spray';
    return 'pill';
}

export function medIcon(m) {
    return MED_TYPES[MED_TYPES[m.type] ? m.type : guessType(m)][0];
}

export function getUserName(customStore) {
    const s = getStore(customStore);
    return ((s && s.getItem('wellness_user_name')) || '').trim();
}

export function getFontLevel(customStore) {
    const s = getStore(customStore);
    const v = parseInt(s ? s.getItem('wellness_font_scale') : '', 10);
    if (!Number.isFinite(v) || v <= 1) return 1;
    return FONT_SCALES[v] ? v : 2;
}

export function getHighContrast(customStore) {
    const s = getStore(customStore);
    return !!(s && s.getItem('wellness_high_contrast') === '1');
}

export function getHijriOffset(customStore) {
    const s = getStore(customStore);
    const v = parseInt(s ? s.getItem('wellness_hijri_offset') : '', 10);
    return Number.isFinite(v) ? Math.max(-3, Math.min(3, v)) : 0;
}

export const HIJRI_MONTHS = {
    ar: [
        'محرم',
        'صفر',
        'ربيع الأول',
        'ربيع الثاني',
        'جمادى الأولى',
        'جمادى الآخرة',
        'رجب',
        'شعبان',
        'رمضان',
        'شوال',
        'ذو القعدة',
        'ذو الحجة'
    ],
    fr: [
        'Mouharram',
        'Safar',
        'Rabia al-Awwal',
        'Rabia ath-Thani',
        'Joumada al-Oula',
        'Joumada ath-Thania',
        'Rajab',
        'Chaabane',
        'Ramadan',
        'Chawwal',
        "Dhou al-Qi'da",
        'Dhou al-Hijja'
    ],
    en: [
        'Muharram',
        'Safar',
        'Rabi al-Awwal',
        'Rabi al-Thani',
        'Jumada al-Awwal',
        'Jumada al-Thani',
        'Rajab',
        "Sha'ban",
        'Ramadan',
        'Shawwal',
        "Dhul-Qi'dah",
        'Dhul-Hijjah'
    ]
};

export function hijriText(d0, customStore, lang = 'ar') {
    try {
        const d = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + getHijriOffset(customStore), 12);
        const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
            day: 'numeric', month: 'numeric', year: 'numeric'
        }).formatToParts(d);
        const g = t => (parts.find(p => p.type === t) || {}).value || '';
        const monthNum = parseInt(g('month'), 10);
        const list = HIJRI_MONTHS[lang] || HIJRI_MONTHS.ar;
        const monthName = (monthNum >= 1 && monthNum <= 12) ? list[monthNum - 1] : g('month');
        const suffix = lang === 'ar' ? ' هـ' : ' AH';
        return `${g('day')} ${monthName} ${g('year')}${suffix}`;
    } catch {
        return '';
    }
}
