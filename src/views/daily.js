import { CELEBRATION_MSGS } from '../lib/constants.js';
import { applyDoseTaken, getDoseMeta, getInventoryStatus } from '../lib/dose.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import {
    addWater,
    getHealthMetrics,
    getWaterConfig,
    getWaterForDate,
    isModuleEnabled,
    METRIC_UNITS,
    saveWaterConfig
} from '../lib/modules.js';
import { getNotifyHealthStatus } from '../lib/notifications.js';
import { apptDateTime, computeStreak, dayStats, getAppointments, getMedsForDate, nextOccurrence } from '../lib/schedule.js';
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
    const hour = now.getHours();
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
                const passed = m.order === 1 ? hour >= 12 : m.order === 2 ? hour >= 18 : false;
                if (!passed) return;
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
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function launchConfetti(host) {
    try { navigator.vibrate && navigator.vibrate([40, 60, 40]); } catch {}
    try { if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch {}
    if (document.documentElement.classList.contains('calm')) return;
    const colors = ['#fde047', '#f472b6', '#60a5fa', '#ffffff', '#a7f3d0'];
    for (let i = 0; i < 26; i++) {
        const el = document.createElement('span');
        el.className = 'confetti-piece';
        el.style.left = (Math.random() * 100) + '%';
        el.style.background = colors[i % colors.length];
        el.style.animationDelay = (Math.random() * 0.4) + 's';
        host.appendChild(el);
    }
    setTimeout(() => {
        host.querySelectorAll('.confetti-piece').forEach(n => n.remove());
    }, 2400);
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
    let total = 0;
    let done = 0;
    let missed = 0;
    const cols = [];
    for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        if (getDateKey(d) < startDate) {
            cols.push({ d, st: { total: 0, done: 0 }, i });
            continue;
        }
        const st = dayStats(d, { startDate });
        total += st.total;
        done += st.done;
        if (i > 0) missed += st.total - st.done;
        cols.push({ d, st, i });
    }
    if (total === 0) { box.innerHTML = ''; return; }
    const pct = Math.round((done / total) * 100);
    const mood = pct >= 90 ? t('moodGreat', {}, lang) : pct >= 70 ? t('moodGood', {}, lang) : t('moodKeepGoing', {}, lang);
    const missedPart = missed ? t('missedCountPart', { n: missed }, lang) : '';
    box.innerHTML = `<div class="bg-white dark:bg-slate-900 p-4 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-3">
        <div class="flex justify-between items-center gap-2"><h3 class="font-black text-xs text-slate-800 dark:text-slate-100">${esc(t('weeklySummaryTitle', {}, lang))} <button type="button" data-action="open-settings" data-section="stats" class="text-xs text-[var(--color-primary)] dark:text-indigo-300 font-bold ms-2 min-h-[36px] px-1 underline">${esc(t('detailsLink', {}, lang))}</button></h3><span class="calli text-2xl text-[var(--color-primary)] dark:text-indigo-300">${pct}%</span></div>
        <div class="flex items-end justify-between gap-1.5 h-16">${cols.map(c => {
            const p = c.st.total ? c.st.done / c.st.total : 0;
            const color = !c.st.total ? 'bg-slate-200 dark:bg-slate-700' : p === 1 ? 'bg-emerald-600' : c.i === 0 ? 'bg-amber-500' : 'bg-rose-500';
            return `<div class="flex-1 flex flex-col items-center gap-1"><div class="w-full rounded-md ${color}" style="height:${6 + Math.round(34 * p)}px"></div><span class="text-xs text-slate-500 dark:text-slate-300">${esc(dict.daysShort[c.d.getDay()])}</span></div>`;
        }).join('')}</div>
        <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(t('weeklySummaryLine', { done, total, missed: missedPart, mood }, lang))}</p></div>`;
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
        <div class="bg-white dark:bg-slate-900 p-4 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-3">
            <h3 class="font-black text-xs text-slate-800 dark:text-slate-100">${esc(t('upcomingTitle', {}, lang))}</h3>
            <div class="bg-indigo-50 dark:bg-indigo-950/40 rounded-2xl p-3 text-xs leading-relaxed">
                <span class="font-black text-[var(--color-primary)] dark:text-indigo-300">${esc(t('tomorrowPrefix', { day: dict.dayNames[tomorrow.getDay()] }, lang))}</span>
                <span class="text-slate-700 dark:text-slate-200"> ${tomorrowText}</span>
            </div>
            ${rows.map(r => `
                <div class="flex justify-between items-center gap-3 text-xs">
                    <span class="font-bold text-slate-700 dark:text-slate-200">${r.icon} ${esc(r.label)}</span>
                    <span class="text-[var(--color-primary)] dark:text-indigo-300 font-medium text-end">${esc(r.right)}</span>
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
        <button type="button" data-action="switch-view" data-view="appointments" class="w-full text-start bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-400 dark:border-amber-700/60 rounded-3xl p-4 space-y-1 shadow-sm touch-target">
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
        <div class="bg-sky-50 dark:bg-sky-950/30 border border-sky-300 dark:border-sky-800/60 rounded-3xl p-4 space-y-2.5">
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
    box.innerHTML = `<div class="bg-rose-50 dark:bg-rose-950/30 border-2 border-rose-300 dark:border-rose-800/60 rounded-3xl p-4 space-y-2.5">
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
        <button type="button" data-action="switch-view" data-view="meds" class="w-full text-start bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800/60 rounded-3xl p-4 space-y-1 touch-target">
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
        <div class="bg-white dark:bg-slate-900 p-4 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-3">
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 text-xs font-black text-slate-800 dark:text-slate-100">
                    <span class="text-sky-600 dark:text-sky-400" aria-hidden="true">${ICONS.droplet}</span>
                    <span>${esc(t('waterCardTitle', {}, lang))}</span>
                </div>
                <div class="flex items-center gap-2">
                    <span class="text-xs font-black text-sky-700 dark:text-sky-300">${ml} / ${cfg.goalMl} ml (${pct}%)</span>
                    <button type="button" data-action="toggle-water-cfg" class="btn-secondary !min-h-[40px] !py-1.5 !px-3 text-xs">${esc(t('waterSettingsBtn', {}, lang))}</button>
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
        <div class="bg-white dark:bg-slate-900 p-4 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 text-xs font-black text-slate-800 dark:text-slate-100">
                    <span class="text-[var(--color-primary)] dark:text-indigo-300" aria-hidden="true">${ICONS.heartPulse}</span>
                    <span>${esc(t('metricsCardTitle', {}, lang))}</span>
                </div>
                <button type="button" data-action="switch-view" data-view="metrics" class="text-xs font-bold text-[var(--color-primary)] dark:text-indigo-300 underline min-h-[36px] px-1">${esc(t('openMetricsBtn', {}, lang))}</button>
            </div>
            ${list.length ? list.map(m => `
                <div class="flex justify-between items-center text-xs bg-slate-50 dark:bg-slate-800/70 rounded-2xl px-3 py-2">
                    <span class="font-bold text-slate-700 dark:text-slate-200">${esc((dict.metricTypes && dict.metricTypes[m.type]) || m.type)}</span>
                    <span class="font-black text-[var(--color-primary)] dark:text-indigo-300">${esc(m.value)} ${esc(m.unit || METRIC_UNITS[m.type] || '')} · ${esc(fmtKey(m.date))}</span>
                </div>
            `).join('') : `<p class="text-xs text-slate-600 dark:text-slate-300">${esc(t('noMetricsLatest', {}, lang))}</p>`}
        </div>
    `;
}

export function renderDailyView() {
    const startDate = getStartDate();
    const lang = getLang();
    const dict = getDict(lang);
    const cur = uiState.currentDate;
    const dayName = dict.dayNames[cur.getDay()];
    document.getElementById('current-day-name').innerText = dayName;
    document.getElementById('header-day-tag').innerText = dayName;

    const d = String(cur.getDate()).padStart(2, '0');
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const y = cur.getFullYear();
    document.getElementById('current-date-string').innerText = `${d}/${m}/${y}`;
    document.getElementById('hijri-date').innerText = hijriText(cur, undefined, lang);

    const dateKey = getDateKey(cur);
    const beforeStart = dateKey < startDate;

    const greetEl = document.getElementById('greeting-text');
    if (dateKey === getDateKey(new Date())) {
        greetEl.innerText = greetingForNow(getUserName());
        greetEl.classList.remove('hidden');
    } else {
        greetEl.classList.add('hidden');
    }

    const todayInd = document.getElementById('today-indicator');
    if (dateKey === getDateKey(new Date())) {
        todayInd.innerHTML = `<span class="text-xs font-black text-white bg-[var(--color-primary)] px-3.5 py-1 rounded-full">${esc(t('todayLabel', {}, lang))}</span>`;
    } else {
        todayInd.innerHTML = `<button type="button" data-action="go-today" class="btn-secondary !min-h-[40px] !py-1.5 !px-3 text-xs">${esc(t('backToToday', {}, lang))}</button>`;
    }

    const insightTitle = document.getElementById('insight-title');
    const insightText = document.getElementById('insight-text');
    if (beforeStart) {
        insightTitle.innerText = t('beforeStartTitle', {}, lang);
        insightText.innerText = t('beforeStartText', {}, lang);
    }

    const container = document.getElementById('medications-container');
    container.innerHTML = '';

    const meds = getMedsForDate(cur, { startDate });
    const savedState = readJSON(`meds_${dateKey}`, {});
    let completedCount = 0;
    const isFuture = isFutureDate(cur);
    const todayKeyNow = getDateKey(new Date());

    if (!beforeStart) {
        insightTitle.innerText = meds.length ? t('todayScheduleTitle', {}, lang) : t('startJourneyTitle', {}, lang);
        const doneNow = meds.filter(item => savedState[item.key || item.id]).length;
        insightText.innerText = meds.length
            ? t('todayScheduleText', { total: meds.length, done: doneNow }, lang)
            : t('startJourneyText', {}, lang);
    }

    if (beforeStart) {
        const customStartControls = !isFuture ? `
            <div class="pt-2 space-y-2.5 text-start">
                <button type="button" data-action="set-start-date-val" data-date="${esc(dateKey)}" class="w-full btn-primary">${esc(t('useDayAsStartBtn', {}, lang))}</button>
                <div class="space-y-1.5">
                    <label for="before-start-picker" class="text-xs font-bold text-slate-600 dark:text-slate-300 block">${esc(t('orPickStartDate', {}, lang))}</label>
                    <div class="flex gap-2">
                        <input type="date" id="before-start-picker" max="${esc(todayKeyNow)}" value="${esc(dateKey)}" class="flex-1 min-h-[48px] p-2.5 border border-slate-300 dark:border-slate-700 rounded-2xl text-xs bg-slate-50 dark:bg-slate-800">
                        <button type="button" data-action="apply-before-start-date" class="btn-secondary">${esc(t('applyStartDateBtn', {}, lang))}</button>
                    </div>
                </div>
            </div>` : '';
        container.innerHTML = `<div class="bg-white dark:bg-slate-900 p-6 rounded-3xl text-center text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 leading-relaxed space-y-3"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyCalendar}</div><div>${t('beforeStartEmpty', { date: esc(fmtKey(startDate)) }, lang)}</div>${customStartControls}</div>`;
    } else if (meds.length === 0 && readArr('customMeds').length === 0) {
        container.innerHTML = `<div class="bg-white dark:bg-slate-900 border-2 border-[var(--color-primary)] rounded-3xl p-6 text-center space-y-3 shadow-md">
            <div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyMeds}</div>
            <h3 class="calli text-2xl text-slate-900 dark:text-white">${esc(t('welcomeTitle', {}, lang))}</h3>
            <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(t('welcomeBody', {}, lang))}</p>
            <div class="flex gap-2 pt-1">
                <button type="button" data-action="open-add-modal" class="flex-1 btn-primary">${esc(t('addFirstMed', {}, lang))}</button>
                <button type="button" data-action="open-settings" data-section="guide" class="flex-1 btn-secondary">${esc(t('howItWorks', {}, lang))}</button>
            </div></div>`;
    } else if (meds.length === 0) {
        container.innerHTML = `<div class="bg-white dark:bg-slate-900 p-8 rounded-3xl text-center text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 space-y-3"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyCalendar}</div><div>${esc(t('noMedsToday', {}, lang))}</div></div>`;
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
        hint.className = 'text-xs text-slate-500 dark:text-slate-400 px-1';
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
                    return item.order === med.order && !savedState[mk] && !item.confirm && !(dm && dm.status === 'skipped');
                })
                : [];
            const batchBtnHtml = slotEligible.length >= 2
                ? `<button type="button" data-action="complete-slot" data-slot="${med.order}" class="text-xs font-bold text-[var(--color-primary)] dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800/60 px-2.5 py-1 rounded-full min-h-[32px] shrink-0">${esc(t('slotCompleteAllBtn', {}, lang))}</button>`
                : '';
            const head = document.createElement('div');
            head.className = 'flex items-center gap-2 px-1 pt-1 text-xs font-black text-slate-600 dark:text-slate-300';
            head.innerHTML = `<span aria-hidden="true">${meta[0]}</span><span>${esc(meta[1])}</span><span class="text-[var(--color-primary)] dark:text-indigo-300">(${gs.done}/${gs.total})</span><span class="flex-1 h-px bg-slate-200 dark:bg-slate-800"></span>${batchBtnHtml}`;
            container.appendChild(head);
        }

        let doseLine = `${med.dose} • ${med.timeStr}`;
        if (med.durationDays) {
            const idx = daysBetween(med.startDate, cur) + 1;
            doseLine += lang === 'ar'
                ? ` • اليوم ${idx} من ${med.durationDays}`
                : ` • ${idx}/${med.durationDays}`;
        }

        const badges = [];
        if (med.meal && med.meal !== 'any' && dict.mealModes && dict.mealModes[med.meal]) {
            badges.push(`<span class="text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/50 text-[var(--color-primary)] dark:text-indigo-300 px-2 py-0.5 rounded-md">🍽️ ${esc(dict.mealModes[med.meal])}</span>`);
        }
        if (isChecked && doseMeta && doseMeta.takenAt) {
            badges.push(`<span class="text-xs font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 rounded-md">✓ ${esc(t('takenAtBadge', { time: doseMeta.takenAt }, lang))}</span>`);
        } else if (isSkipped) {
            const reasonTxt = (dict.skipReasons && dict.skipReasons[doseMeta.reason]) || doseMeta.reason || '';
            badges.push(`<span class="text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md">⏭️ ${esc(t('skippedBadge', { reason: reasonTxt }, lang))}</span>`);
        }
        const invChips = formatInvChips(inv, lang);
        if (invChips) badges.push(invChips);

        const isLockedPast = isChecked && dateKey < todayKeyNow;
        const disabledAttr = (isFuture || isLockedPast) ? 'disabled' : '';
        const disabledClasses = disabledAttr ? 'opacity-40 cursor-not-allowed' : '';
        const swipeActionLabel = isChecked ? t('swipeUndo', {}, lang) : t('swipeMarkDone', {}, lang);
        const justPopClass = uiState.lastCheckedKey === medKey ? 'dose-just-checked' : '';

        const wrap = document.createElement('div');
        wrap.className = 'dose-swipe-wrap';
        wrap.dataset.medKey = medKey;
        wrap.dataset.medId = med.id;
        wrap.dataset.locked = disabledAttr ? '1' : '0';

        const warningHtml = med.warning
            ? `<div class="bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800/60 text-rose-700 dark:text-rose-300 text-xs font-bold px-3 py-1.5 rounded-xl">${esc(med.warning)}</div>`
            : '';
        const badgesHtml = badges.length
            ? `<div class="flex flex-wrap gap-1.5 pt-0.5">${badges.join('')}</div>`
            : '';

        wrap.innerHTML = `
            <div class="dose-swipe-bg" aria-hidden="true">
                <span>${esc(swipeActionLabel)}</span>
                <span>${esc(swipeActionLabel)}</span>
            </div>
            <div class="dose-swipe-card ${justPopClass} p-4 rounded-3xl border flex flex-col gap-2 ${isChecked ? 'bg-emerald-50/75 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800/60' : isSkipped ? 'bg-slate-100/80 dark:bg-slate-800/60 border-slate-300 dark:border-slate-700' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 shadow-sm'}">
                <div class="flex items-center justify-between gap-2">
                    <div class="flex items-center gap-3.5 flex-1 cursor-pointer min-w-0" role="button" tabindex="0" data-action="open-detail" data-id="${esc(med.id)}" data-med-key="${esc(medKey)}">
                        <div class="w-11 h-11 rounded-2xl ${isChecked ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300' : 'bg-indigo-50 dark:bg-slate-800 text-[var(--color-primary)] dark:text-indigo-300'} flex items-center justify-center text-base font-bold shrink-0">${medIcon(med)}</div>
                        <div class="min-w-0">
                            <h4 class="font-bold text-sm text-slate-900 dark:text-slate-100 truncate ${isChecked ? 'line-through text-slate-500 dark:text-slate-400' : ''}">${esc(med.name)}</h4>
                            <p class="text-xs text-[var(--color-primary)] dark:text-indigo-300 font-medium">${esc(doseLine)}</p>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 shrink-0">
                        ${isLockedPast ? `<span class="text-slate-500 dark:text-slate-400" aria-hidden="true">${ICONS.lock}</span>` : ''}
                        <label class="touch-target flex items-center justify-center cursor-pointer">
                            <input type="checkbox" ${isChecked ? 'checked' : ''} aria-label="${esc(med.name)}" data-action="toggle-med" data-med-key="${esc(medKey)}" ${disabledAttr} class="w-6 h-6 accent-[var(--color-primary)] rounded-lg border-slate-300 cursor-pointer ${disabledClasses}">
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
    document.getElementById('progress-text-label').innerText = `(${completedCount}/${meds.length}) ${percent}%`;
    const bar = document.getElementById('progress-bar');
    bar.style.width = `${percent}%`;
    bar.className = (complete ? 'bg-emerald-600' : 'bg-[var(--color-primary)]') + ' h-3 rounded-full transition-all duration-500';
    const barWrap = document.getElementById('progress-bar-wrap');
    if (barWrap) barWrap.setAttribute('aria-valuenow', String(percent));

    const streak = computeStreak({ startDate });
    const chip = document.getElementById('streak-chip');
    if (isModuleEnabled('streak') && streak >= 1) {
        chip.innerText = t('streakLine', { days: daysWord(streak, lang) }, lang);
        chip.classList.remove('hidden');
        chip.classList.add('inline-block');
    } else {
        chip.innerText = '';
        chip.classList.remove('inline-block');
        chip.classList.add('hidden');
    }
    const isTodayView = dateKey === getDateKey(new Date());
    const justCompleted = uiState.celebrateNext && isTodayView && complete;
    uiState.celebrateNext = false;
    renderCelebration(isTodayView, meds.length, completedCount, streak, justCompleted);

    updateMissedBadge();
    updateInventoryAlert();
    renderWaterCard();
    renderMetricsCard();
    renderUpcoming();
    updateApptAlert();
    updateBackupReminder();
    renderWeeklySummary();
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
    uiState.celebrateNext = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    renderDailyView();
    uiShell.updateInboxBadge?.();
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

export function toggleMed(medId) {
    const lang = getLang();
    if (isFutureDate(uiState.currentDate)) {
        showToast(t('toastFutureLocked', {}, lang), '⚠️');
        renderDailyView();
        return;
    }
    const state = readJSON(`meds_${getDateKey(uiState.currentDate)}`, {});
    const willCheck = !state[medId];

    if (!willCheck && getDateKey(uiState.currentDate) < getDateKey(new Date())) {
        showToast(t('toastPastLocked', {}, lang), '🔒');
        renderDailyView();
        return;
    }

    const medObj = getMedsForDate(uiState.currentDate).find(m => (m.key || m.id) === medId);
    if (medObj && medObj.confirm && willCheck) {
        uiShell.showCustomConfirm(
            t('confirmDoseTitle', {}, lang),
            t('confirmDoseText', { name: medObj.name }, lang),
            () => { applyToggle(medId); },
            t('confirmDoseYes', {}, lang),
            false
        );
        return;
    }
    applyToggle(medId);
}

export function completeSlotDoses(slotOrder) {
    const lang = getLang();
    if (isFutureDate(uiState.currentDate)) {
        showToast(t('toastFutureLocked', {}, lang), '⚠️');
        return;
    }
    const dateKey = getDateKey(uiState.currentDate);
    const before = dayStats(uiState.currentDate);
    const savedState = readJSON(`meds_${dateKey}`, {});
    const slotMeds = getMedsForDate(uiState.currentDate).filter(m => m.order === slotOrder);
    let completed = 0;
    let hasSensitivePending = false;

    slotMeds.forEach(med => {
        const medKey = med.key || med.id;
        if (savedState[medKey]) return;
        const meta = getDoseMeta(dateKey, medKey);
        if (meta && meta.status === 'skipped') return;
        if (med.confirm) {
            hasSensitivePending = true;
            return;
        }
        applyDoseTaken(dateKey, med, true);
        completed++;
    });

    if (!completed) {
        if (hasSensitivePending) showToast(t('toastSlotSkippedSensitive', {}, lang), '⚠️');
        return;
    }

    try { navigator.vibrate && navigator.vibrate(18); } catch {}
    const after = dayStats(uiState.currentDate);
    uiState.celebrateNext = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    renderDailyView();
    uiShell.updateInboxBadge?.();
    const msg = hasSensitivePending
        ? `${t('toastSlotCompleted', {}, lang)} ${t('toastSlotSkippedSensitive', {}, lang)}`
        : t('toastSlotCompleted', {}, lang);
    showToast(msg, '✅');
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
