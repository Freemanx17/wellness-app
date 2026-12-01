import { CELEBRATION_MSGS, DEFAULT_TIMES, MED_TYPES } from '../lib/constants.js';
import {
    dismissDailyMessageToday,
    getDailyMsgState,
    getDailyMsgThemes,
    loadDailyMessages,
    pickDailyMessage,
    recordDailyMessageShown
} from '../lib/dailyMessage.js';
import { applyDoseTaken, canMarkDoseTaken, getDoseMeta, getDoseScheduledHHMM, getInventoryStatus, isDoseTimeInFuture } from '../lib/dose.js';
import { decideDoseFeedback, isCalmModeActive, isReducedMotionActive, playCheckChime } from '../lib/feedback.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS, metricIconSvg, moodFaceSvg } from '../lib/icons.js';
import { getCachedPrimaryThumb } from '../lib/media.js';
import {
    addMoodEntry,
    addWater,
    dismissMoodPromptToday,
    getHealthMetrics,
    getWaterConfig,
    getWaterForDate,
    hasMoodForDate,
    isModuleEnabled,
    isMoodPromptDismissed,
    METRIC_UNITS,
    MOOD_STATES,
    saveWaterConfig
} from '../lib/modules.js';
import { getNotifyHealthStatus } from '../lib/notifications.js';
import { apptDateTime, computeStreak, computeWeeklyProgress, dayStats, getAppointments, getMedsForDate, getWeekDates, nextOccurrence } from '../lib/schedule.js';
import {
    dayLabel,
    daysBetween,
    daysWord,
    esc,
    fmtKey,
    getDateKey,
    getStartDate,
    getUserName,
    hijriText,
    isFutureDate,
    medIcon,
    readArr,
    readJSON,
    relDays,
    resolveMedIdFromKey,
    safeGet,
    safeSet
} from '../lib/storage.js';
import { applyHighlightEffect, formatInvChips, showToast, uiShell, uiState } from './shared.js';

const CELEBRATION_EXTRA = {
    fr: [
        'Bravo ! Toutes vos doses du jour sont prises 🎉',
        'Votre régularité aujourd’hui protège votre santé demain 💙',
        'Journée complète, prenez soin de vous 🌿',
        'Chaque petit geste compte pour votre bien-être ✨'
    ],
    en: [
        'Well done! All doses for today are complete 🎉',
        'Today’s consistency builds tomorrow’s health 💙',
        'Day complete — wishing you good health 🌿',
        'Small daily steps make a big difference ✨'
    ]
};

export function changeDay(amount) {
    uiState.currentDate.setDate(uiState.currentDate.getDate() + amount);
    renderDailyView();
}

export function goToToday() {
    uiState.currentDate = new Date();
    renderDailyView();
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

export function dismissDailyTip() {
    uiState.tipDismissed = true;
    const banner = document.getElementById('insight-banner');
    if (banner) banner.classList.add('hidden');
}

function greetingForNow(name) {
    const h = new Date().getHours();
    const lang = getLang();
    if (lang === 'fr') {
        const base = h >= 5 && h < 12 ? 'Bonjour' : h >= 12 && h < 18 ? 'Bon après-midi' : 'Bonsoir';
        const ico = h >= 5 && h < 12 ? '☀️' : h >= 12 && h < 18 ? '🌤️' : '🌙';
        return `${base}${name ? ' ' + name : ''} ${ico}`;
    }
    if (lang === 'en') {
        const base = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 18 ? 'Good afternoon' : 'Good evening';
        const ico = h >= 5 && h < 12 ? '☀️' : h >= 12 && h < 18 ? '🌤️' : '🌙';
        return `${base}${name ? ', ' + name : ''} ${ico}`;
    }
    const base = h >= 5 && h < 12 ? 'صباح الخير ☀️' : h >= 12 && h < 17 ? 'طاب نهارك 🌤️' : h >= 17 && h < 21 ? 'مساء الخير 🌇' : 'ليلة هادئة 🌙';
    return base.replace(/ (\S+)$/, name ? ' يا ' + name + ' $1' : ' $1');
}

export function updateMissedBadge() {
    const badge = document.getElementById('missed-badge');
    if (!badge) return;
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const startDate = getStartDate();
    const lang = getLang();
    const dict = getDict(lang);
    const lines = [];
    let firstMissed = null;

    for (let i = 14; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(now.getDate() - i);
        const key = getDateKey(d);
        if (key < startDate) continue;

        const state = readJSON(`meds_${key}`, {});
        const names = [];
        getMedsForDate(d, { startDate }).forEach(m => {
            const mk = m.key || m.id;
            if (state[mk]) return;
            const meta = getDoseMeta(key, mk);
            if (meta && meta.status === 'skipped') return;
            if (i === 0) {
                const schedMins = parseTimeToMins(getDoseScheduledHHMM(m) || m.time || m.timeStr, m.order);
                if (nowMins < schedMins + 120) return;
            }
            names.push(m.name);
        });
        if (names.length === 0) continue;

        if (!firstMissed) firstMissed = new Date(d);
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const label = i === 0 ? t('todayLabel', {}, lang) : i === 1 ? t('yesterdayLabel', {}, lang) : `${dict.dayNames[d.getDay()]} ${dd}/${mm}`;
        lines.push(`${label}: ${names.join(lang === 'ar' ? '، ' : ', ')}`);
    }

    if (!firstMissed) {
        badge.classList.add('hidden');
        uiState.missedTargetDate = null;
        return;
    }
    uiState.missedTargetDate = firstMissed;
    document.getElementById('missed-badge-text').innerText = lines.join('\n');
    badge.classList.remove('hidden');
}

export function goToMissedDay() {
    if (!uiState.missedTargetDate) return;
    uiState.currentDate = new Date(uiState.missedTargetDate);
    renderDailyView();
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }
}

export function launchConfetti(host, opts = {}) {
    if (!host) return false;
    const isDoseMode = opts.mode === 'dose';
    if (!isDoseMode && opts.vibrate !== false) {
        try { navigator.vibrate && navigator.vibrate([40, 60, 40]); } catch {}
    }
    if (isReducedMotionActive() || isCalmModeActive()) return false;
    const count = Number.isFinite(opts.count) ? opts.count : (isDoseMode ? 14 : 26);
    const durationMs = Number.isFinite(opts.durationMs) ? opts.durationMs : (isDoseMode ? 600 : 1800);
    const maxDelayMs = Number.isFinite(opts.maxDelayMs) ? opts.maxDelayMs : (isDoseMode ? 80 : 400);
    const cleanupMs = Number.isFinite(opts.cleanupMs) ? opts.cleanupMs : (isDoseMode ? 700 : 2400);
    const colors = Array.isArray(opts.colors) && opts.colors.length
        ? opts.colors
        : (isDoseMode
            ? ['#4f46e5', '#10b981', '#f59e0b', '#ec4899', '#3b82f6']
            : ['#fde047', '#f472b6', '#60a5fa', '#ffffff', '#a7f3d0']);
    for (let i = 0; i < count; i++) {
        const el = document.createElement('span');
        el.className = 'confetti-piece';
        el.style.left = (Math.random() * 100) + '%';
        el.style.background = colors[i % colors.length];
        el.style.animationDuration = `${durationMs}ms`;
        el.style.animationDelay = `${Math.round(Math.random() * maxDelayMs)}ms`;
        host.appendChild(el);
    }
    setTimeout(() => {
        try { host.querySelectorAll?.('.confetti-piece')?.forEach?.(n => n.remove()); } catch {}
    }, cleanupMs);
    return true;
}

function renderCelebration(isToday, total, done, streak, justCompleted) {
    const box = document.getElementById('celebration-card');
    if (!box) return;
    if (!isModuleEnabled('streak') || !isToday || total === 0 || done < total) {
        box.innerHTML = '';
        return;
    }
    const lang = getLang();
    const msgs = CELEBRATION_EXTRA[lang] || CELEBRATION_MSGS;
    const idx = Math.max(0, daysBetween(getStartDate(), new Date())) % msgs.length;
    const streakLine = streak >= 2
        ? `<p class="text-xs opacity-95">${esc(t('streakBannerLine', { days: daysWord(streak, lang) }, lang))}</p>`
        : '';
    box.innerHTML = `
        <div id="celebration-inner" class="relative overflow-hidden bg-emerald-700 dark:bg-emerald-800 rounded-3xl p-4 text-white shadow-md space-y-1 ${justCompleted ? 'pop-in' : ''}">
            <div class="calli text-xl leading-relaxed">${esc(msgs[idx])}</div>
            ${streakLine}
        </div>`;
    if (justCompleted) launchConfetti(document.getElementById('celebration-inner'));
}

function renderWeeklySummary() {
    const box = document.getElementById('weekly-summary');
    if (!box) return;
    if (!isModuleEnabled('weeklySummary')) {
        box.innerHTML = '';
        return;
    }
    const now = new Date();
    const startDate = getStartDate();
    const lang = getLang();
    const dict = getDict(lang);
    const { cols, total, done, missed, pct } = computeWeeklyProgress({ now, startDate });
    if (total === 0) { box.innerHTML = ''; return; }
    const mood = pct >= 90 ? t('moodGreat', {}, lang) : pct >= 70 ? t('moodGood', {}, lang) : t('moodKeepGoing', {}, lang);
    const missedPart = missed ? t('missedCountPart', { n: missed }, lang) : '';
    box.innerHTML = `<div class="bg-slate-50/80 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/70 space-y-3">
        <div class="flex justify-between items-center gap-2"><h3 class="font-extrabold t-body text-slate-800 dark:text-slate-100">${esc(t('weeklySummaryTitle', {}, lang))} <button type="button" data-action="open-settings" data-section="stats" class="t-caption text-[var(--color-primary)] dark:text-indigo-300 font-bold ms-2 min-h-[36px] px-1 underline">${esc(t('detailsLink', {}, lang))}</button></h3><span class="calli text-2xl text-[var(--color-primary)] dark:text-indigo-300">${pct}%</span></div>
        <div class="flex items-end justify-between gap-1.5 h-16">${cols.map(c => {
            const p = c.st.total ? c.st.done / c.st.total : 0;
            const color = (c.isFuture || !c.st.total) ? 'bg-slate-200 dark:bg-slate-700' : p === 1 ? 'bg-emerald-600' : c.isToday ? 'bg-amber-500' : 'bg-rose-500';
            return `<div class="flex-1 flex flex-col items-center gap-1"><div class="w-full rounded-md ${color}" style="height:${6 + Math.round(34 * p)}px"></div><span class="t-caption text-slate-500 dark:text-slate-300">${esc(dict.daysShort[c.dow])}</span></div>`;
        }).join('')}</div>
        <p class="t-caption text-slate-600 dark:text-slate-300 leading-relaxed">${esc(t('weeklySummaryLine', { done, total, missed: missedPart, mood }, lang))}</p></div>`;
}

export function renderUpcoming() {
    const box = document.getElementById('upcoming-card');
    if (!box) return;
    if (!isModuleEnabled('upcoming')) {
        box.innerHTML = '';
        return;
    }
    const now = new Date();
    const startDate = getStartDate();
    const lang = getLang();
    const dict = getDict(lang);
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tMeds = getMedsForDate(tomorrow, { startDate });
    const sep = lang === 'ar' ? '، ' : ', ';
    const tomorrowText = tMeds.length ? tMeds.map(m => medIcon(m) + ' ' + esc(m.name)).join(sep) : esc(t('noMedsScheduled', {}, lang));

    const rows = [];

    const nextAppt = getAppointments()
        .map(a => ({ a, dt: apptDateTime(a) }))
        .filter(x => x.dt > now && daysBetween(getDateKey(now), x.dt) >= 2)
        .sort((x, y) => x.dt - y.dt)[0];
    if (nextAppt) {
        const di = daysBetween(getDateKey(now), nextAppt.dt);
        rows.push({
            icon: '🩺',
            label: nextAppt.a.note || t('defaultApptName', {}, lang),
            right: `${relDays(di, lang)} · ${dayLabel(nextAppt.dt, dict.dayNames)} ${nextAppt.a.time}`
        });
    }

    readArr('customMeds')
        .filter(m => m.schedule && m.schedule.type !== 'daily' && !(m.schedule.type === 'weekdays' && m.days && m.days.length === 7))
        .slice(0, 4)
        .forEach(m => {
            const n = nextOccurrence(m.id, { now, startDate });
            if (n) rows.push({ icon: medIcon(m), label: m.name, right: `${relDays(n.i, lang)} · ${dayLabel(n.d, dict.dayNames)}` });
        });

    readArr('customMeds').forEach(m => {
        if (!m.durationDays || !m.startDate) return;
        const idx = daysBetween(m.startDate, now);
        if (idx < 0 || idx >= m.durationDays) return;
        const left = m.durationDays - idx - 1;
        rows.push({
            icon: medIcon(m),
            label: m.name,
            right: left === 0 ? t('lastDayToday', {}, lang) : t('remainingDays', { days: daysWord(left, lang) }, lang)
        });
    });

    box.innerHTML = `
        <div class="bg-slate-50/80 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/70 space-y-2.5">
            <h3 class="font-extrabold t-body text-slate-800 dark:text-slate-100">${esc(t('upcomingTitle', {}, lang))}</h3>
            <div class="bg-indigo-50 dark:bg-indigo-950/40 rounded-xl p-2.5 t-caption leading-relaxed">
                <span class="font-black text-[var(--color-primary)] dark:text-indigo-300">${esc(t('tomorrowPrefix', { day: dict.dayNames[tomorrow.getDay()] }, lang))}</span>
                <span class="text-slate-700 dark:text-slate-200"> ${tomorrowText}</span>
            </div>
            ${rows.map(r => `
                <div class="flex justify-between items-center gap-3 t-caption">
                    <span class="font-bold text-slate-700 dark:text-slate-200 min-w-0 truncate">${r.icon} <bdi>${esc(r.label)}</bdi></span>
                    <span class="text-[var(--color-primary)] dark:text-indigo-300 font-medium text-end shrink-0 tabular-nums">${esc(r.right)}</span>
                </div>`).join('')}
        </div>`;
}

export function updateApptAlert() {
    const box = document.getElementById('appt-alert');
    if (!box) return;
    const now = new Date();
    const lang = getLang();
    const dict = getDict(lang);
    const todayKey = getDateKey(now);
    const tomorrowKey = getDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));

    const items = [];
    getAppointments().forEach(a => {
        const dt = apptDateTime(a);
        if (a.date === todayKey && dt > now) items.push({ a, dt, stage: 'today' });
        else if (a.date === tomorrowKey) items.push({ a, dt, stage: 'tomorrow' });
    });
    items.sort((x, y) => x.dt - y.dt);

    if (items.length === 0) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    box.innerHTML = items.map(({ a, dt, stage }) => `
        <button type="button" data-action="switch-view" data-view="appointments" class="w-full text-start bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400 dark:border-amber-700/60 rounded-2xl p-3 space-y-1 shadow-sm touch-target">
            <div class="flex items-center gap-2 text-xs font-black text-amber-800 dark:text-amber-300"><span aria-hidden="true">🩺</span><span>${esc(t(stage === 'today' ? 'apptTodayTitle' : 'apptTomorrowTitle', {}, lang))}</span></div>
            <div class="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">${esc(a.note || t('defaultApptName', {}, lang))} — ${stage === 'today' ? esc(t('atTime', {}, lang) + ' ' + a.time) : esc(dayLabel(dt, dict.dayNames) + ' ' + t('atTime', {}, lang) + ' ' + a.time)}</div>
        </button>`).join('');
    box.classList.remove('hidden');
}

export function updateBackupReminder() {
    const box = document.getElementById('backup-reminder');
    if (!box) return;
    const now = new Date();
    const lang = getLang();
    if (safeGet('wellness_backup_snooze') === getDateKey(now)) {
        box.classList.add('hidden');
        return;
    }
    const last = parseInt(safeGet('wellness_last_backup', ''), 10);
    let days;
    let text;
    if (Number.isFinite(last)) {
        days = Math.floor((now.getTime() - last) / 86400000);
        text = t('backupReminderSince', { days: daysWord(days, lang) }, lang);
    } else {
        days = daysBetween(getStartDate(), now);
        text = t('backupReminderNever', {}, lang);
    }
    if (days < 7) {
        box.classList.add('hidden');
        return;
    }
    box.innerHTML = `
        <div class="bg-sky-50 dark:bg-sky-950/30 border border-sky-300 dark:border-sky-800/60 rounded-2xl p-3 space-y-2">
            <div class="flex items-center gap-2 text-xs font-black text-sky-800 dark:text-sky-300"><span aria-hidden="true">💾</span><span>${esc(t('backupReminderTitle', {}, lang))}</span></div>
            <p class="text-xs text-sky-900 dark:text-sky-200 leading-relaxed">${esc(text)} ${esc(t('backupReminderLocalNote', {}, lang))}</p>
            <div class="flex gap-2">
                <button type="button" data-action="open-settings" data-section="backup" class="flex-1 btn-primary">${esc(t('backupNow', {}, lang))}</button>
                <button type="button" data-action="snooze-backup" class="btn-secondary">${esc(t('later', {}, lang))}</button>
            </div>
        </div>`;
    box.classList.remove('hidden');
}

export function snoozeBackup() {
    safeSet('wellness_backup_snooze', getDateKey(new Date()));
    updateBackupReminder();
}

export async function checkNotifyHealth() {
    const box = document.getElementById('health-alert');
    if (!box) return;
    const lang = getLang();
    const status = await getNotifyHealthStatus();
    if (!status) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    box.innerHTML = `<div class="bg-rose-50 dark:bg-rose-950/30 border-2 border-rose-300 dark:border-rose-800/60 rounded-2xl p-3 space-y-2">
        <div class="flex items-center gap-2 text-xs font-black text-rose-800 dark:text-rose-300"><span aria-hidden="true">🚨</span><span>${esc(t('healthAlertTitle', {}, lang))}</span></div>
        <p class="text-xs text-rose-900 dark:text-rose-200 leading-relaxed">${esc(status.msg)}</p>
        <div class="flex gap-2"><button type="button" data-action="${esc(status.action)}" class="flex-1 btn-danger btn-danger-solid">${esc(status.label)}</button><button type="button" data-action="snooze-health" class="btn-secondary">${esc(t('snooze6h', {}, lang))}</button></div></div>`;
    box.classList.remove('hidden');
}

export function snoozeHealth() {
    safeSet('wellness_health_snooze', String(Date.now() + 6 * 3600000));
    checkNotifyHealth();
}

export function updateInventoryAlert() {
    const box = document.getElementById('inventory-alert');
    if (!box) return;
    const lang = getLang();
    const now = new Date();
    const alerts = [];
    readArr('customMeds').forEach(m => {
        const inv = getInventoryStatus(m, now);
        if (!inv.hasAlert) return;
        const parts = [];
        if (inv.isOut) parts.push(t('stockOutBadge', {}, lang));
        else if (inv.isLow) parts.push(t('stockLowBadge', { n: inv.stock }, lang));
        if (inv.isExpired) parts.push(t('expiredBadge', {}, lang));
        else if (inv.isExpiringSoon) parts.push(t('expiringSoonBadge', { days: daysWord(inv.daysToExpiry, lang) }, lang));
        alerts.push(`${m.name}: ${parts.join(' • ')}`);
    });
    if (!alerts.length) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    box.innerHTML = `
        <button type="button" data-action="switch-view" data-view="meds" class="w-full text-start bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 rounded-2xl p-3 space-y-1 touch-target">
            <div class="flex items-center gap-2 text-xs font-black text-amber-800 dark:text-amber-300"><span aria-hidden="true">📦</span><span>${esc(t('inventoryAlertTitle', {}, lang))}</span></div>
            <div class="text-xs text-amber-900 dark:text-amber-200 leading-relaxed whitespace-pre-line">${esc(alerts.slice(0, 4).join('\n'))}</div>
            <div class="text-xs font-semibold text-amber-700 dark:text-amber-300">${esc(t('inventoryAlertHint', {}, lang))}</div>
        </button>`;
    box.classList.remove('hidden');
}

export function renderWaterCard() {
    const box = document.getElementById('water-card');
    if (!box) return;
    if (!isModuleEnabled('water')) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    const lang = getLang();
    const cfg = getWaterConfig();
    const dateKey = getDateKey(uiState.currentDate);
    const ml = getWaterForDate(dateKey);
    const pct = Math.min(100, Math.round((ml / cfg.goalMl) * 100));
    const reached = ml >= cfg.goalMl;

    box.classList.remove('hidden');
    box.innerHTML = `
        <div class="bg-slate-50/80 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/70 space-y-3">
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 t-body font-extrabold text-slate-800 dark:text-slate-100">
                    <span class="text-sky-600 dark:text-sky-400" aria-hidden="true">${ICONS.droplet}</span>
                    <span>${esc(t('waterCardTitle', {}, lang))}</span>
                </div>
                <div class="flex items-center gap-2">
                    <span class="t-caption font-black text-sky-700 dark:text-sky-300 tabular-nums">${ml} / ${cfg.goalMl} ml (${pct}%)</span>
                    <button type="button" data-action="toggle-water-cfg" class="btn-secondary !min-h-[40px] !py-1.5 !px-3 t-caption">${esc(t('waterSettingsBtn', {}, lang))}</button>
                </div>
            </div>
            <div class="w-full bg-slate-200 dark:bg-white/10 h-3 rounded-full overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
                <div class="h-3 rounded-full transition-all duration-300 ${reached ? 'bg-emerald-600' : 'bg-sky-600'}" style="width:${pct}%"></div>
            </div>
            ${reached ? `<p class="text-xs font-bold text-emerald-700 dark:text-emerald-300">${esc(t('waterGoalReached', {}, lang))}</p>` : ''}
            <div class="flex gap-2">
                <button type="button" data-action="add-water" data-delta="${cfg.cupMl}" class="flex-1 btn-primary">${esc(t('waterAddCup', { ml: cfg.cupMl }, lang))}</button>
                <button type="button" data-action="add-water" data-delta="500" class="flex-1 btn-secondary">${esc(t('waterAddHalf', {}, lang))}</button>
                <button type="button" data-action="add-water" data-delta="-${cfg.cupMl}" ${ml <= 0 ? 'disabled' : ''} class="btn-secondary ${ml <= 0 ? 'opacity-40 cursor-not-allowed' : ''}">${esc(t('waterUndoCup', { ml: cfg.cupMl }, lang))}</button>
            </div>
            ${uiState.waterConfigOpen ? `
                <div class="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                    <div class="flex gap-2">
                        <div class="flex-1">
                            <label for="water-goal-input" class="text-xs font-bold text-slate-600 dark:text-slate-300 block mb-1">${esc(t('waterGoalLabel', {}, lang))}</label>
                            <input type="number" id="water-goal-input" min="500" max="6000" step="100" value="${cfg.goalMl}" class="w-full min-h-[48px] p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800">
                        </div>
                        <div class="flex-1">
                            <label for="water-cup-input" class="text-xs font-bold text-slate-600 dark:text-slate-300 block mb-1">${esc(t('waterCupSizeLabel', {}, lang))}</label>
                            <input type="number" id="water-cup-input" min="50" max="1000" step="50" value="${cfg.cupMl}" class="w-full min-h-[48px] p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800">
                        </div>
                    </div>
                    <label class="flex items-center gap-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 min-h-[48px]">
                        <input type="checkbox" id="water-remind-input" ${cfg.remind ? 'checked' : ''} class="w-5 h-5 accent-[var(--color-primary)]">
                        <span>${esc(t('waterRemindToggle', {}, lang))}</span>
                    </label>
                    <div class="flex gap-2">
                        <div class="w-28">
                            <label for="water-every-input" class="text-xs font-bold text-slate-600 dark:text-slate-300 block mb-1">${esc(t('waterEveryHours', {}, lang))}</label>
                            <input type="number" id="water-every-input" min="1" max="6" value="${cfg.everyHours}" class="w-full min-h-[48px] p-2.5 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800">
                        </div>
                        <div class="flex-1">
                            <span class="text-xs font-bold text-slate-600 dark:text-slate-300 block mb-1">${esc(t('waterStartEnd', {}, lang))}</span>
                            <div class="flex gap-1.5">
                                <input type="time" id="water-start-input" value="${esc(cfg.startTime)}" class="flex-1 min-h-[48px] p-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800">
                                <input type="time" id="water-end-input" value="${esc(cfg.endTime)}" class="flex-1 min-h-[48px] p-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800">
                            </div>
                        </div>
                    </div>
                    <button type="button" data-action="save-water-cfg" class="w-full btn-primary">${esc(t('waterSaveCfg', {}, lang))}</button>
                </div>
            ` : ''}
        </div>
    `;
}

export function adjustWater(delta) {
    addWater(getDateKey(uiState.currentDate), delta);
    renderWaterCard();
}

export function toggleWaterConfig() {
    uiState.waterConfigOpen = !uiState.waterConfigOpen;
    renderWaterCard();
}

export function saveWaterSettings() {
    const goalMl = document.getElementById('water-goal-input')?.value;
    const cupMl = document.getElementById('water-cup-input')?.value;
    const remind = !!document.getElementById('water-remind-input')?.checked;
    const everyHours = document.getElementById('water-every-input')?.value;
    const startTime = document.getElementById('water-start-input')?.value;
    const endTime = document.getElementById('water-end-input')?.value;
    saveWaterConfig({ goalMl, cupMl, remind, everyHours, startTime, endTime });
    uiState.waterConfigOpen = false;
    renderWaterCard();
    showToast(t('waterSavedToast'), '💧');
}

function renderMetricsCard() {
    const box = document.getElementById('metrics-card');
    if (!box) return;
    if (!isModuleEnabled('metrics')) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    const lang = getLang();
    const dict = getDict(lang);
    const list = getHealthMetrics().slice(0, 2);
    box.classList.remove('hidden');
    box.innerHTML = `
        <div class="bg-slate-50/80 dark:bg-slate-800/50 p-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/70 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 t-body font-extrabold text-slate-800 dark:text-slate-100">
                    <span class="text-[var(--color-primary)] dark:text-indigo-300" aria-hidden="true">${ICONS.heartPulse}</span>
                    <span>${esc(t('metricsCardTitle', {}, lang))}</span>
                </div>
                <button type="button" data-action="switch-view" data-view="metrics" class="t-caption font-bold text-[var(--color-primary)] dark:text-indigo-300 underline min-h-[36px] px-1">${esc(t('openMetricsBtn', {}, lang))}</button>
            </div>
            ${list.length ? list.map(m => `
                <div class="flex justify-between items-center gap-2 t-caption bg-white dark:bg-slate-900/70 rounded-xl px-2.5 py-2 border border-slate-200/70 dark:border-slate-700/50">
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="metric-icon-badge metric-tone-${esc(m.type)} !w-8 !h-8" aria-hidden="true">${metricIconSvg(m.type, 'w-5 h-5')}</span>
                        <span class="font-bold text-slate-700 dark:text-slate-200 truncate">${esc((dict.metricTypes && dict.metricTypes[m.type]) || m.type)}</span>
                    </div>
                    <span class="font-black text-[var(--color-primary)] dark:text-indigo-300 shrink-0 tabular-nums"><bdi>${esc(m.value)} ${esc(m.unit || METRIC_UNITS[m.type] || '')}</bdi> · ${esc(fmtKey(m.date))}</span>
                </div>
            `).join('') : `<p class="t-caption text-slate-600 dark:text-slate-300">${esc(t('noMetricsLatest', {}, lang))}</p>`}
        </div>
    `;
}

function parseTimeToMins(timeStr, order) {
    const raw = String(timeStr || DEFAULT_TIMES[order] || '08:00');
    const match = raw.match(/(\d{1,2}):(\d{2})/);
    const hh = match ? Number(match[1]) : NaN;
    const mm = match ? Number(match[2]) : NaN;
    if (!Number.isFinite(hh) || !Number.isFinite(mm)) {
        const def = String(DEFAULT_TIMES[order] || '08:00').split(':').map(Number);
        return (Number.isFinite(def[0]) ? def[0] : 8) * 60 + (Number.isFinite(def[1]) ? def[1] : 0);
    }
    return hh * 60 + mm;
}

function getMedTypeSlug(med) {
    return (med && MED_TYPES[med.type]) ? med.type : 'other';
}

export function renderNextDoseCard(now = new Date()) {
    const box = document.getElementById('next-dose-card');
    if (!box) return;
    const customMeds = readArr('customMeds');
    const dateKey = getDateKey(uiState.currentDate);
    const todayKeyNow = getDateKey(now);

    if (customMeds.length === 0 || dateKey !== todayKeyNow) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }

    const startDate = getStartDate();
    const lang = getLang();
    const todayMeds = getMedsForDate(now, { startDate });
    const todayState = readJSON(`meds_${todayKeyNow}`, {});
    const pendingToday = todayMeds.filter(med => {
        const mk = med.key || med.id;
        if (todayState[mk]) return false;
        const dm = getDoseMeta(todayKeyNow, mk);
        if (dm && dm.status === 'skipped') return false;
        return true;
    });

    if (pendingToday.length > 0) {
        const nowMins = now.getHours() * 60 + now.getMinutes();
        const bySlot = new Map();
        pendingToday.forEach(med => {
            const ord = med.order || 1;
            const timeStr = med.time || med.timeStr || DEFAULT_TIMES[ord] || '08:00';
            const slotMins = parseTimeToMins(timeStr, ord);
            if (!bySlot.has(ord)) {
                bySlot.set(ord, { order: ord, timeStr: med.timeStr || timeStr, slotMins, meds: [] });
            }
            const g = bySlot.get(ord);
            if (slotMins < g.slotMins) {
                g.slotMins = slotMins;
                g.timeStr = med.timeStr || timeStr;
            }
            g.meds.push(med);
        });
        const groups = Array.from(bySlot.values()).sort((a, b) => a.slotMins - b.slotMins || a.order - b.order);
        const chosen = groups.find(g => g.slotMins >= nowMins - 30) || groups[0];
        const firstMed = chosen.meds[0];
        const diff = chosen.slotMins - nowMins;
        let timeLabel;
        if (diff >= -15 && diff <= 5) {
            timeLabel = t('nextDoseNow', {}, lang);
        } else if (diff > 5 && diff < 60) {
            timeLabel = t('nextDoseInMin', { m: diff }, lang);
        } else if (diff >= 60) {
            const h = Math.floor(diff / 60);
            const m = diff % 60;
            timeLabel = m === 0 ? t('nextDoseInHours', { h }, lang) : t('nextDoseInHoursMin', { h, m }, lang);
        } else {
            timeLabel = t('nextDoseOverdue', { time: chosen.timeStr }, lang);
        }

        const extraCount = chosen.meds.length > 1
            ? ` <span class="t-caption font-bold text-slate-500 dark:text-slate-300">(${esc(t('nextDoseMoreCount', { n: chosen.meds.length - 1 }, lang))})</span>`
            : '';
        const typeSlug = getMedTypeSlug(firstMed);
        const allFuture = chosen.meds.every(item => isDoseTimeInFuture(item, now, now));
        const actionBtnCls = allFuture
            ? 'btn-secondary opacity-75 shrink-0 px-3.5'
            : 'btn-primary shrink-0 px-3.5';

        box.classList.remove('hidden');
        box.innerHTML = `
            <div class="card p-3 border-[var(--color-primary)]/40 bg-indigo-50/45 dark:bg-indigo-950/25 flex items-center justify-between gap-2.5">
                <div class="flex items-center gap-2.5 min-w-0 flex-1">
                    <div class="med-icon-badge med-type-${esc(typeSlug)}" aria-hidden="true">${medIcon(firstMed)}</div>
                    <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1 whitespace-nowrap overflow-hidden">
                            <span class="t-caption font-extrabold text-[var(--color-primary)] dark:text-indigo-300 shrink-0">${esc(t('nextDoseTitle', {}, lang))}</span>
                            <span aria-hidden="true" class="text-slate-400 shrink-0">·</span>
                            <span class="t-caption font-bold text-slate-600 dark:text-slate-300 tabular-nums truncate">${esc(timeLabel)}</span>
                        </div>
                        <p class="t-title text-slate-900 dark:text-slate-100 truncate"><bdi>${esc(firstMed.name)}</bdi>${extraCount}</p>
                        <p class="t-body text-slate-600 dark:text-slate-300 truncate">${firstMed.dose ? `<bdi>${esc(firstMed.dose)}</bdi> · ` : ''}<span class="tabular-nums">${esc(chosen.timeStr)}</span></p>
                    </div>
                </div>
                <button type="button" data-action="complete-slot" data-slot="${chosen.order}" class="${actionBtnCls}">${esc(t('nextDoseMarkTaken', {}, lang))}</button>
            </div>
        `;
        return;
    }

    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tomorrowMeds = getMedsForDate(tomorrow, { startDate });
    if (tomorrowMeds.length > 0) {
        const firstT = tomorrowMeds[0];
        const sameSlotCount = tomorrowMeds.filter(m => m.order === firstT.order).length;
        const extraCount = sameSlotCount > 1
            ? ` <span class="t-caption font-bold text-slate-500 dark:text-slate-300">(${esc(t('nextDoseMoreCount', { n: sameSlotCount - 1 }, lang))})</span>`
            : '';
        const typeSlug = getMedTypeSlug(firstT);
        box.classList.remove('hidden');
        box.innerHTML = `
            <div class="card p-3 flex items-center gap-2.5">
                <div class="med-icon-badge med-type-${esc(typeSlug)}" aria-hidden="true">${medIcon(firstT)}</div>
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1 whitespace-nowrap overflow-hidden">
                        <span class="t-caption font-extrabold text-[var(--color-primary)] dark:text-indigo-300 shrink-0">${esc(t('nextDoseTitle', {}, lang))}</span>
                        <span aria-hidden="true" class="text-slate-400 shrink-0">·</span>
                        <span class="t-caption font-bold text-slate-600 dark:text-slate-300 tabular-nums truncate">${esc(t('nextDoseTomorrowAt', { time: firstT.timeStr }, lang))}</span>
                    </div>
                    <p class="t-title text-slate-900 dark:text-slate-100 truncate"><bdi>${esc(firstT.name)}</bdi>${extraCount}</p>
                    ${firstT.dose ? `<p class="t-body text-slate-600 dark:text-slate-300 truncate"><bdi>${esc(firstT.dose)}</bdi></p>` : ''}
                </div>
            </div>
        `;
        return;
    }

    box.classList.add('hidden');
    box.innerHTML = '';
}

function renderDayStrip(cur, now, lang, dict) {
    const strip = document.getElementById('day-strip-days');
    if (!strip) return;
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const curDay = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate());
    const selectedKey = getDateKey(curDay);
    const todayKeyNow = getDateKey(today);
    const weekDates = getWeekDates(curDay);

    const buttons = weekDates.map(d => {
        const k = getDateKey(d);
        const deltaFromCur = Math.round((d - curDay) / 86400000);
        const isSelected = k === selectedKey;
        const isTodayItem = k === todayKeyNow;
        const cls = isSelected
            ? 'bg-[var(--color-primary)] text-white shadow-sm'
            : isTodayItem
                ? 'bg-[var(--color-primary-soft)] text-[var(--color-primary-text)] dark:text-indigo-200 ring-1 ring-[var(--color-primary)]'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800';
        const dotCls = isSelected ? 'bg-white' : 'bg-[var(--color-primary)]';
        return `
            <button type="button" data-action="change-day" data-delta="${deltaFromCur}" aria-pressed="${isSelected ? 'true' : 'false'}" class="min-h-[46px] min-w-0 w-full rounded-xl px-0.5 py-1 flex flex-col items-center justify-center gap-0.5 transition-colors ${cls}">
                <span class="day-strip-dow leading-none">${esc(dict.daysShort[d.getDay()])}</span>
                <span class="t-body font-extrabold tabular-nums leading-tight">${d.getDate()}</span>
                <span class="w-1.5 h-1.5 rounded-full ${isTodayItem ? dotCls : 'opacity-0'}" aria-hidden="true"></span>
            </button>
        `;
    });
    strip.innerHTML = buttons.join('');
}

export function renderDailyView() {
    const startDate = getStartDate();
    const lang = getLang();
    const dict = getDict(lang);
    const now = new Date();
    const cur = uiState.currentDate;
    const dayName = dict.dayNames[cur.getDay()];
    const dayNameEl = document.getElementById('current-day-name');
    if (dayNameEl) dayNameEl.innerText = dayName;

    const d = String(cur.getDate()).padStart(2, '0');
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const y = cur.getFullYear();
    const dateStrEl = document.getElementById('current-date-string');
    if (dateStrEl) dateStrEl.innerText = `${d}/${m}/${y}`;
    const hijriEl = document.getElementById('hijri-date');
    if (hijriEl) hijriEl.innerText = hijriText(cur, undefined, lang);

    const dateKey = getDateKey(cur);
    const todayKeyNow = getDateKey(now);
    const beforeStart = dateKey < startDate;
    const isTodayView = dateKey === todayKeyNow;

    const greetEl = document.getElementById('greeting-text');
    if (greetEl) {
        const diffDays = daysBetween(todayKeyNow, cur);
        if (isTodayView) {
            greetEl.innerText = greetingForNow(getUserName());
        } else if (diffDays === -1) {
            greetEl.innerText = t('yesterdayLabel', {}, lang);
        } else if (diffDays === 1) {
            greetEl.innerText = t('tomorrowLabel', {}, lang);
        } else {
            greetEl.innerText = dayName;
        }
        greetEl.classList.remove('hidden');
    }

    renderDayStrip(cur, now, lang, dict);

    const todayInd = document.getElementById('today-indicator');
    if (todayInd) {
        if (isTodayView) {
            todayInd.innerHTML = '';
            todayInd.classList.add('hidden');
        } else {
            todayInd.classList.remove('hidden');
            todayInd.innerHTML = `<button type="button" data-action="go-today" class="btn-secondary !min-h-[48px] !py-2 !px-4 t-caption">${esc(t('backToToday', {}, lang))}</button>`;
        }
    }

    const insightBanner = document.getElementById('insight-banner');
    const insightTitle = document.getElementById('insight-title');
    const insightText = document.getElementById('insight-text');
    if (beforeStart) {
        if (insightTitle) insightTitle.innerText = t('beforeStartTitle', {}, lang);
        if (insightText) insightText.innerText = t('beforeStartText', {}, lang);
    }

    const container = document.getElementById('medications-container');
    container.innerHTML = '';

    const meds = getMedsForDate(cur, { startDate });
    const savedState = readJSON(`meds_${dateKey}`, {});
    let completedCount = 0;
    const isFuture = isFutureDate(cur);

    if (!beforeStart) {
        if (insightTitle) insightTitle.innerText = meds.length ? t('todayScheduleTitle', {}, lang) : t('startJourneyTitle', {}, lang);
        const doneNow = meds.filter(item => savedState[item.key || item.id]).length;
        if (insightText) {
            insightText.innerText = meds.length
                ? t('todayScheduleText', { total: meds.length, done: doneNow }, lang)
                : t('startJourneyText', {}, lang);
        }
    }
    if (insightBanner) {
        insightBanner.classList.toggle('hidden', !!uiState.tipDismissed);
    }

    if (beforeStart) {
        const customStartControls = !isFuture ? `
            <div class="pt-2 space-y-2.5 text-start">
                <button type="button" data-action="set-start-date-val" data-date="${esc(dateKey)}" class="w-full btn-primary">${esc(t('useDayAsStartBtn', {}, lang))}</button>
                <div class="space-y-1.5">
                    <label for="before-start-picker" class="t-caption font-bold text-slate-600 dark:text-slate-300 block">${esc(t('orPickStartDate', {}, lang))}</label>
                    <div class="flex gap-2">
                        <input type="date" id="before-start-picker" max="${esc(todayKeyNow)}" value="${esc(dateKey)}" class="field flex-1">
                        <button type="button" data-action="apply-before-start-date" class="btn-secondary">${esc(t('applyStartDateBtn', {}, lang))}</button>
                    </div>
                </div>
            </div>` : '';
        container.innerHTML = `<div class="card p-6 text-center t-body text-slate-600 dark:text-slate-300 leading-relaxed space-y-3"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyCalendar}</div><div>${t('beforeStartEmpty', { date: esc(fmtKey(startDate)) }, lang)}</div>${customStartControls}</div>`;
    } else if (meds.length === 0 && readArr('customMeds').length === 0) {
        container.innerHTML = `<div class="card border-2 border-[var(--color-primary)] p-6 text-center space-y-3">
            <div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyMeds}</div>
            <h3 class="t-display text-slate-900 dark:text-white">${esc(t('welcomeTitle', {}, lang))}</h3>
            <p class="t-body text-slate-600 dark:text-slate-300 leading-relaxed">${esc(t('welcomeBody', {}, lang))}</p>
            <div class="flex gap-2 pt-1">
                <button type="button" data-action="open-add-modal" class="flex-1 btn-primary">${esc(t('addFirstMed', {}, lang))}</button>
                <button type="button" data-action="open-settings" data-section="guide" class="flex-1 btn-secondary">${esc(t('howItWorks', {}, lang))}</button>
            </div></div>`;
    } else if (meds.length === 0) {
        container.innerHTML = `<div class="card p-8 text-center t-body text-slate-600 dark:text-slate-300 space-y-3"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyCalendar}</div><div>${esc(t('noMedsToday', {}, lang))}</div></div>`;
    }

    const groupMeta = {
        1: ['🌅', t('slotMorning', {}, lang)],
        2: ['☀️', t('slotNoon', {}, lang)],
        3: ['🌙', t('slotNight', {}, lang)]
    };
    const groupStats = {};
    meds.forEach(item => {
        const g = groupStats[item.order] || (groupStats[item.order] = { total: 0, done: 0 });
        g.total++;
        if (savedState[item.key || item.id]) g.done++;
    });
    let lastOrder = null;

    if (meds.length > 0 && !isFuture) {
        const hint = document.createElement('p');
        hint.className = 't-caption text-slate-500 dark:text-slate-400 px-1';
        hint.innerText = t('swipeHint', {}, lang);
        container.appendChild(hint);
    }

    meds.forEach(med => {
        const medKey = med.key || med.id;
        const isChecked = savedState[medKey] || false;
        if (isChecked) completedCount++;
        const doseMeta = getDoseMeta(dateKey, medKey);
        const isSkipped = !isChecked && doseMeta && doseMeta.status === 'skipped';
        const inv = getInventoryStatus(med);

        if (med.order !== lastOrder) {
            lastOrder = med.order;
            const meta = groupMeta[med.order] || ['💊', med.timeStr];
            const gs = groupStats[med.order];
            const slotEligible = !isFuture
                ? meds.filter(item => {
                    const mk = item.key || item.id;
                    const dm = getDoseMeta(dateKey, mk);
                    return item.order === med.order
                        && !savedState[mk]
                        && !item.confirm
                        && !(dm && dm.status === 'skipped')
                        && !isDoseTimeInFuture(item, cur, now);
                })
                : [];
            const batchBtnHtml = slotEligible.length >= 2
                ? `<button type="button" data-action="complete-slot" data-slot="${med.order}" class="t-caption font-bold text-[var(--color-primary)] dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800/60 px-3 py-1 rounded-full min-h-[36px] shrink-0">${esc(t('slotCompleteAllBtn', {}, lang))}</button>`
                : '';
            const head = document.createElement('div');
            head.className = 'flex items-center gap-2 px-1 pt-1 t-caption font-extrabold text-slate-600 dark:text-slate-300';
            head.innerHTML = `<span aria-hidden="true">${meta[0]}</span><span>${esc(meta[1])}</span><span class="text-[var(--color-primary)] dark:text-indigo-300 tabular-nums">(${gs.done}/${gs.total})</span><span class="flex-1 h-px bg-slate-200 dark:bg-slate-800"></span>${batchBtnHtml}`;
            container.appendChild(head);
        }

        const metaParts = [med.timeStr];
        if (med.meal && med.meal !== 'any' && dict.mealModes && dict.mealModes[med.meal]) {
            metaParts.push(dict.mealModes[med.meal]);
        }
        if (med.durationDays) {
            const idx = daysBetween(med.startDate, cur) + 1;
            metaParts.push(lang === 'ar'
                ? `اليوم ${idx} من ${med.durationDays}`
                : `${idx}/${med.durationDays}`);
        }
        const metaLine = metaParts.filter(Boolean).join(' · ');

        let statusBadgeHtml = '';
        if (isChecked && doseMeta && doseMeta.takenAt) {
            statusBadgeHtml = `<span class="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100/90 dark:bg-emerald-950/60 px-2 py-0.5 rounded-md tabular-nums shrink-0">✓ ${esc(t('takenAtBadge', { time: doseMeta.takenAt }, lang))}</span>`;
        } else if (isSkipped) {
            const reasonTxt = (dict.skipReasons && dict.skipReasons[doseMeta.reason]) || doseMeta.reason || '';
            statusBadgeHtml = `<span class="inline-flex items-center gap-1 font-bold text-slate-700 dark:text-slate-300 bg-slate-200 dark:bg-slate-800 px-2 py-0.5 rounded-md shrink-0">⏭️ ${esc(t('skippedBadge', { reason: reasonTxt }, lang))}</span>`;
        }

        // في الشاشة الرئيسية: نعرض شارة المخزون/الصلاحية فقط عند اقتراب النفاد أو انتهاء الصلاحية
        const invDaily = { ...inv, hasStock: inv.isOut || inv.isLow };
        const invChips = formatInvChips(invDaily, lang);

        const isLockedPast = isChecked && dateKey < todayKeyNow;
        const isNotDueYet = !isChecked && !isFuture && isDoseTimeInFuture(med, cur, now);
        const disabledAttr = (isFuture || isLockedPast || isNotDueYet) ? 'disabled' : '';
        const disabledClasses = disabledAttr ? 'opacity-40 cursor-not-allowed' : '';
        const swipeActionLabel = isChecked ? t('swipeUndo', {}, lang) : t('swipeMarkDone', {}, lang);
        const justPopClass = uiState.lastCheckedKey === medKey ? 'dose-just-checked' : '';
        const typeSlug = getMedTypeSlug(med);

        const wrap = document.createElement('div');
        wrap.className = 'dose-swipe-wrap';
        wrap.dataset.medKey = medKey;
        wrap.dataset.medId = med.id;
        wrap.dataset.locked = disabledAttr ? '1' : '0';

        const warningHtml = med.warning
            ? `<div class="bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 t-caption font-bold px-3 py-1.5 rounded-xl">${esc(med.warning)}</div>`
            : '';
        const badgesHtml = invChips
            ? `<div class="flex flex-wrap gap-1.5">${invChips}</div>`
            : '';

        const medThumb = getCachedPrimaryThumb('med', med.id);
        const avatarHtml = medThumb
            ? `<img src="${esc(medThumb)}" alt="" class="med-thumb-badge">`
            : `<div class="med-icon-badge med-type-${esc(typeSlug)}" aria-hidden="true">${medIcon(med)}</div>`;

        wrap.innerHTML = `
            <div class="dose-swipe-bg" aria-hidden="true">
                <span>${esc(swipeActionLabel)}</span>
                <span>${esc(swipeActionLabel)}</span>
            </div>
            <div class="dose-swipe-card ${justPopClass} px-3 py-2.5 rounded-2xl border flex flex-col gap-1.5 ${isChecked ? 'bg-emerald-50/75 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800/60' : isSkipped ? 'bg-slate-100/80 dark:bg-slate-800/60 border-slate-300 dark:border-slate-700' : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] shadow-sm'}">
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 flex-1 cursor-pointer min-w-0" role="button" tabindex="0" data-action="open-detail" data-id="${esc(med.id)}" data-med-key="${esc(medKey)}">
                        ${avatarHtml}
                        <div class="min-w-0 flex-1 space-y-0.5">
                            <div class="flex items-baseline gap-1.5 min-w-0">
                                <h4 class="t-body font-bold truncate ${isChecked ? 'text-emerald-950 dark:text-emerald-100' : 'text-slate-900 dark:text-slate-100'}"><bdi>${esc(med.name)}</bdi></h4>
                                ${med.dose ? `<span class="t-caption font-semibold text-slate-600 dark:text-slate-300 truncate max-w-[42%] shrink-0"><bdi>${esc(med.dose)}</bdi></span>` : ''}
                            </div>
                            <div class="flex flex-wrap items-center gap-x-2 gap-y-1 t-caption text-slate-600 dark:text-slate-300">
                                <span class="tabular-nums">${esc(metaLine)}</span>
                                ${statusBadgeHtml}
                            </div>
                        </div>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                        ${isLockedPast ? `<span class="text-slate-500 dark:text-slate-400" aria-hidden="true">${ICONS.lock}</span>` : ''}
                        <label class="touch-target flex items-center justify-center cursor-pointer -me-1.5">
                            <input type="checkbox" ${isChecked ? 'checked' : ''} aria-label="${esc(med.name)}" data-action="toggle-med" data-med-key="${esc(medKey)}" ${disabledAttr} class="dose-circle-check cursor-pointer ${disabledClasses}">
                        </label>
                    </div>
                </div>
                ${badgesHtml}
                ${warningHtml}
            </div>
        `;
        container.appendChild(wrap);
    });
    uiState.lastCheckedKey = null;

    const percent = meds.length > 0 ? Math.round((completedCount / meds.length) * 100) : 0;
    const complete = meds.length > 0 && completedCount === meds.length;
    const progressEl = document.getElementById('progress-text-label');
    if (progressEl) {
        progressEl.innerText = meds.length > 0 ? t('progressCountOf', { done: completedCount, total: meds.length }, lang) : '0';
    }
    const bar = document.getElementById('progress-bar');
    if (bar) {
        bar.style.width = `${percent}%`;
        bar.className = (complete ? 'bg-emerald-600' : 'bg-[var(--color-primary)]') + ' h-2 rounded-full transition-all duration-500';
    }
    const barWrap = document.getElementById('progress-bar-wrap');
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(percent));

    const streak = computeStreak({ startDate });
    const chip = document.getElementById('streak-chip');
    if (chip) {
        if (isModuleEnabled('streak') && streak >= 1) {
            chip.innerText = t('streakLine', { days: daysWord(streak, lang) }, lang);
            chip.classList.remove('hidden');
            chip.classList.add('inline-block');
        } else {
            chip.innerText = '';
            chip.classList.remove('inline-block');
            chip.classList.add('hidden');
        }
    }
    const justCompleted = uiState.celebrateNext && isTodayView && complete;
    uiState.celebrateNext = false;
    renderCelebration(isTodayView, meds.length, completedCount, streak, justCompleted);
    renderMoodDailyCard(now, isTodayView);
    renderDailyMessageCard({ now });

    renderNextDoseCard(now);
    updateMissedBadge();
    updateInventoryAlert();
    renderWaterCard();
    renderMetricsCard();
    renderUpcoming();
    updateApptAlert();
    updateBackupReminder();
    renderWeeklySummary();

    const dailyMore = document.getElementById('daily-more-section');
    if (dailyMore) {
        dailyMore.open = safeGet('wellness_daily_more_open', '0') === '1';
        const hasMoreContent = [
            document.getElementById('upcoming-card'),
            document.getElementById('weekly-summary'),
            document.getElementById('water-card'),
            document.getElementById('metrics-card')
        ].some(el => el && !el.classList?.contains('hidden') && String(el.innerHTML || '').trim() !== '');
        dailyMore.classList?.toggle('hidden', !hasMoreContent);
    }
}

const DAILY_MOOD_LABEL_KEYS = {
    happy: 'moodHappy',
    neutral: 'moodNeutral',
    sad: 'moodSad',
    frustrated: 'moodFrustrated',
    very_bad: 'moodVeryBad',
    exhausted: 'moodExhausted'
};

export function renderMoodDailyCard(now = new Date(), isTodayView = getDateKey(uiState.currentDate) === getDateKey(now)) {
    const el = document.getElementById('mood-daily-card');
    if (!el) return;
    const todayKey = getDateKey(now);
    const show = isModuleEnabled('mood') && isTodayView && !hasMoodForDate(todayKey) && !isMoodPromptDismissed(todayKey);
    if (!show) {
        el.innerHTML = '';
        el.classList.add('hidden');
        return;
    }
    const lang = getLang();
    el.classList.remove('hidden');
    el.innerHTML = `
        <div class="card px-3 py-2 space-y-1.5">
            <div class="flex items-center justify-between gap-2">
                <h2 class="t-caption font-extrabold text-[var(--text-main)]">${esc(t('moodDailyPromptTitle', {}, lang))}</h2>
                <button type="button" data-action="dismiss-mood-prompt" aria-label="${esc(t('ariaDismissMoodPrompt', {}, lang))}" class="icon-btn-sm shrink-0">
                    ${ICONS.close}
                </button>
            </div>
            <div class="grid grid-cols-6 gap-1">
                ${MOOD_STATES.map(m => {
                    const label = t(DAILY_MOOD_LABEL_KEYS[m] || 'moodNeutral', {}, lang);
                    return `
                        <button type="button" data-action="quick-log-mood" data-mood="${esc(m)}" class="mood-daily-face-btn">
                            ${moodFaceSvg(m, 'w-7 h-7')}
                            <span class="mood-daily-label text-[var(--text-main)]">${esc(label)}</span>
                        </button>`;
                }).join('')}
            </div>
        </div>`;
}

export function quickLogDailyMood(mood) {
    if (!MOOD_STATES.includes(mood)) return;
    const now = new Date();
    addMoodEntry({
        mood,
        date: getDateKey(now),
        time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    });
    showToast(t('toastMoodSaved'), '✅');
    renderDailyView();
    if (uiState.currentView === 'mood') uiShell.renderMoodView?.();
}

export function dismissMoodDailyPrompt() {
    dismissMoodPromptToday(getDateKey(new Date()));
    renderDailyView();
}

const dailyMsgRuntime = {
    loaded: false,
    items: null,
    sessionAllowed: false,
    sessionDateKey: ''
};

export function resetDailyMessageRuntime() {
    dailyMsgRuntime.loaded = false;
    dailyMsgRuntime.items = null;
    dailyMsgRuntime.sessionAllowed = false;
    dailyMsgRuntime.sessionDateKey = '';
}

export function renderDailyMessageCard({ now = new Date(), items = dailyMsgRuntime.items, store } = {}) {
    const box = document.getElementById('daily-message-card');
    if (!box) return false;
    const todayKey = getDateKey(now);
    const isTodayView = getDateKey(uiState.currentDate) === todayKey;
    const enabled = isModuleEnabled('dailyMessage', store);
    const state = getDailyMsgState(now, store);
    const allowedThisOpen = dailyMsgRuntime.sessionAllowed && dailyMsgRuntime.sessionDateKey === todayKey;
    const msg = (enabled && isTodayView && allowedThisOpen && !state.dismissed)
        ? pickDailyMessage(items, now, getDailyMsgThemes(store))
        : null;

    if (!msg) {
        box.innerHTML = '';
        box.classList.add('hidden');
        return false;
    }

    const lang = getLang();
    const surahAyah = t('dailyMsgSurahAyah', { surah: msg.surah, aya: msg.aya }, lang);
    box.classList.remove('hidden');
    box.innerHTML = `
        <div class="card px-3 py-2 space-y-1">
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1.5 flex-wrap min-w-0">
                    <span class="t-caption font-extrabold text-[var(--color-primary-text)]">${esc(t('dailyMsgLabel', {}, lang))}</span>
                    <span aria-hidden="true" class="text-[var(--text-muted)]">·</span>
                    <span class="t-caption text-[var(--text-muted)]"><bdi>${esc(surahAyah)}</bdi></span>
                </div>
                <button type="button" data-action="dismiss-daily-message" aria-label="${esc(t('ariaDismissDailyMsg', {}, lang))}" class="icon-btn-sm shrink-0">
                    ${ICONS.close}
                </button>
            </div>
            <p dir="rtl" class="t-body text-[var(--text-main)] leading-relaxed font-medium"><bdi>${esc(msg.text)}</bdi></p>
        </div>`;
    return true;
}

export async function initDailyMessage({ loader, now = new Date(), store } = {}) {
    if (!dailyMsgRuntime.loaded || !Array.isArray(dailyMsgRuntime.items) || dailyMsgRuntime.items.length === 0) {
        try {
            dailyMsgRuntime.items = await (loader || loadDailyMessages)();
        } catch {
            dailyMsgRuntime.items = null;
        }
        dailyMsgRuntime.loaded = true;
    }
    const todayKey = getDateKey(now);
    const hasItems = Array.isArray(dailyMsgRuntime.items) && dailyMsgRuntime.items.length > 0;
    const enabled = isModuleEnabled('dailyMessage', store);
    if (hasItems && enabled) {
        if (dailyMsgRuntime.sessionDateKey !== todayKey) {
            const res = recordDailyMessageShown(now, store);
            dailyMsgRuntime.sessionAllowed = res.visible;
            dailyMsgRuntime.sessionDateKey = todayKey;
        }
    } else if (!hasItems) {
        dailyMsgRuntime.sessionAllowed = false;
    }
    renderDailyMessageCard({ now, store });
    return {
        loaded: dailyMsgRuntime.loaded,
        count: hasItems ? dailyMsgRuntime.items.length : 0,
        allowed: enabled && dailyMsgRuntime.sessionAllowed && dailyMsgRuntime.sessionDateKey === todayKey
    };
}

export function dismissDailyMessage(now = new Date(), store) {
    dismissDailyMessageToday(now, store);
    dailyMsgRuntime.sessionAllowed = false;
    renderDailyMessageCard({ now, store });
}

function findDoseCardHost(medKey) {
    const container = document.getElementById('medications-container');
    if (!container || typeof container.querySelectorAll !== 'function') return null;
    const wraps = Array.from(container.querySelectorAll('.dose-swipe-wrap'));
    const wrap = wraps.find(el => el.dataset && el.dataset.medKey === medKey);
    if (!wrap) return null;
    return wrap.querySelector?.('.dose-swipe-card') || wrap;
}

function triggerDoseFeedback(medKeys = [], fullCelebration = false) {
    const decision = decideDoseFeedback({ checked: true, userGesture: true, fullCelebration });
    if (decision.chime) playCheckChime();
    if (decision.doseConfetti) {
        const host = findDoseCardHost(medKeys[0]) || document.getElementById('medications-container');
        if (host) launchConfetti(host, { mode: 'dose' });
    }
}

function applyToggle(medId) {
    const dateKey = getDateKey(uiState.currentDate);
    const before = dayStats(uiState.currentDate);
    const savedState = readJSON(`meds_${dateKey}`, {});
    const medObj = getMedsForDate(uiState.currentDate).find(m => (m.key || m.id) === medId) || { id: resolveMedIdFromKey(medId, readArr('customMeds')), key: medId };
    const nowChecked = applyDoseTaken(dateKey, medObj, !savedState[medId]);
    if (nowChecked) {
        uiState.lastCheckedKey = medId;
        try { navigator.vibrate && navigator.vibrate(18); } catch {}
    }
    const after = dayStats(uiState.currentDate);
    const willCelebrateFull = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    uiState.celebrateNext = willCelebrateFull;
    renderDailyView();
    uiShell.updateInboxBadge?.();
    if (nowChecked) {
        const isTodayView = dateKey === getDateKey(new Date());
        const fullCelebration = willCelebrateFull && isTodayView && isModuleEnabled('streak');
        triggerDoseFeedback([medId], fullCelebration);
    }
}

export function focusDoseCard({ medId = '', medKey = '' } = {}) {
    const container = document.getElementById('medications-container');
    if (!container) return false;
    const wraps = Array.from(container.querySelectorAll('.dose-swipe-wrap'));
    let wrap = medKey ? wraps.find(el => el.dataset && el.dataset.medKey === medKey) : null;
    if (!wrap && medId) wrap = wraps.find(el => el.dataset && el.dataset.medId === medId);
    if (!wrap) return false;
    const card = wrap.querySelector?.('.dose-swipe-card') || wrap;
    if (typeof wrap.scrollIntoView === 'function') {
        try {
            wrap.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch {
            wrap.scrollIntoView();
        }
    }
    applyHighlightEffect(card);
    return true;
}

export function focusWaterCard() {
    const dailyMore = document.getElementById('daily-more-section');
    if (dailyMore) {
        dailyMore.classList?.remove('hidden');
        dailyMore.open = true;
    }
    const box = document.getElementById('water-card');
    if (!box || box.classList?.contains('hidden')) return false;
    const card = box.firstElementChild || box;
    if (typeof card.scrollIntoView === 'function') {
        try {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch {
            card.scrollIntoView();
        }
    }
    applyHighlightEffect(card);
    return true;
}

export function toggleMed(medId, now = new Date()) {
    const lang = getLang();
    const state = readJSON(`meds_${getDateKey(uiState.currentDate)}`, {});
    const isChecked = !!state[medId];
    const medObj = getMedsForDate(uiState.currentDate).find(m => (m.key || m.id) === medId)
        || { id: resolveMedIdFromKey(medId, readArr('customMeds')), key: medId };

    const gate = canMarkDoseTaken(medObj, uiState.currentDate, isChecked, now);
    if (!gate.allowed) {
        if (gate.reason === 'future_date') {
            showToast(t('toastFutureLocked', {}, lang), '⚠️');
        } else if (gate.reason === 'past_locked') {
            showToast(t('toastPastLocked', {}, lang), '🔒');
        } else if (gate.reason === 'future_time') {
            showToast(t('toastTimeNotReached', { time: gate.scheduledTime || '' }, lang), '⏰');
        }
        renderDailyView();
        return false;
    }

    const willCheck = !isChecked;
    if (medObj && medObj.confirm && willCheck) {
        uiShell.showCustomConfirm(
            t('confirmDoseTitle', {}, lang),
            t('confirmDoseText', { name: medObj.name }, lang),
            () => { applyToggle(medId); },
            t('confirmDoseYes', {}, lang),
            false
        );
        return true;
    }
    applyToggle(medId);
    return true;
}

export function completeSlotDoses(slotOrder, now = new Date()) {
    const lang = getLang();
    if (isFutureDate(uiState.currentDate, now)) {
        showToast(t('toastFutureLocked', {}, lang), '⚠️');
        return false;
    }
    const dateKey = getDateKey(uiState.currentDate);
    const before = dayStats(uiState.currentDate);
    const savedState = readJSON(`meds_${dateKey}`, {});
    const slotMeds = getMedsForDate(uiState.currentDate).filter(m => m.order === slotOrder);
    let completed = 0;
    const completedKeys = [];
    let hasSensitivePending = false;
    let firstFutureTime = null;

    slotMeds.forEach(med => {
        const medKey = med.key || med.id;
        if (savedState[medKey]) return;
        const meta = getDoseMeta(dateKey, medKey);
        if (meta && meta.status === 'skipped') return;
        if (isDoseTimeInFuture(med, uiState.currentDate, now)) {
            if (!firstFutureTime) firstFutureTime = getDoseScheduledHHMM(med);
            return;
        }
        if (med.confirm) {
            hasSensitivePending = true;
            return;
        }
        applyDoseTaken(dateKey, med, true, { now });
        completed++;
        completedKeys.push(medKey);
    });

    if (!completed) {
        if (hasSensitivePending) showToast(t('toastSlotSkippedSensitive', {}, lang), '⚠️');
        else if (firstFutureTime) showToast(t('toastTimeNotReached', { time: firstFutureTime }, lang), '⏰');
        return false;
    }

    try { navigator.vibrate && navigator.vibrate(18); } catch {}
    const after = dayStats(uiState.currentDate);
    const willCelebrateFull = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    uiState.celebrateNext = willCelebrateFull;
    if (completedKeys.length === 1) uiState.lastCheckedKey = completedKeys[0];
    renderDailyView();
    uiShell.updateInboxBadge?.();
    const isTodayView = dateKey === getDateKey(now);
    const fullCelebration = willCelebrateFull && isTodayView && isModuleEnabled('streak');
    triggerDoseFeedback(completedKeys, fullCelebration);
    const msg = hasSensitivePending
        ? `${t('toastSlotCompleted', {}, lang)} ${t('toastSlotSkippedSensitive', {}, lang)}`
        : t('toastSlotCompleted', {}, lang);
    showToast(msg, '✅');
    return true;
}

export function setupSwipeCards() {
    const container = document.getElementById('medications-container');
    if (!container || container.dataset.swipeBound === '1') return;
    container.dataset.swipeBound = '1';

    let activeWrap = null;
    let cardEl = null;
    let bgEl = null;
    let startX = 0;
    let startY = 0;
    let dx = 0;
    let dragging = false;
    let lockedHorizontal = false;

    const resetVisual = () => {
        if (cardEl) {
            cardEl.classList.remove('is-dragging');
            cardEl.style.transform = '';
        }
        if (bgEl) bgEl.style.opacity = '0';
        activeWrap = null;
        cardEl = null;
        bgEl = null;
        dx = 0;
        dragging = false;
        lockedHorizontal = false;
    };

    container.addEventListener('pointerdown', (e) => {
        if (e.target.closest('input, button, label')) return;
        const wrap = e.target.closest('.dose-swipe-wrap');
        if (!wrap || wrap.dataset.locked === '1') return;
        activeWrap = wrap;
        cardEl = wrap.querySelector('.dose-swipe-card');
        bgEl = wrap.querySelector('.dose-swipe-bg');
        startX = e.clientX;
        startY = e.clientY;
        dx = 0;
        dragging = true;
        lockedHorizontal = false;
    });

    container.addEventListener('pointermove', (e) => {
        if (!dragging || !cardEl) return;
        const deltaX = e.clientX - startX;
        const deltaY = e.clientY - startY;
        if (!lockedHorizontal) {
            if (Math.abs(deltaY) > 14 && Math.abs(deltaY) > Math.abs(deltaX)) {
                resetVisual();
                return;
            }
            if (Math.abs(deltaX) > 12 && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
                lockedHorizontal = true;
                cardEl.classList.add('is-dragging');
            } else {
                return;
            }
        }
        dx = Math.max(-110, Math.min(110, deltaX));
        cardEl.style.transform = `translateX(${dx}px)`;
        if (bgEl) bgEl.style.opacity = String(Math.min(1, Math.abs(dx) / 72));
    });

    const endSwipe = () => {
        if (!dragging || !activeWrap) return;
        const medKey = activeWrap.dataset.medKey;
        const triggered = lockedHorizontal && Math.abs(dx) >= 72;
        if (lockedHorizontal) uiState.suppressCardClickUntil = Date.now() + 280;
        resetVisual();
        if (triggered && medKey) toggleMed(medKey);
    };

    container.addEventListener('pointerup', endSwipe);
    container.addEventListener('pointercancel', resetVisual);
}
