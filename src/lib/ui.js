import {
    CELEBRATION_MSGS,
    CHIP_ORDER,
    DEFAULT_TIMES,
    FONT_SCALES,
    MED_TYPES,
    SECTIONS,
    TAB_GROUPS
} from './constants.js';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    buildEncryptedBackupJSON,
    decodeBackupCode,
    decryptBackupJSON,
    parseBackupJSON
} from './backup.js';
import {
    applyDoseSkipped,
    applyDoseTaken,
    currentHHMM,
    getDoseMeta,
    getInventoryStatus,
    MEAL_MODES,
    refillMedStock,
    SKIP_REASONS,
    updateDoseTakenTime
} from './dose.js';
import { applyDocumentDirection, getDict, getLang, setLang, t } from './i18n.js';
import { ICONS } from './icons.js';
import {
    getPinLockoutState,
    hashPin,
    idbDelete,
    idbSyncSnapshot,
    idbWrite,
    recordPinFailure,
    resetPinLockout,
    verifyAndMigratePin
} from './idb.js';
import {
    addHealthMetric,
    addWater,
    deleteHealthMetric,
    getHealthMetrics,
    getMetricsSummary,
    getModules,
    getWaterConfig,
    getWaterForDate,
    isModuleEnabled,
    METRIC_TYPES,
    METRIC_UNITS,
    saveWaterConfig,
    setModuleEnabled
} from './modules.js';
import { BLOOD_TYPES, getMedProfile, hasMedProfileData, saveMedProfile } from './profile.js';
import { canShare, shareJsonFile, shareText } from './native.js';
import {
    addInboxItem,
    clearInbox,
    deleteInboxItem,
    getInbox,
    getUnreadInboxCount,
    markAllInboxRead,
    markInboxRead
} from './inbox.js';
import {
    checkDueWeb,
    disableNotifications,
    enableNotifications,
    fetchDeliveredNotifications,
    getNotifyHealthStatus,
    notifyEnabled,
    notifyEnv,
    openExactAlarmSettings,
    registerNotificationActions,
    rem2On,
    scheduleSnoozeReminder,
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
    getHighContrast,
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
let isHighContrast = getHighContrast();
let currentView = 'daily';
let editingNoteId = null;
let editingApptId = null;
let missedTargetDate = null;
let toastTimer = null;
let celebrateNext = false;
let lastCheckedKey = null;
let importPrev = '';
let idleTimer = null;
let isIdle = false;
let suppressCardClickUntil = 0;

let addMode = 'daily';
let addSlots = [1];
let addTimes = {};
let editingMedId = null;
let addDays = [];
let waterConfigOpen = false;
let detailContext = null;
let reportEditable = false;
let backgroundAt = 0;
let medsSearchQuery = '';
let medsFilter = 'all';
let metricsFilter = 'all';
let pinCountdownTimer = null;
let pinVerifying = false;
let pendingEncryptedBackupText = '';

if (isDark) document.documentElement.classList.add('dark');
if (isHighContrast) document.documentElement.classList.add('high-contrast');

const GUIDE_STEPS = {
    ar: [
        ['💊', 'أضف أدويتك', 'من قائمة "الأدوية" أو زر ➕، اختر نوع الدواء والجرعة ووقته. ثم حدّد تكراره: يومياً، أو أياماً بعينها، أو شهرياً، أو كل عدة أيام.'],
        ['✅', 'سجّل جرعاتك', 'اسحب بطاقة الدواء أو اضغط مربع التأشير بعد تناول الجرعة. الجرعة المؤشرة في يوم سابق تُقفل حفاظاً على دقة السجل.'],
        ['🔔', 'التنبيهات', 'حدّد ساعة كل جرعة عند إضافة الدواء، ثم فعّل التنبيهات من الإعدادات ليصلك إشعار في هاتفك في ساعتها، وكذلك لمواعيدك الطبية.'],
        ['🔥', 'تابع التزامك', 'شريط الإنجاز يبيّن تقدّم يومك، والأيام المتواصلة تعدّ التزامك الكامل. وفي التقويم: نقطة خضراء للمكتمل، وحمراء للفائت، وصفراء لليوم الجاري.'],
        ['🩺', 'المواعيد والملاحظات', 'سجّل مواعيدك الطبية فيظهر لك تنبيه بارز قبلها بيوم وفي صباحها. ودوّن أعراضك وملاحظاتك لمراجعة طبيبك.'],
        ['💾', 'احفظ بياناتك', 'بياناتك محفوظة على جهازك فقط. ولّد كود النسخ الاحتياطي من "الإعدادات" أسبوعياً واحفظه في مكان آمن.']
    ],
    fr: [
        ['💊', 'Ajoutez vos médicaments', 'Depuis « Médicaments » ou le bouton +, choisissez le type, le dosage, les heures et la fréquence (quotidien, jours précis, mensuel, etc.).'],
        ['✅', 'Validez vos prises', 'Glissez la carte ou cochez la case après avoir pris votre dose. Les jours passés validés sont verrouillés pour préserver l’historique.'],
        ['🔔', 'Notifications', 'Définissez l’heure de chaque prise puis activez les notifications dans les Paramètres pour recevoir des rappels locaux.'],
        ['🔥', 'Suivez votre régularité', 'La barre de progression indique l’avancement du jour et le calendrier utilise des codes couleur clairs.'],
        ['🩺', 'Rendez-vous & notes', 'Enregistrez vos visites médicales et vos symptômes pour les partager facilement avec votre médecin.'],
        ['💾', 'Sauvegardez vos données', 'Tout reste stocké localement sur votre appareil. Générez un code de sauvegarde chaque semaine.']
    ],
    en: [
        ['💊', 'Add your medications', 'From Meds or the + button, choose type, dose, schedule times, and frequency (daily, specific weekdays, monthly, or every N days).'],
        ['✅', 'Log your doses', 'Swipe a dose card or tap the checkbox after taking it. Past confirmed doses lock automatically to keep your log accurate.'],
        ['🔔', 'Reminders', 'Set exact times for each dose and enable notifications in Settings for local reminders on your device.'],
        ['🔥', 'Track adherence', 'The daily progress bar, streak counter, and color-coded monthly calendar help you stay consistent.'],
        ['🩺', 'Visits & notes', 'Record medical appointments for advance alerts and keep dated symptom notes for your doctor.'],
        ['💾', 'Back up regularly', 'Your data stays strictly on your device. Generate a backup code weekly in Settings and store it safely.']
    ]
};

const BATTERY_CONTENT = {
    ar: {
        intro: 'بعض الهواتف توقف التطبيقات في الخلفية لتوفير البطارية فيتأخر التنبيه أو لا يصل. اضبط الآتي مرة واحدة:',
        steps: [
            '<b>الإشعارات:</b> الإعدادات ← التطبيقات ← Wellness ← الإشعارات، وفعّلها كلها.',
            '<b>المنبّهات والتذكيرات</b> (أندرويد 12 فما فوق): في صفحة التطبيق نفسها، اسمح بها. تجد زراً مختصراً بالأسفل.',
            '<b>التشغيل في الخلفية:</b> الإعدادات ← البطارية ← تشغيل التطبيقات (App launch) ← Wellness ← إدارة يدوية، وفعّل التشغيل في الخلفية.',
            '<b>استثناء البطارية:</b> اجعل التطبيق "غير مقيّد" أو "بلا تحسين" في إعدادات البطارية.',
            'لا تستخدم أدوات "تنظيف الذاكرة" التي تغلق كل التطبيقات.'
        ]
    },
    fr: {
        intro: 'Certains téléphones ferment les applications en arrière-plan. Configurez ceci une seule fois pour garantir vos alertes :',
        steps: [
            '<b>Notifications :</b> Paramètres → Applications → Wellness → tout autoriser.',
            '<b>Alarmes et rappels</b> (Android 12+) : autorisez via le bouton ci-dessous.',
            '<b>Arrière-plan :</b> Paramètres → Batterie → Lancement d’applications → Wellness → autoriser l’exécution en arrière-plan.',
            '<b>Optimisation batterie :</b> choisissez « Non restreint » ou « Ne pas optimiser ».',
            'Évitez les nettoyeurs de mémoire automatiques qui ferment les apps.'
        ]
    },
    en: {
        intro: 'Some phones restrict background apps to save battery, delaying alerts. Adjust these once:',
        steps: [
            '<b>Notifications:</b> Settings → Apps → Wellness → allow all notifications.',
            '<b>Alarms & reminders</b> (Android 12+): allow via the shortcut button below.',
            '<b>Background running:</b> Settings → Battery → App launch → Wellness → allow background activity.',
            '<b>Battery exception:</b> set Wellness to "Unrestricted" or "Don’t optimize".',
            'Avoid aggressive RAM-cleaning tools that force-stop apps.'
        ]
    }
};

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

const SUB_ROTATE_LOCAL = {
    ar: ['Medication & Care Companion', 'رفيق العناية بالأدوية'],
    fr: ['Medication & Care Companion', 'Compagnon de suivi médical'],
    en: ['Wellness App', 'Medication & Care Companion']
};

function slotLabel(sl) {
    if (sl === 1) return t('slotMorning');
    if (sl === 2) return t('slotNoon');
    return t('slotNight');
}

export function showToast(message, icon = '✨') {
    const toast = document.getElementById('toast-notification');
    if (!toast) return;
    document.getElementById('toast-message').innerText = message;
    document.getElementById('toast-icon').innerText = icon;
    toast.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.classList.add('hidden'); }, 3000);
}

function showCustomConfirm(title, text, onYesCallback, yesLabel = t('confirmYesDelete'), danger = true) {
    document.getElementById('confirm-title').innerText = title;
    document.getElementById('confirm-text').innerText = text;
    const yesBtn = document.getElementById('confirm-yes-btn');
    yesBtn.innerText = yesLabel;
    yesBtn.className = danger ? 'flex-1 btn-danger btn-danger-solid' : 'flex-1 btn-primary';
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
        btn.className = 'flex-1 ' + (isDark === d ? 'btn-primary' : 'btn-secondary');
        btn.setAttribute('aria-pressed', String(isDark === d));
    });
}

export function applyHighContrast() {
    isHighContrast = getHighContrast();
    document.documentElement.classList.toggle('high-contrast', isHighContrast);
    const chk = document.getElementById('high-contrast-check');
    if (chk) chk.checked = isHighContrast;
}

function toggleContrast() {
    const chk = document.getElementById('high-contrast-check');
    const next = chk ? !!chk.checked : !isHighContrast;
    safeSet('wellness_high_contrast', next ? '1' : '0');
    applyHighContrast();
    showToast(t(next ? 'toastContrastOn' : 'toastContrastOff'), '🌗');
}

export function applyFontScale() {
    document.documentElement.style.setProperty('--fs', String(FONT_SCALES[getFontLevel()]));
}

function updateFontButtons() {
    [1, 2, 3].forEach(l => {
        const btn = document.getElementById('font-' + l);
        if (!btn) return;
        btn.className = 'flex-1 ' + (getFontLevel() === l ? 'btn-primary' : 'btn-secondary') +
            ' ' + ({ 1: 'text-xs', 2: 'text-sm', 3: 'text-base' })[l];
        btn.setAttribute('aria-pressed', String(getFontLevel() === l));
    });
}

function setFontScale(l) {
    safeSet('wellness_font_scale', String(l));
    applyFontScale();
    updateFontButtons();
    showToast(t('toastFontChanged'), '🔠');
}

function updateLangButtons() {
    const active = getLang();
    ['ar', 'fr', 'en'].forEach(code => {
        const btn = document.getElementById('lang-' + code);
        if (!btn) return;
        btn.className = 'flex-1 ' + (active === code ? 'btn-primary' : 'btn-secondary');
        btn.setAttribute('aria-pressed', String(active === code));
    });
}

export function applyTranslations() {
    const lang = getLang();
    const dict = getDict(lang);

    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.dataset.i18n;
        if (!key) return;
        const val = t(key, {}, lang);
        if (typeof val === 'string') el.innerText = val;
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        const key = el.dataset.i18nPlaceholder;
        if (key) el.placeholder = t(key, {}, lang);
    });

    const weekdaysEl = document.getElementById('calendar-weekdays');
    if (weekdaysEl && Array.isArray(dict.daysShort)) {
        weekdaysEl.innerHTML = dict.daysShort.map(d => `<div>${esc(d)}</div>`).join('');
    }

    const navLabels = [
        ['nav-daily', 'navDaily'],
        ['nav-meds', 'navMeds'],
        ['nav-monthly', 'navMonthly'],
        ['nav-appointments', 'navAppointments'],
        ['nav-settings', 'navSettings']
    ];
    navLabels.forEach(([id, key]) => {
        const el = document.getElementById(id);
        if (el) el.setAttribute('aria-label', t(key, {}, lang));
    });

    const fab = document.getElementById('fab-add-med');
    if (fab) fab.setAttribute('aria-label', t('fabAddMed', {}, lang));

    const inboxBtn = document.getElementById('inbox-btn');
    if (inboxBtn) inboxBtn.setAttribute('aria-label', t('inboxBtnLabel', {}, lang));

    const inboxModal = document.getElementById('inbox-modal');
    if (inboxModal && !inboxModal.classList.contains('hidden')) renderInboxList();

    const emModal = document.getElementById('emergency-modal');
    if (emModal && !emModal.classList.contains('hidden')) renderEmergencyCardBody();

    const bloodSel = document.getElementById('profile-blood-input');
    if (bloodSel && bloodSel.options.length && bloodSel.options[0].value === '') {
        bloodSel.options[0].textContent = t('bloodTypeNone', {}, lang);
    }

    const bat = document.getElementById('sec-battery');
    if (bat) {
        const bData = BATTERY_CONTENT[lang] || BATTERY_CONTENT.ar;
        const p = bat.querySelector('p');
        const ol = bat.querySelector('ol');
        if (p) p.innerText = bData.intro;
        if (ol) {
            ol.className = 'text-xs text-slate-700 dark:text-slate-200 leading-relaxed space-y-2 list-decimal ' + (lang === 'ar' ? 'pr-4' : 'pl-4');
            ol.innerHTML = bData.steps.map(s => `<li>${s}</li>`).join('');
        }
    }

    updateLangButtons();
}

function setAppLang(lang) {
    const clean = setLang(lang);
    applyDocumentDirection(clean);
    applyTranslations();
    fillTabs(currentView);
    updateNav(currentView);
    renderDailyView();
    if (currentView === 'meds') renderMedsList();
    if (currentView === 'monthly') renderCalendar();
    if (currentView === 'weekly') renderWeeklyAccordion();
    if (currentView === 'notes') renderNotesList();
    if (currentView === 'appointments') renderApptList();
    if (currentView === 'metrics') initMetricsView();
    if (!document.getElementById('sec-modules').classList.contains('hidden')) renderModulesSettings();
    if (!document.getElementById('sec-profile').classList.contains('hidden')) renderProfileSettings();
    if (!document.getElementById('sec-security').classList.contains('hidden')) renderSecuritySettings();
    if (!document.getElementById('sec-report').classList.contains('hidden')) updateReportEditUI();
    if (!document.getElementById('sec-guide').classList.contains('hidden')) renderGuide();
    if (!document.getElementById('sec-notify').classList.contains('hidden')) renderNotifyStatus();
    if (!document.getElementById('sec-stats').classList.contains('hidden')) renderStats();
    if (!document.getElementById('sec-hijri').classList.contains('hidden')) updateHijriModal();
    checkNotifyHealth();
    showToast(t('toastLangChanged'), '🌐');
}

function injectStaticIcons() {
    const logo = document.getElementById('header-logo-icon');
    if (logo) logo.innerHTML = ICONS.pill;
    const inboxIco = document.getElementById('inbox-btn-icon');
    if (inboxIco) inboxIco.innerHTML = ICONS.bell;
    const fab = document.getElementById('fab-add-med');
    if (fab) fab.innerHTML = ICONS.plus;
    const navIcons = {
        'nav-daily': ICONS.home,
        'nav-meds': ICONS.pill,
        'nav-monthly': ICONS.calendar,
        'nav-appointments': ICONS.stethoscope,
        'nav-settings': ICONS.settings
    };
    Object.entries(navIcons).forEach(([id, svg]) => {
        const slot = document.querySelector(`#${id} .nav-icon`);
        if (slot) slot.innerHTML = svg;
    });
}

function clearBackupBoxes() {
    const ex = document.getElementById('export-code-box');
    const im = document.getElementById('import-code-box');
    const pwd = document.getElementById('backup-json-password');
    const info = document.getElementById('backup-info');
    if (ex) ex.value = '';
    if (im) im.value = '';
    if (pwd) pwd.value = '';
    if (info) info.innerText = '';
    importPrev = '';
}

function toggleSection(id, force) {
    clearBackupBoxes();
    const body = document.getElementById('sec-' + id);
    if (!body) return;
    const willOpen = force === true || body.classList.contains('hidden');
    SECTIONS.forEach(x => {
        const sec = document.getElementById('sec-' + x);
        const chev = document.getElementById('chev-' + x);
        const btn = document.querySelector(`[data-action="toggle-section"][data-section="${x}"]`);
        if (sec) sec.classList.add('hidden');
        if (chev) chev.style.transform = '';
        if (btn) btn.setAttribute('aria-expanded', 'false');
    });
    if (!willOpen) return;
    body.classList.remove('hidden');
    const openChev = document.getElementById('chev-' + id);
    if (openChev) openChev.style.transform = 'rotate(180deg)';
    const openBtn = document.querySelector(`[data-action="toggle-section"][data-section="${id}"]`);
    if (openBtn) openBtn.setAttribute('aria-expanded', 'true');

    if (id === 'modules') renderModulesSettings();
    if (id === 'profile') renderProfileSettings();
    if (id === 'security') renderSecuritySettings();
    if (id === 'report') updateReportEditUI();
    if (id === 'guide') renderGuide();
    if (id === 'notify') {
        renderNotifyStatus();
        document.getElementById('rem2-check').checked = rem2On();
    }
    if (id === 'stats') renderStats();
    if (id === 'motion') updateMotionButtons();
    if (id === 'hijri') updateHijriModal();
    if (id === 'theme') { updateThemeButtons(); applyHighContrast(); }
    if (id === 'font') updateFontButtons();
    if (id === 'lang') updateLangButtons();
    if (id === 'name') document.getElementById('user-name-input').value = getUserName();
}

function openSettings(section) {
    switchView('settings');
    toggleSection(section, true);
}

function updateNav(v) {
    const ids = ['daily', 'meds', 'monthly', 'appointments', 'settings'];
    const map = { weekly: 'monthly', notes: 'appointments', metrics: 'appointments' };
    const active = map[v] || v;
    ids.forEach(id => {
        const el = document.getElementById('nav-' + id);
        if (!el) return;
        const isCurrent = id === active;
        el.className = 'relative z-10 flex-1 min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors duration-300 ' + (isCurrent ? 'text-white' : 'text-slate-300');
        if (isCurrent) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
    });
    const i = Math.max(0, ids.indexOf(active));
    const indicator = document.getElementById('nav-indicator');
    if (indicator) {
        indicator.style.right = '';
        indicator.style.insetInlineStart = `calc(6px + ${i} * (100% - 12px) / 5)`;
    }
    const fab = document.getElementById('fab-add-med');
    if (fab) fab.classList.toggle('hidden', !['daily', 'meds'].includes(v));
}

function fillTabs(v) {
    const g = TAB_GROUPS[v];
    const slot = g && document.querySelector('#view-' + v + ' .tabs-slot');
    if (!slot) return;
    const careTabs = [['appointments', t('tabAppointments')], ['notes', t('tabNotes')]];
    if (isModuleEnabled('metrics')) careTabs.push(['metrics', t('tabMetrics')]);
    const tabsByGroup = {
        cal: [['monthly', t('tabMonthly')], ['weekly', t('tabWeekly')]],
        care: careTabs
    };
    slot.innerHTML = '<div class="flex gap-2 bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-800">' +
        tabsByGroup[g].map(([id, label]) => `<button type="button" data-action="switch-view" data-view="${id}" class="flex-1 min-h-[48px] rounded-xl text-xs font-bold ${id === v ? 'bg-[var(--color-primary)] text-white' : 'text-slate-600 dark:text-slate-300'}">${esc(label)}</button>`).join('') + '</div>';
}

export function switchView(viewName) {
    currentView = viewName;
    clearBackupBoxes();
    ['daily', 'weekly', 'monthly', 'notes', 'settings', 'appointments', 'meds', 'metrics'].forEach(v => {
        const el = document.getElementById(`view-${v}`);
        if (el) el.classList.add('hidden');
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
    if (viewName === 'metrics') initMetricsView();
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

function updateMissedBadge() {
    const badge = document.getElementById('missed-badge');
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

function renderUpcoming() {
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

function updateApptAlert() {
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
            <div class="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">${esc(a.note || t('defaultApptName', {}, lang))} — ${stage === 'today' ? t('atTime', {}, lang) + ' ' + esc(a.time) : dayLabel(dt, dict.dayNames) + ' ' + t('atTime', {}, lang) + ' ' + esc(a.time)}</div>
        </button>`).join('');
    box.classList.remove('hidden');
}

function updateBackupReminder() {
    const box = document.getElementById('backup-reminder');
    if (!box) return;
    const now = new Date();
    const lang = getLang();
    if (localStorage.getItem('wellness_backup_snooze') === getDateKey(now)) {
        box.classList.add('hidden');
        return;
    }
    const last = parseInt(localStorage.getItem('wellness_last_backup'), 10);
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

function snoozeBackup() {
    safeSet('wellness_backup_snooze', getDateKey(new Date()));
    updateBackupReminder();
}

async function checkNotifyHealth() {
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

function snoozeHealth() {
    safeSet('wellness_health_snooze', String(Date.now() + 6 * 3600000));
    checkNotifyHealth();
}

function formatInvChips(inv, lang) {
    const chips = [];
    if (inv.hasStock) {
        if (inv.isOut) {
            chips.push(`<span class="text-xs font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-2 py-0.5 rounded-md">${esc(t('stockOutBadge', {}, lang))}</span>`);
        } else if (inv.isLow) {
            chips.push(`<span class="text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-md">${esc(t('stockLowBadge', { n: inv.stock }, lang))}</span>`);
        } else {
            chips.push(`<span class="text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-md">${esc(t('stockLeftBadge', { n: inv.stock }, lang))}</span>`);
        }
    }
    if (inv.isExpired) {
        chips.push(`<span class="text-xs font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-2 py-0.5 rounded-md">${esc(t('expiredBadge', {}, lang))}</span>`);
    } else if (inv.isExpiringSoon) {
        chips.push(`<span class="text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-md">${esc(t('expiringSoonBadge', { days: daysWord(inv.daysToExpiry, lang) }, lang))}</span>`);
    }
    return chips.join('');
}

function updateInventoryAlert() {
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

export function renderDailyView() {
    const startDate = getStartDate();
    const lang = getLang();
    const dict = getDict(lang);
    const dayName = dict.dayNames[currentDate.getDay()];
    document.getElementById('current-day-name').innerText = dayName;
    document.getElementById('header-day-tag').innerText = dayName;

    const d = String(currentDate.getDate()).padStart(2, '0');
    const m = String(currentDate.getMonth() + 1).padStart(2, '0');
    const y = currentDate.getFullYear();
    document.getElementById('current-date-string').innerText = `${d}/${m}/${y}`;
    document.getElementById('hijri-date').innerText = hijriText(currentDate, undefined, lang);

    const dateKey = getDateKey(currentDate);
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

    const meds = getMedsForDate(currentDate, { startDate });
    const savedState = readJSON(`meds_${dateKey}`, {});
    let completedCount = 0;
    const isFuture = isFutureDate(currentDate);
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
            const idx = daysBetween(med.startDate, currentDate) + 1;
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
        const justPopClass = lastCheckedKey === medKey ? 'dose-just-checked' : '';

        const wrap = document.createElement('div');
        wrap.className = 'dose-swipe-wrap';
        wrap.dataset.medKey = medKey;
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
    lastCheckedKey = null;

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
    } else {
        chip.classList.add('hidden');
    }
    const isTodayView = dateKey === getDateKey(new Date());
    const justCompleted = celebrateNext && isTodayView && complete;
    celebrateNext = false;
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

function renderModulesSettings() {
    const box = document.getElementById('modules-list');
    if (!box) return;
    const lang = getLang();
    const mods = getModules();
    const defs = [
        ['water', 'modWaterTitle', 'modWaterDesc'],
        ['metrics', 'modMetricsTitle', 'modMetricsDesc'],
        ['streak', 'modStreakTitle', 'modStreakDesc'],
        ['weeklySummary', 'modWeeklyTitle', 'modWeeklyDesc'],
        ['upcoming', 'modUpcomingTitle', 'modUpcomingDesc']
    ];
    box.innerHTML = defs.map(([key, titleKey, descKey]) => `
        <label class="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer min-h-[56px]">
            <input type="checkbox" ${mods[key] ? 'checked' : ''} data-action="toggle-module" data-module-key="${key}" class="mt-0.5 w-5 h-5 accent-[var(--color-primary)] shrink-0">
            <div class="space-y-0.5">
                <div class="text-xs font-black text-slate-800 dark:text-slate-100">${esc(t(titleKey, {}, lang))}</div>
                <div class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(t(descKey, {}, lang))}</div>
            </div>
        </label>
    `).join('');
}

function toggleModule(key, enabled) {
    setModuleEnabled(key, enabled);
    renderModulesSettings();
    fillTabs(currentView);
    renderDailyView();
    showToast(t('toastModuleUpdated'), '🧩');
}

function renderWaterCard() {
    const box = document.getElementById('water-card');
    if (!box) return;
    if (!isModuleEnabled('water')) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    const lang = getLang();
    const cfg = getWaterConfig();
    const dateKey = getDateKey(currentDate);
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
            ${waterConfigOpen ? `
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

function adjustWater(delta) {
    addWater(getDateKey(currentDate), delta);
    renderWaterCard();
}

function toggleWaterConfig() {
    waterConfigOpen = !waterConfigOpen;
    renderWaterCard();
}

function saveWaterSettings() {
    const goalMl = document.getElementById('water-goal-input')?.value;
    const cupMl = document.getElementById('water-cup-input')?.value;
    const remind = !!document.getElementById('water-remind-input')?.checked;
    const everyHours = document.getElementById('water-every-input')?.value;
    const startTime = document.getElementById('water-start-input')?.value;
    const endTime = document.getElementById('water-end-input')?.value;
    saveWaterConfig({ goalMl, cupMl, remind, everyHours, startTime, endTime });
    waterConfigOpen = false;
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

function initMetricsView() {
    const lang = getLang();
    const dict = getDict(lang);
    const sel = document.getElementById('metric-type-input');
    if (sel) {
        sel.innerHTML = METRIC_TYPES.map(k => `<option value="${k}">${esc((dict.metricTypes && dict.metricTypes[k]) || k)} (${esc(METRIC_UNITS[k])})</option>`).join('');
    }
    const filterSel = document.getElementById('metrics-filter-type');
    if (filterSel) {
        filterSel.innerHTML = `<option value="all">${esc(t('metricFilterAll', {}, lang))}</option>` +
            METRIC_TYPES.map(k => `<option value="${k}">${esc((dict.metricTypes && dict.metricTypes[k]) || k)}</option>`).join('');
        filterSel.value = METRIC_TYPES.includes(metricsFilter) ? metricsFilter : 'all';
        metricsFilter = filterSel.value;
    }
    const now = new Date();
    const dateInp = document.getElementById('metric-date-input');
    const timeInp = document.getElementById('metric-time-input');
    const valInp = document.getElementById('metric-value-input');
    const noteInp = document.getElementById('metric-note-input');
    if (dateInp) dateInp.value = getDateKey(currentDate);
    if (timeInp) timeInp.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (valInp) valInp.value = '';
    if (noteInp) noteInp.value = '';
    updateMetricPlaceholder();
    renderMetricsList();
}

function updateMetricPlaceholder() {
    const sel = document.getElementById('metric-type-input');
    const valInp = document.getElementById('metric-value-input');
    if (!sel || !valInp) return;
    const dict = getDict();
    valInp.placeholder = (dict.metricPlaceholders && dict.metricPlaceholders[sel.value]) || '';
}

function saveMetric() {
    const lang = getLang();
    const type = document.getElementById('metric-type-input')?.value || 'bp';
    const value = document.getElementById('metric-value-input')?.value.trim() || '';
    const date = document.getElementById('metric-date-input')?.value || getDateKey(new Date());
    const time = document.getElementById('metric-time-input')?.value || '09:00';
    const note = document.getElementById('metric-note-input')?.value.trim() || '';
    if (!value) {
        showToast(t('toastEnterMetric', {}, lang), '⚠️');
        return;
    }
    addHealthMetric({ type, value, date, time, note });
    document.getElementById('metric-value-input').value = '';
    document.getElementById('metric-note-input').value = '';
    showToast(t('toastMetricSaved', {}, lang), '📊');
    renderMetricsList();
}

function deleteMetric(id) {
    showCustomConfirm(t('deleteMetricTitle'), t('deleteMetricText'), () => {
        deleteHealthMetric(id);
        showToast(t('toastMetricDeleted'), '🗑️');
        renderMetricsList();
    });
}

function renderMetricsSummary(lang, dict) {
    const box = document.getElementById('metrics-summary-box');
    if (!box) return;
    const tile = (txt) => `<div class="bg-indigo-50/75 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-800/50 rounded-2xl px-3 py-2 font-bold text-slate-800 dark:text-slate-100">${esc(txt)}</div>`;

    if (metricsFilter === 'all') {
        const rows = METRIC_TYPES.map(k => ({ k, sum: getMetricsSummary(k) })).filter(x => x.sum);
        if (!rows.length) {
            box.classList.add('hidden');
            box.innerHTML = '';
            return;
        }
        box.classList.remove('hidden');
        box.innerHTML = rows.map(({ k, sum }) => {
            const label = (dict.metricTypes && dict.metricTypes[k]) || k;
            const val = `${sum.latest.value} ${sum.unit || ''}`.trim();
            return `<div class="bg-indigo-50/75 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-800/50 rounded-2xl px-3 py-2 space-y-0.5"><div class="text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">${esc(label)} (${sum.count})</div><div class="font-black text-[var(--color-primary)] dark:text-indigo-300 truncate">${esc(val)}</div></div>`;
        }).join('');
        return;
    }

    const sum = getMetricsSummary(metricsFilter);
    if (!sum) {
        box.classList.add('hidden');
        box.innerHTML = '';
        return;
    }
    box.classList.remove('hidden');
    const tiles = [
        tile(t('metricSummaryCount', { n: sum.count }, lang)),
        tile(t('metricSummaryLatest', { val: `${sum.latest.value} ${sum.unit || ''}`.trim() }, lang))
    ];
    if (sum.avgText) {
        tiles.push(tile(t('metricSummaryAvg', { val: `${sum.avgText} ${sum.unit || ''}`.trim() }, lang)));
    }
    if (typeof sum.min === 'number' && typeof sum.max === 'number') {
        tiles.push(tile(t('metricSummaryRange', { min: sum.min, max: sum.max }, lang)));
    }
    box.innerHTML = tiles.join('');
}

function renderMetricsList() {
    const container = document.getElementById('metrics-list-container');
    if (!container) return;
    const lang = getLang();
    const dict = getDict(lang);
    renderMetricsSummary(lang, dict);
    const all = getHealthMetrics();
    const list = metricsFilter === 'all' ? all : all.filter(m => m.type === metricsFilter);
    if (!list.length) {
        container.innerHTML = `<div class="p-6 text-center text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-2xl space-y-2"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.heartPulse}</div><div>${esc(t('noMetrics', {}, lang))}</div></div>`;
        return;
    }
    container.innerHTML = list.map(m => `
        <div class="bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex justify-between items-start gap-3">
            <div class="space-y-1 flex-1">
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="text-xs font-bold bg-indigo-100 dark:bg-indigo-900/60 text-[var(--color-primary)] dark:text-indigo-300 px-2 py-0.5 rounded-md">${esc((dict.metricTypes && dict.metricTypes[m.type]) || m.type)}</span>
                    <span class="text-xs font-black text-slate-900 dark:text-white">${esc(m.value)} ${esc(m.unit || METRIC_UNITS[m.type] || '')}</span>
                </div>
                <p class="text-xs text-slate-600 dark:text-slate-300">${esc(fmtKey(m.date))} • ${esc(m.time || '')}${m.note ? ' — ' + esc(m.note) : ''}</p>
            </div>
            <button type="button" data-action="delete-metric" data-id="${esc(m.id)}" aria-label="${esc(t('deleteMetricTitle', {}, lang))}" class="touch-target flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition">
                ${ICONS.trash}
            </button>
        </div>
    `).join('');
}

function applyToggle(medId) {
    const dateKey = getDateKey(currentDate);
    const before = dayStats(currentDate);
    const savedState = readJSON(`meds_${dateKey}`, {});
    const medObj = getMedsForDate(currentDate).find(m => (m.key || m.id) === medId) || { id: medId.split('__')[0], key: medId };
    const nowChecked = applyDoseTaken(dateKey, medObj, !savedState[medId]);
    if (nowChecked) {
        lastCheckedKey = medId;
        try { navigator.vibrate && navigator.vibrate(18); } catch {}
    }
    const after = dayStats(currentDate);
    celebrateNext = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    renderDailyView();
}

function toggleMed(medId) {
    const lang = getLang();
    if (isFutureDate(currentDate)) {
        showToast(t('toastFutureLocked', {}, lang), '⚠️');
        renderDailyView();
        return;
    }
    const state = readJSON(`meds_${getDateKey(currentDate)}`, {});
    const willCheck = !state[medId];

    if (!willCheck && getDateKey(currentDate) < getDateKey(new Date())) {
        showToast(t('toastPastLocked', {}, lang), '🔒');
        renderDailyView();
        return;
    }

    const medObj = getMedsForDate(currentDate).find(m => (m.key || m.id) === medId);
    if (medObj && medObj.confirm && willCheck) {
        showCustomConfirm(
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

function completeSlotDoses(slotOrder) {
    const lang = getLang();
    if (isFutureDate(currentDate)) {
        showToast(t('toastFutureLocked', {}, lang), '⚠️');
        return;
    }
    const dateKey = getDateKey(currentDate);
    const before = dayStats(currentDate);
    const savedState = readJSON(`meds_${dateKey}`, {});
    const slotMeds = getMedsForDate(currentDate).filter(m => m.order === slotOrder);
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
    const after = dayStats(currentDate);
    celebrateNext = after.total > 0 && after.done === after.total && !(before.total > 0 && before.done === before.total);
    renderDailyView();
    const msg = hasSensitivePending
        ? `${t('toastSlotCompleted', {}, lang)} ${t('toastSlotSkippedSensitive', {}, lang)}`
        : t('toastSlotCompleted', {}, lang);
    showToast(msg, '✅');
}

function setupSwipeCards() {
    const container = document.getElementById('medications-container');
    if (!container) return;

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
        if (lockedHorizontal) suppressCardClickUntil = Date.now() + 280;
        resetVisual();
        if (triggered && medKey) toggleMed(medKey);
    };

    container.addEventListener('pointerup', endSwipe);
    container.addEventListener('pointercancel', resetVisual);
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
    const dict = getDict();

    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const todayKey = getDateKey(new Date());
    const startDate = getStartDate();

    document.getElementById('calendar-month-year').innerText = `${dict.monthNames[month]} ${year}`;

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
            if (key < todayKey) dotClass = allDone ? 'bg-emerald-600' : 'bg-rose-600';
            else if (key === todayKey) dotClass = allDone ? 'bg-emerald-600' : 'bg-amber-500';
            else dotClass = 'bg-slate-400';
        }
        const ring = isInjection ? ' ring-2 ring-purple-600 ring-offset-1 dark:ring-offset-slate-800' : '';

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `min-h-[48px] rounded-2xl flex flex-col items-center justify-center text-xs font-bold border transition cursor-pointer ${isToday ? 'border-[var(--color-primary)] bg-indigo-50 dark:bg-indigo-950/40 text-[var(--color-primary)] dark:text-indigo-300' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-800 dark:text-slate-100 hover:border-[var(--color-primary)]'}`;
        cell.dataset.action = 'select-calendar-day';
        cell.dataset.dateKey = key;
        cell.setAttribute('aria-label', `${d} ${dict.monthNames[month]}`);
        cell.innerHTML = `
            <span>${d}</span>
            <span class="w-2.5 h-2.5 rounded-full mt-1 ${dotClass}${ring}" aria-hidden="true"></span>
        `;
        grid.appendChild(cell);
    }
}

function renderWeeklyAccordion() {
    const container = document.getElementById('weekly-accordion');
    container.innerHTML = '';
    const lang = getLang();
    const dict = getDict(lang);

    CHIP_ORDER.forEach(dow => {
        const meds = getMedsForWeekday(dow);

        const item = document.createElement('div');
        item.className = 'bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm';
        item.innerHTML = `
            <div class="flex justify-between items-center font-bold text-xs text-slate-800 dark:text-slate-100">
                <span>📅 ${esc(dict.dayNames[dow])}</span>
                <span class="text-[var(--color-primary)] dark:text-indigo-300 text-xs font-bold">${esc(t('medsCountLabel', { n: meds.length }, lang))}</span>
            </div>
            <div class="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                ${meds.map(m => `<div class="text-xs flex justify-between gap-2 text-slate-700 dark:text-slate-200"><span>${medIcon(m)} ${esc(m.name)}</span><span class="text-[var(--color-primary)] dark:text-indigo-300 font-medium">${esc(m.timeStr)} - ${esc(m.dose)}</span></div>`).join('')}
            </div>
        `;
        container.appendChild(item);
    });

    readArr('customMeds').filter(m => m.schedule && (m.schedule.type === 'monthly' || m.schedule.type === 'interval')).forEach(m => {
        const note = document.createElement('div');
        note.className = 'bg-indigo-50 dark:bg-indigo-950/30 rounded-3xl border border-indigo-200 dark:border-indigo-800/50 p-4 text-xs font-bold text-indigo-800 dark:text-indigo-200';
        note.innerText = `${medIcon(m)} ${m.name}: ${m.desc}`;
        container.appendChild(note);
    });
}

function isMedCourseEnded(med, now = new Date()) {
    return Boolean(med.durationDays && med.startDate && daysBetween(med.startDate, now) >= med.durationDays);
}

function updateMedsFilterButtons() {
    ['all', 'active', 'alerts'].forEach(mode => {
        const btn = document.getElementById(`meds-filter-${mode}`);
        if (!btn) return;
        const active = medsFilter === mode;
        btn.className = `${active ? 'btn-primary' : 'btn-secondary'} text-xs px-3 py-1.5 min-h-[38px]`;
        btn.setAttribute('aria-pressed', String(active));
    });
}

function renderMedListItem(m, lang, dict) {
    let badges = '';
    if (m.durationDays && m.startDate) {
        const idx = daysBetween(m.startDate, new Date());
        if (idx >= m.durationDays) badges += `<span class="text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md">${esc(t('medEnded', {}, lang))}</span>`;
        else if (idx < 0) badges += `<span class="text-xs font-bold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-md">${esc(t('medNotStarted', {}, lang))}</span>`;
    }
    if (m.meal && m.meal !== 'any' && dict.mealModes && dict.mealModes[m.meal]) {
        badges += `<span class="text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/50 text-[var(--color-primary)] dark:text-indigo-300 px-2 py-0.5 rounded-md">🍽️ ${esc(dict.mealModes[m.meal])}</span>`;
    }
    badges += formatInvChips(getInventoryStatus(m), lang);
    return `<div role="button" tabindex="0" data-action="open-detail" data-id="${esc(m.id)}" class="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-3.5 cursor-pointer min-h-[64px]">
        <div class="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-slate-800 flex items-center justify-center text-base shrink-0">${medIcon(m)}</div>
        <div class="flex-1 min-w-0 space-y-1">
            <div class="flex items-center gap-1.5 flex-wrap"><h4 class="font-bold text-sm text-slate-900 dark:text-slate-100">${esc(m.name)}</h4>${badges}</div>
            <p class="text-xs text-[var(--color-primary)] dark:text-indigo-300 font-medium">${esc(m.dose)} • ${esc((m.slots || [m.order]).map(x => slotLabel(x)).join(' + '))}</p>
            <p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(m.desc || '')}</p>
        </div></div>`;
}

function renderMedsList() {
    const box = document.getElementById('meds-list');
    const lang = getLang();
    const dict = getDict(lang);
    updateMedsFilterButtons();
    const all = readArr('customMeds').sort((a, b) => a.order - b.order);
    if (all.length === 0) {
        box.innerHTML = `<div class="bg-white dark:bg-slate-900 p-8 rounded-3xl text-center text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 leading-relaxed space-y-3"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyMeds}</div><div>${t('noMedsList', {}, lang)}</div></div>`;
        return;
    }

    const q = medsSearchQuery.trim().toLowerCase();
    const filtered = all.filter(m => {
        if (q) {
            const hay = `${m.name || ''} ${m.dose || ''} ${m.desc || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (medsFilter === 'active') return !isMedCourseEnded(m);
        if (medsFilter === 'alerts') return getInventoryStatus(m).hasAlert;
        return true;
    });

    if (filtered.length === 0) {
        box.innerHTML = `<div class="bg-white dark:bg-slate-900 p-6 rounded-3xl text-center text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800">${esc(t('noMatchingMeds', {}, lang))}</div>`;
        return;
    }

    if (medsFilter === 'active') {
        box.innerHTML = filtered.map(m => renderMedListItem(m, lang, dict)).join('');
        return;
    }

    const activeList = filtered.filter(m => !isMedCourseEnded(m));
    const endedList = filtered.filter(m => isMedCourseEnded(m));
    let html = activeList.map(m => renderMedListItem(m, lang, dict)).join('');
    if (endedList.length > 0) {
        html += `<details class="bg-slate-100/80 dark:bg-slate-900/70 rounded-3xl border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
            <summary class="cursor-pointer font-bold text-xs text-slate-700 dark:text-slate-200 min-h-[40px] flex items-center justify-between px-2">
                <span>📦 ${esc(t('archivedMedsHeader', {}, lang))} (${endedList.length})</span>
                <span aria-hidden="true">⌄</span>
            </summary>
            <div class="space-y-2.5 pt-1">${endedList.map(m => renderMedListItem(m, lang, dict)).join('')}</div>
        </details>`;
    }
    box.innerHTML = html;
}

function renderGuide() {
    const container = document.getElementById('guide-container');
    const lang = getLang();
    const steps = GUIDE_STEPS[lang] || GUIDE_STEPS.ar;
    const disclaimer = lang === 'fr'
        ? '⚕️ Application d’organisation et de rappel uniquement ; ne remplace pas un avis médical.'
        : lang === 'en'
            ? '⚕️ For personal tracking and reminders only; does not replace medical advice.'
            : '⚕️ هذا التطبيق للتذكير والتنظيم فقط، ولا يغني عن استشارة الطبيب أو الصيدلي.';
    container.innerHTML = steps.map((st, i) => `
        <div class="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm flex gap-3.5">
            <div class="w-11 h-11 rounded-2xl bg-[var(--color-primary)] text-white flex items-center justify-center text-lg shrink-0 shadow-sm" aria-hidden="true">${st[0]}</div>
            <div class="space-y-1"><h4 class="calli text-lg text-slate-900 dark:text-slate-100">${i + 1}. ${esc(st[1])}</h4><p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(st[2])}</p></div>
        </div>`).join('') + `
        <button type="button" data-action="open-add-modal" class="w-full btn-primary">${esc(t('addFirstMed', {}, lang))}</button>
        <p class="text-xs text-slate-600 dark:text-slate-300 text-center leading-relaxed px-4">${esc(disclaimer)}</p>`;
}

function initNotesView() {
    document.getElementById('note-date-input').value = getDateKey(currentDate);
    resetNoteForm();
    renderNotesList();
}

function saveStructuredNote() {
    const lang = getLang();
    const dateVal = document.getElementById('note-date-input').value;
    const textVal = document.getElementById('note-text-input').value.trim();

    if (!dateVal || !textVal) {
        showToast(t('toastEnterNote', {}, lang), '⚠️');
        return;
    }

    let notesList = readArr('wellness_structured_notes');

    if (editingNoteId) {
        notesList = notesList.map(n => n.id === editingNoteId ? { ...n, date: dateVal, text: textVal, updatedAt: Date.now() } : n);
        showToast(t('toastNoteUpdated', {}, lang), '✏️');
    } else {
        notesList.push({ id: 'note_' + Date.now(), date: dateVal, text: textVal, createdAt: Date.now() });
        showToast(t('toastNoteSaved', {}, lang), '✅');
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
    document.getElementById('note-form-title').innerText = t('editNoteTitle');
    document.getElementById('btn-save-note').innerText = t('saveChanges');
    document.getElementById('btn-cancel-edit').classList.remove('hidden');
}

function deleteNote(id) {
    showCustomConfirm(t('deleteNoteTitle'), t('deleteNoteText'), () => {
        const notesList = readArr('wellness_structured_notes').filter(n => n.id !== id);
        safeSet('wellness_structured_notes', JSON.stringify(notesList));
        showToast(t('toastNoteDeleted'), '🗑️');
        resetNoteForm();
        renderNotesList();
    });
}

function resetNoteForm() {
    editingNoteId = null;
    document.getElementById('note-text-input').value = '';
    document.getElementById('note-form-title').innerText = t('addNoteTitle');
    document.getElementById('btn-save-note').innerText = t('saveNote');
    document.getElementById('btn-cancel-edit').classList.add('hidden');
}

function renderNotesList() {
    const container = document.getElementById('notes-list-container');
    container.innerHTML = '';
    const lang = getLang();
    const notesList = readArr('wellness_structured_notes').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    if (notesList.length === 0) {
        container.innerHTML = `<div class="p-6 text-center text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-2xl space-y-2"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyNotes}</div><div>${esc(t('noNotes', {}, lang))}</div></div>`;
        return;
    }

    notesList.forEach(n => {
        const item = document.createElement('div');
        item.className = 'bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex justify-between items-start gap-3 transition hover:border-[var(--color-primary)]';
        item.innerHTML = `
            <div class="flex-1 cursor-pointer" role="button" tabindex="0" data-action="edit-note" data-id="${esc(n.id)}">
                <div class="flex items-center gap-2 mb-1">
                    <span class="text-xs font-bold bg-indigo-100 dark:bg-indigo-900/60 text-[var(--color-primary)] dark:text-indigo-300 px-2 py-0.5 rounded-md">${esc(n.date)}</span>
                    <span class="text-xs text-slate-500 dark:text-slate-400">${esc(t('tapToEdit', {}, lang))}</span>
                </div>
                <p class="text-xs text-slate-800 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">${esc(n.text)}</p>
            </div>
            <button type="button" data-action="delete-note" data-id="${esc(n.id)}" aria-label="${esc(t('deleteNoteTitle', {}, lang))}" class="touch-target flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition">
                ${ICONS.trash}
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
    document.getElementById('appt-form-title').innerText = t('addApptTitle');
    document.getElementById('btn-save-appt').innerText = t('saveAppt');
    document.getElementById('btn-cancel-appt').classList.add('hidden');
}

function saveAppointment() {
    const lang = getLang();
    const date = document.getElementById('appt-date-input').value;
    const time = document.getElementById('appt-time-input').value;
    const note = document.getElementById('appt-note-input').value.trim();
    if (!date || !time) {
        showToast(t('toastEnterAppt', {}, lang), '⚠️');
        return;
    }
    let list = getAppointments();
    if (editingApptId) {
        list = list.map(a => a.id === editingApptId ? { ...a, date, time, note } : a);
        showToast(t('toastApptUpdated', {}, lang), '✏️');
    } else {
        list.push({ id: 'appt_' + Date.now(), date, time, note });
        showToast(t('toastApptSaved', {}, lang), '🩺');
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
    document.getElementById('appt-form-title').innerText = t('editApptTitle');
    document.getElementById('btn-save-appt').innerText = t('saveChanges');
    document.getElementById('btn-cancel-appt').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function deleteAppointment(id) {
    showCustomConfirm(t('deleteApptTitle'), t('deleteApptText'), () => {
        const list = getAppointments().filter(a => a.id !== id);
        safeSet('wellness_appointments', JSON.stringify(list));
        showToast(t('toastApptDeleted'), '🗑️');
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
    const lang = getLang();
    const dict = getDict(lang);
    const all = getAppointments().map(a => ({ a, dt: apptDateTime(a) }));
    const upcoming = all.filter(x => x.dt >= now).sort((x, y) => x.dt - y.dt);
    const past = all.filter(x => x.dt < now).sort((x, y) => y.dt - x.dt);

    const item = (x, isPast) => {
        const rel = isPast ? '' : `<span class="text-xs font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-md">${esc(relDays(daysBetween(todayKey, x.dt), lang))}</span>`;
        return `
            <div class="bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex justify-between items-start gap-3 ${isPast ? 'opacity-65' : ''}">
                <div class="flex-1 cursor-pointer space-y-1" role="button" tabindex="0" data-action="edit-appt" data-id="${esc(x.a.id)}">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="text-xs font-bold bg-indigo-100 dark:bg-indigo-900/60 text-[var(--color-primary)] dark:text-indigo-300 px-2 py-0.5 rounded-md">${esc(dayLabel(x.dt, dict.dayNames))}/${x.dt.getFullYear()} • ${esc(x.a.time)}</span>
                        ${rel}
                    </div>
                    <p class="text-xs text-slate-800 dark:text-slate-100 leading-relaxed">${esc(x.a.note || t('defaultApptName', {}, lang))}</p>
                    <span class="text-xs text-slate-500 dark:text-slate-400">${esc(t('tapToEdit', {}, lang))}</span>
                </div>
                <button type="button" data-action="delete-appt" data-id="${esc(x.a.id)}" aria-label="${esc(t('deleteApptTitle', {}, lang))}" class="touch-target flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition">
                    ${ICONS.trash}
                </button>
            </div>`;
    };

    if (all.length === 0) {
        container.innerHTML = `<div class="p-6 text-center text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-2xl space-y-2"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyAppts}</div><div>${esc(t('noAppts', {}, lang))}</div></div>`;
        return;
    }
    let html = '';
    if (upcoming.length) html += `<h4 class="font-black text-xs text-slate-600 dark:text-slate-300 uppercase tracking-wider">${esc(t('upcomingAppts', {}, lang))}</h4>` + upcoming.map(x => item(x, false)).join('');
    if (past.length) html += `<h4 class="font-black text-xs text-slate-600 dark:text-slate-300 uppercase tracking-wider pt-2">${esc(t('pastAppts', {}, lang))}</h4>` + past.map(x => item(x, true)).join('');
    container.innerHTML = html;
}

function openDetailModal(medId, medKey = null) {
    const med = readArr('customMeds').find(m => m.id === medId);
    if (!med) return;
    const lang = getLang();
    const dict = getDict(lang);
    const dateKey = getDateKey(currentDate);
    detailContext = { medId, medKey, dateKey };

    document.getElementById('modal-title').innerText = medIcon(med) + ' ' + med.name;
    document.getElementById('modal-sub').innerText = med.sub || t('customMedSub', {}, lang);
    document.getElementById('modal-dose').innerText = med.dose;
    document.getElementById('modal-time').innerText = med.timeStr;
    document.getElementById('modal-instructions').innerText = med.desc || t('defaultInstructions', {}, lang);

    const mealRow = document.getElementById('modal-meal-row');
    const mealEl = document.getElementById('modal-meal');
    if (med.meal && med.meal !== 'any' && dict.mealModes && dict.mealModes[med.meal]) {
        mealEl.innerText = '🍽️ ' + dict.mealModes[med.meal];
        mealRow.classList.remove('hidden');
    } else {
        mealRow.classList.add('hidden');
    }

    const invBox = document.getElementById('modal-inventory-box');
    const invHtml = formatInvChips(getInventoryStatus(med), lang);
    if (invHtml || med.expiryDate) {
        const expBadge = med.expiryDate && !getInventoryStatus(med).isExpired && !getInventoryStatus(med).isExpiringSoon
            ? `<span class="text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-md">${esc(fmtKey(med.expiryDate))}</span>`
            : '';
        invBox.innerHTML = invHtml + expBadge;
        invBox.classList.remove('hidden');
    } else {
        invBox.innerHTML = '';
        invBox.classList.add('hidden');
    }

    const doseControls = document.getElementById('modal-dose-controls');
    const takenBox = document.getElementById('detail-taken-box');
    const skipBox = document.getElementById('detail-skip-box');
    const isFuture = isFutureDate(currentDate);
    const todayKeyNow = getDateKey(new Date());

    if (medKey && !isFuture) {
        const state = readJSON(`meds_${dateKey}`, {});
        const isChecked = !!state[medKey];
        const meta = getDoseMeta(dateKey, medKey);
        const isLockedPast = isChecked && dateKey < todayKeyNow;

        doseControls.classList.remove('hidden');
        if (isChecked) {
            document.getElementById('detail-taken-at').value = (meta && meta.takenAt) || currentHHMM();
            takenBox.classList.remove('hidden');
        } else {
            takenBox.classList.add('hidden');
        }

        if (!isLockedPast) {
            const skipSel = document.getElementById('detail-skip-reason');
            skipSel.innerHTML = SKIP_REASONS.map(r => `<option value="${r}">${esc((dict.skipReasons && dict.skipReasons[r]) || r)}</option>`).join('');
            skipSel.value = (meta && meta.status === 'skipped' && meta.reason) ? meta.reason : 'forgot';
            skipBox.classList.remove('hidden');
        } else {
            skipBox.classList.add('hidden');
        }
    } else {
        doseControls.classList.add('hidden');
        takenBox.classList.add('hidden');
        skipBox.classList.add('hidden');
    }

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

    const refillInput = document.getElementById('detail-refill-qty');
    if (refillInput) refillInput.value = '';

    const editBtn = document.getElementById('modal-edit-btn');
    editBtn.classList.remove('hidden');
    editBtn.onclick = () => openEditMed(med.id);

    document.getElementById('detail-modal').classList.remove('hidden');
}

function refillMedFromModal() {
    if (!detailContext || !detailContext.medId) return;
    const inp = document.getElementById('detail-refill-qty');
    const nextStock = refillMedStock(detailContext.medId, inp ? inp.value : '');
    if (nextStock === null) {
        if (inp) inp.focus();
        return;
    }
    if (inp) inp.value = '';
    openDetailModal(detailContext.medId, detailContext.medKey);
    updateInventoryAlert();
    renderDailyView();
    if (currentView === 'meds') renderMedsList();
    showToast(t('toastRefilled', { n: nextStock }), '📦');
}

function closeDetailModal() {
    detailContext = null;
    document.getElementById('detail-modal').classList.add('hidden');
}

function saveDoseTakenTimeFromModal() {
    if (!detailContext || !detailContext.medKey) return;
    const val = document.getElementById('detail-taken-at').value;
    if (!updateDoseTakenTime(detailContext.dateKey, detailContext.medKey, val)) return;
    showToast(t('toastTakenTimeSaved'), '⏰');
    renderDailyView();
}

function skipDoseFromModal() {
    if (!detailContext || !detailContext.medKey) return;
    const reason = document.getElementById('detail-skip-reason').value || 'other';
    const medObj = { id: detailContext.medId, key: detailContext.medKey };
    applyDoseSkipped(detailContext.dateKey, medObj, reason);
    closeDetailModal();
    showToast(t('toastDoseSkipped'), '⏭️');
    renderDailyView();
}

function openAddModal() {
    initAddForm();
    editingMedId = null;
    document.getElementById('add-modal-title').innerText = t('addMedModalTitle');
    document.getElementById('btn-save-med').innerText = t('saveAndAdd');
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
    const schedType = m.schedule ? m.schedule.type : 'weekdays';
    if (schedType === 'daily') setAddMode('daily');
    else if (schedType === 'weekdays') { addDays = [...(m.days || [])]; setAddMode('days'); }
    else if (schedType === 'monthly') { setAddMode('monthly'); g('custom-month-day').value = m.schedule.dayOfMonth; }
    else { setAddMode('interval'); g('custom-every').value = m.schedule.every; }

    const dv = m.durationDays ? String(m.durationDays) : '0';
    if (['0', '7', '14', '30', '60', '90'].includes(dv)) g('custom-duration').value = dv;
    else { g('custom-duration').value = 'custom'; g('custom-duration-days').value = m.durationDays; }
    onDurationChange();
    if (m.startDate) g('custom-start').value = m.startDate;
    g('custom-meal').value = MEAL_MODES.includes(m.meal) ? m.meal : 'any';
    g('custom-stock').value = typeof m.stock === 'number' && Number.isFinite(m.stock) ? String(m.stock) : '';
    g('custom-low-stock').value = typeof m.lowStockAt === 'number' && Number.isFinite(m.lowStockAt) ? String(m.lowStockAt) : '5';
    g('custom-expiry').value = m.expiryDate || '';
    g('custom-confirm').checked = !!m.confirm;
    g('add-modal-title').innerText = t('editMedModalTitle');
    g('btn-save-med').innerText = t('saveChanges');
    g('add-modal').classList.remove('hidden');
}

function initAddForm() {
    const dict = getDict();
    const typeSel = document.getElementById('custom-type');
    typeSel.innerHTML = Object.entries(MED_TYPES).map(([k, v]) => `<option value="${k}">${v[0]} ${esc((dict.medTypes && dict.medTypes[k]) || v[1])}</option>`).join('');
    typeSel.value = 'pill';
    const mealSel = document.getElementById('custom-meal');
    if (mealSel) {
        mealSel.innerHTML = MEAL_MODES.map(k => `<option value="${k}">${esc((dict.mealModes && dict.mealModes[k]) || k)}</option>`).join('');
        mealSel.value = 'any';
    }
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
    document.getElementById('custom-stock').value = '';
    document.getElementById('custom-low-stock').value = '5';
    document.getElementById('custom-expiry').value = '';
    document.getElementById('custom-confirm').checked = false;
    addDays = [];
    addSlots = [1];
    addTimes = {};
    renderAddSlots();
    setAddMode('daily');
}

function setAddMode(mode) {
    addMode = mode;
    ['daily', 'days', 'monthly', 'interval'].forEach(m => {
        const btn = document.getElementById('add-mode-' + m);
        btn.className = 'w-full ' + (m === mode ? 'btn-primary' : 'btn-secondary');
        btn.setAttribute('aria-pressed', String(m === mode));
    });
    document.getElementById('add-days-box').classList.toggle('hidden', mode !== 'days');
    document.getElementById('add-month-box').classList.toggle('hidden', mode !== 'monthly');
    document.getElementById('add-every-box').classList.toggle('hidden', mode !== 'interval');
    renderAddDays();
}

function renderAddDays() {
    const box = document.getElementById('add-days-box');
    const dict = getDict();
    box.innerHTML = '';
    CHIP_ORDER.forEach(dow => {
        const active = addDays.includes(dow);
        const b = document.createElement('button');
        b.type = 'button';
        b.innerText = dict.daysShort[dow];
        b.className = (active ? 'btn-primary' : 'btn-secondary') + ' !px-3 !py-2';
        b.setAttribute('aria-pressed', String(active));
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
        const active = addSlots.includes(sl);
        const b = document.createElement('button');
        b.type = 'button';
        b.innerText = ({ 1: '🌅 ', 2: '☀️ ', 3: '🌙 ' })[sl] + slotLabel(sl);
        b.className = (active ? 'btn-primary' : 'btn-secondary') + ' !px-3 !py-2';
        b.setAttribute('aria-pressed', String(active));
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
        row.className = 'flex items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-300';
        const lab = document.createElement('span');
        lab.innerText = t('slotTimePrefix') + slotLabel(sl);
        const inp = document.createElement('input');
        inp.type = 'time';
        inp.value = addTimes[sl] || DEFAULT_TIMES[sl];
        inp.className = 'min-h-[48px] px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-xl text-xs bg-slate-50 dark:bg-slate-800';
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
    const lang = getLang();
    const dict = getDict(lang);
    const name = document.getElementById('custom-name').value.trim();
    const dose = document.getElementById('custom-dose').value.trim();
    if (!name) { showToast(t('toastEnterMedName', {}, lang), '⚠️'); return; }
    if (addSlots.length === 0) { showToast(t('toastPickSlot', {}, lang), '⚠️'); return; }
    const slots = [...addSlots].sort((a, b) => a - b);

    let schedule;
    let days = [0, 1, 2, 3, 4, 5, 6];
    let whenText;
    if (addMode === 'daily') {
        schedule = { type: 'daily' };
        whenText = lang === 'fr' ? 'Quotidien' : lang === 'en' ? 'Daily' : 'يؤخذ يومياً';
    } else if (addMode === 'days') {
        if (addDays.length === 0) { showToast(t('toastPickDay', {}, lang), '⚠️'); return; }
        days = [...addDays].sort((a, b) => a - b);
        schedule = { type: 'weekdays' };
        const dayLabels = CHIP_ORDER.filter(x => days.includes(x)).map(x => dict.dayNames[x]).join(lang === 'ar' ? '، ' : ', ');
        whenText = lang === 'ar' ? 'يؤخذ أيام: ' + dayLabels : dayLabels;
    } else if (addMode === 'monthly') {
        const n = parseInt(document.getElementById('custom-month-day').value, 10);
        if (!n || n < 1 || n > 31) { showToast(t('toastBadMonthDay', {}, lang), '⚠️'); return; }
        schedule = { type: 'monthly', dayOfMonth: n };
        whenText = lang === 'fr'
            ? `Chaque ${n} du mois`
            : lang === 'en'
                ? `Day ${n} of each month`
                : `يؤخذ يوم ${n} من كل شهر` + (n > 28 ? ' (وفي آخر يوم من الأشهر الأقصر)' : '');
    } else {
        const n = parseInt(document.getElementById('custom-every').value, 10);
        if (!n || n < 2 || n > 365) { showToast(t('toastBadInterval', {}, lang), '⚠️'); return; }
        schedule = { type: 'interval', every: n };
        whenText = lang === 'fr' ? `Tous les ${n} jours` : lang === 'en' ? `Every ${n} days` : `يؤخذ كل ${n} أيام`;
    }

    let durationDays = null;
    const dv = document.getElementById('custom-duration').value;
    if (dv === 'custom') {
        const n = parseInt(document.getElementById('custom-duration-days').value, 10);
        if (!n || n < 1 || n > 365) { showToast(t('toastBadDuration', {}, lang), '⚠️'); return; }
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
    const timeStr = slots.map(x => slotLabel(x)).join(' + ');

    let durText;
    if (durationDays) {
        const [sy, sm, sd] = startDate.split('-').map(Number);
        const endFormatted = fmtKey(getDateKey(new Date(sy, sm - 1, sd + durationDays - 1)));
        durText = lang === 'fr'
            ? `${durationDays} j (${fmtKey(startDate)} → ${endFormatted})`
            : lang === 'en'
                ? `${durationDays} days (${fmtKey(startDate)} → ${endFormatted})`
                : `لمدة ${durationDays} يوماً (من ${fmtKey(startDate)} إلى ${endFormatted}).`;
    } else {
        durText = lang === 'fr'
            ? `à partir du ${fmtKey(startDate)}`
            : lang === 'en'
                ? `starting ${fmtKey(startDate)}`
                : `بدون مدة محددة (ابتداءً من ${fmtKey(startDate)}).`;
    }

    const sensitive = document.getElementById('custom-confirm').checked;
    const mealVal = document.getElementById('custom-meal')?.value || 'any';
    const rawStock = document.getElementById('custom-stock')?.value.trim();
    const parsedStock = rawStock !== '' && Number.isFinite(Number(rawStock)) ? Math.max(0, Math.round(Number(rawStock))) : null;
    const rawLow = document.getElementById('custom-low-stock')?.value.trim();
    const parsedLow = rawLow !== '' && Number.isFinite(Number(rawLow)) ? Math.max(0, Math.round(Number(rawLow))) : 5;
    const expiryDate = document.getElementById('custom-expiry')?.value || '';

    const list = readArr('customMeds');
    const wasEdit = !!editingMedId;
    const medObj = {
        id: editingMedId || 'custom_' + Date.now(),
        slots,
        name,
        times: Object.fromEntries(slots.map(sl => [sl, /^\d{2}:\d{2}$/.test(addTimes[sl]) ? addTimes[sl] : DEFAULT_TIMES[sl]])),
        sub: t('customMedSub', {}, lang),
        type: document.getElementById('custom-type').value,
        dose: dose || '-',
        timeStr,
        order,
        days,
        schedule,
        startDate,
        durationDays,
        meal: MEAL_MODES.includes(mealVal) ? mealVal : 'any',
        stock: parsedStock,
        lowStockAt: parsedLow,
        expiryDate,
        confirm: sensitive,
        warning: sensitive ? t('sensitiveWarning', {}, lang) : '',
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
    showToast(t(wasEdit ? 'toastMedUpdated' : 'toastMedAdded', {}, lang), '💊');
    renderDailyView();
    if (!document.getElementById('view-meds').classList.contains('hidden')) renderMedsList();
}

function deleteCustomMed(id, name) {
    closeDetailModal();
    showCustomConfirm(t('deleteMedTitle'), t('deleteMedText', { name }), () => {
        const list = readArr('customMeds').filter(m => m.id !== id);
        safeSet('customMeds', JSON.stringify(list));
        showToast(t('toastMedDeleted'), '🗑️');
        renderDailyView();
        if (!document.getElementById('view-meds').classList.contains('hidden')) renderMedsList();
    });
}

function renderStats() {
    const box = document.getElementById('stats-box');
    const lang = getLang();
    const dict = getDict(lang);
    const st = computeStats(parseInt(document.getElementById('stats-days').value, 10));
    if (!st.T) {
        box.innerHTML = `<div class="p-4 text-center text-xs text-slate-500 dark:text-slate-400">${esc(t('noEnoughData', {}, lang))}</div>`;
        return;
    }
    const col = x => !x.t ? 'bg-slate-200 dark:bg-slate-700' : x.d === x.t ? 'bg-emerald-600' : x.d / x.t >= 0.5 ? 'bg-amber-500' : 'bg-rose-500';
    const days = st.wd.map((w, i) => ({ i, p: w.t ? w.d / w.t : -1 })).filter(x => x.p >= 0);
    const bestD = days.reduce((a, b) => (b.p > a.p ? b : a), days[0]);
    const worstD = days.reduce((a, b) => (b.p < a.p ? b : a), days[0]);
    box.innerHTML = `
        <div class="flex items-end justify-between"><span class="calli text-4xl text-[var(--color-primary)] dark:text-indigo-300">${pctOf(st.D, st.T)}%</span><span class="text-xs text-slate-600 dark:text-slate-300">${esc(t('dosesOfTotal', { d: st.D, t: st.T }, lang))}${st.best >= 2 ? ' • ' + esc(t('longestStreak', {}, lang)) + ' ' + esc(daysWord(st.best, lang)) : ''}</span></div>
        <div class="flex items-end gap-0.5 h-12">${st.per.map(x => `<div class="flex-1 rounded-sm ${col(x)}" style="height:${6 + Math.round(36 * (x.t ? x.d / x.t : 0))}px"></div>`).join('')}</div>
        <div class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${bestD ? `${esc(t('bestDayLabel', {}, lang))} <b>${esc(dict.dayNames[bestD.i])}</b> (${Math.round(bestD.p * 100)}%)` : ''}${worstD && worstD.i !== bestD.i ? `<br>${esc(t('worstDayLabel', {}, lang))} <b>${esc(dict.dayNames[worstD.i])}</b> (${Math.round(worstD.p * 100)}%)` : ''}</div>
        <div class="space-y-2">${st.meds.map(m => `<div><div class="flex justify-between text-xs text-slate-700 dark:text-slate-200"><span>${m.icon} ${esc(m.name)}</span><span>${pctOf(m.d, m.t)}%</span></div><div class="h-2.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden"><div class="h-2.5 rounded-full bg-[var(--color-primary)]" style="width:${pctOf(m.d, m.t)}%"></div></div></div>`).join('')}</div>`;
}

function updateReportEditUI() {
    const box = document.getElementById('report-box');
    const btn = document.getElementById('btn-toggle-report-edit');
    if (!box || !btn) return;
    box.readOnly = !reportEditable;
    box.classList.toggle('ring-2', reportEditable);
    box.classList.toggle('ring-[var(--color-primary)]', reportEditable);
    btn.innerText = t(reportEditable ? 'reportLockBtn' : 'reportEditBtn');
    btn.className = 'w-full ' + (reportEditable ? 'btn-primary' : 'btn-secondary');
}

function toggleReportEdit() {
    reportEditable = !reportEditable;
    updateReportEditUI();
    if (reportEditable) {
        const box = document.getElementById('report-box');
        if (box) box.focus();
    }
}

function makeReport() {
    const days = parseInt(document.getElementById('report-days').value, 10);
    document.getElementById('report-box').value = buildDoctorReport({ days, lang: getLang() });
    reportEditable = false;
    updateReportEditUI();
}

async function shareReport() {
    const box = document.getElementById('report-box');
    if (!box.value) makeReport();
    if (!(await shareText(box.value, 'Wellness Report'))) copyReport();
}

async function copyReport() {
    const box = document.getElementById('report-box');
    if (!box.value) makeReport();
    box.focus();
    box.select();
    let ok = false;
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(box.value); ok = true; } } catch {}
    if (!ok) { try { ok = document.execCommand('copy'); } catch {} }
    showToast(t(ok ? 'toastReportCopied' : 'toastManualCopy'), ok ? '📋' : '⚠️');
}

function inboxDedupeKey(item = {}) {
    const extra = item.extra || {};
    if (extra.type === 'med' && extra.dateKey && extra.medKey) {
        return `due_${extra.dateKey}_${extra.medKey}`;
    }
    if (extra.type === 'appt' && extra.apptId) {
        return `appt_${extra.dateKey || ''}_${extra.apptId}`;
    }
    if (extra.type === 'water' && extra.dateKey) {
        return `water_${extra.dateKey}_${Math.floor((item.at || Date.now()) / 3600000)}`;
    }
    return `notif_${item.id || ''}_${String(item.title || '').trim()}_${String(item.body || '').trim()}`;
}

function inboxTargetFromExtra(extra = {}) {
    if (extra.type === 'appt') return { view: 'appointments' };
    if (extra.type === 'inventory') return { view: 'meds' };
    if (extra.type === 'water') return { view: 'daily', dateKey: extra.dateKey || '' };
    if (extra.dateKey || extra.medId || extra.medKey) {
        return {
            view: 'daily',
            dateKey: extra.dateKey || '',
            medId: extra.medId || (extra.medKey ? String(extra.medKey).split('__')[0] : ''),
            medKey: extra.medKey || ''
        };
    }
    return null;
}

function updateInboxBadge() {
    const badge = document.getElementById('inbox-badge');
    if (!badge) return;
    const unread = getUnreadInboxCount();
    if (unread > 0) {
        badge.innerText = unread > 99 ? '99+' : String(unread);
        badge.classList.remove('hidden');
    } else {
        badge.classList.add('hidden');
    }
    const modal = document.getElementById('inbox-modal');
    if (modal && !modal.classList.contains('hidden')) renderInboxList();
}

function recordNotificationToInbox(item, opts = {}) {
    if (!item) return null;
    const extra = item.extra || {};
    const title = String(item.title || '').trim();
    const body = String(item.body || '').trim();
    if (!title && !body) return null;

    const dedupeKey = inboxDedupeKey(item);
    const createdAt = typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : Date.now();
    const entry = addInboxItem({
        dedupeKey,
        type: extra.type || 'info',
        title,
        body,
        createdAt,
        target: inboxTargetFromExtra(extra)
    });
    if (!opts.silentBadge) updateInboxBadge();
    return entry;
}

function getSyncedTodayKeys(todayKey) {
    try {
        const raw = JSON.parse(localStorage.getItem('wellness_inbox_synced') || 'null');
        if (raw && raw.day === todayKey && Array.isArray(raw.keys)) return new Set(raw.keys);
    } catch {}
    return new Set();
}

function saveSyncedTodayKeys(todayKey, set) {
    try {
        localStorage.setItem('wellness_inbox_synced', JSON.stringify({ day: todayKey, keys: [...set].slice(-120) }));
    } catch {}
}

async function syncStateToInbox() {
    const delivered = await fetchDeliveredNotifications();
    delivered.forEach(n => recordNotificationToInbox(n, { silentBadge: true }));

    const now = new Date();
    const lang = getLang();
    const todayKey = getDateKey(now);
    const tomorrowKey = getDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    const startDate = getStartDate(undefined, now);
    const synced = getSyncedTodayKeys(todayKey);
    let syncedChanged = false;

    const pushIfNew = (payload) => {
        if (synced.has(payload.dedupeKey)) return;
        addInboxItem(payload);
        synced.add(payload.dedupeKey);
        syncedChanged = true;
    };

    const nowMins = now.getHours() * 60 + now.getMinutes();
    if (todayKey >= startDate) {
        const state = readJSON(`meds_${todayKey}`, {});
        getMedsForDate(now, { startDate }).forEach(m => {
            const medKey = m.key || m.id;
            if (state[medKey]) return;
            const meta = getDoseMeta(todayKey, medKey);
            if (meta && meta.status === 'skipped') return;
            if (!m.time) return;
            const [h, mi] = m.time.split(':').map(Number);
            if ((h * 60 + mi) > nowMins) return;
            pushIfNew({
                dedupeKey: `due_${todayKey}_${medKey}`,
                type: 'med',
                title: t('inboxDueMedTitle', {}, lang),
                body: `${m.name} — ${m.dose} (${m.time})`,
                target: { view: 'daily', dateKey: todayKey, medId: m.id, medKey }
            });
        });
    }

    getAppointments().forEach(a => {
        const dt = apptDateTime(a);
        const isToday = a.date === todayKey && dt >= now;
        const isTomorrow = a.date === tomorrowKey;
        if (!isToday && !isTomorrow) return;
        pushIfNew({
            dedupeKey: `appt_${a.date}_${a.id}`,
            type: 'appt',
            title: t(isToday ? 'apptTodayTitle' : 'apptTomorrowTitle', {}, lang),
            body: `${a.note || t('defaultApptName', {}, lang)} — ${a.time}`,
            target: { view: 'appointments' }
        });
    });

    readArr('customMeds').forEach(m => {
        const inv = getInventoryStatus(m, now);
        if (!inv.hasAlert) return;
        const parts = [];
        if (inv.isOut) parts.push(t('stockOutBadge', {}, lang));
        else if (inv.isLow) parts.push(t('stockLowBadge', { n: inv.stock }, lang));
        if (inv.isExpired) parts.push(t('expiredBadge', {}, lang));
        else if (inv.isExpiringSoon) parts.push(t('expiringSoonBadge', { days: daysWord(inv.daysToExpiry, lang) }, lang));
        pushIfNew({
            dedupeKey: `inv_${todayKey}_${m.id}`,
            type: 'inventory',
            title: t('inventoryAlertTitle', {}, lang),
            body: `${m.name}: ${parts.join(' • ')}`,
            target: { view: 'meds' }
        });
    });

    if (syncedChanged) saveSyncedTodayKeys(todayKey, synced);
    updateInboxBadge();
}

function formatInboxTime(ts, lang) {
    const d = new Date(ts || Date.now());
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const todayKey = getDateKey(new Date());
    if (getDateKey(d) === todayKey) return `${t('todayLabel', {}, lang)} ${hh}:${mm}`;
    return `${dd}/${mo} ${hh}:${mm}`;
}

function inboxTypeIcon(type) {
    if (type === 'med') return '💊';
    if (type === 'appt') return '🩺';
    if (type === 'water') return '💧';
    if (type === 'inventory') return '📦';
    return '🔔';
}

function renderInboxList() {
    const box = document.getElementById('inbox-list');
    if (!box) return;
    const lang = getLang();
    const list = getInbox();
    const unread = list.reduce((acc, x) => acc + (x.read ? 0 : 1), 0);

    const markAllBtn = document.getElementById('inbox-mark-all-btn');
    const clearAllBtn = document.getElementById('inbox-clear-all-btn');
    if (markAllBtn) {
        markAllBtn.disabled = unread === 0;
        markAllBtn.classList.toggle('opacity-50', unread === 0);
    }
    if (clearAllBtn) {
        clearAllBtn.disabled = list.length === 0;
        clearAllBtn.classList.toggle('opacity-50', list.length === 0);
    }

    if (list.length === 0) {
        box.innerHTML = `<div class="p-8 text-center text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/50 rounded-2xl space-y-2"><div class="text-2xl" aria-hidden="true">🔕</div><div>${esc(t('inboxEmpty', {}, lang))}</div></div>`;
        return;
    }

    box.innerHTML = list.map(item => {
        const unreadCls = item.read
            ? 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
            : 'bg-indigo-50/80 dark:bg-indigo-950/35 border-[var(--color-primary)]/50';
        const dot = item.read
            ? ''
            : '<span class="w-2.5 h-2.5 rounded-full bg-[var(--color-primary)] shrink-0" aria-hidden="true"></span>';
        return `
            <div class="p-3.5 rounded-2xl border ${unreadCls} flex items-start justify-between gap-2.5 transition">
                <button type="button" data-action="inbox-open-item" data-id="${esc(item.id)}" class="flex-1 min-w-0 text-start space-y-1">
                    <div class="flex items-center justify-between gap-2">
                        <div class="flex items-center gap-1.5 min-w-0">
                            ${dot}
                            <span aria-hidden="true">${inboxTypeIcon(item.type)}</span>
                            <span class="text-xs font-black text-slate-800 dark:text-slate-100 truncate">${esc(item.title)}</span>
                        </div>
                        <span class="text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">${esc(formatInboxTime(item.createdAt, lang))}</span>
                    </div>
                    ${item.body ? `<p class="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">${esc(item.body)}</p>` : ''}
                </button>
                <button type="button" data-action="inbox-delete" data-id="${esc(item.id)}" aria-label="${esc(t('inboxDeleteOne', {}, lang))}" class="touch-target shrink-0 flex items-center justify-center text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl transition">
                    ${ICONS.trash}
                </button>
            </div>`;
    }).join('');
}

async function openInboxModal() {
    await syncStateToInbox();
    renderInboxList();
    document.getElementById('inbox-modal')?.classList.remove('hidden');
}

function closeInboxModal() {
    document.getElementById('inbox-modal')?.classList.add('hidden');
}

function openInboxEntry(id) {
    const item = getInbox().find(x => x.id === id);
    if (!item) return;
    markInboxRead(id);
    updateInboxBadge();
    closeInboxModal();

    const target = item.target;
    if (!target || !target.view) return;
    if (target.view === 'daily') {
        if (target.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(target.dateKey)) {
            const [yy, mm, dd] = target.dateKey.split('-').map(Number);
            currentDate = new Date(yy, mm - 1, dd);
        }
        switchView('daily');
        if (target.medId) openDetailModal(target.medId, target.medKey || null);
        return;
    }
    switchView(target.view);
}

function deleteSingleInboxEntry(id) {
    deleteInboxItem(id);
    updateInboxBadge();
    renderInboxList();
}

function markAllInboxEntriesRead() {
    markAllInboxRead();
    updateInboxBadge();
    renderInboxList();
    showToast(t('inboxAllReadToast'), '✓');
}

function clearAllInboxEntries() {
    if (getInbox().length === 0) return;
    showCustomConfirm(t('inboxClearConfirmTitle'), t('inboxClearConfirmText'), () => {
        clearInbox();
        updateInboxBadge();
        renderInboxList();
        showToast(t('inboxClearedToast'), '🗑️');
    });
}

function markNotificationInboxRead(notif, extra = {}) {
    const key = inboxDedupeKey({ id: notif && notif.id, title: notif && notif.title, body: notif && notif.body, extra });
    const match = getInbox().find(x => x.dedupeKey === key);
    if (match && !match.read) {
        markInboxRead(match.id);
        updateInboxBadge();
    }
}

function renderNotifyStatus() {
    const env = notifyEnv();
    const on = notifyEnabled();
    const lang = getLang();
    const msgs = {
        ar: {
            capacitor: '✅ تنبيهات النظام مدعومة: ستصلك على هاتفك حتى والتطبيق مغلق.',
            appinventor: '✅ متصل بغلاف التطبيق: تصل التنبيهات إذا كان الغلاف مضبوطاً لاستقبالها.',
            web: '⚠️ هذه البيئة تنبّه فقط أثناء فتح التطبيق، ولا ترسل تنبيهات والتطبيق مغلق.',
            none: '⚠️ هذه البيئة لا تدعم الإشعارات. سيذكّرك التطبيق داخله عند فتحه.'
        },
        fr: {
            capacitor: '✅ Notifications locales prises en charge même app fermée.',
            appinventor: '✅ Connecté au conteneur natif.',
            web: '⚠️ Le navigateur alerte uniquement quand la page est ouverte.',
            none: '⚠️ Notifications non supportées ici.'
        },
        en: {
            capacitor: '✅ Native local notifications supported even when the app is closed.',
            appinventor: '✅ Connected to native wrapper.',
            web: '⚠️ Browser alerts work only while the app is open.',
            none: '⚠️ Notifications are not supported in this environment.'
        }
    };
    const msg = (msgs[lang] || msgs.ar)[env];
    document.getElementById('notify-status').innerText = msg + t(on ? 'notifyOnSuffix' : 'notifyOffSuffix', {}, lang);
    const b = document.getElementById('notify-toggle');
    b.innerText = t(on ? 'notifyDisableBtn' : 'notifyEnableBtn', {}, lang);
    b.className = 'w-full ' + (on ? 'btn-secondary' : 'btn-primary');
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
        const btn = document.getElementById('motion-' + k);
        btn.className = 'flex-1 ' + (motionMode() === k ? 'btn-primary' : 'btn-secondary');
        btn.setAttribute('aria-pressed', String(motionMode() === k));
    });
}

function setMotion(m) {
    safeSet('wellness_motion', m);
    updateCalm();
    updateMotionButtons();
    showToast(t('toastMotionSaved'), '🎞️');
}

function changeHijriOffset(delta) {
    const n = Math.max(-3, Math.min(3, getHijriOffset() + delta));
    safeSet('wellness_hijri_offset', String(n));
    updateHijriModal();
}

function updateHijriModal() {
    const lang = getLang();
    document.getElementById('hijri-preview').innerText = hijriText(new Date(), undefined, lang);
    const o = getHijriOffset();
    document.getElementById('hijri-offset-label').innerText =
        o === 0 ? t('hijriNoOffset', {}, lang) : (o > 0 ? t('hijriPlus', { days: daysWord(o, lang) }, lang) : t('hijriMinus', { days: daysWord(-o, lang) }, lang));
}

function generateBackupCode() {
    try {
        safeSet('wellness_last_backup', String(Date.now()));
        const code = buildBackupCode();
        document.getElementById('export-code-box').value = code;
        updateBackupReminder();
        document.getElementById('backup-info').innerText = `${code.length} chars`;
        showToast(t('toastBackupGenerated'), '🔑');
    } catch (e) {
        showToast(e && e.message ? e.message : t('toastBadImport'), '❌');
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

    showToast(t(ok ? 'toastBackupCopied' : 'toastManualCopy'), ok ? '📋' : '⚠️');
}

async function shareBackupCode() {
    const box = document.getElementById('export-code-box');
    if (!box.value) generateBackupCode();
    if (!box.value) return;
    if (!(await shareText(box.value, 'Wellness Backup'))) {
        showToast(t('toastManualCopy'), '⚠️');
    }
}

function applyResolvedSnapshot(data) {
    showCustomConfirm(
        t('confirmRestoreTitle'),
        t('confirmRestoreText'),
        async () => {
            if (applyBackupSnapshot(data)) {
                const syncData = { ...data };
                const pinHash = localStorage.getItem('wellness_pin_hash');
                const pinLockout = localStorage.getItem('wellness_pin_lockout');
                if (pinHash) syncData.wellness_pin_hash = pinHash;
                if (pinLockout) syncData.wellness_pin_lockout = pinLockout;
                await idbSyncSnapshot(syncData);
                clearBackupBoxes();
                showToast(t('toastRestored'), '🔄');
                setTimeout(() => { location.reload(); }, 1500);
            } else {
                showToast(t('toastRestoreFailed'), '❌');
            }
        },
        t('confirmRestoreYes'),
        false
    );
}

function openBackupPassModal(rawText, showWrongErr = false) {
    pendingEncryptedBackupText = rawText;
    const modal = document.getElementById('backup-pass-modal');
    const inp = document.getElementById('backup-decrypt-input');
    const err = document.getElementById('backup-decrypt-err');
    if (!modal || !inp) return;
    inp.value = '';
    if (err) err.classList.toggle('hidden', !showWrongErr);
    modal.classList.remove('hidden');
    setTimeout(() => inp.focus(), 60);
}

function closeBackupPassModal() {
    pendingEncryptedBackupText = '';
    const inp = document.getElementById('backup-decrypt-input');
    const err = document.getElementById('backup-decrypt-err');
    if (inp) inp.value = '';
    if (err) err.classList.add('hidden');
    document.getElementById('backup-pass-modal')?.classList.add('hidden');
}

async function submitBackupPassModal() {
    const inp = document.getElementById('backup-decrypt-input');
    const err = document.getElementById('backup-decrypt-err');
    const pwd = inp ? inp.value : '';
    if (!pwd) {
        showToast(t('toastBackupPassRequired'), '⚠️');
        if (inp) inp.focus();
        return;
    }
    const dec = await decryptBackupJSON(pendingEncryptedBackupText, pwd);
    if (dec.ok) {
        closeBackupPassModal();
        const inlinePwd = document.getElementById('backup-json-password');
        if (inlinePwd) inlinePwd.value = '';
        applyResolvedSnapshot(dec.data);
        return;
    }
    if (dec.reason === 'wrong_password') {
        if (err) err.classList.remove('hidden');
        showToast(t('toastWrongBackupPass'), '❌');
        if (inp) { inp.value = ''; inp.focus(); }
        return;
    }
    closeBackupPassModal();
    showToast(t('toastBadJson'), '❌');
}

function restoreFromCode() {
    const raw = String(document.getElementById('import-code-box').value || '');
    const trimmed = raw.trim();
    const res = trimmed.startsWith('{') ? parseBackupJSON(trimmed) : decodeBackupCode(raw);
    if (res.reason === 'encrypted') {
        openBackupPassModal(trimmed);
        return;
    }
    if (!res.ok) {
        showToast(t(res.reason === 'empty' ? 'toastEmptyImport' : 'toastBadImport'), res.reason === 'empty' ? '⚠️' : '❌');
        return;
    }
    applyResolvedSnapshot(res.data);
}

async function exportJsonBackup() {
    const passInp = document.getElementById('backup-json-password');
    const password = passInp ? passInp.value : '';
    let json;
    try {
        json = password ? await buildEncryptedBackupJSON(password) : buildBackupJSON();
    } catch {
        showToast(t('toastBadJson'), '❌');
        return;
    }
    safeSet('wellness_last_backup', String(Date.now()));
    updateBackupReminder();
    if (passInp) passInp.value = '';
    const dateKey = getDateKey(new Date());
    const filename = password ? `wellness-backup-encrypted-${dateKey}.json` : `wellness-backup-${dateKey}.json`;
    const fileRes = await shareJsonFile(filename, json);
    if (fileRes.ok) {
        showToast(t('toastJsonExported'), '📥');
        return;
    }
    if (fileRes.cancelled) return;
    if (notifyEnv() === 'capacitor' && canShare()) {
        const shared = await shareText(json, filename);
        if (shared) { showToast(t('toastJsonExported'), '📥'); return; }
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(t('toastJsonExported'), '📥');
}

function triggerImportJson() {
    const inp = document.getElementById('import-json-file');
    if (!inp) return;
    inp.value = '';
    inp.click();
}

function handleImportJsonFile(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    if (typeof file.size === 'number' && file.size > 4500000) {
        showToast(t('toastBadJson'), '❌');
        return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
        const rawText = String(reader.result || '');
        const res = parseBackupJSON(rawText);
        if (res.ok) {
            applyResolvedSnapshot(res.data);
            return;
        }
        if (res.reason === 'encrypted') {
            const inlineInp = document.getElementById('backup-json-password');
            const prePass = inlineInp ? inlineInp.value : '';
            if (prePass) {
                const dec = await decryptBackupJSON(rawText, prePass);
                if (dec.ok) {
                    inlineInp.value = '';
                    applyResolvedSnapshot(dec.data);
                    return;
                }
                if (dec.reason === 'wrong_password') {
                    openBackupPassModal(rawText, true);
                    return;
                }
            }
            openBackupPassModal(rawText, false);
            return;
        }
        showToast(t('toastBadJson'), '❌');
    };
    reader.onerror = () => showToast(t('toastBadJson'), '❌');
    reader.readAsText(file);
}

function applyCustomStartDate(dateStr) {
    const todayKey = getDateKey(new Date());
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr) || dateStr > todayKey) {
        showToast(t('toastBadStartDate'), '⚠️');
        return false;
    }
    setStartDate(dateStr);
    showToast(t('toastStartDateUpdated'), '📅');
    renderDailyView();
    if (!document.getElementById('sec-security').classList.contains('hidden')) renderSecuritySettings();
    return true;
}

function renderSecuritySettings() {
    const startInp = document.getElementById('settings-start-date');
    if (startInp) {
        startInp.max = getDateKey(new Date());
        startInp.value = getStartDate();
    }
    const hasPin = !!localStorage.getItem('wellness_pin_hash');
    const st = document.getElementById('pin-status');
    const disBtn = document.getElementById('btn-disable-pin');
    if (st) st.innerText = t(hasPin ? 'pinActiveStatus' : 'pinInactiveStatus');
    if (disBtn) disBtn.classList.toggle('hidden', !hasPin);
}

async function savePinSetup() {
    const p1 = (document.getElementById('pin-new-input')?.value || '').trim();
    const p2 = (document.getElementById('pin-confirm-input')?.value || '').trim();
    if (!/^\d{4,6}$/.test(p1)) {
        showToast(t('pinBadLength'), '⚠️');
        return;
    }
    if (p1 !== p2) {
        showToast(t('pinMismatch'), '⚠️');
        return;
    }
    let hashed;
    try {
        hashed = await hashPin(p1);
    } catch {
        showToast(t('toastRestoreFailed'), '❌');
        return;
    }
    safeSet('wellness_pin_hash', hashed);
    await idbWrite('wellness_pin_hash', hashed);
    await resetPinLockout();
    document.getElementById('pin-new-input').value = '';
    document.getElementById('pin-confirm-input').value = '';
    renderSecuritySettings();
    showToast(t('pinSaved'), '🔒');
}

async function disablePinLock() {
    try { localStorage.removeItem('wellness_pin_hash'); } catch {}
    await idbDelete('wellness_pin_hash');
    await resetPinLockout();
    renderSecuritySettings();
    showToast(t('pinDisabled'), '🔓');
}

function formatPinCountdown(ms) {
    const lang = getLang();
    const sec = Math.max(1, Math.ceil(ms / 1000));
    if (sec >= 60) {
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return `${m}:${String(s).padStart(2, '0')}`;
    }
    return lang === 'ar' ? `${sec} ث` : `${sec}s`;
}

function stopPinCountdown() {
    if (pinCountdownTimer) {
        clearInterval(pinCountdownTimer);
        pinCountdownTimer = null;
    }
}

function refreshPinLockoutUI() {
    const overlay = document.getElementById('pin-lock-overlay');
    const inp = document.getElementById('pin-unlock-input');
    const btn = document.getElementById('pin-unlock-btn');
    const err = document.getElementById('pin-unlock-err');
    const lockMsg = document.getElementById('pin-lockout-msg');
    if (!overlay || overlay.classList.contains('hidden')) {
        stopPinCountdown();
        return;
    }
    const state = getPinLockoutState();
    if (state.isLocked) {
        if (inp) inp.disabled = true;
        if (btn) {
            btn.disabled = true;
            btn.classList.add('opacity-50', 'cursor-not-allowed');
        }
        if (err) err.classList.add('hidden');
        if (lockMsg) {
            lockMsg.innerText = t('pinLockedWait', { time: formatPinCountdown(state.remainingMs) });
            lockMsg.classList.remove('hidden');
        }
        if (!pinCountdownTimer) {
            pinCountdownTimer = setInterval(refreshPinLockoutUI, 500);
        }
    } else {
        stopPinCountdown();
        if (inp) inp.disabled = false;
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('opacity-50', 'cursor-not-allowed');
        }
        if (lockMsg) lockMsg.classList.add('hidden');
    }
}

function showPinLockIfNeeded() {
    const stored = localStorage.getItem('wellness_pin_hash');
    if (!stored) return;
    const overlay = document.getElementById('pin-lock-overlay');
    const inp = document.getElementById('pin-unlock-input');
    const err = document.getElementById('pin-unlock-err');
    if (!overlay || !inp) return;
    inp.value = '';
    if (err) err.classList.add('hidden');
    overlay.classList.remove('hidden');
    refreshPinLockoutUI();
    if (!inp.disabled) setTimeout(() => inp.focus(), 80);
}

async function unlockWithPin() {
    if (pinVerifying) return;
    const stored = localStorage.getItem('wellness_pin_hash');
    if (!stored) {
        stopPinCountdown();
        document.getElementById('pin-lock-overlay')?.classList.add('hidden');
        return;
    }
    const lockState = getPinLockoutState();
    if (lockState.isLocked) {
        refreshPinLockoutUI();
        return;
    }
    const inp = document.getElementById('pin-unlock-input');
    const err = document.getElementById('pin-unlock-err');
    pinVerifying = true;
    try {
        const res = await verifyAndMigratePin(inp ? inp.value : '', stored);
        if (res.valid) {
            await resetPinLockout();
            stopPinCountdown();
            document.getElementById('pin-lock-overlay')?.classList.add('hidden');
            if (inp) inp.value = '';
            if (err) err.classList.add('hidden');
        } else {
            const nextLock = await recordPinFailure();
            if (inp) inp.value = '';
            if (nextLock.isLocked) {
                refreshPinLockoutUI();
            } else {
                if (err) err.classList.remove('hidden');
                if (inp) inp.focus();
            }
        }
    } finally {
        pinVerifying = false;
    }
}

export function handleAppPause() {
    backgroundAt = Date.now();
    clearBackupBoxes();
}

export function handleAppResume() {
    bumpActivity();
    syncReminders(showToast);
    updateApptAlert();
    updateMissedBadge();
    updateInventoryAlert();
    renderUpcoming();
    syncStateToInbox();
    if (backgroundAt && Date.now() - backgroundAt > 60000) {
        showPinLockIfNeeded();
    }
    backgroundAt = 0;
}

function handleNotificationAction(actionId, extra = {}, notif = {}) {
    const dateKey = extra.dateKey;
    const medKey = extra.medKey;
    markNotificationInboxRead(notif, extra);
    if (actionId === 'snooze10') {
        scheduleSnoozeReminder(extra, 10, showToast);
        return;
    }
    if (actionId === 'taken' && dateKey && medKey) {
        const [yy, mm, dd] = dateKey.split('-').map(Number);
        const target = new Date(yy, mm - 1, dd);
        if (isFutureDate(target)) return;
        currentDate = target;
        if (extra.confirm) {
            switchView('daily');
            toggleMed(medKey);
            return;
        }
        applyDoseTaken(dateKey, { id: extra.medId || medKey.split('__')[0], key: medKey }, true);
        renderDailyView();
        showToast(t('confirmDoseYes'), '✅');
        return;
    }
    if (extra.type === 'appt') {
        switchView('appointments');
        return;
    }
    if (extra.type === 'inventory') {
        switchView('meds');
        return;
    }
    if (dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
        const [yy, mm, dd] = dateKey.split('-').map(Number);
        currentDate = new Date(yy, mm - 1, dd);
        switchView('daily');
        if (extra.medId) openDetailModal(extra.medId, medKey || null);
    }
}

function setupImportGuard() {
    const box = document.getElementById('import-code-box');
    const isTyping = type => /^insert/.test(type) && !/Paste|Drop|Yank/.test(type);

    box.addEventListener('beforeinput', e => {
        if (isTyping(e.inputType || '')) e.preventDefault();
    });
    box.addEventListener('keydown', e => {
        if (e.key === 'Enter' || (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey)) e.preventDefault();
    });
    box.addEventListener('drop', e => e.preventDefault());
    box.addEventListener('input', e => {
        const type = e.inputType || '';
        if (isTyping(type)) { box.value = importPrev; return; }
        if (!type && box.value.length - importPrev.length === 1) { box.value = importPrev; return; }
        importPrev = box.value;
    });
}

async function pasteFromClipboard() {
    const box = document.getElementById('import-code-box');
    try {
        const text = await navigator.clipboard.readText();
        if (!text) { showToast(t('toastClipboardEmpty'), '⚠️'); return; }
        box.value = text.replace(/\s+/g, '');
        importPrev = box.value;
        showToast(t('toastCodePasted'), '📋');
    } catch {
        showToast(t('toastManualPaste'), '⚠️');
    }
}

function saveUserName() {
    safeSet('wellness_user_name', document.getElementById('user-name-input').value.trim().slice(0, 20));
    showToast(t('toastNameSaved'), '👋');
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
    const lang = getLang();
    const copy = {
        ar: [
            ['👋', 'مرحباً بك في Wellness', 'رتّب مواعيد أدويتك وملاحظاتك الطبية محلياً على جهازك. للتذكير فقط ولا يغني عن استشارة الطبيب.', 'ابدأ الإعداد', 'تخطّي الآن'],
            ['🔔', 'فعّل التنبيهات', 'اسمح للتطبيق بإرسال الإشعارات ليذكّرك بجرعاتك في ساعتها.', 'تفعيل التنبيهات', 'لاحقاً'],
            ['🔋', 'ضمان وصول التنبيه', 'اسمح بـ "المنبّهات والتذكيرات" واجعل التطبيق غير مقيّد في إعدادات البطارية.', '⏰ ضبط المنبّهات الدقيقة', 'أنهيت الإعداد ✓']
        ],
        fr: [
            ['👋', 'Bienvenue sur Wellness', 'Organisez vos médicaments et rendez-vous localement. Outil de rappel uniquement ; ne remplace pas un médecin.', 'Commencer', 'Plus tard'],
            ['🔔', 'Activer les alertes', 'Autorisez les notifications locales pour être alerté à l’heure de chaque prise.', 'Activer', 'Passer'],
            ['🔋', 'Fiabilité en arrière-plan', 'Autorisez les alarmes exactes et désactivez la restriction batterie.', '⏰ Alarmes exactes', 'Terminer ✓']
        ],
        en: [
            ['👋', 'Welcome to Wellness', 'Organize your medications and medical visits privately on-device. A reminder tool only; does not replace medical advice.', 'Get Started', 'Skip for now'],
            ['🔔', 'Enable Notifications', 'Allow local notifications so you never miss a scheduled dose.', 'Enable Notifications', 'Later'],
            ['🔋', 'Keep Alerts Reliable', 'Allow Exact Alarms and set battery usage to Unrestricted.', '⏰ Exact Alarms', 'Finish ✓']
        ]
    };
    const [ico, title, desc, primaryBtn, secondaryBtn] = (copy[lang] || copy.ar)[step];
    const dots = [0, 1, 2].map(i => `<span class="inline-block w-2.5 h-2.5 rounded-full mx-0.5 ${i === step ? 'bg-[var(--color-primary)]' : 'bg-slate-300 dark:bg-slate-700'}"></span>`).join('');
    const buttons = step === 0
        ? `<button type="button" data-action="setup-step" data-step="1" class="w-full btn-primary">${esc(primaryBtn)}</button><button type="button" data-action="close-setup" class="w-full btn-secondary">${esc(secondaryBtn)}</button>`
        : step === 1
            ? `<button type="button" data-action="setup-enable" class="w-full btn-primary">${esc(primaryBtn)}</button><button type="button" data-action="setup-step" data-step="2" class="w-full btn-secondary">${esc(secondaryBtn)}</button>`
            : `<button type="button" data-action="exact-alarm" class="w-full btn-secondary">${esc(primaryBtn)}</button><button type="button" data-action="close-setup" class="w-full btn-primary">${esc(secondaryBtn)}</button>`;

    document.getElementById('setup-card').innerHTML = `<div class="text-4xl" aria-hidden="true">${ico}</div><h3 class="calli text-2xl text-slate-900 dark:text-slate-100">${esc(title)}</h3><p class="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(desc)}</p><div class="space-y-2 pt-1">${buttons}</div><div>${dots}</div>`;
}

async function setupEnable() {
    await enableNotifications(showToast);
    renderSetup(2);
}

function startRotators() {
    const sub = document.getElementById('header-sub');
    let i = 0;
    const swap = (el, text) => {
        if (!el) return;
        el.style.opacity = '0';
        setTimeout(() => { el.innerText = text; el.style.opacity = '1'; }, 400);
    };
    setInterval(() => {
        if (document.hidden || document.documentElement.classList.contains('calm')) return;
        i++;
        const list = SUB_ROTATE_LOCAL[getLang()] || SUB_ROTATE_LOCAL.ar;
        swap(sub, list[i % list.length]);
    }, 5000);
}

function maintTick() {
    if (!document.hidden) {
        updateApptAlert();
        updateMissedBadge();
        updateBackupReminder();
        checkNotifyHealth();
        syncStateToInbox();
    }
    setTimeout(maintTick, document.documentElement.classList.contains('calm') ? 300000 : 60000);
}

function renderProfileSettings() {
    const lang = getLang();
    const prof = getMedProfile();
    const bloodSel = document.getElementById('profile-blood-input');
    if (bloodSel) {
        bloodSel.innerHTML = BLOOD_TYPES.map(bt => `<option value="${esc(bt)}">${esc(bt || t('bloodTypeNone', {}, lang))}</option>`).join('');
        bloodSel.value = prof.bloodType;
    }
    const alInp = document.getElementById('profile-allergies-input');
    const condInp = document.getElementById('profile-conditions-input');
    const nameInp = document.getElementById('profile-em-name-input');
    const phoneInp = document.getElementById('profile-em-phone-input');
    if (alInp) alInp.value = prof.allergies;
    if (condInp) condInp.value = prof.conditions;
    if (nameInp) nameInp.value = prof.emergencyName;
    if (phoneInp) phoneInp.value = prof.emergencyPhone;
}

function saveProfileFromSettings() {
    const saved = saveMedProfile({
        bloodType: document.getElementById('profile-blood-input')?.value || '',
        allergies: document.getElementById('profile-allergies-input')?.value || '',
        conditions: document.getElementById('profile-conditions-input')?.value || '',
        emergencyName: document.getElementById('profile-em-name-input')?.value || '',
        emergencyPhone: document.getElementById('profile-em-phone-input')?.value || ''
    });
    renderProfileSettings();
    showToast(t('toastProfileSaved'), saved.bloodType ? '🩸' : '🪪');
}

function renderEmergencyCardBody() {
    const body = document.getElementById('emergency-card-body');
    if (!body) return;
    const lang = getLang();
    const prof = getMedProfile();
    const userName = getUserName();
    const activeMeds = readArr('customMeds')
        .filter(m => !isMedCourseEnded(m))
        .sort((a, b) => a.order - b.order);

    if (!hasMedProfileData(prof) && !activeMeds.length) {
        body.innerHTML = `<div class="p-6 text-center text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/60 rounded-2xl leading-relaxed">${esc(t('emergencyCardEmpty', {}, lang))}</div>`;
        return;
    }

    const blocks = [];
    if (userName || prof.bloodType) {
        blocks.push(`
            <div class="bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 p-4 rounded-2xl flex items-center justify-between gap-3">
                <div class="font-black text-sm text-slate-900 dark:text-white truncate">${esc(userName || 'Wellness')}</div>
                ${prof.bloodType ? `<span class="px-3 py-1 rounded-xl bg-rose-600 text-white font-black text-sm shrink-0">${esc(prof.bloodType)}</span>` : ''}
            </div>
        `);
    }
    if (prof.allergies) {
        blocks.push(`<div class="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 p-3.5 rounded-2xl space-y-1"><div class="font-black text-amber-900 dark:text-amber-300">⚠️ ${esc(t('allergiesLabel', {}, lang))}</div><p class="text-slate-800 dark:text-slate-100 leading-relaxed font-semibold">${esc(prof.allergies)}</p></div>`);
    }
    if (prof.conditions) {
        blocks.push(`<div class="bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5 rounded-2xl space-y-1"><div class="font-black text-slate-800 dark:text-slate-100">${esc(t('conditionsLabel', {}, lang))}</div><p class="text-slate-700 dark:text-slate-200 leading-relaxed">${esc(prof.conditions)}</p></div>`);
    }
    if (prof.emergencyName || prof.emergencyPhone) {
        const telClean = prof.emergencyPhone.replace(/[^\d+]/g, '');
        const phoneHtml = telClean
            ? `<a href="tel:${esc(telClean)}" class="inline-flex items-center gap-1 font-black text-[var(--color-primary)] dark:text-indigo-300 underline" dir="ltr">📞 ${esc(prof.emergencyPhone)}</a>`
            : '';
        blocks.push(`<div class="bg-indigo-50 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800 p-3.5 rounded-2xl space-y-1"><div class="font-black text-slate-800 dark:text-slate-100">${esc(t('emergencyNameLabel', {}, lang))}</div><div class="flex items-center justify-between gap-2 flex-wrap"><span class="font-bold text-slate-900 dark:text-white">${esc(prof.emergencyName)}</span>${phoneHtml}</div></div>`);
    }
    if (activeMeds.length) {
        blocks.push(`<div class="bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-3.5 rounded-2xl space-y-2"><div class="font-black text-slate-800 dark:text-slate-100">💊 ${esc(t('emergencyActiveMeds', {}, lang))}</div><div class="space-y-1.5">${activeMeds.map(m => `<div class="flex justify-between gap-2 border-b last:border-b-0 border-slate-200/70 dark:border-slate-700/70 pb-1 last:pb-0"><span class="font-bold text-slate-900 dark:text-slate-100 truncate">${medIcon(m)} ${esc(m.name)}</span><span class="text-slate-600 dark:text-slate-300 shrink-0">${esc(m.dose)}</span></div>`).join('')}</div></div>`);
    }
    body.innerHTML = blocks.join('');
}

function openEmergencyCard() {
    renderEmergencyCardBody();
    document.getElementById('emergency-modal')?.classList.remove('hidden');
}

function closeEmergencyCard() {
    document.getElementById('emergency-modal')?.classList.add('hidden');
}

function closeTopModal() {
    const confirmModal = document.getElementById('custom-confirm-modal');
    if (confirmModal && !confirmModal.classList.contains('hidden')) {
        cancelCustomConfirm();
        return true;
    }
    const backupPassModal = document.getElementById('backup-pass-modal');
    if (backupPassModal && !backupPassModal.classList.contains('hidden')) {
        closeBackupPassModal();
        return true;
    }
    const emergencyModal = document.getElementById('emergency-modal');
    if (emergencyModal && !emergencyModal.classList.contains('hidden')) {
        closeEmergencyCard();
        return true;
    }
    const inboxModal = document.getElementById('inbox-modal');
    if (inboxModal && !inboxModal.classList.contains('hidden')) {
        closeInboxModal();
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
    return false;
}

export function handleHardwareBack() {
    if (closeTopModal()) return true;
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
        if (action === 'open-detail' && Date.now() < suppressCardClickUntil) return;

        switch (action) {
            case 'cancel-confirm': cancelCustomConfirm(); break;
            case 'go-missed-day': goToMissedDay(); break;
            case 'change-day': changeDay(parseInt(el.dataset.delta, 10)); break;
            case 'go-today': goToToday(); break;
            case 'switch-view': switchView(el.dataset.view); break;
            case 'open-settings': openSettings(el.dataset.section); break;
            case 'open-add-modal': openAddModal(); break;
            case 'close-add-modal': closeAddModal(); break;
            case 'open-detail': openDetailModal(el.dataset.id, el.dataset.medKey || null); break;
            case 'close-detail-modal': closeDetailModal(); break;
            case 'refill-med': refillMedFromModal(); break;
            case 'save-taken-time': saveDoseTakenTimeFromModal(); break;
            case 'skip-dose': skipDoseFromModal(); break;
            case 'complete-slot': completeSlotDoses(parseInt(el.dataset.slot, 10)); break;
            case 'set-meds-filter': medsFilter = el.dataset.filter || 'all'; renderMedsList(); break;
            case 'set-start-date-val': applyCustomStartDate(el.dataset.date); break;
            case 'apply-before-start-date': applyCustomStartDate(document.getElementById('before-start-picker')?.value); break;
            case 'save-start-date': applyCustomStartDate(document.getElementById('settings-start-date')?.value); break;
            case 'save-profile': saveProfileFromSettings(); break;
            case 'open-emergency-card': openEmergencyCard(); break;
            case 'close-emergency-card': closeEmergencyCard(); break;
            case 'save-pin': savePinSetup(); break;
            case 'disable-pin': disablePinLock(); break;
            case 'unlock-pin': unlockWithPin(); break;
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
            case 'toggle-report-edit': toggleReportEdit(); break;
            case 'share-report': shareReport(); break;
            case 'copy-report': copyReport(); break;
            case 'open-inbox': openInboxModal(); break;
            case 'close-inbox': closeInboxModal(); break;
            case 'inbox-open-item': openInboxEntry(el.dataset.id); break;
            case 'inbox-delete': deleteSingleInboxEntry(el.dataset.id); break;
            case 'inbox-mark-all': markAllInboxEntriesRead(); break;
            case 'inbox-clear-all': clearAllInboxEntries(); break;
            case 'set-motion': setMotion(el.dataset.mode); break;
            case 'hijri-offset': changeHijriOffset(parseInt(el.dataset.delta, 10)); break;
            case 'gen-backup': generateBackupCode(); break;
            case 'copy-backup': copyBackupCode(); break;
            case 'share-backup': shareBackupCode(); break;
            case 'paste-backup': pasteFromClipboard(); break;
            case 'restore-backup': restoreFromCode(); break;
            case 'export-json': exportJsonBackup(); break;
            case 'import-json': triggerImportJson(); break;
            case 'submit-backup-pass': submitBackupPassModal(); break;
            case 'close-backup-pass': closeBackupPassModal(); break;
            case 'set-theme': setTheme(el.dataset.dark === 'true'); break;
            case 'set-font': setFontScale(parseInt(el.dataset.level, 10)); break;
            case 'set-lang': setAppLang(el.dataset.lang); break;
            case 'set-add-mode': setAddMode(el.dataset.mode); break;
            case 'save-med': saveCustomMed(); break;
            case 'add-water': adjustWater(parseInt(el.dataset.delta, 10)); break;
            case 'toggle-water-cfg': toggleWaterConfig(); break;
            case 'save-water-cfg': saveWaterSettings(); break;
            case 'save-metric': saveMetric(); break;
            case 'delete-metric': deleteMetric(el.dataset.id); break;
            default: break;
        }
    });

    document.addEventListener('change', (e) => {
        const el = e.target;
        const action = el.dataset && el.dataset.action;
        if (!action) return;
        if (action === 'toggle-med') toggleMed(el.dataset.medKey);
        else if (action === 'toggle-rem2') toggleRem2();
        else if (action === 'toggle-contrast') toggleContrast();
        else if (action === 'toggle-module') toggleModule(el.dataset.moduleKey, el.checked);
        else if (action === 'metric-type-change') updateMetricPlaceholder();
        else if (action === 'metrics-filter') { metricsFilter = el.value || 'all'; renderMetricsList(); }
        else if (action === 'stats-days') renderStats();
        else if (action === 'duration-change') onDurationChange();
        else if (action === 'save-user-name') saveUserName();
        else if (action === 'import-json-file') handleImportJsonFile(el);
    });

    const medsSearchInput = document.getElementById('meds-search-input');
    if (medsSearchInput) {
        medsSearchInput.addEventListener('input', (e) => {
            medsSearchQuery = e.target.value || '';
            renderMedsList();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (closeTopModal()) e.preventDefault();
            return;
        }
        if (e.key === 'Enter' && e.target && e.target.id === 'pin-unlock-input') {
            e.preventDefault();
            unlockWithPin();
            return;
        }
        if (e.key === 'Enter' && e.target && e.target.id === 'backup-decrypt-input') {
            e.preventDefault();
            submitBackupPassModal();
            return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
            const target = e.target;
            if (target && target.matches('[data-action][tabindex="0"]') && !target.matches('button, input, textarea, select')) {
                e.preventDefault();
                target.click();
            }
        }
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
        if (document.hidden) { handleAppPause(); return; }
        handleAppResume();
    });
}

export function initApp() {
    applyDocumentDirection(getLang());
    injectStaticIcons();
    applyTranslations();
    applyFontScale();
    applyHighContrast();
    bindEvents();
    setupSwipeCards();
    registerNotificationActions(handleNotificationAction, undefined, recordNotificationToInbox);
    syncReminders(showToast);
    setInterval(() => checkDueWeb(showToast, recordNotificationToInbox), 20000);
    startRotators();
    updateNav('daily');
    checkNotifyHealth();
    if (!localStorage.getItem('wellness_setup_done')) openSetup();
    if (canShare()) document.getElementById('share-btn').classList.remove('hidden');
    setupImportGuard();
    updateThemeButtons();
    renderDailyView();
    syncStateToInbox();
    showPinLockIfNeeded();
    bumpActivity();
    setTimeout(maintTick, 60000);
}
