import {
    CELEBRATION_MSGS,
    CHIP_LABELS,
    CHIP_ORDER,
    DAY_NAMES,
    DEFAULT_TIMES,
    FONT_SCALES,
    FOOTER_TIPS,
    MED_TYPES,
    MONTH_NAMES,
    SECTIONS,
    SLOT_LABEL,
    SUB_ROTATE,
    TAB_GROUPS,
    TABS
} from './constants.js';
import { applyBackupSnapshot, buildBackupCode, decodeBackupCode } from './backup.js';
import { canShare, shareText } from './native.js';
import {
    checkDueWeb,
    disableNotifications,
    enableNotifications,
    getNotifyHealthStatus,
    notifyEnabled,
    notifyEnv,
    openExactAlarmSettings,
    rem2On,
    syncReminders,
    testNotification
} from './notifications.js';
import { buildDoctorReport, pctOf } from './reports.js';
import {
    apptDateTime,
    computeStats,
    computeStreak,
    dayStats,
    getAppointments,
    getMedsForDate,
    getMedsForWeekday,
    nextOccurrence
} from './schedule.js';
import {
    dayLabel,
    daysBetween,
    daysWord,
    esc,
    fmtKey,
    getDateKey,
    getFontLevel,
    getHijriOffset,
    getStartDate,
    getUserName,
    guessType,
    hijriText,
    isFutureDate,
    medIcon,
    readArr,
    readJSON,
    relDays,
    safeSet,
    setStartDate
} from './storage.js';

let currentDate = new Date();
let calendarDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
let isDark = localStorage.getItem('darkMode') === 'true';
let currentView = 'daily';
let editingNoteId = null;
let editingApptId = null;
let missedTargetDate = null;
let toastTimer = null;
let celebrateNext = false;
let importPrev = '';
let idleTimer = null;
let isIdle = false;

let addMode = 'daily';
let addSlots = [1];
let addTimes = {};
let editingMedId = null;
let addDays = [];

if (isDark) document.documentElement.classList.add('dark');

export function showToast(message, icon = '✨') {
    const toast = document.getElementById('toast-notification');
    document.getElementById('toast-message').innerText = message;
    document.getElementById('toast-icon').innerText = icon;
    toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.classList.add('hidden'); }, 3000);
}

function showCustomConfirm(title, text, onYesCallback, yesLabel = 'نعم، حذف', danger = true) {
    document.getElementById('confirm-title').innerText = title;
    document.getElementById('confirm-text').innerText = text;
    const yesBtn = document.getElementById('confirm-yes-btn');
    yesBtn.innerText = yesLabel;
    yesBtn.className = 'flex-1 text-white font-bold py-2.5 rounded-2xl text-xs shadow-md transition ' +
        (danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700');
    document.getElementById('custom-confirm-modal').classList.remove('hidden');
    yesBtn.onclick = function () {
        closeCustomConfirm();
        onYesCallback();
    };
}

function closeCustomConfirm() {
    document.getElementById('custom-confirm-modal').classList.add('hidden');
}

function cancelCustomConfirm() {
    closeCustomConfirm();
    renderDailyView();
}

function setTheme(dark) {
    isDark = dark;
    document.documentElement.classList.toggle('dark', dark);
    safeSet('darkMode', String(dark));
    updateThemeButtons();
}

function updateThemeButtons() {
    [['theme-dark', true], ['theme-light', false]].forEach(([id, d]) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.className = 'flex-1 py-2.5 rounded-2xl text-xs font-bold ' +
            (isDark === d ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300');
    });
}

export function applyFontScale() {
    document.documentElement.style.setProperty('--fs', String(FONT_SCALES[getFontLevel()]));
}

function updateFontButtons() {
    [1, 2, 3].forEach(l => {
        const btn = document.getElementById('font-' + l);
        if (!btn) return;
        btn.className = 'flex-1 py-2.5 rounded-2xl font-bold ' +
            (getFontLevel() === l ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300') +
            ' ' + ({ 1: 'text-xs', 2: 'text-sm', 3: 'text-base' })[l];
    });
}

function setFontScale(l) {
    safeSet('wellness_font_scale', String(l));
    applyFontScale();
    updateFontButtons();
    showToast('تم تغيير حجم الخط!', '🔠');
}

function clearBackupBoxes() {
    const ex = document.getElementById('export-code-box');
    const im = document.getElementById('import-code-box');
    const info = document.getElementById('backup-info');
    if (ex) ex.value = '';
    if (im) im.value = '';
    if (info) info.innerText = '';
    importPrev = '';
}

function toggleSection(id, force) {
    clearBackupBoxes();
    const body = document.getElementById('sec-' + id);
    if (!body) return;
    const willOpen = force === true || body.classList.contains('hidden');
    SECTIONS.forEach(x => {
        document.getElementById('sec-' + x).classList.add('hidden');
        document.getElementById('chev-' + x).style.transform = '';
    });
    if (!willOpen) return;
    body.classList.remove('hidden');
    document.getElementById('chev-' + id).style.transform = 'rotate(180deg)';
    if (id === 'guide') renderGuide();
    if (id === 'notify') {
        renderNotifyStatus();
        document.getElementById('rem2-check').checked = rem2On();
    }
    if (id === 'stats') renderStats();
    if (id === 'motion') updateMotionButtons();
    if (id === 'hijri') updateHijriModal();
    if (id === 'theme') updateThemeButtons();
    if (id === 'font') updateFontButtons();
    if (id === 'name') document.getElementById('user-name-input').value = getUserName();
}

function openSettings(section) {
    switchView('settings');
    toggleSection(section, true);
}

function updateNav(v) {
    const ids = ['daily', 'meds', 'monthly', 'appointments', 'settings'];
    const map = { weekly: 'monthly', notes: 'appointments' };
    const active = map[v] || v;
    ids.forEach(id => {
        const el = document.getElementById('nav-' + id);
        if (el) el.className = 'relative z-10 flex-1 py-1.5 transition-colors duration-300 ' + (id === active ? 'text-white' : 'text-slate-400');
    });
    const i = Math.max(0, ids.indexOf(active));
    document.getElementById('nav-indicator').style.right = `calc(6px + ${i} * (100% - 12px) / 5)`;
}

function fillTabs(v) {
    const g = TAB_GROUPS[v];
    const slot = g && document.querySelector('#view-' + v + ' .tabs-slot');
    if (!slot) return;
    slot.innerHTML = '<div class="flex gap-1.5 bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200/60 dark:border-slate-800">' +
        TABS[g].map(([id, label]) => `<button type="button" data-action="switch-view" data-view="${id}" class="flex-1 py-2 rounded-xl text-xs font-bold ${id === v ? 'bg-blue-600 text-white' : 'text-slate-500 dark:text-slate-300'}">${label}</button>`).join('') + '</div>';
}

export function switchView(viewName) {
    currentView = viewName;
    clearBackupBoxes();
    ['daily', 'weekly', 'monthly', 'notes', 'settings', 'appointments', 'meds'].forEach(v => {
        document.getElementById(`view-${v}`).classList.add('hidden');
    });
    const shown = document.getElementById(`view-${viewName}`);
    shown.classList.remove('hidden');
    shown.classList.remove('view-enter');
    void shown.offsetWidth;
    shown.classList.add('view-enter');
    if (viewName === 'daily') renderDailyView();
    if (viewName === 'weekly') renderWeeklyAccordion();
    if (viewName === 'monthly') {
        calendarDate = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
        renderCalendar();
    }
    if (viewName === 'notes') initNotesView();
    if (viewName === 'meds') renderMedsList();
    fillTabs(viewName);
    updateNav(viewName);
    if (viewName === 'appointments') initApptView();
}

function changeDay(amount) {
    currentDate.setDate(currentDate.getDate() + amount);
    renderDailyView();
}

function goToToday() {
    currentDate = new Date();
    renderDailyView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function greetingForNow() {
    const h = new Date().getHours();
    if (h >= 5 && h < 12) return 'صباح الخير ☀️';
    if (h >= 12 && h < 17) return 'طاب نهارك 🌤️';
    if (h >= 17 && h < 21) return 'مساء الخير 🌇';
    return 'ليلة هادئة 🌙';
}

function updateMissedBadge() {
    const badge = document.getElementById('missed-badge');
    const now = new Date();
    const hour = now.getHours();
    const startDate = getStartDate();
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
            if (state[m.key || m.id]) return;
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
        const label = i === 0 ? 'اليوم' : i === 1 ? 'أمس' : `${DAY_NAMES[d.getDay()]} ${dd}/${mm}`;
        lines.push(`${label}: ${names.join('، ')}`);
    }

    if (!firstMissed) {
        badge.classList.add('hidden');
        missedTargetDate = null;
        return;
    }
    missedTargetDate = firstMissed;
    document.getElementById('missed-badge-text').innerText = lines.join('\n');
    badge.classList.remove('hidden');
}

function goToMissedDay() {
    if (!missedTargetDate) return;
    currentDate = new Date(missedTargetDate);
    renderDailyView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function launchConfetti(host) {
    try { navigator.vibrate && navigator.vibrate([40, 60, 40]); } catch {}
    try { if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; } catch {}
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
    if (!isToday || total === 0 || done < total) {
        box.innerHTML = '';
        return;
    }
    const idx = Math.max(0, daysBetween(getStartDate(), new Date())) % CELEBRATION_MSGS.length;
    const streakLine = streak >= 2
        ? `<p class="text-[11px] opacity-90">🔥 ${daysWord(streak)} من الالتزام الكامل المتواصل</p>`
        : '';
    box.innerHTML = `
        <div id="celebration-inner" class="relative overflow-hidden bg-gradient-to-r from-emerald-500 to-teal-500 rounded-3xl p-4 text-white shadow-md space-y-1 ${justCompleted ? 'pop-in' : ''}">
            <div class="calli text-xl leading-relaxed">${CELEBRATION_MSGS[idx]}</div>
            ${streakLine}
        </div>`;
    if (justCompleted) launchConfetti(document.getElementById('celebration-inner'));
}

function renderWeeklySummary() {
    const box = document.getElementById('weekly-summary');
    const now = new Date();
    const startDate = getStartDate();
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
    const mood = pct >= 90 ? 'أداء ممتاز 🌟' : pct >= 70 ? 'التزام جيد 👍' : 'يمكنك التحسّن، ابدأ بخطوة اليوم 💪';
    box.innerHTML = `<div class="bg-white dark:bg-slate-900 p-4 rounded-3xl shadow-sm border border-slate-200/60 dark:border-slate-800 space-y-3">
        <div class="flex justify-between items-center"><h3 class="font-black text-xs text-slate-800 dark:text-slate-100">خلاصة الأسبوع <button type="button" data-action="open-settings" data-section="stats" class="text-[10px] text-violet-500 font-bold mr-2">تفاصيل ←</button></h3><span class="calli text-2xl bg-gradient-to-l from-violet-500 to-blue-500 bg-clip-text text-transparent">${pct}%</span></div>
        <div class="flex items-end justify-between gap-1.5 h-14">${cols.map(c => {
            const p = c.st.total ? c.st.done / c.st.total : 0;
            const color = !c.st.total ? 'bg-slate-200 dark:bg-slate-700' : p === 1 ? 'bg-emerald-500' : c.i === 0 ? 'bg-amber-400' : 'bg-rose-400';
            return `<div class="flex-1 flex flex-col items-center gap-1"><div class="w-full rounded-md ${color}" style="height:${6 + Math.round(34 * p)}px"></div><span class="text-[9px] text-slate-400">${CHIP_LABELS[c.d.getDay()]}</span></div>`;
        }).join('')}</div>
        <p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">أكملت ${done} من ${total} جرعة${missed ? ' • فاتتك ' + missed : ''} — ${mood}</p></div>`;
}

function renderUpcoming() {
    const box = document.getElementById('upcoming-card');
    if (!box) return;
    const now = new Date();
    const startDate = getStartDate();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const tMeds = getMedsForDate(tomorrow, { startDate });
    const tomorrowText = tMeds.length ? tMeds.map(m => medIcon(m) + ' ' + esc(m.name)).join('، ') : 'لا توجد أدوية مجدولة';

    const rows = [];

    const nextAppt = getAppointments()
        .map(a => ({ a, dt: apptDateTime(a) }))
        .filter(x => x.dt > now && daysBetween(getDateKey(now), x.dt) >= 2)
        .sort((x, y) => x.dt - y.dt)[0];
    if (nextAppt) {
        const di = daysBetween(getDateKey(now), nextAppt.dt);
        rows.push({ icon: '🩺', label: nextAppt.a.note || 'موعد طبي', right: `${relDays(di)} · ${dayLabel(nextAppt.dt)} ${nextAppt.a.time}` });
    }

    readArr('customMeds')
        .filter(m => m.schedule && m.schedule.type !== 'daily' && !(m.schedule.type === 'weekdays' && m.days && m.days.length === 7))
        .slice(0, 4)
        .forEach(m => {
            const n = nextOccurrence(m.id, { now, startDate });
            if (n) rows.push({ icon: medIcon(m), label: m.name, right: `${relDays(n.i)} · ${dayLabel(n.d)}` });
        });

    readArr('customMeds').forEach(m => {
        if (!m.durationDays || !m.startDate) return;
        const idx = daysBetween(m.startDate, now);
        if (idx < 0 || idx >= m.durationDays) return;
        const left = m.durationDays - idx - 1;
        rows.push({ icon: medIcon(m), label: m.name, right: left === 0 ? 'آخر يوم اليوم' : `باقٍ ${daysWord(left)}` });
    });

    box.innerHTML = `
        <div class="bg-white dark:bg-slate-900 p-4 rounded-3xl shadow-sm border border-slate-200/60 dark:border-slate-800 space-y-3">
            <h3 class="font-black text-xs text-slate-800 dark:text-slate-100">قادم قريباً</h3>
            <div class="bg-blue-50 dark:bg-blue-900/20 rounded-2xl p-3 text-[11px] leading-relaxed">
                <span class="font-black text-blue-600 dark:text-blue-400">غداً (${DAY_NAMES[tomorrow.getDay()]}):</span>
                <span class="text-slate-600 dark:text-slate-300">${tomorrowText}</span>
            </div>
            ${rows.map(r => `
                <div class="flex justify-between items-center gap-3 text-[11px]">
                    <span class="font-bold text-slate-700 dark:text-slate-200">${r.icon} ${esc(r.label)}</span>
                    <span class="text-blue-600 dark:text-blue-400 font-medium text-left">${esc(r.right)}</span>
                </div>`).join('')}
        </div>`;
}

function updateApptAlert() {
    const box = document.getElementById('appt-alert');
    if (!box) return;
    const now = new Date();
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
        <button type="button" data-action="switch-view" data-view="appointments" class="w-full text-right bg-amber-50 dark:bg-amber-950/30 border-2 border-amber-300 dark:border-amber-700/60 rounded-3xl p-3.5 space-y-1 shadow-sm">
            <div class="flex items-center gap-2 text-xs font-black text-amber-700 dark:text-amber-300"><span>🩺</span><span>${stage === 'today' ? 'موعدك الطبي اليوم' : 'تذكير: موعد طبي غداً'}</span></div>
            <div class="text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">${esc(a.note || 'موعد طبي')} — ${stage === 'today' ? 'الساعة ' + esc(a.time) : dayLabel(dt) + ' الساعة ' + esc(a.time)}</div>
        </button>`).join('');
    box.classList.remove('hidden');
}

function updateBackupReminder() {
    const box = document.getElementById('backup-reminder');
    if (!box) return;
    const now = new Date();
    if (localStorage.getItem('wellness_backup_snooze') === getDateKey(now)) {
        box.classList.add('hidden');
        return;
    }
    const last = parseInt(localStorage.getItem('wellness_last_backup'), 10);
    let days;
    let text;
    if (Number.isFinite(last)) {
        days = Math.floor((now.getTime() - last) / 86400000);
        text = `لم تنسخ بياناتك احتياطياً منذ ${daysWord(days)}.`;
    } else {
        days = daysBetween(getStartDate(), now);
        text = 'لم تنسخ بياناتك احتياطياً بعد.';
    }
    if (days < 7) {
        box.classList.add('hidden');
        return;
    }
    box.innerHTML = `
        <div class="bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/50 rounded-3xl p-3.5 space-y-2">
            <div class="flex items-center gap-2 text-xs font-black text-sky-700 dark:text-sky-300"><span>💾</span><span>تذكير بالنسخ الاحتياطي</span></div>
            <p class="text-[11px] text-sky-800 dark:text-sky-200 leading-relaxed">${text} بياناتك محفوظة داخل التطبيق فقط وقد تضيع عند مسح بياناته.</p>
            <div class="flex gap-2">
                <button type="button" data-action="open-settings" data-section="backup" class="flex-1 bg-sky-600 text-white font-bold py-2 rounded-xl text-xs">انسخ الآن</button>
                <button type="button" data-action="snooze-backup" class="px-4 bg-white/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold py-2 rounded-xl text-xs">لاحقاً</button>
            </div>
        </div>`;
    box.classList.remove('hidden');
}

function snoozeBackup() {
    safeSet('wellness_backup_snooze', getDateKey(new Date()));
    updateBackupReminder();
}

async function checkNotifyHealth() {
    const box = document.getElementById('health-alert');
    if (!box) return;
    const status = await getNotifyHealthStatus();
    if (!status) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    box.innerHTML = `<div class="bg-rose-50 dark:bg-rose-950/30 border-2 border-rose-300 dark:border-rose-800/60 rounded-3xl p-3.5 space-y-2">
        <div class="flex items-center gap-2 text-xs font-black text-rose-700 dark:text-rose-300"><span>🚨</span><span>تنبيهاتك معرّضة للتوقف</span></div>
        <p class="text-[11px] text-rose-800 dark:text-rose-200 leading-relaxed">${esc(status.msg)}</p>
        <div class="flex gap-2"><button type="button" data-action="${status.action}" class="flex-1 bg-rose-600 text-white font-bold py-2 rounded-xl text-xs">${esc(status.label)}</button><button type="button" data-action="snooze-health" class="px-3 bg-white/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold py-2 rounded-xl text-xs">تأجيل 6 ساعات</button></div></div>`;
    box.classList.remove('hidden');
}

function snoozeHealth() {
    safeSet('wellness_health_snooze', String(Date.now() + 6 * 3600000));
    checkNotifyHealth();
}

export function renderDailyView() {
    const startDate = getStartDate();
    const dayName = DAY_NAMES[currentDate.getDay()];
    document.getElementById('current-day-name').innerText = dayName;
    document.getElementById('header-day-tag').innerText = dayName;

    const d = String(currentDate.getDate()).padStart(2, '0');
    const m = String(currentDate.getMonth() + 1).padStart(2, '0');
    const y = currentDate.getFullYear();
    document.getElementById('current-date-string').innerText = `${d}/${m}/${y}`;
    document.getElementById('hijri-date').innerText = hijriText(currentDate);

    const dateKey = getDateKey(currentDate);
    const beforeStart = dateKey < startDate;

    const greetEl = document.getElementById('greeting-text');
    if (dateKey === getDateKey(new Date())) {
        const uname = getUserName();
        greetEl.innerText = greetingForNow().replace(/ (\S+)$/, uname ? ' يا ' + uname + ' $1' : ' $1');
        greetEl.classList.remove('hidden');
    } else {
        greetEl.classList.add('hidden');
    }

    const todayInd = document.getElementById('today-indicator');
    if (dateKey === getDateKey(new Date())) {
        todayInd.innerHTML = '<span class="text-[11px] font-black text-white bg-blue-600 px-3.5 py-0.5 rounded-full">اليوم</span>';
    } else {
        todayInd.innerHTML = '<button type="button" data-action="go-today" class="text-[11px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/40 px-3 py-1 rounded-full">↩ العودة إلى اليوم</button>';
    }

    const insightTitle = document.getElementById('insight-title');
    const insightText = document.getElementById('insight-text');
    if (beforeStart) {
        insightTitle.innerText = 'قبل بداية العلاج';
        insightText.innerText = 'لا توجد جرعات قبل أول يوم لك في التطبيق.';
    }

    const container = document.getElementById('medications-container');
    container.innerHTML = '';

    const meds = getMedsForDate(currentDate, { startDate });
    const savedState = readJSON(`meds_${dateKey}`, {});
    let completedCount = 0;
    const isFuture = isFutureDate(currentDate);
    const todayKeyNow = getDateKey(new Date());

    if (!beforeStart) {
        insightTitle.innerText = meds.length ? 'جدول اليوم' : 'ابدأ رحلتك';
        insightText.innerText = meds.length
            ? `عدد جرعات اليوم: ${meds.length} • المكتمل: ${meds.filter(item => savedState[item.key || item.id]).length}`
            : 'أضف أدويتك من قائمة "الأدوية" ليبدأ التطبيق بتذكيرك.';
    }

    if (beforeStart) {
        container.innerHTML = `<div class="bg-white dark:bg-slate-900 p-8 rounded-3xl text-center text-xs text-slate-400 border border-slate-200/60 dark:border-slate-800 leading-relaxed">العلاج لم يبدأ بعد في هذا اليوم.<br>تاريخ البداية: ${fmtKey(startDate)}</div>`;
    } else if (meds.length === 0 && readArr('customMeds').length === 0) {
        container.innerHTML = `<div class="bg-gradient-to-br from-indigo-600 via-violet-600 to-purple-500 text-white rounded-3xl p-6 text-center space-y-3 shadow-md">
            <div class="text-4xl">👋</div>
            <h3 class="calli text-2xl">مرحباً بك في Wellness</h3>
            <p class="text-[12px] opacity-90 leading-relaxed">لم تضف أي دواء بعد. ابدأ بإضافة أدويتك ليرتّب لك التطبيق جدولك ويذكّرك بجرعاتك.</p>
            <div class="flex gap-2 pt-1">
                <button type="button" data-action="open-add-modal" class="flex-1 bg-white text-violet-700 font-black py-2.5 rounded-2xl text-xs">➕ أضف دواءك الأول</button>
                <button type="button" data-action="open-settings" data-section="guide" class="flex-1 bg-white/20 text-white font-bold py-2.5 rounded-2xl text-xs">📖 كيف يعمل؟</button>
            </div></div>`;
    } else if (meds.length === 0) {
        container.innerHTML = `<div class="bg-white dark:bg-slate-900 p-8 rounded-3xl text-center text-xs text-slate-400 border border-slate-200/60 dark:border-slate-800">لا توجد أدوية مجدولة لهذا اليوم.</div>`;
    }

    const groupMeta = { 1: ['🌅', 'صباحاً'], 2: ['☀️', 'منتصف النهار'], 3: ['🌙', 'قبل النوم'] };
    const groupStats = {};
    meds.forEach(item => {
        const g = groupStats[item.order] || (groupStats[item.order] = { total: 0, done: 0 });
        g.total++;
        if (savedState[item.key || item.id]) g.done++;
    });
    let lastOrder = null;

    meds.forEach(med => {
        const medKey = med.key || med.id;
        const isChecked = savedState[medKey] || false;
        if (isChecked) completedCount++;

        if (med.order !== lastOrder) {
            lastOrder = med.order;
            const meta = groupMeta[med.order] || ['💊', med.timeStr];
            const gs = groupStats[med.order];
            const head = document.createElement('div');
            head.className = 'flex items-center gap-2 px-1 pt-1 text-[11px] font-black text-slate-400';
            head.innerHTML = `<span>${meta[0]}</span><span>${meta[1]}</span><span class="text-blue-500">(${gs.done}/${gs.total})</span><span class="flex-1 h-px bg-slate-200 dark:bg-slate-800"></span>`;
            container.appendChild(head);
        }

        let doseLine = `${med.dose} • ${med.timeStr}`;
        if (med.durationDays) {
            const idx = daysBetween(med.startDate, currentDate) + 1;
            doseLine += ` • اليوم ${idx} من ${med.durationDays}`;
        }

        const card = document.createElement('div');
        card.className = `p-4 rounded-3xl border transition-all cursor-pointer flex flex-col gap-2.5 ${isChecked ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50' : 'bg-white dark:bg-slate-900 border-slate-200/60 dark:border-slate-800 shadow-sm'}`;

        const warningHtml = med.warning
            ? `<div class="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 text-rose-600 dark:text-rose-400 text-[11px] font-bold px-3 py-1.5 rounded-xl">${esc(med.warning)}</div>`
            : '';

        const disabledAttr = (isFuture || (isChecked && dateKey < todayKeyNow)) ? 'disabled' : '';
        const disabledClasses = disabledAttr ? 'opacity-40 cursor-not-allowed' : '';

        card.innerHTML = `
            <div class="flex items-center justify-between">
                <div class="flex items-center gap-3.5 flex-1" data-action="open-detail" data-id="${esc(med.id)}">
                    <div class="w-10 h-10 rounded-2xl ${isChecked ? 'bg-emerald-100 text-emerald-600' : 'bg-blue-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400'} flex items-center justify-center text-sm font-bold shadow-inner">${medIcon(med)}</div>
                    <div>
                        <h4 class="font-bold text-xs sm:text-sm text-slate-800 dark:text-slate-100 ${isChecked ? 'line-through text-slate-400 dark:text-slate-500' : ''}">${esc(med.name)}</h4>
                        <p class="text-[11px] text-blue-600 dark:text-blue-400 font-medium">${esc(doseLine)}</p>
                    </div>
                </div>
                <div class="flex items-center gap-2">
                    ${(isChecked && dateKey < todayKeyNow) ? '<span class="text-xs" title="مؤكدة ومقفلة">🔒</span>' : ''}
                    <input type="checkbox" ${isChecked ? 'checked' : ''} data-action="toggle-med" data-med-key="${esc(medKey)}" ${disabledAttr} class="w-6 h-6 text-blue-600 rounded-lg border-slate-300 focus:ring-blue-500 cursor-pointer ${disabledClasses}">
                </div>
            </div>
            ${warningHtml}
        `;
        container.appendChild(card);
    });

    const percent = meds.length > 0 ? Math.round((completedCount / meds.length) * 100) : 0;
    const complete = meds.length > 0 && completedCount === meds.length;
    document.getElementById('progress-text-label').innerText = `(${completedCount}/${meds.length}) ${percent}%`;
    const bar = document.getElementById('progress-bar');
    bar.style.width = `${percent}%`;
    bar.className = (complete ? 'bg-gradient-to-l from-emerald-400 to-teal-500' : 'bg-gradient-to-l from-blue-500 to-violet-500') + ' h-3 rounded-full transition-all duration-700';

    const streak = computeStreak({ startDate });
    const chip = document.getElementById('streak-chip');
    if (streak >= 1) {
        chip.innerText = `🔥 ${daysWord(streak)} من الالتزام الكامل`;
        chip.classList.remove('hidden');
    } else {
        chip.classList.add('hidden');
    }
    const isTodayView = dateKey === getDateKey(new Date());
    const justCompleted = celebrateNext && isTodayView && complete;
    celebrateNext = false;
    renderCelebration(isTodayView, meds.length, completedCount, streak, justCompleted);

    updateMissedBadge();
    renderUpcoming();
    updateApptAlert();
    updateBackupReminder();
    renderWeeklySummary();
}

function applyToggle(medId) {
    const dateKey = getDateKey(currentDate);
    const before = dayStats(currentDate);
    const savedState = readJSON(`meds_${dateKey}`, {});
    savedState[medId] = !savedState[medId];
    safeSet(`meds_${dateKey}`, JSON.stringify(savedState));
    const after = dayStats(currentDate);
    celebrateNext = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    renderDailyView();
}

function toggleMed(medId) {
    if (isFutureDate(currentDate)) {
        showToast('عذراً، لا يمكن تأشير أدوية لم يحن تاريخها بعد!', '⚠️');
        renderDailyView();
        return;
    }
    const state = readJSON(`meds_${getDateKey(currentDate)}`, {});
    const willCheck = !state[medId];

    if (!willCheck && getDateKey(currentDate) < getDateKey(new Date())) {
        showToast('لا يمكن إلغاء تأشير جرعة تناولتها في يوم سابق.', '🔒');
        renderDailyView();
        return;
    }

    const medObj = getMedsForDate(currentDate).find(m => (m.key || m.id) === medId);
    if (medObj && medObj.confirm && willCheck) {
        showCustomConfirm('تأكيد الجرعة', `هل أخذت "${medObj.name}" الآن؟ تأكد أنك لم تأخذ هذه الجرعة من قبل.`, () => {
            applyToggle(medId);
        }, 'نعم، أخذتها', false);
        return;
    }
    applyToggle(medId);
}

function changeMonth(amount) {
    calendarDate = new Date(calendarDate.getFullYear(), calendarDate.getMonth() + amount, 1);
    renderCalendar();
}

function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    grid.innerHTML = '';
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();

    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const todayKey = getDateKey(new Date());
    const startDate = getStartDate();

    document.getElementById('calendar-month-year').innerText = `${MONTH_NAMES[month]} ${year}`;

    for (let i = 0; i < firstDayIndex; i++) {
        grid.appendChild(document.createElement('div'));
    }

    for (let d = 1; d <= totalDays; d++) {
        const tempDate = new Date(year, month, d);
        const key = getDateKey(tempDate);
        const meds = getMedsForDate(tempDate, { startDate });
        const isToday = key === todayKey;
        const isInjection = meds.some(m => m.schedule && m.schedule.type === 'monthly');

        let dotClass = 'bg-transparent';
        if (meds.length > 0) {
            const state = readJSON(`meds_${key}`, {});
            const done = meds.filter(m => state[m.key || m.id]).length;
            const allDone = done === meds.length;
            if (key < todayKey) dotClass = allDone ? 'bg-emerald-500' : 'bg-rose-500';
            else if (key === todayKey) dotClass = allDone ? 'bg-emerald-500' : 'bg-amber-400';
            else dotClass = 'bg-slate-400';
        }
        const ring = isInjection ? ' ring-2 ring-purple-500 ring-offset-1 dark:ring-offset-slate-800' : '';

        const cell = document.createElement('div');
        cell.className = `h-11 rounded-2xl flex flex-col items-center justify-center text-xs font-bold border transition cursor-pointer ${isToday ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30 text-blue-600' : 'border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-700 dark:text-slate-200 hover:border-blue-400'}`;
        cell.dataset.action = 'select-calendar-day';
        cell.dataset.dateKey = key;
        cell.innerHTML = `
            <span>${d}</span>
            <span class="w-2 h-2 rounded-full mt-1 ${dotClass}${ring}"></span>
        `;
        grid.appendChild(cell);
    }
}

function renderWeeklyAccordion() {
    const container = document.getElementById('weekly-accordion');
    container.innerHTML = '';

    [6, 0, 1, 2, 3, 4, 5].forEach(dow => {
        const meds = getMedsForWeekday(dow);

        const item = document.createElement('div');
        item.className = 'bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/60 dark:border-slate-800 p-4 shadow-sm';
        item.innerHTML = `
            <div class="flex justify-between items-center font-bold text-xs text-slate-800 dark:text-slate-100">
                <span>📅 ${DAY_NAMES[dow]}</span>
                <span class="text-blue-600 text-[11px] font-bold">${meds.length} أدوية</span>
            </div>
            <div class="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
                ${meds.map(m => `<div class="text-[11px] flex justify-between text-slate-600 dark:text-slate-300"><span>${medIcon(m)} ${esc(m.name)}</span><span class="text-blue-500 font-medium">${esc(m.timeStr)} - ${esc(m.dose)}</span></div>`).join('')}
            </div>
        `;
        container.appendChild(item);
    });

    readArr('customMeds').filter(m => m.schedule && (m.schedule.type === 'monthly' || m.schedule.type === 'interval')).forEach(m => {
        const note = document.createElement('div');
        note.className = 'bg-purple-50 dark:bg-purple-950/20 rounded-3xl border border-purple-200 dark:border-purple-800/40 p-4 text-[11px] font-bold text-purple-700 dark:text-purple-300';
        note.innerText = `${medIcon(m)} ${m.name}: ${m.desc}`;
        container.appendChild(note);
    });
}

function renderMedsList() {
    const box = document.getElementById('meds-list');
    const list = readArr('customMeds').sort((a, b) => a.order - b.order);
    if (list.length === 0) {
        box.innerHTML = '<div class="bg-white dark:bg-slate-900 p-8 rounded-3xl text-center text-xs text-slate-400 border border-slate-200/60 dark:border-slate-800 leading-relaxed">لا توجد أدوية بعد.<br>اضغط "إضافة دواء" لتبدأ.</div>';
        return;
    }
    box.innerHTML = list.map(m => {
        let badge = '';
        if (m.durationDays && m.startDate) {
            const idx = daysBetween(m.startDate, new Date());
            if (idx >= m.durationDays) badge = '<span class="text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-500 px-2 py-0.5 rounded-md">منتهي</span>';
            else if (idx < 0) badge = '<span class="text-[10px] font-bold bg-amber-100 text-amber-700 px-2 py-0.5 rounded-md">لم يبدأ</span>';
        }
        return `<div data-action="open-detail" data-id="${esc(m.id)}" class="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200/60 dark:border-slate-800 shadow-sm flex items-center gap-3.5 cursor-pointer">
            <div class="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-slate-800 flex items-center justify-center text-sm shrink-0">${medIcon(m)}</div>
            <div class="flex-1 min-w-0 space-y-0.5">
                <div class="flex items-center gap-2 flex-wrap"><h4 class="font-bold text-xs text-slate-800 dark:text-slate-100">${esc(m.name)}</h4>${badge}</div>
                <p class="text-[11px] text-blue-600 dark:text-blue-400 font-medium">${esc(m.dose)} • ${esc((m.slots || [m.order]).map(x => SLOT_LABEL[x]).join(' + '))}</p>
                <p class="text-[10px] text-slate-400 leading-relaxed">${esc(m.desc || '')}</p>
            </div></div>`;
    }).join('');
}

function renderGuide() {
    const container = document.getElementById('guide-container');
    const steps = [
        ['💊', 'from-blue-500 to-indigo-500', 'أضف أدويتك', 'من قائمة "الأدوية" اضغط ➕، واختر نوع الدواء والجرعة ووقته. ثم حدّد تكراره: يومياً، أو أياماً بعينها، أو شهرياً (مثل حقنة شهرية)، أو كل عدة أيام، مع مدة العلاج إن وُجدت.'],
        ['✅', 'from-emerald-500 to-teal-500', 'سجّل جرعاتك', 'أشّر كل دواء بعد تناوله. الجرعة المؤشرة في يوم سابق تُقفل حفاظاً على صحة السجل. وإن نسيت التسجيل فيمكنك تأشير الأيام الماضية في أي وقت.'],
        ['🔔', 'from-amber-500 to-orange-500', 'التنبيهات', 'حدّد ساعة كل جرعة عند إضافة الدواء، ثم فعّل التنبيهات من الإعدادات ليصلك إشعار في هاتفك في ساعتها، وكذلك لمواعيدك الطبية. وإن كانت نسختك لا تدعم إشعارات النظام فسيذكّرك التطبيق داخله عند فتحه.'],
        ['🔥', 'from-rose-500 to-pink-500', 'تابع التزامك', 'شريط الإنجاز يبيّن تقدّم يومك، والأيام المتواصلة تعدّ التزامك الكامل. وفي التقويم: نقطة خضراء لليوم المكتمل، وحمراء لما فاتك، وصفراء لليوم الجاري.'],
        ['🩺', 'from-violet-500 to-purple-500', 'المواعيد والملاحظات', 'سجّل مواعيدك الطبية فيظهر لك تنبيه بارز قبلها بيوم وفي صباحها. ودوّن أعراضك وملاحظاتك لتعود إليها عند مراجعة طبيبك.'],
        ['💾', 'from-sky-500 to-cyan-500', 'احفظ بياناتك', 'بياناتك محفوظة على جهازك فقط. ولّد كود النسخ الاحتياطي من "الإعدادات" كل أسبوع واحفظه في مكان آمن، لتستعيد كل شيء عند تغيير الهاتف أو مسح بيانات التطبيق.']
    ];
    container.innerHTML = steps.map((st, i) => `
        <div class="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200/60 dark:border-slate-800 shadow-sm flex gap-3.5">
            <div class="w-11 h-11 rounded-2xl bg-gradient-to-br ${st[1]} flex items-center justify-center text-lg shrink-0 shadow-md">${st[0]}</div>
            <div class="space-y-1"><h4 class="calli text-lg text-slate-800 dark:text-slate-100">${i + 1}. ${st[2]}</h4><p class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">${st[3]}</p></div>
        </div>`).join('') + `
        <button type="button" data-action="open-add-modal" class="w-full bg-gradient-to-r from-indigo-600 via-violet-600 to-purple-500 text-white font-black py-3 rounded-2xl text-xs shadow-md">ابدأ بإضافة دوائك الأول ➕</button>
        <p class="text-[10px] text-slate-400 text-center leading-relaxed px-4">⚕️ هذا التطبيق للتذكير والتنظيم فقط، ولا يغني عن استشارة الطبيب أو الصيدلي.</p>`;
}

function initNotesView() {
    document.getElementById('note-date-input').value = getDateKey(currentDate);
    resetNoteForm();
    renderNotesList();
}

function saveStructuredNote() {
    const dateVal = document.getElementById('note-date-input').value;
    const textVal = document.getElementById('note-text-input').value.trim();

    if (!dateVal || !textVal) {
        showToast('الرجاء إدخال التاريخ ونص الملاحظة!', '⚠️');
        return;
    }

    let notesList = readArr('wellness_structured_notes');

    if (editingNoteId) {
        notesList = notesList.map(n => n.id === editingNoteId ? { ...n, date: dateVal, text: textVal, updatedAt: Date.now() } : n);
        showToast('تم تحديث الملاحظة بنجاح!', '✏️');
    } else {
        notesList.push({ id: 'note_' + Date.now(), date: dateVal, text: textVal, createdAt: Date.now() });
        showToast('تم حفظ الملاحظة الجديدة!', '✅');
    }

    safeSet('wellness_structured_notes', JSON.stringify(notesList));
    resetNoteForm();
    renderNotesList();
}

function editNote(id) {
    const note = readArr('wellness_structured_notes').find(n => n.id === id);
    if (!note) return;

    editingNoteId = id;
    document.getElementById('note-date-input').value = note.date;
    document.getElementById('note-text-input').value = note.text;
    document.getElementById('note-form-title').innerText = 'تعديل الملاحظة';
    document.getElementById('btn-save-note').innerText = 'حفظ التعديلات';
    document.getElementById('btn-cancel-edit').classList.remove('hidden');
}

function deleteNote(id) {
    showCustomConfirm('حذف الملاحظة', 'هل أنت متأكد من رغبتك في حذف هذه الملاحظة نهائياً؟', () => {
        const notesList = readArr('wellness_structured_notes').filter(n => n.id !== id);
        safeSet('wellness_structured_notes', JSON.stringify(notesList));
        showToast('تم حذف الملاحظة.', '🗑️');
        resetNoteForm();
        renderNotesList();
    });
}

function resetNoteForm() {
    editingNoteId = null;
    document.getElementById('note-text-input').value = '';
    document.getElementById('note-form-title').innerText = 'إضافة ملاحظة جديدة';
    document.getElementById('btn-save-note').innerText = 'حفظ الملاحظة';
    document.getElementById('btn-cancel-edit').classList.add('hidden');
}

function renderNotesList() {
    const container = document.getElementById('notes-list-container');
    container.innerHTML = '';
    const notesList = readArr('wellness_structured_notes').sort((a, b) => new Date(b.date) - new Date(a.date));

    if (notesList.length === 0) {
        container.innerHTML = `<div class="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl">لا توجد ملاحظات سابقة محفوظة.</div>`;
        return;
    }

    notesList.forEach(n => {
        const item = document.createElement('div');
        item.className = 'bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-100 dark:border-slate-700/60 flex justify-between items-start gap-3 transition hover:border-blue-400';
        item.innerHTML = `
            <div class="flex-1 cursor-pointer" data-action="edit-note" data-id="${esc(n.id)}">
                <div class="flex items-center gap-2 mb-1">
                    <span class="text-[10px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300 px-2 py-0.5 rounded-md">${esc(n.date)}</span>
                    <span class="text-[10px] text-slate-400">(انقر للتعديل)</span>
                </div>
                <p class="text-xs text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">${esc(n.text)}</p>
            </div>
            <button type="button" data-action="delete-note" data-id="${esc(n.id)}" class="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition" title="حذف">
                <svg class="w-4 h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
            </button>
        `;
        container.appendChild(item);
    });
}

function initApptView() {
    resetApptForm();
    renderApptList();
}

function resetApptForm() {
    editingApptId = null;
    document.getElementById('appt-date-input').value = getDateKey(new Date());
    document.getElementById('appt-time-input').value = '09:00';
    document.getElementById('appt-note-input').value = '';
    document.getElementById('appt-form-title').innerText = 'إضافة موعد طبي';
    document.getElementById('btn-save-appt').innerText = 'حفظ الموعد';
    document.getElementById('btn-cancel-appt').classList.add('hidden');
}

function saveAppointment() {
    const date = document.getElementById('appt-date-input').value;
    const time = document.getElementById('appt-time-input').value;
    const note = document.getElementById('appt-note-input').value.trim();
    if (!date || !time) {
        showToast('الرجاء إدخال تاريخ الموعد وساعته!', '⚠️');
        return;
    }
    let list = getAppointments();
    if (editingApptId) {
        list = list.map(a => a.id === editingApptId ? { ...a, date, time, note } : a);
        showToast('تم تحديث الموعد!', '✏️');
    } else {
        list.push({ id: 'appt_' + Date.now(), date, time, note });
        showToast('تم حفظ الموعد!', '🩺');
    }
    safeSet('wellness_appointments', JSON.stringify(list));
    resetApptForm();
    renderApptList();
    updateApptAlert();
    renderUpcoming();
}

function editAppointment(id) {
    const a = getAppointments().find(x => x.id === id);
    if (!a) return;
    editingApptId = id;
    document.getElementById('appt-date-input').value = a.date;
    document.getElementById('appt-time-input').value = a.time;
    document.getElementById('appt-note-input').value = a.note || '';
    document.getElementById('appt-form-title').innerText = 'تعديل الموعد';
    document.getElementById('btn-save-appt').innerText = 'حفظ التعديلات';
    document.getElementById('btn-cancel-appt').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function deleteAppointment(id) {
    showCustomConfirm('حذف الموعد', 'هل تريد حذف هذا الموعد نهائياً؟', () => {
        const list = getAppointments().filter(a => a.id !== id);
        safeSet('wellness_appointments', JSON.stringify(list));
        showToast('تم حذف الموعد.', '🗑️');
        resetApptForm();
        renderApptList();
        updateApptAlert();
        renderUpcoming();
    });
}

function renderApptList() {
    const container = document.getElementById('appt-list-container');
    const now = new Date();
    const todayKey = getDateKey(now);
    const all = getAppointments().map(a => ({ a, dt: apptDateTime(a) }));
    const upcoming = all.filter(x => x.dt >= now).sort((x, y) => x.dt - y.dt);
    const past = all.filter(x => x.dt < now).sort((x, y) => y.dt - x.dt);

    const item = (x, isPast) => {
        const rel = isPast ? '' : `<span class="text-[10px] font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-md">${relDays(daysBetween(todayKey, x.dt))}</span>`;
        return `
            <div class="bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-100 dark:border-slate-700/60 flex justify-between items-start gap-3 ${isPast ? 'opacity-60' : ''}">
                <div class="flex-1 cursor-pointer space-y-1" data-action="edit-appt" data-id="${esc(x.a.id)}">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-[10px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300 px-2 py-0.5 rounded-md">${dayLabel(x.dt)}/${x.dt.getFullYear()} • ${esc(x.a.time)}</span>
                        ${rel}
                    </div>
                    <p class="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">${esc(x.a.note || 'موعد طبي')}</p>
                    <span class="text-[10px] text-slate-400">(انقر للتعديل)</span>
                </div>
                <button type="button" data-action="delete-appt" data-id="${esc(x.a.id)}" class="p-2 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition" title="حذف">
                    <svg class="w-4 h-4 pointer-events-none" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                </button>
            </div>`;
    };

    if (all.length === 0) {
        container.innerHTML = `<div class="p-6 text-center text-xs text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl">لا توجد مواعيد مسجلة.</div>`;
        return;
    }
    let html = '';
    if (upcoming.length) html += `<h4 class="font-black text-xs text-slate-400 uppercase tracking-wider">المواعيد القادمة</h4>` + upcoming.map(x => item(x, false)).join('');
    if (past.length) html += `<h4 class="font-black text-xs text-slate-400 uppercase tracking-wider pt-2">مواعيد سابقة</h4>` + past.map(x => item(x, true)).join('');
    container.innerHTML = html;
}

function openDetailModal(medId) {
    const med = readArr('customMeds').find(m => m.id === medId);
    if (!med) return;

    document.getElementById('modal-title').innerText = medIcon(med) + ' ' + med.name;
    document.getElementById('modal-sub').innerText = med.sub || 'دواء مخصص';
    document.getElementById('modal-dose').innerText = med.dose;
    document.getElementById('modal-time').innerText = med.timeStr;
    document.getElementById('modal-instructions').innerText = med.desc || 'اتبع تعليمات الطبيب بدقة.';

    const warnBox = document.getElementById('modal-warning');
    if (med.warning) {
        warnBox.innerText = med.warning;
        warnBox.classList.remove('hidden');
    } else {
        warnBox.classList.add('hidden');
    }

    const delBtn = document.getElementById('modal-delete-btn');
    if (String(med.id).startsWith('custom_')) {
        delBtn.classList.remove('hidden');
        delBtn.onclick = () => deleteCustomMed(med.id, med.name);
    } else {
        delBtn.classList.add('hidden');
        delBtn.onclick = null;
    }

    const editBtn = document.getElementById('modal-edit-btn');
    editBtn.classList.remove('hidden');
    editBtn.onclick = () => openEditMed(med.id);

    document.getElementById('detail-modal').classList.remove('hidden');
}

function closeDetailModal() {
    document.getElementById('detail-modal').classList.add('hidden');
}

function openAddModal() {
    initAddForm();
    editingMedId = null;
    document.getElementById('add-modal-title').innerText = 'إضافة دواء جديد';
    document.getElementById('btn-save-med').innerText = 'حفظ وإضافة';
    document.getElementById('add-modal').classList.remove('hidden');
}

function closeAddModal() {
    document.getElementById('add-modal').classList.add('hidden');
}

function openEditMed(id) {
    const m = readArr('customMeds').find(x => x.id === id);
    if (!m) return;
    closeDetailModal();
    initAddForm();
    editingMedId = id;
    const g = x => document.getElementById(x);
    g('custom-name').value = m.name;
    g('custom-dose').value = m.dose === '-' ? '' : m.dose;
    g('custom-type').value = MED_TYPES[m.type] ? m.type : guessType(m);
    addSlots = [...(m.slots && m.slots.length ? m.slots : [m.order || 2])];
    addTimes = { ...(m.times || {}) };
    renderAddSlots();
    const t = m.schedule ? m.schedule.type : 'weekdays';
    if (t === 'daily') setAddMode('daily');
    else if (t === 'weekdays') { addDays = [...(m.days || [])]; setAddMode('days'); }
    else if (t === 'monthly') { setAddMode('monthly'); g('custom-month-day').value = m.schedule.dayOfMonth; }
    else { setAddMode('interval'); g('custom-every').value = m.schedule.every; }

    const dv = m.durationDays ? String(m.durationDays) : '0';
    if (['0', '7', '14', '30', '60', '90'].includes(dv)) g('custom-duration').value = dv;
    else { g('custom-duration').value = 'custom'; g('custom-duration-days').value = m.durationDays; }
    onDurationChange();
    if (m.startDate) g('custom-start').value = m.startDate;
    g('custom-confirm').checked = !!m.confirm;
    g('add-modal-title').innerText = 'تعديل الدواء';
    g('btn-save-med').innerText = 'حفظ التعديلات';
    g('add-modal').classList.remove('hidden');
}

function initAddForm() {
    const typeSel = document.getElementById('custom-type');
    typeSel.innerHTML = Object.entries(MED_TYPES).map(([k, v]) => `<option value="${k}">${v[0]} ${v[1]}</option>`).join('');
    typeSel.value = 'pill';
    document.getElementById('custom-name').value = '';
    document.getElementById('custom-dose').value = '';
    document.getElementById('custom-duration').value = '0';
    document.getElementById('custom-duration-days').value = '';
    document.getElementById('custom-duration-days').classList.add('hidden');
    const todayKey = getDateKey(new Date());
    const startInput = document.getElementById('custom-start');
    const minD = new Date();
    minD.setDate(minD.getDate() - 365);
    startInput.min = getDateKey(minD);
    startInput.value = todayKey;
    document.getElementById('custom-month-day').value = '';
    document.getElementById('custom-every').value = '';
    document.getElementById('custom-confirm').checked = false;
    addDays = [];
    addSlots = [1];
    addTimes = {};
    renderAddSlots();
    setAddMode('daily');
}

function setAddMode(mode) {
    addMode = mode;
    const on = 'bg-blue-600 text-white';
    const off = 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300';
    ['daily', 'days', 'monthly', 'interval'].forEach(m => {
        document.getElementById('add-mode-' + m).className = 'flex-1 py-2 px-1 rounded-2xl text-[11px] font-bold ' + (m === mode ? on : off);
    });
    document.getElementById('add-days-box').classList.toggle('hidden', mode !== 'days');
    document.getElementById('add-month-box').classList.toggle('hidden', mode !== 'monthly');
    document.getElementById('add-every-box').classList.toggle('hidden', mode !== 'interval');
    renderAddDays();
}

function renderAddDays() {
    const box = document.getElementById('add-days-box');
    box.innerHTML = '';
    CHIP_ORDER.forEach(dow => {
        const active = addDays.includes(dow);
        const b = document.createElement('button');
        b.type = 'button';
        b.innerText = CHIP_LABELS[dow];
        b.className = 'px-3 py-1.5 rounded-xl text-xs font-bold ' + (active
            ? 'bg-blue-600 text-white'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300');
        b.addEventListener('click', () => {
            addDays = addDays.includes(dow) ? addDays.filter(x => x !== dow) : [...addDays, dow];
            renderAddDays();
        });
        box.appendChild(b);
    });
}

function renderAddSlots() {
    const box = document.getElementById('add-slots-box');
    box.innerHTML = '';
    [1, 2, 3].forEach(sl => {
        const b = document.createElement('button');
        b.type = 'button';
        b.innerText = ({ 1: '🌅 ', 2: '☀️ ', 3: '🌙 ' })[sl] + SLOT_LABEL[sl];
        b.className = 'px-3 py-1.5 rounded-xl text-xs font-bold ' + (addSlots.includes(sl)
            ? 'bg-blue-600 text-white'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300');
        b.addEventListener('click', () => {
            addSlots = addSlots.includes(sl) ? addSlots.filter(x => x !== sl) : [...addSlots, sl];
            renderAddSlots();
        });
        box.appendChild(b);
    });

    const tb = document.getElementById('add-times-box');
    tb.innerHTML = '';
    [...addSlots].sort((a, b) => a - b).forEach(sl => {
        const row = document.createElement('div');
        row.className = 'flex items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400';
        const lab = document.createElement('span');
        lab.innerText = '⏰ ساعة جرعة ' + SLOT_LABEL[sl];
        const inp = document.createElement('input');
        inp.type = 'time';
        inp.value = addTimes[sl] || DEFAULT_TIMES[sl];
        inp.className = 'p-2 border dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800';
        inp.addEventListener('input', () => { addTimes[sl] = inp.value; });
        row.appendChild(lab);
        row.appendChild(inp);
        tb.appendChild(row);
    });
}

function onDurationChange() {
    const isCustom = document.getElementById('custom-duration').value === 'custom';
    document.getElementById('custom-duration-days').classList.toggle('hidden', !isCustom);
}

function saveCustomMed() {
    const name = document.getElementById('custom-name').value.trim();
    const dose = document.getElementById('custom-dose').value.trim();
    if (!name) { showToast('الرجاء إدخال اسم الدواء!', '⚠️'); return; }
    if (addSlots.length === 0) { showToast('اختر وقتاً واحداً على الأقل!', '⚠️'); return; }
    const slots = [...addSlots].sort((a, b) => a - b);

    let schedule;
    let days = [0, 1, 2, 3, 4, 5, 6];
    let whenText;
    if (addMode === 'daily') {
        schedule = { type: 'daily' };
        whenText = 'يؤخذ يومياً';
    } else if (addMode === 'days') {
        if (addDays.length === 0) { showToast('اختر يوماً واحداً على الأقل!', '⚠️'); return; }
        days = [...addDays].sort((a, b) => a - b);
        schedule = { type: 'weekdays' };
        whenText = 'يؤخذ أيام: ' + CHIP_ORDER.filter(x => days.includes(x)).map(x => DAY_NAMES[x]).join('، ');
    } else if (addMode === 'monthly') {
        const n = parseInt(document.getElementById('custom-month-day').value, 10);
        if (!n || n < 1 || n > 31) { showToast('أدخل يوماً صحيحاً من الشهر (1 إلى 31)!', '⚠️'); return; }
        schedule = { type: 'monthly', dayOfMonth: n };
        whenText = `يؤخذ يوم ${n} من كل شهر` + (n > 28 ? ' (وفي آخر يوم من الأشهر الأقصر)' : '');
    } else {
        const n = parseInt(document.getElementById('custom-every').value, 10);
        if (!n || n < 2 || n > 365) { showToast('أدخل عدداً صحيحاً من الأيام (2 إلى 365)!', '⚠️'); return; }
        schedule = { type: 'interval', every: n };
        whenText = `يؤخذ كل ${n} أيام`;
    }

    let durationDays = null;
    const dv = document.getElementById('custom-duration').value;
    if (dv === 'custom') {
        const n = parseInt(document.getElementById('custom-duration-days').value, 10);
        if (!n || n < 1 || n > 365) { showToast('أدخل عدد أيام صحيحاً بين 1 و365!', '⚠️'); return; }
        durationDays = n;
    } else if (dv !== '0') {
        durationDays = parseInt(dv, 10);
    }

    const todayKey = getDateKey(new Date());
    const minD = new Date();
    minD.setDate(minD.getDate() - 365);
    let startDate = document.getElementById('custom-start').value || todayKey;
    if (startDate < getDateKey(minD)) startDate = getDateKey(minD);
    if (startDate < getStartDate()) setStartDate(startDate);

    const order = slots[0];
    const timeStr = slots.map(x => SLOT_LABEL[x]).join(' + ');

    let durText;
    if (durationDays) {
        const [sy, sm, sd] = startDate.split('-').map(Number);
        durText = `لمدة ${durationDays} يوماً (من ${fmtKey(startDate)} إلى ${fmtKey(getDateKey(new Date(sy, sm - 1, sd + durationDays - 1)))}).`;
    } else {
        durText = `بدون مدة محددة (ابتداءً من ${fmtKey(startDate)}).`;
    }

    const sensitive = document.getElementById('custom-confirm').checked;
    const list = readArr('customMeds');
    const wasEdit = !!editingMedId;
    const medObj = {
        id: editingMedId || 'custom_' + Date.now(),
        slots,
        name,
        times: Object.fromEntries(slots.map(sl => [sl, /^\d{2}:\d{2}$/.test(addTimes[sl]) ? addTimes[sl] : DEFAULT_TIMES[sl]])),
        sub: 'دواء مخصص',
        type: document.getElementById('custom-type').value,
        dose: dose || '-',
        timeStr,
        order,
        days,
        schedule,
        startDate,
        durationDays,
        confirm: sensitive,
        warning: sensitive ? '⚠️ جرعة حساسة: لا تكرّرها إلا بتوجيه طبيبك' : '',
        desc: `${whenText}، ${durText}`
    };

    if (wasEdit) {
        const ix = list.findIndex(x => x.id === editingMedId);
        if (ix >= 0) list[ix] = medObj;
        else list.push(medObj);
    } else {
        list.push(medObj);
    }
    editingMedId = null;
    safeSet('customMeds', JSON.stringify(list));
    closeAddModal();
    showToast(wasEdit ? 'تم تحديث الدواء!' : 'تمت إضافة الدواء الجديد!', '💊');
    renderDailyView();
    if (!document.getElementById('view-meds').classList.contains('hidden')) renderMedsList();
}

function deleteCustomMed(id, name) {
    closeDetailModal();
    showCustomConfirm('حذف الدواء', `هل تريد حذف "${name}" نهائياً؟`, () => {
        const list = readArr('customMeds').filter(m => m.id !== id);
        safeSet('customMeds', JSON.stringify(list));
        showToast('تم حذف الدواء.', '🗑️');
        renderDailyView();
        if (!document.getElementById('view-meds').classList.contains('hidden')) renderMedsList();
    });
}

function renderStats() {
    const box = document.getElementById('stats-box');
    const st = computeStats(parseInt(document.getElementById('stats-days').value, 10));
    if (!st.T) {
        box.innerHTML = '<div class="p-4 text-center text-xs text-slate-400">لا توجد بيانات كافية بعد.</div>';
        return;
    }
    const col = x => !x.t ? 'bg-slate-200 dark:bg-slate-700' : x.d === x.t ? 'bg-emerald-500' : x.d / x.t >= 0.5 ? 'bg-amber-400' : 'bg-rose-400';
    const days = st.wd.map((w, i) => ({ i, p: w.t ? w.d / w.t : -1 })).filter(x => x.p >= 0);
    const bestD = days.reduce((a, b) => (b.p > a.p ? b : a), days[0]);
    const worstD = days.reduce((a, b) => (b.p < a.p ? b : a), days[0]);
    box.innerHTML = `
        <div class="flex items-end justify-between"><span class="calli text-4xl bg-gradient-to-l from-violet-500 to-blue-500 bg-clip-text text-transparent">${pctOf(st.D, st.T)}%</span><span class="text-[11px] text-slate-500 dark:text-slate-400">${st.D} من ${st.T} جرعة${st.best >= 2 ? ' • أطول سلسلة: ' + daysWord(st.best) : ''}</span></div>
        <div class="flex items-end gap-0.5 h-12">${st.per.map(x => `<div class="flex-1 rounded-sm ${col(x)}" style="height:${6 + Math.round(36 * (x.t ? x.d / x.t : 0))}px"></div>`).join('')}</div>
        <div class="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">${bestD ? `🌟 أكثر أيامك انتظاماً: <b>${DAY_NAMES[bestD.i]}</b> (${Math.round(bestD.p * 100)}%)` : ''}${worstD && worstD.i !== bestD.i ? `<br>💪 الأضعف: <b>${DAY_NAMES[worstD.i]}</b> (${Math.round(worstD.p * 100)}%)` : ''}</div>
        <div class="space-y-2">${st.meds.map(m => `<div><div class="flex justify-between text-[11px] text-slate-600 dark:text-slate-300"><span>${m.icon} ${esc(m.name)}</span><span>${pctOf(m.d, m.t)}%</span></div><div class="h-2 rounded-full bg-slate-100 dark:bg-white/10 overflow-hidden"><div class="h-2 rounded-full bg-gradient-to-l from-blue-500 to-violet-500" style="width:${pctOf(m.d, m.t)}%"></div></div></div>`).join('')}</div>`;
}

function makeReport() {
    const days = parseInt(document.getElementById('report-days').value, 10);
    document.getElementById('report-box').value = buildDoctorReport({ days });
}

async function shareReport() {
    const box = document.getElementById('report-box');
    if (!box.value) makeReport();
    if (!(await shareText(box.value, 'تقرير Wellness'))) copyReport();
}

async function copyReport() {
    const box = document.getElementById('report-box');
    if (!box.value) makeReport();
    box.focus();
    box.select();
    let ok = false;
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(box.value); ok = true; } } catch {}
    if (!ok) { try { ok = document.execCommand('copy'); } catch {} }
    showToast(ok ? 'تم نسخ التقرير!' : 'حدّد النص يدوياً وانسخه.', ok ? '📋' : '⚠️');
}

function renderNotifyStatus() {
    const env = notifyEnv();
    const on = notifyEnabled();
    const msg = {
        capacitor: '✅ تنبيهات النظام مدعومة: ستصلك على هاتفك حتى والتطبيق مغلق.',
        appinventor: '✅ متصل بغلاف التطبيق: تصل التنبيهات إذا كان الغلاف مضبوطاً لاستقبالها.',
        web: '⚠️ هذه البيئة تنبّه فقط أثناء فتح التطبيق، ولا ترسل تنبيهات والتطبيق مغلق.',
        none: '⚠️ هذه البيئة لا تدعم الإشعارات. سيذكّرك التطبيق داخله عند فتحه.'
    }[env];
    document.getElementById('notify-status').innerText = msg + (on ? ' (التنبيهات مفعّلة)' : ' (التنبيهات متوقفة)');
    const b = document.getElementById('notify-toggle');
    b.innerText = on ? '🔕 إيقاف التنبيهات' : '🔔 تفعيل التنبيهات';
    b.className = 'w-full font-bold py-3 rounded-2xl text-xs shadow-md text-white ' + (on ? 'bg-slate-500' : 'bg-blue-600');
    b.onclick = async () => {
        if (notifyEnabled()) disableNotifications(showToast);
        else await enableNotifications(showToast);
        renderNotifyStatus();
        checkNotifyHealth();
    };
}

function toggleRem2() {
    safeSet('wellness_rem2', document.getElementById('rem2-check').checked ? '1' : '0');
}

function motionMode() {
    const v = localStorage.getItem('wellness_motion');
    return ['auto', 'full', 'low'].includes(v) ? v : 'auto';
}

function updateCalm() {
    const m = motionMode();
    const h = new Date().getHours();
    let calm = m === 'low';
    if (m === 'auto') {
        let pref = false;
        try { pref = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch {}
        calm = isIdle || h >= 22 || h < 6 || pref;
    }
    document.documentElement.classList.toggle('calm', calm);
}

function bumpActivity() {
    isIdle = false;
    updateCalm();
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { isIdle = true; updateCalm(); }, 60000);
}

function updateMotionButtons() {
    ['auto', 'full', 'low'].forEach(k => {
        document.getElementById('motion-' + k).className = 'flex-1 py-2.5 rounded-2xl text-xs font-bold ' +
            (motionMode() === k ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300');
    });
}

function setMotion(m) {
    safeSet('wellness_motion', m);
    updateCalm();
    updateMotionButtons();
    showToast('تم ضبط الحركة.', '🎞️');
}

function changeHijriOffset(delta) {
    const n = Math.max(-3, Math.min(3, getHijriOffset() + delta));
    safeSet('wellness_hijri_offset', String(n));
    updateHijriModal();
}

function updateHijriModal() {
    document.getElementById('hijri-preview').innerText = hijriText(new Date());
    const o = getHijriOffset();
    document.getElementById('hijri-offset-label').innerText =
        o === 0 ? 'بدون تعديل' : (o > 0 ? `تمت زيادة ${daysWord(o)}` : `تم إنقاص ${daysWord(-o)}`);
}

function generateBackupCode() {
    try {
        safeSet('wellness_last_backup', String(Date.now()));
        const code = buildBackupCode();
        document.getElementById('export-code-box').value = code;
        updateBackupReminder();
        document.getElementById('backup-info').innerText = `تم توليد الكود (${code.length} حرفاً)`;
        showToast('تم توليد كود النسخ الاحتياطي بنجاح!', '🔑');
    } catch (e) {
        showToast('خطأ في توليد الكود: ' + (e && e.message ? e.message : ''), '❌');
    }
}

async function copyBackupCode() {
    const box = document.getElementById('export-code-box');
    if (!box.value) generateBackupCode();
    if (!box.value) return;

    box.focus();
    box.select();
    try { box.setSelectionRange(0, box.value.length); } catch {}

    let ok = false;
    try {
        if (navigator.clipboard && window.isSecureContext !== false) {
            await navigator.clipboard.writeText(box.value);
            ok = true;
        }
    } catch {}
    if (!ok) {
        try { ok = document.execCommand('copy'); } catch {}
    }

    if (ok) showToast('تم نسخ الكود إلى الحافظة!', '📋');
    else showToast('تعذّر النسخ تلقائياً. الكود محدد: اضغط عليه مطولاً واختر "نسخ".', '⚠️');
}

async function shareBackupCode() {
    const box = document.getElementById('export-code-box');
    if (!box.value) generateBackupCode();
    if (!box.value) return;
    if (!(await shareText(box.value, 'نسخة Wellness الاحتياطية'))) {
        showToast('تعذّرت المشاركة، استخدم زر النسخ.', '⚠️');
    }
}

function restoreFromCode() {
    const res = decodeBackupCode(document.getElementById('import-code-box').value);
    if (!res.ok) {
        showToast(res.reason === 'empty' ? 'الرجاء لصق الكود في الحقل المخصص!' : 'الكود المدخل غير صالح أو تالف!', res.reason === 'empty' ? '⚠️' : '❌');
        return;
    }

    showCustomConfirm(
        'استرجاع البيانات',
        'سيتم استبدال كل بياناتك الحالية بالبيانات الموجودة في الكود. هل تريد المتابعة؟',
        () => {
            if (applyBackupSnapshot(res.data)) {
                clearBackupBoxes();
                showToast('تم استرجاع البيانات بنجاح تام!', '🔄');
                setTimeout(() => { location.reload(); }, 1500);
            } else {
                showToast('فشل الاسترجاع، تمت إعادة بياناتك كما كانت.', '❌');
            }
        },
        'نعم، استرجع',
        false
    );
}

function setupImportGuard() {
    const box = document.getElementById('import-code-box');
    const isTyping = t => /^insert/.test(t) && !/Paste|Drop|Yank/.test(t);

    box.addEventListener('beforeinput', e => {
        if (isTyping(e.inputType || '')) e.preventDefault();
    });
    box.addEventListener('keydown', e => {
        if (e.key === 'Enter' || (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey)) e.preventDefault();
    });
    box.addEventListener('drop', e => e.preventDefault());
    box.addEventListener('input', e => {
        const t = e.inputType || '';
        if (isTyping(t)) { box.value = importPrev; return; }
        if (!t && box.value.length - importPrev.length === 1) { box.value = importPrev; return; }
        importPrev = box.value;
    });
}

async function pasteFromClipboard() {
    const box = document.getElementById('import-code-box');
    try {
        const text = await navigator.clipboard.readText();
        if (!text) { showToast('الحافظة فارغة!', '⚠️'); return; }
        box.value = text.replace(/\s+/g, '');
        importPrev = box.value;
        showToast('تم لصق الكود.', '📋');
    } catch {
        showToast('تعذّر اللصق تلقائياً: اضغط مطولاً داخل الخانة واختر "لصق".', '⚠️');
    }
}

function saveUserName() {
    safeSet('wellness_user_name', document.getElementById('user-name-input').value.trim().slice(0, 20));
    showToast('تم حفظ الاسم!', '👋');
    renderDailyView();
}

function openSetup() {
    renderSetup(0);
    document.getElementById('setup-modal').classList.remove('hidden');
}

function closeSetup() {
    safeSet('wellness_setup_done', '1');
    document.getElementById('setup-modal').classList.add('hidden');
    checkNotifyHealth();
}

function renderSetup(step) {
    const dots = [0, 1, 2].map(i => `<span class="inline-block w-2 h-2 rounded-full mx-0.5 ${i === step ? 'bg-violet-500' : 'bg-slate-300 dark:bg-slate-700'}"></span>`).join('');
    const body = [
        ['👋', 'مرحباً بك في Wellness', 'سنضبط معك في دقيقة واحدة ما يضمن وصول تنبيهات أدويتك ومواعيدك في وقتها، حتى والتطبيق مغلق.', '<button type="button" data-action="setup-step" data-step="1" class="w-full bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-black py-3 rounded-2xl text-xs">ابدأ الإعداد</button><button type="button" data-action="close-setup" class="w-full text-slate-400 text-[11px] font-bold py-1">تخطّي الآن</button>'],
        ['🔔', 'فعّل التنبيهات', 'اسمح للتطبيق بإرسال الإشعارات ليذكّرك بجرعاتك في ساعتها.', '<button type="button" data-action="setup-enable" class="w-full bg-blue-600 text-white font-black py-3 rounded-2xl text-xs">تفعيل التنبيهات</button><button type="button" data-action="setup-step" data-step="2" class="w-full text-slate-400 text-[11px] font-bold py-1">لاحقاً</button>'],
        ['🔋', 'ليصلك كل تنبيه', 'من إعدادات هاتفك: اسمح بـ "المنبّهات والتذكيرات"، وفعّل للتطبيق التشغيل في الخلفية، واجعله "غير مقيّد" في البطارية. التفاصيل في الإعدادات ← 🔋 ضمان وصول التنبيهات.', '<button type="button" data-action="exact-alarm" class="w-full bg-amber-500 text-white font-black py-3 rounded-2xl text-xs">⏰ ضبط المنبّهات الدقيقة</button><button type="button" data-action="close-setup" class="w-full bg-emerald-600 text-white font-black py-3 rounded-2xl text-xs">أنهيت الإعداد ✓</button>']
    ][step];
    document.getElementById('setup-card').innerHTML = `<div class="text-4xl">${body[0]}</div><h3 class="calli text-2xl text-slate-800 dark:text-slate-100">${body[1]}</h3><p class="text-[12px] text-slate-500 dark:text-slate-400 leading-relaxed">${body[2]}</p><div class="space-y-2 pt-1">${body[3]}</div><div>${dots}</div>`;
}

async function setupEnable() {
    await enableNotifications(showToast);
    renderSetup(2);
}

function startRotators() {
    const sub = document.getElementById('header-sub');
    const tip = document.getElementById('footer-tip');
    let i = 0;
    if (tip) tip.innerText = FOOTER_TIPS[0];
    const swap = (el, text) => {
        if (!el) return;
        el.style.opacity = '0';
        setTimeout(() => { el.innerText = text; el.style.opacity = '1'; }, 400);
    };
    setInterval(() => {
        if (document.hidden || document.documentElement.classList.contains('calm')) return;
        i++;
        swap(sub, SUB_ROTATE[i % SUB_ROTATE.length]);
        swap(tip, FOOTER_TIPS[i % FOOTER_TIPS.length]);
    }, 5000);
}

function maintTick() {
    if (!document.hidden) {
        updateApptAlert();
        updateMissedBadge();
        updateBackupReminder();
        checkNotifyHealth();
    }
    setTimeout(maintTick, document.documentElement.classList.contains('calm') ? 300000 : 60000);
}

export function handleHardwareBack() {
    const confirmModal = document.getElementById('custom-confirm-modal');
    if (confirmModal && !confirmModal.classList.contains('hidden')) {
        cancelCustomConfirm();
        return true;
    }
    const detailModal = document.getElementById('detail-modal');
    if (detailModal && !detailModal.classList.contains('hidden')) {
        closeDetailModal();
        return true;
    }
    const addModal = document.getElementById('add-modal');
    if (addModal && !addModal.classList.contains('hidden')) {
        closeAddModal();
        return true;
    }
    const setupModal = document.getElementById('setup-modal');
    if (setupModal && !setupModal.classList.contains('hidden')) {
        closeSetup();
        return true;
    }
    if (currentView !== 'daily') {
        switchView('daily');
        return true;
    }
    return false;
}

export function bindEvents() {
    document.addEventListener('click', (e) => {
        const el = e.target.closest('[data-action]');
        if (!el) return;
        const action = el.dataset.action;

        switch (action) {
            case 'cancel-confirm': cancelCustomConfirm(); break;
            case 'go-missed-day': goToMissedDay(); break;
            case 'change-day': changeDay(parseInt(el.dataset.delta, 10)); break;
            case 'go-today': goToToday(); break;
            case 'switch-view': switchView(el.dataset.view); break;
            case 'open-settings': openSettings(el.dataset.section); break;
            case 'open-add-modal': openAddModal(); break;
            case 'close-add-modal': closeAddModal(); break;
            case 'open-detail': openDetailModal(el.dataset.id); break;
            case 'close-detail-modal': closeDetailModal(); break;
            case 'change-month': changeMonth(parseInt(el.dataset.delta, 10)); break;
            case 'select-calendar-day': {
                const [yy, mm, dd] = el.dataset.dateKey.split('-').map(Number);
                currentDate = new Date(yy, mm - 1, dd);
                switchView('daily');
                break;
            }
            case 'save-note': saveStructuredNote(); break;
            case 'reset-note': resetNoteForm(); break;
            case 'edit-note': editNote(el.dataset.id); break;
            case 'delete-note': deleteNote(el.dataset.id); break;
            case 'save-appt': saveAppointment(); break;
            case 'reset-appt': resetApptForm(); break;
            case 'edit-appt': editAppointment(el.dataset.id); break;
            case 'delete-appt': deleteAppointment(el.dataset.id); break;
            case 'toggle-section': toggleSection(el.dataset.section); break;
            case 'test-notify': testNotification(showToast); break;
            case 'open-setup': openSetup(); break;
            case 'close-setup': closeSetup(); break;
            case 'setup-step': renderSetup(parseInt(el.dataset.step, 10)); break;
            case 'setup-enable': setupEnable(); break;
            case 'exact-alarm': openExactAlarmSettings(showToast); break;
            case 'health-enable':
                enableNotifications(showToast).then(() => {
                    if (!document.getElementById('sec-notify').classList.contains('hidden')) renderNotifyStatus();
                    checkNotifyHealth();
                });
                break;
            case 'snooze-health': snoozeHealth(); break;
            case 'snooze-backup': snoozeBackup(); break;
            case 'make-report': makeReport(); break;
            case 'share-report': shareReport(); break;
            case 'copy-report': copyReport(); break;
            case 'set-motion': setMotion(el.dataset.mode); break;
            case 'hijri-offset': changeHijriOffset(parseInt(el.dataset.delta, 10)); break;
            case 'gen-backup': generateBackupCode(); break;
            case 'copy-backup': copyBackupCode(); break;
            case 'share-backup': shareBackupCode(); break;
            case 'paste-backup': pasteFromClipboard(); break;
            case 'restore-backup': restoreFromCode(); break;
            case 'set-theme': setTheme(el.dataset.dark === 'true'); break;
            case 'set-font': setFontScale(parseInt(el.dataset.level, 10)); break;
            case 'set-add-mode': setAddMode(el.dataset.mode); break;
            case 'save-med': saveCustomMed(); break;
            default: break;
        }
    });

    document.addEventListener('change', (e) => {
        const el = e.target;
        const action = el.dataset && el.dataset.action;
        if (!action) return;
        if (action === 'toggle-med') toggleMed(el.dataset.medKey);
        else if (action === 'toggle-rem2') toggleRem2();
        else if (action === 'stats-days') renderStats();
        else if (action === 'duration-change') onDurationChange();
        else if (action === 'save-user-name') saveUserName();
    });

    const exportBox = document.getElementById('export-code-box');
    if (exportBox) {
        exportBox.addEventListener('focus', () => exportBox.select());
    }

    document.addEventListener('contextmenu', (e) => {
        if (!e.target.closest('input, textarea')) e.preventDefault();
    });

    ['touchstart', 'click', 'scroll', 'keydown'].forEach(ev => {
        document.addEventListener(ev, bumpActivity, { passive: true });
    });

    window.addEventListener('pagehide', clearBackupBoxes);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) { clearBackupBoxes(); return; }
        bumpActivity();
        updateApptAlert();
        updateMissedBadge();
        renderUpcoming();
    });
}

export function initApp() {
    applyFontScale();
    bindEvents();
    syncReminders(showToast);
    setInterval(() => checkDueWeb(showToast), 20000);
    startRotators();
    updateNav('daily');
    checkNotifyHealth();
    if (!localStorage.getItem('wellness_setup_done')) openSetup();
    if (canShare()) document.getElementById('share-btn').classList.remove('hidden');
    setupImportGuard();
    updateThemeButtons();
    renderDailyView();
    bumpActivity();
    setTimeout(maintTick, 60000);
}
