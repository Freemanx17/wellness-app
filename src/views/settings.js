import { FONT_SCALES, SECTIONS } from '../lib/constants.js';
import {
    DAILY_MSG_THEME_I18N,
    DAILY_MSG_THEMES,
    getDailyMsgThemes,
    toggleDailyMsgTheme
} from '../lib/dailyMessage.js';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    buildEncryptedBackupJSON,
    decodeBackupCode,
    decryptBackupJSON,
    parseBackupJSON
} from '../lib/backup.js';
import {
    checkDrugGuideManifest,
    hasPreviousDrugGuide,
    installDrugGuideUpdate,
    loadDrugGuide,
    rollbackDrugGuide
} from '../lib/drugGuide.js';
import { invalidateDrugGuideCache } from './drugGuide.js';
import { applyDocumentDirection, getDict, getLang, setLang, t } from '../lib/i18n.js';
import {
    isDoseConfettiEnabled,
    isSoundCheckEnabled,
    playCheckChime,
    setDoseConfettiEnabled,
    setSoundCheckEnabled
} from '../lib/feedback.js';
import { ICONS } from '../lib/icons.js';
import { hashPin, idbDelete, idbSyncSnapshot, idbWrite, isMirrorKey, resetPinLockout } from '../lib/idb.js';
import { defaultMediaRepo, formatMediaSize, hydrateMediaCache, MAX_MEDIA_JSON_BYTES } from '../lib/media.js';
import { getModules, isModuleEnabled, setModuleEnabled } from '../lib/modules.js';
import { canShare, shareJsonFile, shareText } from '../lib/native.js';
import {
    disableNotifications,
    enableNotifications,
    notifyEnabled,
    notifyEnv,
    rem2On
} from '../lib/notifications.js';
import { BLOOD_TYPES, getMedProfile, hasMedProfileData, saveMedProfile } from '../lib/profile.js';
import { buildDoctorReport, pctOf } from '../lib/reports.js';
import { computeStats, getWeekStart, orderedWeekdays, setWeekStart } from '../lib/schedule.js';
import { closeModal, openModal } from '../lib/scrollLock.js';
import {
    daysWord,
    esc,
    getDateKey,
    getFontLevel,
    getHighContrast,
    getHijriOffset,
    getStartDate,
    getStore,
    getUserName,
    hijriText,
    isValidYMD,
    safeGet,
    safeRemove,
    safeSet,
    setStartDate
} from '../lib/storage.js';
import { clearBackupBoxes, showToast, uiShell, uiState } from './shared.js';

export const GUIDE_STEPS = {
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

export const BATTERY_CONTENT = {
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

export function setTheme(dark) {
    uiState.isDark = dark;
    document.documentElement.classList.toggle('dark', dark);
    safeSet('darkMode', String(dark));
    updateThemeButtons();
    renderSettingsSummaries();
}

export function updateThemeButtons() {
    [['theme-dark', true], ['theme-light', false]].forEach(([id, d]) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.className = 'segmented-btn' + (uiState.isDark === d ? ' is-active' : '');
        btn.setAttribute('aria-pressed', String(uiState.isDark === d));
    });
}

export function applyHighContrast() {
    uiState.isHighContrast = getHighContrast();
    document.documentElement.classList.toggle('high-contrast', uiState.isHighContrast);
    const chk = document.getElementById('high-contrast-check');
    if (chk) chk.checked = uiState.isHighContrast;
}

export function toggleContrast() {
    const chk = document.getElementById('high-contrast-check');
    const next = chk ? !!chk.checked : !uiState.isHighContrast;
    safeSet('wellness_high_contrast', next ? '1' : '0');
    applyHighContrast();
    renderSettingsSummaries();
    showToast(t(next ? 'toastContrastOn' : 'toastContrastOff'), '🌗');
}

export function applyFontScale() {
    document.documentElement.style.setProperty('--fs', String(FONT_SCALES[getFontLevel()]));
}

export function updateFontButtons() {
    const active = getFontLevel();
    [1, 2].forEach(l => {
        const btn = document.getElementById('font-' + l);
        if (!btn) return;
        btn.className = 'segmented-btn' + (active === l ? ' is-active' : '') +
            ' ' + ({ 1: 'text-xs', 2: 'text-sm' })[l];
        btn.setAttribute('aria-pressed', String(active === l));
    });
}

export function setFontScale(l) {
    const cleanLevel = Number(l) >= 2 ? 2 : 1;
    safeSet('wellness_font_scale', String(cleanLevel));
    applyFontScale();
    updateFontButtons();
    renderSettingsSummaries();
    showToast(t('toastFontChanged'), '🔠');
}

export function updateWeekStartButtons() {
    const active = String(getWeekStart());
    ['6', '0', '1'].forEach(code => {
        const btn = document.getElementById('week-start-' + code);
        if (!btn) return;
        btn.className = 'segmented-btn' + (active === code ? ' is-active' : '');
        btn.setAttribute('aria-pressed', String(active === code));
    });
}

export function setWeekStartPref(val) {
    const next = setWeekStart(val);
    updateWeekStartButtons();
    renderSettingsSummaries();
    uiShell.applyTranslations();
    uiShell.renderDailyView();
    if (uiState.currentView === 'monthly') uiShell.renderCalendar();
    if (uiState.currentView === 'weekly') uiShell.renderWeeklyAccordion();
    if (uiState.currentView === 'reports' || !document.getElementById('sec-stats')?.classList.contains('hidden')) {
        renderStats();
    }
    showToast(t('toastWeekStartSaved'), '📅');
    return next;
}

export function updateFeedbackToggles() {
    const soundEl = document.getElementById('sound-check-toggle');
    if (soundEl) soundEl.checked = isSoundCheckEnabled();
    const confettiEl = document.getElementById('confetti-dose-toggle');
    if (confettiEl) confettiEl.checked = isDoseConfettiEnabled();
}

export function toggleSoundCheckPref(enabled) {
    const soundEl = document.getElementById('sound-check-toggle');
    const next = typeof enabled === 'boolean' ? enabled : (soundEl ? !!soundEl.checked : !isSoundCheckEnabled());
    setSoundCheckEnabled(next);
    updateFeedbackToggles();
    renderSettingsSummaries();
    if (next) playCheckChime();
    showToast(t(next ? 'toastSoundCheckOn' : 'toastSoundCheckOff'), next ? '🔔' : '🔕');
    return next;
}

export function toggleConfettiDosePref(enabled) {
    const confettiEl = document.getElementById('confetti-dose-toggle');
    const next = typeof enabled === 'boolean' ? enabled : (confettiEl ? !!confettiEl.checked : !isDoseConfettiEnabled());
    setDoseConfettiEnabled(next);
    updateFeedbackToggles();
    renderSettingsSummaries();
    showToast(t(next ? 'toastConfettiDoseOn' : 'toastConfettiDoseOff'), next ? '🎉' : '✨');
    return next;
}

export function updateLangButtons() {
    const active = getLang();
    ['ar', 'fr', 'en'].forEach(code => {
        const btn = document.getElementById('lang-' + code);
        if (!btn) return;
        btn.className = 'segmented-btn' + (active === code ? ' is-active' : '');
        btn.setAttribute('aria-pressed', String(active === code));
    });
}

export function setAppLang(lang) {
    const clean = setLang(lang);
    applyDocumentDirection(clean);
    uiShell.applyTranslations();
    uiShell.fillTabs(uiState.currentView);
    uiShell.updateNav(uiState.currentView);
    uiShell.renderDailyView();
    if (uiState.currentView === 'meds') uiShell.renderMedsList();
    if (uiState.currentView === 'monthly') uiShell.renderCalendar();
    if (uiState.currentView === 'weekly') uiShell.renderWeeklyAccordion();
    if (uiState.currentView === 'notes') uiShell.renderNotesList();
    if (uiState.currentView === 'appointments') uiShell.renderApptList();
    if (uiState.currentView === 'metrics') uiShell.initMetricsView();
    if (uiState.currentView === 'mood') uiShell.initMoodView?.();
    if (uiState.currentView === 'reports') { updateReportEditUI(); renderStats(); }
    if (uiState.currentView === 'drug-guide' && uiShell.renderDrugGuideResults) uiShell.renderDrugGuideResults();
    if (!document.getElementById('drug-guide-detail-modal')?.classList.contains('hidden') && uiShell.renderDrugGuideDetail) uiShell.renderDrugGuideDetail();
    if (!document.getElementById('sec-modules')?.classList.contains('hidden')) renderModulesSettings();
    if (!document.getElementById('sec-drugGuide')?.classList.contains('hidden')) renderDrugGuideInfo();
    if (!document.getElementById('sec-profile')?.classList.contains('hidden')) renderProfileSettings();
    if (!document.getElementById('sec-security')?.classList.contains('hidden')) renderSecuritySettings();
    if (!document.getElementById('sec-report')?.classList.contains('hidden')) updateReportEditUI();
    if (!document.getElementById('sec-guide')?.classList.contains('hidden')) renderGuide();
    if (!document.getElementById('sec-notify')?.classList.contains('hidden')) renderNotifyStatus();
    if (!document.getElementById('sec-stats')?.classList.contains('hidden')) renderStats();
    if (!document.getElementById('sec-hijri')?.classList.contains('hidden')) updateHijriModal();
    if (!document.getElementById('sec-backup')?.classList.contains('hidden')) renderBackupMediaOption({ lang: clean });
    if (!document.getElementById('inbox-modal')?.classList.contains('hidden')) uiShell.renderInboxList?.();
    renderSettingsSummaries();
    uiShell.checkNotifyHealth();
    showToast(t('toastLangChanged'), '🌐');
}

export function toggleSection(id, force) {
    clearBackupBoxes();
    const body = document.getElementById('sec-' + id);
    if (!body) return;
    const openBtn = document.querySelector(`[data-action="toggle-section"][data-section="${id}"]`);
    const anchorEl = openBtn?.closest?.('.settings-accordion-card') || openBtn;
    const prevBtnTop = (openBtn && typeof openBtn.getBoundingClientRect === 'function')
        ? openBtn.getBoundingClientRect().top
        : null;
    const prevAnchorTop = (anchorEl && typeof anchorEl.getBoundingClientRect === 'function')
        ? anchorEl.getBoundingClientRect().top
        : null;
    const willOpen = force === true || body.classList.contains('hidden');
    SECTIONS.forEach(x => {
        const sec = document.getElementById('sec-' + x);
        const chev = document.getElementById('chev-' + x);
        const btn = document.querySelector(`[data-action="toggle-section"][data-section="${x}"]`);
        if (sec) sec.classList.add('hidden');
        if (chev) chev.style.transform = '';
        if (btn) btn.setAttribute('aria-expanded', 'false');
    });
    if (!willOpen) {
        if (force !== true && typeof window !== 'undefined' && anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
            const afterAnchorTop = anchorEl.getBoundingClientRect().top;
            if (Number.isFinite(prevBtnTop) && Number.isFinite(afterAnchorTop) && afterAnchorTop < prevBtnTop - 2) {
                window.scrollBy?.(0, afterAnchorTop - prevBtnTop);
            }
        }
        return;
    }
    body.classList.remove('hidden');
    const openChev = document.getElementById('chev-' + id);
    if (openChev) openChev.style.transform = 'rotate(180deg)';
    if (openBtn) openBtn.setAttribute('aria-expanded', 'true');

    if (id === 'modules') renderModulesSettings();
    if (id === 'drugGuide') renderDrugGuideInfo();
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
    if (id === 'weekStart') updateWeekStartButtons();
    if (id === 'feedback') updateFeedbackToggles();
    if (id === 'theme') { updateThemeButtons(); applyHighContrast(); }
    if (id === 'font') updateFontButtons();
    if (id === 'lang') updateLangButtons();
    if (id === 'backup') renderBackupMediaOption();
    if (id === 'name') document.getElementById('user-name-input').value = getUserName();

    if (force !== true && anchorEl && typeof window !== 'undefined' && typeof anchorEl.getBoundingClientRect === 'function') {
        const afterAnchorTop = anchorEl.getBoundingClientRect().top;
        if (Number.isFinite(prevAnchorTop) && Number.isFinite(afterAnchorTop) && Math.abs(afterAnchorTop - prevAnchorTop) > 1) {
            window.scrollBy?.(0, afterAnchorTop - prevAnchorTop);
        }
        const headerEl = document.querySelector('header');
        const safeTop = (headerEl?.getBoundingClientRect?.().bottom || 68) + 8;
        const safeBottom = (window.innerHeight || 720) - 96;
        const anchorRect = anchorEl.getBoundingClientRect();
        const bodyRect = typeof body.getBoundingClientRect === 'function' ? body.getBoundingClientRect() : null;
        if (anchorRect.top < safeTop) {
            window.scrollBy?.({ top: anchorRect.top - safeTop, behavior: 'smooth' });
        } else if (bodyRect && bodyRect.bottom > safeBottom) {
            const maxDeltaToKeepHeaderVisible = Math.max(0, anchorRect.top - safeTop);
            const neededDelta = bodyRect.bottom - safeBottom;
            const delta = Math.min(neededDelta, maxDeltaToKeepHeaderVisible);
            if (delta > 4) {
                window.scrollBy?.({ top: delta, behavior: 'smooth' });
            }
        }
    }
}

export function renderModulesSettings() {
    const box = document.getElementById('modules-list');
    if (!box) return;
    const lang = getLang();
    const mods = getModules();
    const activeThemes = mods.dailyMessage ? getDailyMsgThemes() : [];
    const defs = [
        ['dailyMessage', 'modDailyMsgTitle', 'modDailyMsgDesc'],
        ['water', 'modWaterTitle', 'modWaterDesc'],
        ['metrics', 'modMetricsTitle', 'modMetricsDesc'],
        ['mood', 'modMoodTitle', 'modMoodDesc'],
        ['drugGuide', 'modDrugGuideTitle', 'modDrugGuideDesc'],
        ['scanner', 'modScannerTitle', 'modScannerDesc'],
        ['streak', 'modStreakTitle', 'modStreakDesc'],
        ['weeklySummary', 'modWeeklyTitle', 'modWeeklyDesc'],
        ['upcoming', 'modUpcomingTitle', 'modUpcomingDesc']
    ];
    box.innerHTML = defs.map(([key, titleKey, descKey]) => {
        const lockedByGuide = key === 'scanner' && !mods.drugGuide;
        const themesSubHtml = key === 'dailyMessage' && mods.dailyMessage ? `
            <div id="daily-msg-themes-box" class="ms-2 p-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] space-y-2.5">
                <div class="space-y-0.5">
                    <div class="t-caption font-extrabold text-[var(--text-main)]">${esc(t('dailyMsgThemesTitle', {}, lang))}</div>
                    <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('dailyMsgThemesHint', {}, lang))}</p>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    ${DAILY_MSG_THEMES.map(th => `
                        <label class="flex items-center gap-2 min-h-[44px] px-2.5 py-1.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] cursor-pointer t-caption font-bold text-[var(--text-main)]">
                            <input type="checkbox" ${activeThemes.includes(th) ? 'checked' : ''} data-action="toggle-daily-msg-theme" data-theme="${th}" class="w-5 h-5 accent-[var(--color-primary)] shrink-0">
                            <span class="truncate">${esc(t(DAILY_MSG_THEME_I18N[th], {}, lang))}</span>
                        </label>`).join('')}
                </div>
            </div>` : '';
        return `
        <label class="flex items-start gap-3 p-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] ${lockedByGuide ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'} min-h-[56px]">
            <input type="checkbox" ${mods[key] ? 'checked' : ''} ${lockedByGuide ? 'disabled' : ''} data-action="toggle-module" data-module-key="${key}" class="mt-0.5 w-5 h-5 accent-[var(--color-primary)] shrink-0">
            <div class="space-y-0.5">
                <div class="t-caption font-extrabold text-[var(--text-main)]">${esc(t(titleKey, {}, lang))}</div>
                <div class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t(descKey, {}, lang))}</div>
                ${lockedByGuide ? `<div class="t-caption font-bold text-[var(--color-warning)] pt-0.5">${esc(t('scannerRequiresDrugGuide', {}, lang))}</div>` : ''}
            </div>
        </label>${themesSubHtml}`;
    }).join('');
}

export function handleDailyMsgThemeToggle(theme, enabled) {
    const res = toggleDailyMsgTheme(theme, enabled);
    if (!res.changed && res.reason === 'last_theme') {
        renderModulesSettings();
        showToast(t('dailyMsgNeedOneTheme'), 'ℹ️');
        return false;
    }
    renderModulesSettings();
    uiShell.renderDailyView();
    return true;
}

export function updateDrugGuideSectionVisibility() {
    const item = document.getElementById('settings-drug-guide-item');
    if (!item) return;
    const enabled = isModuleEnabled('drugGuide');
    item.classList.toggle('hidden', !enabled);
    if (!enabled) {
        const sec = document.getElementById('sec-drugGuide');
        const chev = document.getElementById('chev-drugGuide');
        const btn = document.querySelector('[data-action="toggle-section"][data-section="drugGuide"]');
        if (sec) sec.classList.add('hidden');
        if (chev) chev.style.transform = '';
        if (btn) btn.setAttribute('aria-expanded', 'false');
    }
}

const NOMENCLATURE_MONTHS = [
    { ar: 'جانفي', fr: 'janvier', en: 'January', aliases: ['janvier', 'january', 'جانفي', 'يناير'] },
    { ar: 'فيفري', fr: 'février', en: 'February', aliases: ['février', 'fevrier', 'february', 'فيفري', 'فبراير'] },
    { ar: 'مارس', fr: 'mars', en: 'March', aliases: ['mars', 'march', 'مارس'] },
    { ar: 'أفريل', fr: 'avril', en: 'April', aliases: ['avril', 'april', 'أفريل', 'أبريل', 'ابريل'] },
    { ar: 'ماي', fr: 'mai', en: 'May', aliases: ['mai', 'may', 'ماي', 'مايو'] },
    { ar: 'جوان', fr: 'juin', en: 'June', aliases: ['juin', 'june', 'جوان', 'يونيو'] },
    { ar: 'جويلية', fr: 'juillet', en: 'July', aliases: ['juillet', 'july', 'جويلية', 'يوليو'] },
    { ar: 'أوت', fr: 'août', en: 'August', aliases: ['août', 'aout', 'august', 'أوت', 'أغسطس', 'اغسطس'] },
    { ar: 'سبتمبر', fr: 'septembre', en: 'September', aliases: ['septembre', 'september', 'سبتمبر'] },
    { ar: 'أكتوبر', fr: 'octobre', en: 'October', aliases: ['octobre', 'october', 'أكتوبر', 'اكتوبر'] },
    { ar: 'نوفمبر', fr: 'novembre', en: 'November', aliases: ['novembre', 'november', 'نوفمبر'] },
    { ar: 'ديسمبر', fr: 'décembre', en: 'December', aliases: ['décembre', 'decembre', 'december', 'ديسمبر'] }
];

export function formatNomenclatureEdition(edition, lang = getLang()) {
    if (!edition) return '—';
    const raw = String(edition).trim();
    const match = raw.match(/^(.+?)\s+(\d{4})$/);
    if (match) {
        const monthNorm = match[1].trim().toLowerCase();
        const year = match[2];
        const found = NOMENCLATURE_MONTHS.find((m) => m.aliases.includes(monthNorm));
        if (found) {
            const label = found[lang] || found.ar;
            return `${label} ${year}`;
        }
    }
    return raw;
}

const DG_AUTO_UPDATE_KEY = 'wellness_dg_auto_update';
const DG_LAST_CHECKED_KEY = 'wellness_dg_last_checked';
const DG_LAST_UPDATED_KEY = 'wellness_dg_last_updated';

export const dgUpdateState = {
    currentVersion: '0.0.0',
    checking: false,
    installing: false,
    pendingUpdate: null,
    statusMessage: '',
    statusKey: '',
    statusParams: null,
    statusTone: 'neutral',
    hasPrevious: false
};

function setDgStatus(key, params, tone, lang) {
    dgUpdateState.statusKey = key || '';
    dgUpdateState.statusParams = params || null;
    dgUpdateState.statusMessage = key ? t(key, params || {}, lang) : '';
    if (tone) dgUpdateState.statusTone = tone;
    return dgUpdateState.statusMessage;
}

export function resetDrugGuideUpdateState() {
    dgUpdateState.currentVersion = '0.0.0';
    dgUpdateState.checking = false;
    dgUpdateState.installing = false;
    dgUpdateState.pendingUpdate = null;
    dgUpdateState.statusMessage = '';
    dgUpdateState.statusKey = '';
    dgUpdateState.statusParams = null;
    dgUpdateState.statusTone = 'neutral';
    dgUpdateState.hasPrevious = false;
}

export function isDrugGuideAutoUpdateEnabled(customStore) {
    return safeGet(DG_AUTO_UPDATE_KEY, null, customStore) === '1';
}

export function setDrugGuideAutoUpdate(enabled, customStore) {
    safeSet(DG_AUTO_UPDATE_KEY, enabled ? '1' : '0', { store: customStore });
}

export function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '—';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDrugGuideTimestamp(msStr, lang = getLang()) {
    const ms = parseInt(String(msStr || ''), 10);
    if (!Number.isFinite(ms) || ms <= 0) return t('drugGuideNever', {}, lang);
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return t('drugGuideNever', {}, lang);
    const pad = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function isOnlineForDrugGuide(env = {}) {
    const online = env.onLine !== undefined
        ? env.onLine
        : (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true);
    if (!online) return { allowed: false, reason: 'offline' };
    const conn = env.connection !== undefined
        ? env.connection
        : (typeof navigator !== 'undefined' ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection || null) : null);
    if (conn && conn.type === 'none') return { allowed: false, reason: 'offline' };
    return { allowed: true };
}

export function renderDrugGuideUpdateBox(opts = {}) {
    const box = typeof document !== 'undefined' ? document.getElementById('drug-guide-update-box') : null;
    if (!box) return null;
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('drugGuide', opts.store)) {
        box.innerHTML = '';
        return null;
    }

    const autoOn = isDrugGuideAutoUpdateEnabled(opts.store);
    const lastChecked = formatDrugGuideTimestamp(safeGet(DG_LAST_CHECKED_KEY, null, opts.store), lang);
    const lastUpdated = formatDrugGuideTimestamp(safeGet(DG_LAST_UPDATED_KEY, null, opts.store), lang);
    const hasPrev = opts.hasPrevious !== undefined ? !!opts.hasPrevious : dgUpdateState.hasPrevious;
    const busy = dgUpdateState.checking || dgUpdateState.installing;

    const pending = dgUpdateState.pendingUpdate;
    const pendingHtml = pending ? `
        <div class="bg-[var(--color-primary-soft)] border border-[var(--border-subtle)] rounded-2xl p-3 space-y-2 t-caption">
            <div class="font-bold text-[var(--color-primary-text)]">${esc(t('drugGuideUpdateAvailable', { version: pending.version, date: pending.date || '—' }, lang))}</div>
            <div class="flex justify-between gap-2 text-[var(--text-main)]">
                <span>${esc(t('drugGuideDownloadSizeLabel', {}, lang))}</span>
                <span class="font-bold" dir="ltr">${esc(formatBytes(pending.bytes))}</span>
            </div>
            <button type="button" id="dg-install-update-btn" data-action="dg-install-update" ${busy ? 'disabled' : ''} class="w-full btn-primary">
                ${esc(t(dgUpdateState.installing ? 'drugGuideInstalling' : 'drugGuideInstallUpdateBtn', {}, lang))}
            </button>
        </div>` : '';

    const toneCls = dgUpdateState.statusTone === 'warn'
        ? 'bg-[var(--color-warning-bg)] border-[var(--color-warning-border)] text-[var(--color-warning)]'
        : dgUpdateState.statusTone === 'ok'
            ? 'bg-[var(--color-success-bg)] border-[var(--color-success-border)] text-[var(--color-success)]'
            : 'bg-[var(--bg-subtle)] border-[var(--border-subtle)] text-[var(--text-muted)]';
    const resolvedStatus = dgUpdateState.statusKey
        ? t(dgUpdateState.statusKey, dgUpdateState.statusParams || {}, lang)
        : dgUpdateState.statusMessage;
    const statusHtml = resolvedStatus
        ? `<div id="dg-update-status" class="border rounded-2xl p-3 t-caption leading-relaxed ${toneCls}">${esc(resolvedStatus)}</div>`
        : '';

    const rollbackHtml = hasPrev ? `
        <button type="button" id="dg-rollback-btn" data-action="dg-rollback" ${busy ? 'disabled' : ''} class="w-full btn-secondary">
            ${esc(t('drugGuideRollbackBtn', {}, lang))}
        </button>` : '';

    box.innerHTML = `
        <div class="bg-[var(--bg-subtle)] p-3.5 rounded-2xl border border-[var(--border-subtle)] space-y-2.5 t-caption">
            <label class="flex items-center justify-between gap-3 cursor-pointer min-h-[44px]">
                <span class="font-bold text-[var(--text-main)]">${esc(t('drugGuideAutoUpdateLabel', {}, lang))}</span>
                <input type="checkbox" id="dg-auto-update-check" data-action="dg-toggle-auto-update" ${autoOn ? 'checked' : ''} class="w-5 h-5 accent-[var(--color-primary)] shrink-0">
            </label>
            <div class="pt-1 border-t border-[var(--border-subtle)] space-y-1">
                <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuideLastCheckedLabel', {}, lang))}</span><span class="font-bold text-[var(--text-main)]" dir="auto">${esc(lastChecked)}</span></div>
                <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuideLastUpdatedLabel', {}, lang))}</span><span class="font-bold text-[var(--text-main)]" dir="auto">${esc(lastUpdated)}</span></div>
            </div>
            <button type="button" id="dg-check-update-btn" data-action="dg-check-update" ${busy ? 'disabled' : ''} class="w-full btn-secondary">
                ${esc(t(dgUpdateState.checking ? 'drugGuideChecking' : 'drugGuideCheckNowBtn', {}, lang))}
            </button>
        </div>
        ${pendingHtml}
        ${statusHtml}
        ${rollbackHtml}
        <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('drugGuideUpdatePrivacyNote', {}, lang))}</p>`;
    return true;
}

export function toggleDrugGuideAutoUpdate(enabled, opts = {}) {
    setDrugGuideAutoUpdate(!!enabled, opts.store);
    renderDrugGuideUpdateBox(opts);
    showToast(t('toastModuleUpdated'), '🔄');
}

export async function checkDrugGuideUpdatesNow(opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('drugGuide', opts.store)) return null;

    const net = isOnlineForDrugGuide(opts.env);
    if (!net.allowed) {
        const msg = setDgStatus('drugGuideUpdateFailedCalm', null, 'warn', lang);
        renderDrugGuideUpdateBox(opts);
        showToast(msg, '⚠️');
        return { status: 'blocked', reason: net.reason };
    }

    dgUpdateState.checking = true;
    setDgStatus('drugGuideChecking', null, 'neutral', lang);
    renderDrugGuideUpdateBox(opts);

    try {
        if (!dgUpdateState.currentVersion || dgUpdateState.currentVersion === '0.0.0') {
            try {
                const g = await (opts.loader || loadDrugGuide)();
                if (g?.meta?.version) dgUpdateState.currentVersion = g.meta.version;
            } catch { /* fall back to 0.0.0 */ }
        }
        const res = await (opts.checkManifestFn || checkDrugGuideManifest)(dgUpdateState.currentVersion, opts.checkOpts);
        if (res.status === 'up-to-date' || res.status === 'update-available') {
            safeSet(DG_LAST_CHECKED_KEY, String(Date.now()), { store: opts.store });
        }
        if (res.status === 'update-available') {
            dgUpdateState.pendingUpdate = res;
            setDgStatus('', null, 'ok', lang);
        } else if (res.status === 'up-to-date') {
            dgUpdateState.pendingUpdate = null;
            const msg = setDgStatus('drugGuideUpToDate', null, 'ok', lang);
            showToast(msg, '✅');
        } else if (res.status === 'disabled') {
            dgUpdateState.pendingUpdate = null;
            setDgStatus('drugGuideUpdateDisabled', null, 'neutral', lang);
        } else if (res.status === 'rejected') {
            dgUpdateState.pendingUpdate = null;
            const msg = setDgStatus('drugGuideUpdateRejected', null, 'warn', lang);
            showToast(msg, '⚠️');
        } else {
            dgUpdateState.pendingUpdate = null;
            const msg = setDgStatus('drugGuideUpdateFailedCalm', null, 'warn', lang);
            showToast(msg, '⚠️');
        }
        return res;
    } finally {
        dgUpdateState.checking = false;
        renderDrugGuideUpdateBox(opts);
    }
}

export async function installPendingDrugGuideUpdate(opts = {}) {
    const lang = opts.lang || getLang();
    const pending = opts.pending || dgUpdateState.pendingUpdate;
    if (!pending || !pending.manifest) return null;

    const net = isOnlineForDrugGuide(opts.env);
    if (!net.allowed) {
        const msg = setDgStatus('drugGuideUpdateFailedCalm', null, 'warn', lang);
        renderDrugGuideUpdateBox(opts);
        showToast(msg, '⚠️');
        return { status: 'blocked', reason: net.reason };
    }

    dgUpdateState.installing = true;
    setDgStatus('drugGuideInstalling', null, 'neutral', lang);
    renderDrugGuideUpdateBox(opts);

    try {
        const res = await (opts.installFn || installDrugGuideUpdate)(pending.manifest, opts.installOpts);
        if (res.status === 'updated') {
            safeSet(DG_LAST_UPDATED_KEY, String(Date.now()), { store: opts.store });
            dgUpdateState.pendingUpdate = null;
            dgUpdateState.currentVersion = res.version;
            const msg = setDgStatus('drugGuideUpdateSuccess', { version: res.version }, 'ok', lang);
            invalidateDrugGuideCache();
            showToast(msg, '✅');
            await renderDrugGuideInfo(opts);
        } else if (res.status === 'rejected') {
            const msg = setDgStatus('drugGuideUpdateRejected', null, 'warn', lang);
            showToast(msg, '⚠️');
        } else {
            const msg = setDgStatus('drugGuideUpdateFailedCalm', null, 'warn', lang);
            showToast(msg, '⚠️');
        }
        return res;
    } finally {
        dgUpdateState.installing = false;
        renderDrugGuideUpdateBox(opts);
    }
}

export async function rollbackDrugGuideVersion(opts = {}) {
    const lang = opts.lang || getLang();
    const ok = await (opts.rollbackFn || rollbackDrugGuide)();
    if (ok) {
        invalidateDrugGuideCache();
        dgUpdateState.pendingUpdate = null;
        const msg = setDgStatus('drugGuideRollbackDone', null, 'ok', lang);
        showToast(msg, '↩️');
        await renderDrugGuideInfo(opts);
        return { ok: true };
    }
    dgUpdateState.hasPrevious = false;
    const msg = setDgStatus('drugGuideRollbackFailed', null, 'warn', lang);
    renderDrugGuideUpdateBox(opts);
    showToast(msg, '⚠️');
    return { ok: false };
}

export async function maybeAutoUpdateDrugGuide(opts = {}) {
    if (!isModuleEnabled('drugGuide', opts.store)) return { skipped: true, reason: 'module-off' };
    if (!isDrugGuideAutoUpdateEnabled(opts.store)) return { skipped: true, reason: 'auto-off' };

    const minIntervalMs = typeof opts.minIntervalMs === 'number' ? opts.minIntervalMs : 12 * 60 * 60 * 1000;
    const lastCheckedMs = parseInt(String(safeGet(DG_LAST_CHECKED_KEY, null, opts.store) || '0'), 10) || 0;
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    if (lastCheckedMs > 0 && now - lastCheckedMs < minIntervalMs) {
        return { skipped: true, reason: 'throttled' };
    }

    const net = isOnlineForDrugGuide(opts.env);
    if (!net.allowed) return { skipped: true, reason: net.reason };

    let currentVersion = dgUpdateState.currentVersion;
    if (!currentVersion || currentVersion === '0.0.0') {
        try {
            const g = await (opts.loader || loadDrugGuide)();
            if (g?.meta?.version) currentVersion = g.meta.version;
        } catch {
            currentVersion = '0.0.0';
        }
    }

    const check = await (opts.checkManifestFn || checkDrugGuideManifest)(currentVersion, opts.checkOpts);
    if (check.status === 'up-to-date' || check.status === 'update-available') {
        safeSet(DG_LAST_CHECKED_KEY, String(now), { store: opts.store });
    }
    if (check.status !== 'update-available') return check;

    const install = await (opts.installFn || installDrugGuideUpdate)(check.manifest, opts.installOpts);
    const lang = opts.lang || getLang();
    if (install.status === 'updated') {
        safeSet(DG_LAST_UPDATED_KEY, String(now), { store: opts.store });
        dgUpdateState.currentVersion = install.version;
        dgUpdateState.pendingUpdate = null;
        invalidateDrugGuideCache();
        showToast(t('drugGuideUpdateSuccess', { version: install.version }, lang), '✅');
        if (typeof document !== 'undefined' && !document.getElementById('sec-drugGuide')?.classList.contains('hidden')) {
            await renderDrugGuideInfo(opts);
        }
    } else if (install.status === 'rejected' || install.status === 'error') {
        showToast(t(install.status === 'rejected' ? 'drugGuideUpdateRejected' : 'drugGuideUpdateFailedCalm', {}, lang), '⚠️');
    }
    return install;
}

export async function renderDrugGuideInfo(opts = {}) {
    const box = typeof document !== 'undefined' ? document.getElementById('drug-guide-info-box') : null;
    if (!box) return null;
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('drugGuide', opts.store)) {
        box.innerHTML = '';
        renderDrugGuideUpdateBox(opts);
        return null;
    }
    box.innerHTML = `<div class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] t-caption text-[var(--text-muted)]">${esc(t('drugGuideLoading', {}, lang))}</div>`;
    const loader = opts.loader || loadDrugGuide;
    let guide = null;
    try {
        guide = await loader();
    } catch {
        guide = null;
    }
    if (typeof document === 'undefined') return null;
    const currentBox = document.getElementById('drug-guide-info-box');
    if (!currentBox) return null;
    if (!isModuleEnabled('drugGuide', opts.store)) {
        currentBox.innerHTML = '';
        renderDrugGuideUpdateBox(opts);
        return null;
    }
    const curLang = opts.lang || getLang();
    if (!guide || !guide.meta || typeof guide.meta.version !== 'string') {
        currentBox.innerHTML = `
            <div class="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] t-caption text-[var(--text-muted)] leading-relaxed">
                ${esc(t('drugGuideUnavailable', {}, curLang))}
            </div>`;
        dgUpdateState.hasPrevious = await (opts.hasPreviousFn || hasPreviousDrugGuide)();
        renderDrugGuideUpdateBox(opts);
        renderSettingsSummaries();
        return { available: false };
    }
    const meta = guide.meta;
    dgUpdateState.currentVersion = meta.version;
    dgUpdateState.hasPrevious = await (opts.hasPreviousFn || hasPreviousDrugGuide)();
    const edition = formatNomenclatureEdition(meta.nomenclature?.edition, curLang);
    const disclaimer = (meta.disclaimer && (meta.disclaimer[curLang] || meta.disclaimer.en || meta.disclaimer.ar)) || '';
    currentBox.innerHTML = `
        <div class="bg-[var(--bg-subtle)] p-3.5 rounded-2xl border border-[var(--border-subtle)] space-y-2 t-caption">
            <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuideVersionLabel', {}, curLang))}</span><span class="font-bold text-[var(--text-main)]"><bdi>${esc(meta.version)}</bdi></span></div>
            <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuideDateLabel', {}, curLang))}</span><span class="font-bold text-[var(--text-main)]"><bdi>${esc(meta.date || '—')}</bdi></span></div>
            <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuideSubstancesLabel', {}, curLang))}</span><span class="font-bold text-[var(--text-main)] tabular-nums">${esc(String(meta.count ?? 0))}</span></div>
            <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuidePresentationsLabel', {}, curLang))}</span><span class="font-bold text-[var(--text-main)] tabular-nums">${esc(String(meta.productCount ?? 0))}</span></div>
            <div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('drugGuideNomenclatureLabel', {}, curLang))}</span><span class="font-bold text-[var(--text-main)]">${esc(edition)}</span></div>
        </div>
        ${disclaimer ? `<div class="bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] rounded-2xl p-3 t-caption text-[var(--color-warning)] leading-relaxed">${esc(disclaimer)}</div>` : ''}
        <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('drugGuideUnreviewedNotice', {}, curLang))}</p>`;
    renderDrugGuideUpdateBox(opts);
    renderSettingsSummaries();
    return { available: true, version: meta.version };
}

export function toggleModule(key, enabled) {
    if (key === 'scanner' && enabled && !isModuleEnabled('drugGuide')) {
        renderModulesSettings();
        showToast(t('scannerRequiresDrugGuide'), 'ℹ️');
        return;
    }
    setModuleEnabled(key, enabled);
    renderModulesSettings();
    updateDrugGuideSectionVisibility();
    renderSettingsSummaries();
    if (uiShell.updateMedsDrugGuideVisibility) uiShell.updateMedsDrugGuideVisibility();
    if (uiShell.updateMedsScannerVisibility) uiShell.updateMedsScannerVisibility();
    if (key === 'dailyMessage' && enabled && uiShell.initDailyMessage) {
        uiShell.initDailyMessage().catch?.(() => {});
    }
    uiShell.fillTabs(uiState.currentView);
    uiShell.renderDailyView();
    showToast(t('toastModuleUpdated'), '🧩');
}

export function renderGuide() {
    const container = document.getElementById('guide-container');
    if (!container) return;
    const lang = getLang();
    const steps = GUIDE_STEPS[lang] || GUIDE_STEPS.ar;
    const stepIcons = [ICONS.pill, ICONS.check, ICONS.bell, ICONS.flame, ICONS.stethoscope, ICONS.shield];
    const disclaimer = lang === 'fr'
        ? '⚕️ Application d’organisation et de rappel uniquement ; ne remplace pas un avis médical.'
        : lang === 'en'
            ? '⚕️ For personal tracking and reminders only; does not replace medical advice.'
            : '⚕️ هذا التطبيق للتذكير والتنظيم فقط، ولا يغني عن استشارة الطبيب أو الصيدلي.';
    container.innerHTML = steps.map((st, i) => `
        <div class="card p-4 flex gap-3.5">
            <div class="w-11 h-11 rounded-2xl bg-[var(--color-primary-soft)] text-[var(--color-primary-text)] flex items-center justify-center shrink-0" aria-hidden="true">${stepIcons[i] || ICONS.info}</div>
            <div class="space-y-1"><h4 class="t-title text-[var(--text-main)]">${i + 1}. ${esc(st[1])}</h4><p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(st[2])}</p></div>
        </div>`).join('') + `
        <button type="button" data-action="open-add-modal" class="w-full btn-primary">${esc(t('addFirstMed', {}, lang))}</button>
        <p class="t-caption text-[var(--text-muted)] text-center leading-relaxed px-4">${esc(disclaimer)}</p>`;
}

const VALID_REPORT_PERIODS = ['7', '30', '90'];

export function syncPeriodSegmented(selectId, groupId) {
    if (typeof document === 'undefined') return;
    const sel = document.getElementById(selectId);
    const grp = document.getElementById(groupId);
    if (!grp) return;
    const val = VALID_REPORT_PERIODS.includes(String(sel?.value || '')) ? String(sel.value) : '30';
    if (sel && sel.value !== val) sel.value = val;
    const btns = grp.querySelectorAll ? Array.from(grp.querySelectorAll('.segmented-btn')) : [];
    btns.forEach(btn => {
        const active = String(btn.dataset?.value || '') === val;
        btn.classList?.toggle?.('is-active', active);
        btn.setAttribute?.('aria-pressed', String(active));
    });
}

export function syncReportsPeriodUI() {
    syncPeriodSegmented('stats-days', 'stats-days-segmented');
    syncPeriodSegmented('report-days', 'report-days-segmented');
}

export function selectStatsDays(days) {
    const val = VALID_REPORT_PERIODS.includes(String(days)) ? String(days) : '30';
    const sel = document.getElementById('stats-days');
    if (sel) sel.value = val;
    syncPeriodSegmented('stats-days', 'stats-days-segmented');
    renderStats();
}

export function selectReportDays(days) {
    const val = VALID_REPORT_PERIODS.includes(String(days)) ? String(days) : '30';
    const sel = document.getElementById('report-days');
    if (sel) sel.value = val;
    syncPeriodSegmented('report-days', 'report-days-segmented');
}

export function renderStats() {
    syncPeriodSegmented('stats-days', 'stats-days-segmented');
    const box = document.getElementById('stats-box');
    if (!box) return;
    const lang = getLang();
    const dict = getDict(lang);
    const st = computeStats(parseInt(document.getElementById('stats-days')?.value || '30', 10) || 30);
    if (!st.T) {
        box.innerHTML = `<div class="p-4 text-center t-caption">${esc(t('noEnoughData', {}, lang))}</div>`;
        return;
    }
    const col = x => !x.t ? 'bg-slate-200 dark:bg-slate-700' : x.d === x.t ? 'bg-emerald-600' : x.d / x.t >= 0.5 ? 'bg-amber-500' : 'bg-rose-500';
    const order = orderedWeekdays();
    const orderedRows = Array.isArray(st.wdOrdered) ? st.wdOrdered : order.map(dow => ({ dow, ...(st.wd[dow] || { t: 0, d: 0 }) }));
    const days = orderedRows.map(w => ({ i: w.dow, p: w.t ? w.d / w.t : -1 })).filter(x => x.p >= 0);
    const bestD = days.reduce((a, b) => (b.p > a.p ? b : a), days[0]);
    const worstD = days.reduce((a, b) => (b.p < a.p ? b : a), days[0]);
    const wdStrip = `<div class="grid grid-cols-7 gap-1 pt-1 border-t border-[var(--border-subtle)]">${orderedRows.map(w => {
        const pct = w.t ? pctOf(w.d, w.t) : null;
        return `<div class="flex flex-col items-center gap-0.5 text-center"><span class="day-strip-dow text-[var(--text-muted)]">${esc(dict.daysShort[w.dow])}</span><span class="t-caption font-bold tabular-nums text-[var(--text-main)]">${pct === null ? '—' : pct + '%'}</span></div>`;
    }).join('')}</div>`;
    box.innerHTML = `
        <div class="flex items-end justify-between gap-2"><span class="calli text-4xl text-[var(--color-primary-text)] dark:text-indigo-300 tabular-nums">${pctOf(st.D, st.T)}%</span><span class="t-caption tabular-nums text-end">${esc(t('dosesOfTotal', { d: st.D, t: st.T }, lang))}${st.best >= 2 ? ' • ' + esc(t('longestStreak', {}, lang)) + ' ' + esc(daysWord(st.best, lang)) : ''}</span></div>
        <div class="flex items-end gap-0.5 h-12">${st.per.map(x => `<div class="flex-1 rounded-sm ${col(x)}" style="height:${6 + Math.round(36 * (x.t ? x.d / x.t : 0))}px"></div>`).join('')}</div>
        ${wdStrip}
        <div class="t-caption leading-relaxed tabular-nums">${bestD ? `${esc(t('bestDayLabel', {}, lang))} <b>${esc(dict.dayNames[bestD.i])}</b> (${Math.round(bestD.p * 100)}%)` : ''}${worstD && worstD.i !== bestD.i ? `<br>${esc(t('worstDayLabel', {}, lang))} <b>${esc(dict.dayNames[worstD.i])}</b> (${Math.round(worstD.p * 100)}%)` : ''}</div>
        <div class="space-y-2">${st.meds.map(m => `<div><div class="flex justify-between gap-2 t-caption font-semibold text-[var(--text-main)]"><span class="truncate"><bdi>${m.icon} ${esc(m.name)}</bdi></span><span class="tabular-nums shrink-0">${pctOf(m.d, m.t)}%</span></div><div class="h-2.5 rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden mt-1"><div class="h-2.5 rounded-full bg-[var(--color-primary)]" style="width:${pctOf(m.d, m.t)}%"></div></div></div>`).join('')}</div>`;
}

export function updateReportEditUI() {
    syncPeriodSegmented('report-days', 'report-days-segmented');
    const box = document.getElementById('report-box');
    const btn = document.getElementById('btn-toggle-report-edit');
    if (!box || !btn) return;
    box.readOnly = !uiState.reportEditable;
    box.classList.toggle('ring-2', uiState.reportEditable);
    box.classList.toggle('ring-[var(--color-primary)]', uiState.reportEditable);
    btn.innerText = t(uiState.reportEditable ? 'reportLockBtn' : 'reportEditBtn');
    btn.className = 'w-full ' + (uiState.reportEditable ? 'btn-primary' : 'btn-secondary');
}

export function toggleReportEdit() {
    uiState.reportEditable = !uiState.reportEditable;
    updateReportEditUI();
    if (uiState.reportEditable) {
        const box = document.getElementById('report-box');
        if (box) box.focus();
    }
}

export function makeReport() {
    syncPeriodSegmented('report-days', 'report-days-segmented');
    const days = parseInt(document.getElementById('report-days').value, 10);
    document.getElementById('report-box').value = buildDoctorReport({ days, lang: getLang() });
    uiState.reportEditable = false;
    updateReportEditUI();
}

export async function shareReport() {
    const box = document.getElementById('report-box');
    if (!box.value) makeReport();
    if (!(await shareText(box.value, t('reportShareTitle', {}, getLang())))) copyReport();
}

export async function copyReport() {
    const box = document.getElementById('report-box');
    if (!box.value) makeReport();
    box.focus();
    box.select();
    let ok = false;
    try { if (navigator.clipboard) { await navigator.clipboard.writeText(box.value); ok = true; } } catch {}
    if (!ok) { try { ok = document.execCommand('copy'); } catch {} }
    showToast(t(ok ? 'toastReportCopied' : 'toastManualCopy'), ok ? '📋' : '⚠️');
}

export function renderNotifyStatus() {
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
        renderSettingsSummaries();
        uiShell.checkNotifyHealth();
    };
    renderSettingsSummaries();
}

export function toggleRem2() {
    safeSet('wellness_rem2', document.getElementById('rem2-check').checked ? '1' : '0');
}

export function motionMode() {
    const v = safeGet('wellness_motion');
    return ['auto', 'full', 'low'].includes(v) ? v : 'auto';
}

export function updateCalm() {
    const m = motionMode();
    const h = new Date().getHours();
    let calm = m === 'low';
    if (m === 'auto') {
        let pref = false;
        try { pref = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch {}
        calm = uiState.isIdle || h >= 22 || h < 6 || pref;
    }
    document.documentElement.classList.toggle('calm', calm);
}

export function bumpActivity() {
    const now = Date.now();
    const wasIdle = uiState.isIdle;
    if (!wasIdle && uiState.idleTimer && now - uiState.lastActivityAt < 5000) {
        return;
    }
    uiState.lastActivityAt = now;
    uiState.isIdle = false;
    updateCalm();
    clearTimeout(uiState.idleTimer);
    uiState.idleTimer = setTimeout(() => {
        uiState.isIdle = true;
        updateCalm();
    }, 60000);
}

export function updateMotionButtons() {
    ['auto', 'full', 'low'].forEach(k => {
        const btn = document.getElementById('motion-' + k);
        if (!btn) return;
        btn.className = 'segmented-btn' + (motionMode() === k ? ' is-active' : '');
        btn.setAttribute('aria-pressed', String(motionMode() === k));
    });
}

export function setMotion(m) {
    safeSet('wellness_motion', m);
    updateCalm();
    updateMotionButtons();
    renderSettingsSummaries();
    showToast(t('toastMotionSaved'), '🎞️');
}

export function changeHijriOffset(delta) {
    const n = Math.max(-3, Math.min(3, getHijriOffset() + delta));
    safeSet('wellness_hijri_offset', String(n));
    updateHijriModal();
    renderSettingsSummaries();
}

export function updateHijriModal() {
    const lang = getLang();
    document.getElementById('hijri-preview').innerText = hijriText(new Date(), undefined, lang);
    const o = getHijriOffset();
    document.getElementById('hijri-offset-label').innerText =
        o === 0 ? t('hijriNoOffset', {}, lang) : (o > 0 ? t('hijriPlus', { days: daysWord(o, lang) }, lang) : t('hijriMinus', { days: daysWord(-o, lang) }, lang));
}

export function generateBackupCode() {
    try {
        const code = buildBackupCode();
        safeSet('wellness_last_backup', String(Date.now()));
        document.getElementById('export-code-box').value = code;
        uiShell.updateBackupReminder();
        renderSettingsSummaries();
        document.getElementById('backup-info').innerText = `${code.length} chars`;
        showToast(t('toastBackupGenerated'), '🔑');
    } catch (e) {
        showToast(e && e.message ? e.message : t('toastBadImport'), '❌');
    }
}

export async function copyBackupCode() {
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

export async function shareBackupCode() {
    const box = document.getElementById('export-code-box');
    if (!box.value) generateBackupCode();
    if (!box.value) return;
    if (!(await shareText(box.value, 'Wellness Backup'))) {
        showToast(t('toastManualCopy'), '⚠️');
    }
}

export function toggleBackupMediaWarning() {
    if (typeof document === 'undefined') return false;
    const chk = document.getElementById('backup-include-media');
    const warn = document.getElementById('backup-media-warning');
    const checked = Boolean(chk && chk.checked);
    if (warn) warn.classList.toggle('hidden', !checked);
    return checked;
}

export async function renderBackupMediaOption({ mediaRepo = defaultMediaRepo, lang = getLang() } = {}) {
    if (typeof document === 'undefined') return null;
    const estEl = document.getElementById('backup-media-estimate');
    toggleBackupMediaWarning();
    let stats = { count: 0, totalBytes: 0 };
    try {
        stats = await mediaRepo.estimateStats();
    } catch {
        stats = { count: 0, totalBytes: 0 };
    }
    if (estEl) {
        estEl.innerText = stats.count > 0
            ? t('backupMediaEstimateText', { count: stats.count, size: formatMediaSize(stats.totalBytes, lang) }, lang)
            : t('backupMediaNoPhotos', {}, lang);
    }
    return stats;
}

export function applyResolvedSnapshot(data, mediaItems = null, opts = {}) {
    uiShell.showCustomConfirm(
        t('confirmRestoreTitle'),
        t('confirmRestoreText'),
        async () => {
            if (applyBackupSnapshot(data)) {
                const syncData = {};
                const store = getStore();
                if (store) {
                    for (let i = 0; i < store.length; i++) {
                        const k = store.key(i);
                        if (isMirrorKey(k)) {
                            const val = store.getItem(k);
                            if (val !== null) syncData[k] = val;
                        }
                    }
                }
                await idbSyncSnapshot(syncData);
                if (Array.isArray(mediaItems)) {
                    const repo = opts.mediaRepo || defaultMediaRepo;
                    await repo.restoreAll(mediaItems, { replace: true });
                    await hydrateMediaCache(repo);
                }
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

export function restoreFromCode() {
    const raw = String(document.getElementById('import-code-box').value || '');
    const trimmed = raw.trim();
    const res = trimmed.startsWith('{') ? parseBackupJSON(trimmed) : decodeBackupCode(raw);
    if (res.reason === 'encrypted') {
        uiShell.openBackupPassModal(trimmed);
        return;
    }
    if (!res.ok) {
        showToast(t(res.reason === 'empty' ? 'toastEmptyImport' : 'toastBadImport'), res.reason === 'empty' ? '⚠️' : '❌');
        return;
    }
    applyResolvedSnapshot(res.data, res.media);
}

export async function exportJsonBackup(opts = {}) {
    const passInp = document.getElementById('backup-json-password');
    const password = passInp ? passInp.value : '';
    const includeMedia = opts.includeMedia !== undefined
        ? Boolean(opts.includeMedia)
        : Boolean(document.getElementById('backup-include-media')?.checked);
    const repo = opts.mediaRepo || defaultMediaRepo;
    let json;
    try {
        const mediaItems = includeMedia ? await repo.exportAll() : null;
        const backupOpts = includeMedia ? { includeMedia: true, mediaItems } : {};
        json = password
            ? await buildEncryptedBackupJSON(password, opts.store, backupOpts)
            : buildBackupJSON(opts.store, backupOpts);
    } catch {
        showToast(t('toastBadJson'), '❌');
        return;
    }
    safeSet('wellness_last_backup', String(Date.now()));
    uiShell.updateBackupReminder();
    renderSettingsSummaries();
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

export function triggerImportJson() {
    const inp = document.getElementById('import-json-file');
    if (!inp) return;
    inp.value = '';
    inp.click();
}

export function handleImportJsonFile(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    if (typeof file.size === 'number' && file.size > MAX_MEDIA_JSON_BYTES) {
        showToast(t('toastBadJson'), '❌');
        return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
        const rawText = String(reader.result || '');
        const res = parseBackupJSON(rawText);
        if (res.ok) {
            applyResolvedSnapshot(res.data, res.media);
            return;
        }
        if (res.reason === 'encrypted') {
            const inlineInp = document.getElementById('backup-json-password');
            const prePass = inlineInp ? inlineInp.value : '';
            if (prePass) {
                const dec = await decryptBackupJSON(rawText, prePass);
                if (dec.ok) {
                    inlineInp.value = '';
                    applyResolvedSnapshot(dec.data, dec.media);
                    return;
                }
                if (dec.reason === 'wrong_password') {
                    uiShell.openBackupPassModal(rawText, true);
                    return;
                }
            }
            uiShell.openBackupPassModal(rawText, false);
            return;
        }
        showToast(t('toastBadJson'), '❌');
    };
    reader.onerror = () => showToast(t('toastBadJson'), '❌');
    reader.readAsText(file);
}

export function setupImportGuard() {
    const box = document.getElementById('import-code-box');
    if (!box) return;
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
        if (isTyping(type)) { box.value = uiState.importPrev; return; }
        if (!type && box.value.length - uiState.importPrev.length === 1) { box.value = uiState.importPrev; return; }
        uiState.importPrev = box.value;
    });
}

export async function pasteFromClipboard() {
    const box = document.getElementById('import-code-box');
    try {
        const text = await navigator.clipboard.readText();
        if (!text) { showToast(t('toastClipboardEmpty'), '⚠️'); return; }
        box.value = text.replace(/\s+/g, '');
        uiState.importPrev = box.value;
        showToast(t('toastCodePasted'), '📋');
    } catch {
        showToast(t('toastManualPaste'), '⚠️');
    }
}

export function applyCustomStartDate(dateStr) {
    const todayKey = getDateKey(new Date());
    if (!isValidYMD(dateStr) || dateStr > todayKey) {
        showToast(t('toastBadStartDate'), '⚠️');
        return false;
    }
    setStartDate(dateStr);
    showToast(t('toastStartDateUpdated'), '📅');
    uiShell.renderDailyView();
    if (!document.getElementById('sec-security')?.classList.contains('hidden')) renderSecuritySettings();
    renderSettingsSummaries();
    return true;
}

export function renderSecuritySettings() {
    const startInp = document.getElementById('settings-start-date');
    if (startInp) {
        startInp.max = getDateKey(new Date());
        startInp.value = getStartDate();
    }
    const hasPin = !!safeGet('wellness_pin_hash');
    const st = document.getElementById('pin-status');
    const disBtn = document.getElementById('btn-disable-pin');
    if (st) st.innerText = t(hasPin ? 'pinActiveStatus' : 'pinInactiveStatus');
    if (disBtn) disBtn.classList.toggle('hidden', !hasPin);
}

export async function savePinSetup() {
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
    const pinNew = document.getElementById('pin-new-input');
    const pinConf = document.getElementById('pin-confirm-input');
    if (pinNew) pinNew.value = '';
    if (pinConf) pinConf.value = '';
    renderSecuritySettings();
    renderSettingsSummaries();
    showToast(t('pinSaved'), '🔒');
}

export async function disablePinLock() {
    safeRemove('wellness_pin_hash');
    await idbDelete('wellness_pin_hash');
    await resetPinLockout();
    renderSecuritySettings();
    renderSettingsSummaries();
    showToast(t('pinDisabled'), '🔓');
}

export function saveUserName() {
    safeSet('wellness_user_name', document.getElementById('user-name-input').value.trim().slice(0, 20));
    showToast(t('toastNameSaved'), '👋');
    renderSettingsSummaries();
    uiShell.renderDailyView();
}

export function renderProfileSettings() {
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

    const summaryCard = document.getElementById('profile-summary-card');
    if (summaryCard) {
        if (!hasMedProfileData(prof)) {
            summaryCard.innerHTML = `<div class="text-[var(--text-muted)]">${esc(t('emergencyCardEmpty', {}, lang))}</div>`;
        } else {
            const rows = [];
            if (prof.bloodType) {
                rows.push(`<div class="flex justify-between gap-2"><span class="text-[var(--text-muted)]">${esc(t('bloodTypeLabel', {}, lang))}</span><span class="font-extrabold text-[var(--color-danger)]"><bdi dir="ltr">${esc(prof.bloodType)}</bdi></span></div>`);
            }
            if (prof.allergies) {
                rows.push(`<div class="flex justify-between gap-2"><span class="text-[var(--text-muted)] shrink-0">${esc(t('allergiesLabel', {}, lang))}</span><span class="font-bold text-end truncate">${esc(prof.allergies)}</span></div>`);
            }
            if (prof.conditions) {
                rows.push(`<div class="flex justify-between gap-2"><span class="text-[var(--text-muted)] shrink-0">${esc(t('conditionsLabel', {}, lang))}</span><span class="font-bold text-end truncate">${esc(prof.conditions)}</span></div>`);
            }
            if (prof.emergencyName || prof.emergencyPhone) {
                const contact = [prof.emergencyName, prof.emergencyPhone ? `<bdi dir="ltr">${esc(prof.emergencyPhone)}</bdi>` : ''].filter(Boolean).join(' · ');
                rows.push(`<div class="flex justify-between gap-2"><span class="text-[var(--text-muted)] shrink-0">${esc(t('emergencyNameLabel', {}, lang))}</span><span class="font-bold text-end truncate">${prof.emergencyName ? esc(prof.emergencyName) : ''}${prof.emergencyName && prof.emergencyPhone ? ' · ' : ''}${prof.emergencyPhone ? `<bdi dir="ltr">${esc(prof.emergencyPhone)}</bdi>` : ''}</span></div>`);
                void contact;
            }
            summaryCard.innerHTML = rows.join('');
        }
    }
}

export function openProfileSheet() {
    renderProfileSettings();
    openModal('profile-form-modal');
}

export function closeProfileSheet() {
    closeModal('profile-form-modal');
}

export function saveProfileFromSettings() {
    const saved = saveMedProfile({
        bloodType: document.getElementById('profile-blood-input')?.value || '',
        allergies: document.getElementById('profile-allergies-input')?.value || '',
        conditions: document.getElementById('profile-conditions-input')?.value || '',
        emergencyName: document.getElementById('profile-em-name-input')?.value || '',
        emergencyPhone: document.getElementById('profile-em-phone-input')?.value || ''
    });
    renderProfileSettings();
    closeProfileSheet();
    renderSettingsSummaries();
    showToast(t('toastProfileSaved'), saved.bloodType ? '🩸' : '🪪');
}

export function renderSettingsSummaries() {
    if (typeof document === 'undefined') return;
    const lang = getLang();
    const prof = getMedProfile();
    const setSum = (sec, text) => {
        const el = document.getElementById('summary-' + sec);
        if (el) el.innerText = text;
    };

    const userName = getUserName();
    setSum('name', userName || t('sumNameEmpty', {}, lang));

    if (prof.bloodType) {
        setSum('profile', t('sumProfileBlood', { blood: prof.bloodType }, lang));
    } else if (hasMedProfileData(prof)) {
        setSum('profile', t('sumProfileReady', {}, lang));
    } else {
        setSum('profile', t('sumProfileEmpty', {}, lang));
    }

    setSum('security', t(safeGet('wellness_pin_hash') ? 'sumPinOn' : 'sumPinOff', {}, lang));
    setSum('notify', t(notifyEnabled() ? 'sumNotifyOn' : 'sumNotifyOff', {}, lang));
    setSum('battery', t('sumBatteryHint', {}, lang));

    const themeBase = t(uiState.isDark ? 'sumThemeDark' : 'sumThemeLight', {}, lang);
    setSum('theme', getHighContrast() ? t('sumThemeContrast', { theme: themeBase }, lang) : themeBase);

    setSum('font', t('font' + getFontLevel(), {}, lang));
    const langNames = { ar: 'العربية', fr: 'Français', en: 'English' };
    setSum('lang', langNames[lang] || lang);

    const m = motionMode();
    const motionKey = m === 'full' ? 'motionFull' : m === 'low' ? 'motionLow' : 'motionAuto';
    setSum('motion', t(motionKey, {}, lang));
    setSum('hijri', hijriText(new Date(), undefined, lang));
    const ws = getWeekStart();
    setSum('weekStart', t(ws === 6 ? 'weekSat' : ws === 1 ? 'weekMon' : 'weekSun', {}, lang));
    const soundOn = isSoundCheckEnabled();
    const confettiOn = isDoseConfettiEnabled();
    const fbKey = soundOn && confettiOn
        ? 'sumFeedbackBoth'
        : soundOn
            ? 'sumFeedbackSoundOnly'
            : confettiOn
                ? 'sumFeedbackConfettiOnly'
                : 'sumFeedbackOff';
    setSum('feedback', t(fbKey, {}, lang));

    const lastBackup = parseInt(String(safeGet('wellness_last_backup') || '0'), 10);
    if (!Number.isFinite(lastBackup) || lastBackup <= 0) {
        setSum('backup', t('sumBackupNever', {}, lang));
    } else {
        const diffDays = Math.max(0, Math.floor((Date.now() - lastBackup) / 86400000));
        setSum('backup', diffDays === 0 ? t('sumBackupToday', {}, lang) : t('sumBackupDays', { days: daysWord(diffDays, lang) }, lang));
    }

    const mods = getModules();
    const modVals = Object.values(mods);
    const modOn = modVals.filter(Boolean).length;
    setSum('modules', t('sumModulesCount', { on: modOn, total: modVals.length }, lang));

    const dgVer = dgUpdateState.currentVersion;
    setSum('drugGuide', dgVer && dgVer !== '0.0.0' ? t('sumGuideVersion', { version: dgVer }, lang) : formatNomenclatureEdition('August 2026', lang));
    setSum('guide', t('sumGuideHint', {}, lang));
    setSum('about', t('sumAboutVersion', {}, lang));
}
