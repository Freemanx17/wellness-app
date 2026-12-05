import { DEFAULT_TIMES, SLOT_LABEL } from './constants.js';
import { getDict, getLang, SUPPORTED_LANGS, t } from './i18n.js';
import { daysBetween, daysWord, fmtKey, getDateKey, getStartDate, isValidYMD, medIcon, readArr, readJSON, safeGet, safeSet } from './storage.js';

export const WEEK_START_KEY = 'wellness_week_start';
export const VALID_WEEK_STARTS = ['6', '0', '1'];
export const DEFAULT_WEEK_START = 0;

export function normalizeWeekStart(val) {
    const s = String(val ?? '').trim();
    if (s === '6') return 6;
    if (s === '1') return 1;
    return DEFAULT_WEEK_START;
}

export function getWeekStart(customStore) {
    return normalizeWeekStart(safeGet(WEEK_START_KEY, String(DEFAULT_WEEK_START), customStore));
}

export function setWeekStart(val, customStore) {
    const norm = normalizeWeekStart(val);
    safeSet(WEEK_START_KEY, String(norm), { store: customStore });
    return norm;
}

export function orderedWeekdays(customStoreOrStart) {
    const startDow = (typeof customStoreOrStart === 'number' || typeof customStoreOrStart === 'string')
        ? normalizeWeekStart(customStoreOrStart)
        : getWeekStart(customStoreOrStart);
    return Array.from({ length: 7 }, (_, i) => (startDow + i) % 7);
}

export function getWeekDates(anchorDate = new Date(), customStoreOrStart) {
    const startDow = (typeof customStoreOrStart === 'number' || typeof customStoreOrStart === 'string')
        ? normalizeWeekStart(customStoreOrStart)
        : getWeekStart(customStoreOrStart);
    const anchor = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate());
    const offset = (anchor.getDay() - startDow + 7) % 7;
    const weekStartDate = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - offset);
    return Array.from({ length: 7 }, (_, i) => new Date(weekStartDate.getFullYear(), weekStartDate.getMonth(), weekStartDate.getDate() + i));
}

export function computeWeeklyProgress({ now = new Date(), store, startDate } = {}) {
    const sDate = startDate ?? getStartDate(store, now);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = getDateKey(today);
    const dates = getWeekDates(today, store);
    let total = 0;
    let done = 0;
    let missed = 0;
    const cols = dates.map(d => {
        const dateKey = getDateKey(d);
        const isToday = dateKey === todayKey;
        const isFuture = dateKey > todayKey;
        const isBeforeStart = dateKey < sDate;
        if (isFuture || isBeforeStart) {
            return { d, dateKey, dow: d.getDay(), st: { total: 0, done: 0 }, isToday, isFuture, isBeforeStart };
        }
        const st = dayStats(d, { store, startDate: sDate });
        total += st.total;
        done += st.done;
        if (dateKey < todayKey) missed += st.total - st.done;
        return { d, dateKey, dow: d.getDay(), st, isToday, isFuture, isBeforeStart };
    });
    return {
        cols,
        total,
        done,
        missed,
        pct: total ? Math.round((done / total) * 100) : 0,
        weekStart: getWeekStart(store)
    };
}

const SLOT_I18N_KEY = { 1: 'slotMorning', 2: 'slotNoon', 3: 'slotNight' };

export function expandSlots(m, opts) {
    const activeLang = (opts && typeof opts === 'object' && opts.lang) ? opts.lang : getLang();
    const validOrder = [1, 2, 3].includes(m.order) ? m.order : 2;
    const rawSlots = Array.isArray(m.slots) ? m.slots.filter(sl => [1, 2, 3].includes(sl)) : [];
    const slots = rawSlots.length ? rawSlots : [validOrder];
    return slots.map((sl, i) => {
        const tm = (m.times && /^\d{2}:\d{2}$/.test(m.times[sl])) ? m.times[sl] : DEFAULT_TIMES[sl];
        const slotKey = SLOT_I18N_KEY[sl];
        const localizedLabel = slotKey ? t(slotKey, {}, activeLang) : (SLOT_LABEL[sl] || m.timeStr || '');
        return {
            ...m,
            order: sl,
            time: tm,
            timeStr: localizedLabel + ' ' + tm,
            key: i === 0 ? m.id : m.id + '_' + sl
        };
    });
}

export function formatMedTimeStr(med, lang) {
    if (!med || typeof med !== 'object') return '';
    const activeLang = SUPPORTED_LANGS.includes(lang) ? lang : getLang();
    const validOrder = [1, 2, 3].includes(med.order) ? med.order : null;
    const rawSlots = Array.isArray(med.slots) ? med.slots.filter(sl => [1, 2, 3].includes(sl)) : [];
    const slots = rawSlots.length ? rawSlots : (validOrder ? [validOrder] : []);
    if (slots.length) {
        return slots.map(sl => t(SLOT_I18N_KEY[sl], {}, activeLang)).join(' + ');
    }
    return typeof med.timeStr === 'string' ? med.timeStr : '';
}

export function getMedSub(med, lang) {
    const activeLang = SUPPORTED_LANGS.includes(lang) ? lang : getLang();
    const rawSub = typeof med?.sub === 'string' ? med.sub.trim() : '';
    if (!rawSub || SUPPORTED_LANGS.some(l => t('customMedSub', {}, l) === rawSub)) {
        return t('customMedSub', {}, activeLang);
    }
    return rawSub;
}

export function getMedWarning(med, lang) {
    if (!med || typeof med !== 'object') return '';
    const activeLang = SUPPORTED_LANGS.includes(lang) ? lang : getLang();
    if (med.confirm === true) {
        return t('sensitiveWarning', {}, activeLang);
    }
    if (med.confirm === false) {
        return '';
    }
    const rawWarn = typeof med.warning === 'string' ? med.warning.trim() : '';
    if (!rawWarn) return '';
    if (SUPPORTED_LANGS.some(l => t('sensitiveWarning', {}, l) === rawWarn)) {
        return t('sensitiveWarning', {}, activeLang);
    }
    return rawWarn;
}

export function describeMedSchedule(med, lang, opts = {}) {
    if (!med || typeof med !== 'object') return '';
    const activeLang = SUPPORTED_LANGS.includes(lang) ? lang : getLang();
    const dict = getDict(activeLang);
    const sep = t('schedListSep', {}, activeLang);

    const sc = med.schedule && typeof med.schedule === 'object' ? med.schedule : null;
    const daysArr = Array.isArray(med.days) ? med.days : [];
    let schedType = sc ? sc.type : null;
    if (!schedType && daysArr.length > 0) {
        schedType = daysArr.length < 7 ? 'weekdays' : 'daily';
    }

    let whenText = '';
    if (schedType === 'daily') {
        whenText = t('schedDaily', {}, activeLang);
    } else if (schedType === 'weekdays') {
        if (daysArr.length) {
            const order = orderedWeekdays(opts.store ?? opts.weekStart);
            const dayLabels = order
                .filter(d => daysArr.includes(d))
                .map(d => dict.dayNames[d])
                .filter(Boolean)
                .join(sep);
            if (dayLabels) whenText = t('schedWeekdays', { days: dayLabels }, activeLang);
        }
    } else if (schedType === 'monthly') {
        const dom = Math.round(Number(sc?.dayOfMonth));
        if (Number.isFinite(dom) && dom >= 1) {
            whenText = t('schedMonthly', { n: dom }, activeLang)
                + (dom > 28 ? t('schedMonthlyShortNote', {}, activeLang) : '');
        }
    } else if (schedType === 'interval') {
        const ev = Math.round(Number(sc?.every));
        if (Number.isFinite(ev) && ev >= 1) {
            if (ev === 2) whenText = t('schedIntervalTwo', {}, activeLang);
            else if (ev <= 10) whenText = t('schedInterval', { n: ev }, activeLang);
            else whenText = t('schedIntervalMany', { n: ev }, activeLang);
        }
    }

    const rawDur = Number(med.durationDays);
    const durDays = Number.isFinite(rawDur) && rawDur >= 1 ? Math.round(rawDur) : null;
    const hasStart = typeof med.startDate === 'string' && isValidYMD(med.startDate);

    let durText = '';
    if (durDays && hasStart) {
        const [sy, sm, sd] = med.startDate.split('-').map(Number);
        const endKey = getDateKey(new Date(sy, sm - 1, sd + durDays - 1));
        durText = t('schedDurWithRange', {
            duration: daysWord(durDays, activeLang),
            start: fmtKey(med.startDate),
            end: fmtKey(endKey)
        }, activeLang);
    } else if (durDays) {
        durText = t('schedDurOnly', { duration: daysWord(durDays, activeLang) }, activeLang);
    } else if (hasStart) {
        durText = t('schedOngoingFrom', { start: fmtKey(med.startDate) }, activeLang);
    }

    if (!whenText && !durText) {
        return typeof med.desc === 'string' ? med.desc : '';
    }
    if (whenText && durText) {
        return `${whenText}${sep}${durText}`;
    }
    return whenText || durText;
}

export function medOccursOn(m, date) {
    if (!m || typeof m !== 'object') return false;
    if (m.startDate && getDateKey(date) < m.startDate) return false;
    if (m.durationDays && m.startDate && daysBetween(m.startDate, date) >= m.durationDays) return false;
    const sc = m.schedule;
    if (!sc || sc.type === 'daily' || sc.type === 'weekdays') return !Array.isArray(m.days) || m.days.includes(date.getDay());
    if (sc.type === 'monthly') {
        const dom = Number(sc.dayOfMonth);
        if (!Number.isFinite(dom) || dom < 1) return false;
        const dim = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
        return date.getDate() === Math.min(Math.round(dom), dim);
    }
    if (sc.type === 'interval') {
        const ev = Number(sc.every);
        return !!m.startDate && Number.isFinite(ev) && ev >= 1 && daysBetween(m.startDate, date) % Math.round(ev) === 0;
    }
    return false;
}

export function getMedsForDate(date, { store, startDate } = {}) {
    const dateKey = getDateKey(date);
    const sDate = startDate ?? getStartDate(store, date);
    if (dateKey < sDate) return [];

    const list = readArr('customMeds', store)
        .filter(m => medOccursOn(m, date))
        .flatMap(m => expandSlots(m));

    return list.sort((a, b) => a.order - b.order);
}

export function getMedsForWeekday(dow, { store, now = new Date() } = {}) {
    return readArr('customMeds', store).filter(m => {
        if (!m || typeof m !== 'object') return false;
        const t = m.schedule ? m.schedule.type : 'weekdays';
        if (t !== 'daily' && t !== 'weekdays') return false;
        if (Array.isArray(m.days) && !m.days.includes(dow)) return false;
        if (m.durationDays && m.startDate && daysBetween(m.startDate, now) >= m.durationDays) return false;
        return true;
    }).flatMap(m => expandSlots(m)).sort((a, b) => a.order - b.order);
}

export function dayStats(date, opts = {}) {
    const meds = getMedsForDate(date, opts);
    const state = readJSON(`meds_${getDateKey(date)}`, {}, opts.store);
    return {
        total: meds.length,
        done: meds.filter(m => state[m.key || m.id]).length
    };
}

export function dayRingModel(day = {}) {
    let total = 0;
    let done = 0;
    let isToday = false;
    let isPast = false;
    let isFuture = false;
    let isMonthly = false;

    if (day instanceof Date || (day && day.date instanceof Date && typeof day.total !== 'number')) {
        const d = day instanceof Date ? day : day.date;
        const dateKey = getDateKey(d);
        const todayKey = (day && day.todayKey) || getDateKey((day && day.today) || new Date());
        const opts = day instanceof Date ? {} : { store: day.store, startDate: day.startDate };
        const meds = getMedsForDate(d, opts);
        const state = readJSON(`meds_${dateKey}`, {}, opts.store);
        total = meds.length;
        done = meds.filter(m => state[m.key || m.id]).length;
        isMonthly = meds.some(m => m.schedule && m.schedule.type === 'monthly');
        isToday = dateKey === todayKey;
        isPast = dateKey < todayKey;
        isFuture = dateKey > todayKey;
    } else if (day && typeof day === 'object') {
        total = Math.max(0, Number(day.total) || 0);
        done = Math.max(0, Math.min(total, Number(day.done) || 0));
        const hasKeys = Boolean(day.dateKey && day.todayKey);
        isToday = Boolean(day.isToday ?? (hasKeys && day.dateKey === day.todayKey));
        isPast = Boolean(day.isPast ?? (!isToday && hasKeys && day.dateKey < day.todayKey));
        isFuture = Boolean(day.isFuture ?? (!isToday && !isPast && (hasKeys ? day.dateKey > day.todayKey : total > 0)));
        isMonthly = Boolean(day.isMonthly);
    }

    const ratio = total > 0 ? Math.max(0, Math.min(1, done / total)) : 0;
    const pct = Math.round(ratio * 100);
    const deg = Math.round(ratio * 360);

    let status = 'empty';
    if (total === 0) status = 'empty';
    else if (done >= total) status = 'complete';
    else if (isPast) status = 'missed';
    else if (done > 0) status = 'partial';
    else status = 'scheduled';

    return {
        status,
        ratio,
        pct,
        deg,
        done,
        total,
        isToday,
        isPast,
        isFuture,
        isMonthly
    };
}

export function computeStreak({ now = new Date(), store, startDate } = {}) {
    const sDate = startDate ?? getStartDate(store, now);
    let streak = 0;
    for (let i = 0; i <= 400; i++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        if (getDateKey(d) < sDate) break;
        const st = dayStats(d, { store, startDate: sDate });
        if (st.total === 0) continue;
        if (st.done === st.total) streak++;
        else if (i === 0) continue;
        else break;
    }
    return streak;
}

export function nextOccurrence(medId, { now = new Date(), store, startDate } = {}) {
    const sDate = startDate ?? getStartDate(store, now);
    const state = readJSON(`meds_${getDateKey(now)}`, {}, store);
    const todaySlots = getMedsForDate(now, { store, startDate: sDate }).filter(m => m.id === medId);
    const allTakenToday = todaySlots.length > 0 && todaySlots.every(m => !!state[m.key || m.id]);
    const startI = allTakenToday ? 1 : 0;

    for (let i = startI; i <= 400; i++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
        if (getMedsForDate(d, { store, startDate: sDate }).some(m => m.id === medId)) {
            return { i, d };
        }
    }
    return null;
}

export function computeStats(days, { now = new Date(), store, startDate } = {}) {
    const sDate = startDate ?? getStartDate(store, now);
    const per = [];
    const wd = Array.from({ length: 7 }, () => ({ t: 0, d: 0 }));
    const meds = {};
    let T = 0;
    let D = 0;

    for (let i = days; i >= 1; i--) {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = getDateKey(day);
        if (key < sDate) continue;
        const state = readJSON('meds_' + key, {}, store);
        let t = 0;
        let dn = 0;
        getMedsForDate(day, { store, startDate: sDate }).forEach(m => {
            const ok = !!state[m.key || m.id];
            t++;
            if (ok) dn++;
            const e = meds[m.id] || (meds[m.id] = { name: m.name, icon: medIcon(m), t: 0, d: 0 });
            e.t++;
            if (ok) e.d++;
        });
        T += t;
        D += dn;
        wd[day.getDay()].t += t;
        wd[day.getDay()].d += dn;
        per.push({ day, t, d: dn });
    }

    let best = 0;
    let run = 0;
    per.forEach(x => {
        if (x.t > 0 && x.d === x.t) {
            run++;
            best = Math.max(best, run);
        } else if (x.t > 0) {
            run = 0;
        }
    });

    const wdOrdered = orderedWeekdays(store).map(dow => ({ dow, ...wd[dow] }));
    return { T, D, per, wd, wdOrdered, meds: Object.values(meds), best };
}

export function getAppointments(customStore) {
    const list = readJSON('wellness_appointments', [], customStore);
    return Array.isArray(list) ? list.filter(a => a && typeof a.date === 'string') : [];
}

export function apptDateTime(a) {
    const [y, m, d] = a.date.split('-').map(Number);
    const [hh, mm] = String(a.time || '00:00').split(':').map(Number);
    return new Date(y, m - 1, d, hh || 0, mm || 0);
}
