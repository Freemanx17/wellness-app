import { TAB_GROUPS } from './constants.js';
import { applyDoseTaken, getDoseScheduledHHMM, isDoseTimeInFuture } from './dose.js';
import { applyDocumentDirection, getDict, getLang, t } from './i18n.js';
import { ICONS } from './icons.js';
import { hydrateMediaCache } from './media.js';
import { isModuleEnabled } from './modules.js';
import { canShare } from './native.js';
import {
    checkDueWeb,
    enableNotifications,
    openExactAlarmSettings,
    registerNotificationActions,
    scheduleSnoozeReminder,
    syncReminders,
    testNotification
} from './notifications.js';
import { esc, getDateKey, isFutureDate, isValidYMD, readArr, readJSON, resolveMedIdFromKey, safeGet, safeSet } from './storage.js';
import { clearBackupBoxes, registerShellHandlers, showToast, uiState } from '../views/shared.js';
import {
    adjustWater,
    changeDay,
    checkNotifyHealth,
    completeSlotDoses,
    dismissDailyMessage,
    dismissDailyTip,
    dismissMoodDailyPrompt,
    focusDoseCard,
    focusWaterCard,
    goToMissedDay,
    goToToday,
    initDailyMessage,
    quickLogDailyMood,
    renderDailyView,
    renderUpcoming,
    renderWaterCard,
    saveWaterSettings,
    setupSwipeCards,
    snoozeBackup,
    snoozeHealth,
    toggleMed,
    toggleWaterConfig,
    updateApptAlert,
    updateBackupReminder,
    updateInventoryAlert,
    updateMissedBadge
} from '../views/daily.js';
import { orderedWeekdays, getMedsForDate } from './schedule.js';
import {
    closeMedsSortMenu,
    renderMedsList,
    renderMedsSortDropdown,
    selectMedsSortOption,
    setMedsFilter,
    setMedsSort,
    toggleMedsSortMenu,
    updateMedsDrugGuideVisibility
} from '../views/meds.js';
import {
    applyScanGuideSuggestion,
    cancelScanCrop,
    closeScannerCapture,
    closeScanReviewModal,
    confirmScanCrop,
    confirmScannedMed,
    cropBoxFromReview,
    focusNameLookupFromReview,
    formatRegHelperHtml,
    hasInteractiveCropSupport,
    lookupByRegistrationFromCapture,
    lookupByRegistrationInReview,
    lookupScanGuideFromInput,
    openManualEntryFromScanner,
    openMediaCropModal,
    openScannerCapture,
    openSessionReviewFromCapture,
    refreshOpenScannerModals,
    removeSessionPhotoSlot,
    renderScanGuideSuggestions,
    resetScanCrop,
    runBarcodeScan,
    runImageFileScan,
    runPhotoScan,
    runPickImageScan,
    scanAnotherBox,
    selectCandidateBrand,
    selectRegChoice,
    selectScanSlot,
    showMoreCandidateBrands,
    toggleCaptureRegLookup,
    toggleScannerPrivacy,
    updateMedsScannerVisibility,
    updateScanField,
    useFullScanImage
} from '../views/scanner.js';
import {
    addProductToMeds,
    addSelectedDrugToMeds,
    closeDrugGuideDetail,
    handleDrugGuideSearchInput,
    initDrugGuideView,
    openDrugGuideDetail,
    renderDrugGuideDetail,
    renderDrugGuideResults,
    selectDrugGuideForm,
    showMoreDrugGuideProducts
} from '../views/drugGuide.js';
import { changeMonth, closeCalendarDaySheet, openCalendarDayInDaily, openCalendarDaySheet, renderCalendar, renderWeeklyAccordion } from '../views/calendar.js';
import {
    closeApptSheet,
    closeMetricSheet,
    closeMoodSheet,
    closeNoteSheet,
    deleteAppointment,
    deleteMetric,
    deleteMood,
    deleteNote,
    deleteNoteFormPhoto,
    editAppointment,
    editNote,
    focusApptCard,
    initApptView,
    initMetricsView,
    initMoodView,
    initNotesView,
    openApptSheet,
    openMetricSheet,
    openMoodSheet,
    openNoteSheet,
    renderApptList,
    renderMetricsFilterChips,
    renderMetricsList,
    renderMetricTypePicker,
    renderMoodView,
    renderNoteFormPhotos,
    renderNotesList,
    resetApptForm,
    resetNoteForm,
    saveAppointment,
    saveMetric,
    saveMoodFromSheet,
    saveStructuredNote,
    selectMetricsFilter,
    selectMetricType,
    selectMoodChoice,
    updateMetricPlaceholder
} from '../views/care.js';
import {
    applyCustomStartDate,
    applyFontScale,
    applyHighContrast,
    applyResolvedSnapshot,
    BATTERY_CONTENT,
    bumpActivity,
    changeHijriOffset,
    checkDrugGuideUpdatesNow,
    closeProfileSheet,
    copyBackupCode,
    copyReport,
    disablePinLock,
    exportJsonBackup,
    generateBackupCode,
    handleDailyMsgThemeToggle,
    handleImportJsonFile,
    installPendingDrugGuideUpdate,
    makeReport,
    maybeAutoUpdateDrugGuide,
    openProfileSheet,
    pasteFromClipboard,
    renderGuide,
    renderModulesSettings,
    renderNotifyStatus,
    renderProfileSettings,
    renderSecuritySettings,
    renderSettingsSummaries,
    renderStats,
    restoreFromCode,
    rollbackDrugGuideVersion,
    savePinSetup,
    saveProfileFromSettings,
    saveUserName,
    selectReportDays,
    selectStatsDays,
    setAppLang,
    setFontScale,
    setMotion,
    setTheme,
    setWeekStartPref,
    setupImportGuard,
    shareBackupCode,
    shareReport,
    syncReportsPeriodUI,
    toggleContrast,
    toggleConfettiDosePref,
    toggleDrugGuideAutoUpdate,
    toggleBackupMediaWarning,
    toggleModule,
    toggleRem2,
    toggleReportEdit,
    toggleSection,
    toggleSoundCheckPref,
    triggerImportJson,
    updateFeedbackToggles,
    updateHijriModal,
    updateLangButtons,
    updateReportEditUI,
    updateThemeButtons,
    updateWeekStartButtons,
    updateDrugGuideSectionVisibility
} from '../views/settings.js';
import {
    cancelCustomConfirm,
    clearAllInboxEntries,
    closeAddModal,
    closeBackupPassModal,
    closeDetailModal,
    closeEmergencyCard,
    closeInboxModal,
    closeMediaViewer,
    closeSetup,
    closeTopModal,
    cropDetailPhoto,
    cropMedFormPhoto,
    deleteDetailMedia,
    deleteMedFormPhoto,
    deleteSingleInboxEntry,
    handleMediaFilePicked,
    isPinLockVisible,
    markAllInboxEntriesRead,
    markNotificationInboxRead,
    navigateNotificationTarget,
    openAddModal,
    openBackupPassModal,
    openDetailModal,
    openEditMed,
    openEmergencyCard,
    openInboxEntry,
    openInboxModal,
    openMediaViewerFromTrigger,
    openSetup,
    recordNotificationToInbox,
    refillMedFromModal,
    renderEmergencyCardBody,
    renderInboxList,
    renderMedTypePicker,
    renderSetup,
    saveCustomMed,
    saveDoseTakenTimeFromModal,
    selectMedType,
    setupEnable,
    showCustomConfirm,
    showPinLockIfNeeded,
    skipDoseFromModal,
    submitBackupPassModal,
    syncExpiryDateEmptyState,
    syncOwnerMediaList,
    syncStateToInbox,
    triggerMediaCapture,
    unlockWithPin,
    updateAddSchedSummary,
    updateInboxBadge,
    onDurationChange,
    setAddMode
} from '../views/modals.js';

export { applyFontScale, applyHighContrast, renderDailyView, showToast };

const SUB_ROTATE_LOCAL = {
    ar: ['Medication & Care Companion', 'رفيق العناية بالأدوية'],
    fr: ['Medication & Care Companion', 'Compagnon de suivi médical'],
    en: ['Wellness App', 'Medication & Care Companion']
};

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

    document.querySelectorAll('[data-i18n-aria]').forEach(el => {
        const key = el.dataset.i18nAria;
        if (key) el.setAttribute('aria-label', t(key, {}, lang));
    });

    const weekdaysEl = document.getElementById('calendar-weekdays');
    if (weekdaysEl && Array.isArray(dict.daysShort)) {
        weekdaysEl.innerHTML = orderedWeekdays().map(dow => `<div>${esc(dict.daysShort[dow])}</div>`).join('');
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

    const calDayModal = document.getElementById('calendar-day-modal');
    if (calDayModal && !calDayModal.classList.contains('hidden') && uiState.calendarSelectedDateKey) {
        openCalendarDaySheet(uiState.calendarSelectedDateKey);
    }

    const detailModal = document.getElementById('detail-modal');
    if (detailModal && !detailModal.classList.contains('hidden') && uiState.detailContext?.medId) {
        openDetailModal(uiState.detailContext.medId, uiState.detailContext.medKey);
    }

    const setupModal = document.getElementById('setup-modal');
    if (setupModal && !setupModal.classList.contains('hidden') && Number.isInteger(uiState.setupStep)) {
        renderSetup(uiState.setupStep);
    }

    refreshOpenScannerModals(lang);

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
            ol.className = 't-caption text-[var(--text-main)] leading-relaxed space-y-2 list-decimal ps-4';
            ol.innerHTML = bData.steps.map(s => `<li>${s}</li>`).join('');
        }
    }

    const dgRegHelper = document.getElementById('dg-reg-helper');
    if (dgRegHelper) dgRegHelper.innerHTML = formatRegHelperHtml(lang);

    updateLangButtons();
    renderSettingsSummaries();
    updateAddSchedSummary();
    renderMedsSortDropdown(undefined, lang);
    renderMetricsFilterChips(lang, dict);
    if (document.getElementById('custom-type-picker')) renderMedTypePicker(undefined, lang);
    if (document.getElementById('metric-type-picker')) renderMetricTypePicker(undefined, lang, dict);
    syncReportsPeriodUI();
}

function injectStaticIcons() {
    const iconSlots = {
        'header-logo-icon': ICONS.pill,
        'inbox-btn-icon': ICONS.bell,
        'fab-add-med': ICONS.plus,
        'insight-icon': ICONS.info,
        'insight-close-icon': ICONS.close,
        'daily-more-icon': ICONS.layers,
        'daily-more-chev': ICONS.chevronDown,
        'meds-guide-icon': ICONS.book,
        'meds-scanner-icon': ICONS.camera,
        'meds-search-icon': ICONS.search,
        'meds-sort-icon': ICONS.sortArrows,
        'meds-sort-chev': ICONS.chevronDown,
        'cal-prev-icon': ICONS.chevronLeft,
        'cal-next-icon': ICONS.chevronRight,
        'appt-close-icon': ICONS.close,
        'note-close-icon': ICONS.close,
        'metric-close-icon': ICONS.close,
        'mood-close-icon': ICONS.close,
        'calendar-day-close-icon': ICONS.close,
        'dg-search-icon': ICONS.search,
        'dg-detail-close-icon': ICONS.close,
        'add-close-icon': ICONS.close,
        'add-sched-chev': ICONS.chevronDown,
        'add-stock-chev': ICONS.chevronDown,
        'add-adv-chev': ICONS.chevronDown,
        'add-photos-chev': ICONS.chevronDown,
        'detail-close-icon': ICONS.close,
        'media-viewer-close-icon': ICONS.close,
        'backup-pass-close-icon': ICONS.close,
        'inbox-close-icon': ICONS.close,
        'inbox-modal-icon': ICONS.bell,
        'emergency-close-icon': ICONS.close,
        'emergency-modal-icon': ICONS.heartPulse,
        'profile-close-icon': ICONS.close,
        'scanner-privacy-icon': ICONS.info,
        'scanner-capture-close-icon': ICONS.close,
        'scan-photo-icon': ICONS.camera,
        'scan-pick-icon': ICONS.image,
        'scan-barcode-icon': ICONS.barcode,
        'scan-manual-icon': ICONS.edit,
        'scan-reg-toggle-icon': ICONS.search,
        'scan-reg-toggle-chev': ICONS.chevronDown,
        'scan-crop-close-icon': ICONS.close,
        'scan-review-close-icon': ICONS.close,
        'confirm-icon': ICONS.alertTriangle,
        'pin-lock-icon': ICONS.lock,
        'icon-name': ICONS.user,
        'icon-profile': ICONS.heartPulse,
        'icon-security': ICONS.lock,
        'icon-notify': ICONS.bell,
        'icon-battery': ICONS.smartphone,
        'icon-theme': ICONS.moon,
        'icon-font': ICONS.type,
        'icon-lang': ICONS.globe,
        'icon-motion': ICONS.activity,
        'icon-hijri': ICONS.calendarDays,
        'icon-weekStart': ICONS.calendar,
        'icon-feedback': ICONS.volume2,
        'icon-backup': ICONS.database,
        'icon-modules': ICONS.sliders,
        'icon-drugGuide': ICONS.book,
        'icon-guide': ICONS.helpCircle,
        'icon-about': ICONS.info
    };
    Object.entries(iconSlots).forEach(([id, svg]) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = svg;
    });
    ['modules', 'drugGuide', 'profile', 'security', 'notify', 'battery', 'motion', 'hijri', 'weekStart', 'feedback', 'backup', 'guide', 'theme', 'font', 'lang', 'name', 'about'].forEach(sec => {
        const chev = document.getElementById('chev-' + sec);
        if (chev) chev.innerHTML = ICONS.chevronDown;
    });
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

export function openSettings(section) {
    if ((section === 'stats' || section === 'report') && document.getElementById('view-reports')) {
        switchView('reports', { preserveScroll: true });
        const targetId = section === 'report' ? 'reports-doctor-card' : 'reports-stats-card';
        const scrollReports = () => {
            document.getElementById(targetId)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        };
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(scrollReports);
        } else {
            scrollReports();
        }
        return;
    }
    switchView('settings', { preserveScroll: true });
    if (!section) return;
    toggleSection(section, true);
    const scrollTarget = () => {
        const header = document.querySelector(`[data-action="toggle-section"][data-section="${section}"]`)
            || document.getElementById('sec-' + section);
        header?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    };
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(scrollTarget);
    } else {
        scrollTarget();
    }
}

function updateNav(v) {
    const ids = ['daily', 'meds', 'monthly', 'appointments', 'settings'];
    const map = { weekly: 'monthly', notes: 'appointments', metrics: 'appointments', mood: 'appointments', reports: 'appointments', 'drug-guide': 'meds' };
    const active = map[v] || v;
    ids.forEach(id => {
        const el = document.getElementById('nav-' + id);
        if (!el) return;
        const isCurrent = id === active;
        el.className = 'nav-item min-h-[48px]' + (isCurrent ? ' is-active' : '');
        if (isCurrent) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
    });
    const i = Math.max(0, ids.indexOf(active));
    const indicator = document.getElementById('nav-indicator');
    if (indicator) {
        indicator.style.right = '';
        indicator.style.insetInlineStart = '';
        if (typeof indicator.style.setProperty === 'function') {
            indicator.style.setProperty('--nav-index', String(i));
        }
        if (indicator.dataset) {
            indicator.dataset.activeIndex = String(i);
        }
        const isLtr = document.documentElement?.dir === 'ltr';
        indicator.style.transform = `translate3d(${(isLtr ? 1 : -1) * i * 100}%, 0, 0)`;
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
    if (isModuleEnabled('mood')) careTabs.push(['mood', t('tabMood')]);
    careTabs.push(['reports', t('tabReports')]);
    const tabsByGroup = {
        cal: [['monthly', t('tabMonthly')], ['weekly', t('tabWeekly')]],
        care: careTabs
    };
    slot.innerHTML = '<div class="segmented" role="tablist">' +
        tabsByGroup[g].map(([id, label]) => `<button type="button" role="tab" aria-selected="${String(id === v)}" data-action="switch-view" data-view="${id}" class="segmented-btn${id === v ? ' is-active' : ''}">${esc(label)}</button>`).join('') +
        '</div>';
}

const PRIMARY_TAB_INDEX = {
    daily: 0,
    meds: 1,
    'drug-guide': 1,
    monthly: 2,
    weekly: 2,
    appointments: 3,
    notes: 3,
    metrics: 3,
    mood: 3,
    reports: 3,
    settings: 4
};

const SUB_TAB_INDEX = {
    meds: 0,
    'drug-guide': 1,
    monthly: 0,
    weekly: 1,
    appointments: 0,
    notes: 1,
    metrics: 2,
    mood: 3,
    reports: 4
};

const ALL_VIEWS = ['daily', 'weekly', 'monthly', 'notes', 'settings', 'appointments', 'meds', 'metrics', 'mood', 'reports', 'drug-guide'];

export function switchView(viewName, opts = {}) {
    if (viewName === 'drug-guide' && !isModuleEnabled('drugGuide')) viewName = 'meds';
    if (viewName === 'mood' && !isModuleEnabled('mood')) viewName = 'appointments';
    if (!document.getElementById(`view-${viewName}`)) viewName = 'daily';
    const prevView = uiState.currentView;
    uiState.currentView = viewName;
    closeMedsSortMenu();
    clearBackupBoxes();
    ALL_VIEWS.forEach(v => {
        if (v === viewName) return;
        const el = document.getElementById(`view-${v}`);
        if (el) {
            el.classList.add('hidden');
            el.classList.remove('view-enter', 'view-enter-forward', 'view-enter-backward');
        }
    });
    const shown = document.getElementById(`view-${viewName}`);
    if (!shown) return;
    const wasHidden = shown.classList.contains('hidden');
    shown.classList.remove('hidden');
    if (wasHidden || prevView !== viewName || !shown.classList.contains('view-enter')) {
        shown.classList.remove('view-enter-forward', 'view-enter-backward');
        let dirClass = '';
        if (prevView && prevView !== viewName) {
            const prevIdx = PRIMARY_TAB_INDEX[prevView];
            const nextIdx = PRIMARY_TAB_INDEX[viewName];
            if (prevIdx !== undefined && nextIdx !== undefined && prevIdx !== nextIdx) {
                dirClass = nextIdx > prevIdx ? 'view-enter-forward' : 'view-enter-backward';
            } else if (prevIdx !== undefined && prevIdx === nextIdx) {
                const prevSub = SUB_TAB_INDEX[prevView] ?? 0;
                const nextSub = SUB_TAB_INDEX[viewName] ?? 0;
                if (prevSub !== nextSub) {
                    dirClass = nextSub > prevSub ? 'view-enter-forward' : 'view-enter-backward';
                }
            }
        }
        shown.classList.add('view-enter');
        if (dirClass) shown.classList.add(dirClass);
    }
    if (viewName === 'daily') renderDailyView();
    if (viewName === 'weekly') renderWeeklyAccordion();
    if (viewName === 'monthly') {
        uiState.calendarDate = new Date(uiState.currentDate.getFullYear(), uiState.currentDate.getMonth(), 1);
        renderCalendar();
    }
    if (viewName === 'notes') initNotesView();
    if (viewName === 'meds') renderMedsList();
    if (viewName === 'metrics') initMetricsView();
    if (viewName === 'mood') initMoodView();
    if (viewName === 'reports') {
        syncReportsPeriodUI();
        renderStats();
        updateReportEditUI();
    }
    if (viewName === 'drug-guide') initDrugGuideView();
    fillTabs(viewName);
    updateNav(viewName);
    if (viewName === 'appointments') initApptView();
    if (!opts?.preserveScroll) {
        if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
            window.scrollTo(0, 0);
        }
        if (document.documentElement) {
            document.documentElement.scrollTop = 0;
        }
    }
}

export function handleAppPause() {
    uiState.backgroundAt = Date.now();
    clearBackupBoxes();
}

export function handleAppResume() {
    bumpActivity();
    const nowTodayKey = getDateKey(new Date());
    if (uiState.activeTodayKey !== nowTodayKey) {
        if (!uiState.activeTodayKey || getDateKey(uiState.currentDate) === uiState.activeTodayKey) {
            uiState.currentDate = new Date();
        }
        uiState.activeTodayKey = nowTodayKey;
        if (uiState.currentView === 'daily') renderDailyView();
    }
    syncReminders(showToast);
    updateApptAlert();
    updateMissedBadge();
    updateInventoryAlert();
    renderUpcoming();
    syncStateToInbox();
    checkDueWeb(showToast, recordNotificationToInbox);
    initDailyMessage().catch(() => {});
    maybeAutoUpdateDrugGuide().catch(() => {});
    if (uiState.backgroundAt && Date.now() - uiState.backgroundAt > 60000) {
        showPinLockIfNeeded();
    }
    uiState.backgroundAt = 0;
}

export function handleNotificationAction(actionId, extra = {}, notif = {}) {
    const dateKey = extra.dateKey;
    const medKey = extra.medKey;
    markNotificationInboxRead(notif, extra);
    closeInboxModal();
    closeDetailModal();

    if (actionId === 'snooze10') {
        const meds = readArr('customMeds');
        const resolvedId = extra.medId || (medKey ? resolveMedIdFromKey(medKey, meds) : '');
        if (resolvedId && !meds.some(m => m && m.id === resolvedId)) {
            switchView('daily');
            showToast(t('notifMedNotFound'), 'ℹ️');
            return;
        }
        scheduleSnoozeReminder(extra, 10, showToast);
        return;
    }

    if (actionId === 'taken' && isValidYMD(dateKey) && medKey) {
        const [yy, mm, dd] = dateKey.split('-').map(Number);
        const target = new Date(yy, mm - 1, dd);
        const now = new Date();
        if (isFutureDate(target, now)) {
            showToast(t('toastFutureLocked'), '⚠️');
            return;
        }
        const meds = readArr('customMeds');
        const resolvedId = extra.medId || resolveMedIdFromKey(medKey, meds);
        if (!resolvedId || !meds.some(m => m && m.id === resolvedId)) {
            uiState.currentDate = target;
            switchView('daily');
            showToast(t('notifMedNotFound'), 'ℹ️');
            return;
        }
        const dueMed = getMedsForDate(target).find(m => (m.key || m.id) === medKey) || meds.find(m => m && m.id === resolvedId);
        if (dateKey === getDateKey(now) && dueMed && isDoseTimeInFuture(dueMed, target, now)) {
            uiState.currentDate = target;
            switchView('daily');
            focusDoseCard({ medId: resolvedId, medKey });
            showToast(t('toastTimeNotReached', { time: getDoseScheduledHHMM(dueMed) || '' }), '⏰');
            return;
        }
        uiState.currentDate = target;
        if (extra.confirm) {
            const savedState = readJSON(`meds_${dateKey}`, {});
            switchView('daily');
            if (!savedState[medKey]) {
                toggleMed(medKey);
            } else {
                focusDoseCard({ medId: resolvedId, medKey });
            }
            return;
        }
        applyDoseTaken(dateKey, { id: resolvedId, key: medKey }, true);
        uiState.lastCheckedKey = medKey;
        switchView('daily');
        focusDoseCard({ medId: resolvedId, medKey });
        updateInboxBadge();
        showToast(t('confirmDoseYes'), '✅');
        return;
    }

    if (extra.type === 'appt') {
        navigateNotificationTarget({ view: 'appointments', apptId: extra.apptId || '', dateKey: dateKey || '' });
        return;
    }
    if (extra.type === 'inventory') {
        navigateNotificationTarget({ view: 'meds', medId: extra.medId || '' });
        return;
    }
    if (extra.type === 'water') {
        navigateNotificationTarget({ view: 'daily', dateKey: isValidYMD(dateKey) ? dateKey : '', kind: 'water' });
        return;
    }
    if (extra.type === 'med' || isValidYMD(dateKey) || extra.medId || medKey) {
        const meds = readArr('customMeds');
        navigateNotificationTarget({
            view: 'daily',
            dateKey: isValidYMD(dateKey) ? dateKey : '',
            medId: extra.medId || (medKey ? resolveMedIdFromKey(medKey, meds) : ''),
            medKey: medKey || ''
        });
    }
}

function startRotators() {
    if (uiState.rotatorTimer) clearInterval(uiState.rotatorTimer);
    const sub = document.getElementById('header-sub');
    let i = 0;
    const swap = (el, text) => {
        if (!el) return;
        el.style.opacity = '0';
        setTimeout(() => { el.innerText = text; el.style.opacity = '1'; }, 400);
    };
    uiState.rotatorTimer = setInterval(() => {
        if (document.hidden || document.documentElement.classList.contains('calm')) return;
        i++;
        const list = SUB_ROTATE_LOCAL[getLang()] || SUB_ROTATE_LOCAL.ar;
        swap(sub, list[i % list.length]);
    }, 5000);
}

export function maintTick(now = new Date()) {
    if (!document.hidden) {
        const nowTodayKey = getDateKey(now);
        if (uiState.activeTodayKey !== nowTodayKey) {
            if (!uiState.activeTodayKey || getDateKey(uiState.currentDate) === uiState.activeTodayKey) {
                uiState.currentDate = new Date(now);
            }
            uiState.activeTodayKey = nowTodayKey;
            initDailyMessage({ now }).catch(() => {});
        }
        if (uiState.currentView === 'daily' && document.getElementById('medications-container')) {
            renderDailyView();
        } else {
            updateApptAlert();
            updateMissedBadge();
            updateBackupReminder();
        }
        checkNotifyHealth();
        syncStateToInbox();
    }
    if (uiState.maintTimer) clearTimeout(uiState.maintTimer);
    uiState.maintTimer = setTimeout(() => maintTick(), document.documentElement.classList.contains('calm') ? 300000 : 60000);
}

export function handleHardwareBack() {
    if (isPinLockVisible()) return true;
    if (closeTopModal()) return true;
    if (uiState.currentView !== 'daily') {
        switchView('daily');
        return true;
    }
    return false;
}

registerShellHandlers({
    switchView,
    openSettings,
    updateNav,
    fillTabs,
    applyTranslations,
    initDailyMessage,
    renderDailyView,
    renderMedsList,
    renderCalendar,
    renderWeeklyAccordion,
    renderNotesList,
    renderApptList,
    initMetricsView,
    renderMetricsList,
    initMoodView,
    renderMoodView,
    updateApptAlert,
    updateMissedBadge,
    updateInventoryAlert,
    renderUpcoming,
    updateBackupReminder,
    checkNotifyHealth,
    renderWaterCard,
    renderModulesSettings,
    renderProfileSettings,
    renderSecuritySettings,
    updateReportEditUI,
    renderGuide,
    renderNotifyStatus,
    renderStats,
    updateHijriModal,
    applyResolvedSnapshot,
    openDetailModal,
    openAddModal,
    openEditMed,
    showCustomConfirm,
    closeTopModal,
    openBackupPassModal,
    syncStateToInbox,
    updateInboxBadge,
    renderInboxList,
    renderEmergencyCardBody,
    showPinLockIfNeeded,
    toggleMed,
    focusDoseCard,
    focusWaterCard,
    focusApptCard,
    updateMedsDrugGuideVisibility,
    updateMedsScannerVisibility,
    renderDrugGuideResults,
    renderDrugGuideDetail,
    syncOwnerMediaList,
    renderNoteFormPhotos,
    openMediaCropModal,
    canInteractiveCrop: hasInteractiveCropSupport,
    cancelScanCrop
});

export function bindEvents() {
    if (document._wellnessEventsBound) return;
    document._wellnessEventsBound = true;

    const MODAL_BACKDROP_CLOSE = {
        'custom-confirm-modal': cancelCustomConfirm,
        'drug-guide-detail-modal': closeDrugGuideDetail,
        'add-modal': closeAddModal,
        'detail-modal': closeDetailModal,
        'setup-modal': closeSetup,
        'backup-pass-modal': closeBackupPassModal,
        'inbox-modal': closeInboxModal,
        'emergency-modal': closeEmergencyCard,
        'scanner-capture-modal': closeScannerCapture,
        'scan-crop-modal': cancelScanCrop,
        'scan-review-modal': closeScanReviewModal,
        'appt-form-modal': closeApptSheet,
        'note-form-modal': closeNoteSheet,
        'metric-form-modal': closeMetricSheet,
        'mood-form-modal': closeMoodSheet,
        'profile-form-modal': closeProfileSheet,
        'calendar-day-modal': closeCalendarDaySheet,
        'media-viewer-modal': closeMediaViewer
    };

    document.addEventListener('click', (e) => {
        if (!e.target?.closest?.('#meds-sort-dropdown')) {
            closeMedsSortMenu();
        }
        if (e.target && e.target.id && MODAL_BACKDROP_CLOSE[e.target.id] && !e.target.classList?.contains('hidden')) {
            if (isPinLockVisible()) return;
            MODAL_BACKDROP_CLOSE[e.target.id]();
            return;
        }
        const el = e.target.closest?.('[data-action]');
        if (!el) return;
        const action = el.dataset.action;
        if (isPinLockVisible() && action !== 'unlock-pin') return;
        if (action === 'open-detail' && Date.now() < uiState.suppressCardClickUntil) return;

        switch (action) {
            case 'cancel-confirm': cancelCustomConfirm(); break;
            case 'go-missed-day': goToMissedDay(); break;
            case 'dismiss-daily-message': dismissDailyMessage(); break;
            case 'dismiss-tip': dismissDailyTip(); break;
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
            case 'set-meds-filter': setMedsFilter(el.dataset.filter || 'all'); break;
            case 'set-start-date-val': applyCustomStartDate(el.dataset.date); break;
            case 'apply-before-start-date': applyCustomStartDate(document.getElementById('before-start-picker')?.value); break;
            case 'save-start-date': applyCustomStartDate(document.getElementById('settings-start-date')?.value); break;
            case 'open-profile-sheet': openProfileSheet(); break;
            case 'close-profile-sheet': closeProfileSheet(); break;
            case 'save-profile': saveProfileFromSettings(); break;
            case 'open-emergency-card': openEmergencyCard(); break;
            case 'close-emergency-card': closeEmergencyCard(); break;
            case 'save-pin': savePinSetup(); break;
            case 'disable-pin': disablePinLock(); break;
            case 'unlock-pin': unlockWithPin(); break;
            case 'change-month': changeMonth(parseInt(el.dataset.delta, 10)); break;
            case 'select-calendar-day': openCalendarDaySheet(el.dataset.dateKey); break;
            case 'close-calendar-day': closeCalendarDaySheet(); break;
            case 'open-calendar-day': openCalendarDayInDaily(el.dataset.dateKey); break;
            case 'open-note-sheet': openNoteSheet(); break;
            case 'close-note-sheet': closeNoteSheet(); break;
            case 'save-note': saveStructuredNote(); break;
            case 'reset-note': resetNoteForm(); break;
            case 'edit-note': editNote(el.dataset.id); break;
            case 'delete-note': deleteNote(el.dataset.id); break;
            case 'open-appt-sheet': openApptSheet(); break;
            case 'close-appt-sheet': closeApptSheet(); break;
            case 'save-appt': saveAppointment(); break;
            case 'reset-appt': resetApptForm(); break;
            case 'edit-appt': editAppointment(el.dataset.id); break;
            case 'delete-appt': deleteAppointment(el.dataset.id); break;
            case 'open-metric-sheet': openMetricSheet(); break;
            case 'close-metric-sheet': closeMetricSheet(); break;
            case 'open-mood-sheet': openMoodSheet(); break;
            case 'close-mood-sheet': closeMoodSheet(); break;
            case 'select-mood-choice': selectMoodChoice(el.dataset.mood); break;
            case 'save-mood': saveMoodFromSheet(); break;
            case 'delete-mood': deleteMood(el.dataset.id); break;
            case 'quick-log-mood': quickLogDailyMood(el.dataset.mood); break;
            case 'dismiss-mood-prompt': dismissMoodDailyPrompt(); break;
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
            case 'set-week-start': setWeekStartPref(el.dataset.weekStart); break;
            case 'set-add-mode': setAddMode(el.dataset.mode); break;
            case 'save-med': saveCustomMed(); break;
            case 'add-water': adjustWater(parseInt(el.dataset.delta, 10)); break;
            case 'toggle-water-cfg': toggleWaterConfig(); break;
            case 'save-water-cfg': saveWaterSettings(); break;
            case 'save-metric': saveMetric(); break;
            case 'delete-metric': deleteMetric(el.dataset.id); break;
            case 'open-drug-guide': switchView('drug-guide'); break;
            case 'dg-open-drug': openDrugGuideDetail(el.dataset.drugId); break;
            case 'dg-close-detail': closeDrugGuideDetail(); break;
            case 'dg-select-form': selectDrugGuideForm(el.dataset.formIndex, el.dataset.strength || ''); break;
            case 'dg-add-to-meds': addSelectedDrugToMeds(); break;
            case 'dg-add-product-to-meds': addProductToMeds(parseInt(el.dataset.productIndex, 10)); break;
            case 'dg-show-more': showMoreDrugGuideProducts(); break;
            case 'dg-check-update': checkDrugGuideUpdatesNow(); break;
            case 'dg-install-update': installPendingDrugGuideUpdate(); break;
            case 'dg-rollback': rollbackDrugGuideVersion(); break;
            case 'open-scanner': openScannerCapture(); break;
            case 'close-scanner-capture': closeScannerCapture(); break;
            case 'toggle-scanner-privacy': toggleScannerPrivacy(); break;
            case 'toggle-capture-reg': toggleCaptureRegLookup(); break;
            case 'scan-photo': runPhotoScan(); break;
            case 'scan-barcode': runBarcodeScan(); break;
            case 'scan-pick-image': runPickImageScan(); break;
            case 'scan-reg-lookup-capture': lookupByRegistrationFromCapture(); break;
            case 'scan-reg-lookup-review': lookupByRegistrationInReview(); break;
            case 'scan-pick-reg-choice': selectRegChoice(el.dataset.choiceIndex); break;
            case 'scan-pick-brand-candidate': selectCandidateBrand(el.dataset.productIndex); break;
            case 'scan-show-more-brands': showMoreCandidateBrands(); break;
            case 'scan-crop-box': cropBoxFromReview(); break;
            case 'scan-crop-confirm': confirmScanCrop(); break;
            case 'scan-crop-full': useFullScanImage(); break;
            case 'scan-crop-reset': resetScanCrop(); break;
            case 'scan-crop-cancel': cancelScanCrop(); break;
            case 'scan-select-slot': selectScanSlot(parseInt(el.dataset.slotIndex, 10)); break;
            case 'scan-remove-slot': removeSessionPhotoSlot(parseInt(el.dataset.slotIndex, 10)); break;
            case 'scan-open-session-review': openSessionReviewFromCapture(); break;
            case 'scan-focus-name': focusNameLookupFromReview(); break;
            case 'scan-guide-lookup': lookupScanGuideFromInput(); break;
            case 'scan-pick-guide-item': applyScanGuideSuggestion(el.dataset.drugId, el.dataset.productIndex); break;
            case 'scan-manual-entry': openManualEntryFromScanner(); break;
            case 'scan-confirm': confirmScannedMed({ explicitConfirm: true }); break;
            case 'scan-again': scanAnotherBox({ keepSession: el.dataset.keepSession === 'true' }); break;
            case 'close-scan-review': closeScanReviewModal(); break;
            case 'add-med-photo': triggerMediaCapture({ target: 'med-form', source: el.dataset.source || 'PHOTOS' }); break;
            case 'add-detail-photo': triggerMediaCapture({ target: 'detail', source: el.dataset.source || 'PHOTOS' }); break;
            case 'add-note-photo': triggerMediaCapture({ target: 'note-form', source: el.dataset.source || 'PHOTOS' }); break;
            case 'crop-med-form-photo': cropMedFormPhoto(el.dataset.index); break;
            case 'crop-detail-photo': cropDetailPhoto(el.dataset.mediaId, el.dataset.medId); break;
            case 'delete-med-form-photo': deleteMedFormPhoto(el.dataset.index); break;
            case 'delete-detail-photo': deleteDetailMedia(el.dataset.mediaId, el.dataset.medId); break;
            case 'delete-note-form-photo': deleteNoteFormPhoto(el.dataset.index); break;
            case 'open-media-viewer': openMediaViewerFromTrigger(el); break;
            case 'close-media-viewer': closeMediaViewer(); break;
            case 'pick-med-type': selectMedType(el.dataset.value); break;
            case 'pick-metric-type': selectMetricType(el.dataset.value); break;
            case 'pick-metrics-filter': selectMetricsFilter(el.dataset.value); break;
            case 'pick-stats-days': selectStatsDays(el.dataset.value); break;
            case 'pick-report-days': selectReportDays(el.dataset.value); break;
            case 'toggle-meds-sort-menu': toggleMedsSortMenu(); break;
            case 'pick-meds-sort': selectMedsSortOption(el.dataset.value); break;
            default: break;
        }
    });

    document.addEventListener('change', (e) => {
        if (isPinLockVisible()) return;
        const el = e.target;
        const action = el.dataset && el.dataset.action;
        if (!action) return;
        if (action === 'toggle-med') toggleMed(el.dataset.medKey);
        else if (action === 'toggle-rem2') toggleRem2();
        else if (action === 'toggle-contrast') toggleContrast();
        else if (action === 'toggle-sound-check') toggleSoundCheckPref(el.checked);
        else if (action === 'toggle-confetti-dose') toggleConfettiDosePref(el.checked);
        else if (action === 'toggle-module') toggleModule(el.dataset.moduleKey, el.checked);
        else if (action === 'toggle-daily-msg-theme') handleDailyMsgThemeToggle(el.dataset.theme, el.checked);
        else if (action === 'dg-toggle-auto-update') toggleDrugGuideAutoUpdate(el.checked);
        else if (action === 'metric-type-change') updateMetricPlaceholder();
        else if (action === 'metrics-filter') selectMetricsFilter(el.value || 'all');
        else if (action === 'stats-days') renderStats();
        else if (action === 'set-meds-sort') setMedsSort(el.value);
        else if (action === 'duration-change') onDurationChange();
        else if (action === 'save-user-name') saveUserName();
        else if (action === 'import-json-file') handleImportJsonFile(el);
        else if (action === 'scan-image-file') runImageFileScan(el);
        else if (action === 'media-file-picked') handleMediaFilePicked(el);
        else if (action === 'toggle-backup-media') toggleBackupMediaWarning();
    });

    const scanReviewModal = document.getElementById('scan-review-modal');
    if (scanReviewModal) {
        const onScanFieldEdit = (e) => {
            const fieldEl = e.target && e.target.closest && e.target.closest('[data-scan-field]');
            if (!fieldEl) return;
            updateScanField(fieldEl.dataset.scanField, fieldEl.value);
            if (fieldEl.dataset.scanField === 'name') {
                renderScanGuideSuggestions(fieldEl.value);
            }
        };
        scanReviewModal.addEventListener('input', onScanFieldEdit);
        scanReviewModal.addEventListener('change', onScanFieldEdit);
    }

    const medsSearchInput = document.getElementById('meds-search-input');
    if (medsSearchInput) {
        medsSearchInput.addEventListener('input', (e) => {
            uiState.medsSearchQuery = e.target.value || '';
            renderMedsList();
        });
    }

    const dgSearchInput = document.getElementById('dg-search-input');
    if (dgSearchInput) {
        dgSearchInput.addEventListener('input', (e) => {
            handleDrugGuideSearchInput(e.target.value || '');
        });
    }

    const customExpiryInput = document.getElementById('custom-expiry');
    if (customExpiryInput) {
        customExpiryInput.addEventListener('input', syncExpiryDateEmptyState);
        customExpiryInput.addEventListener('change', syncExpiryDateEmptyState);
    }

    const dailyMoreSection = document.getElementById('daily-more-section');
    if (dailyMoreSection) {
        dailyMoreSection.addEventListener('toggle', () => {
            safeSet('wellness_daily_more_open', dailyMoreSection.open ? '1' : '0', { silent: true });
        });
    }

    document.addEventListener('keydown', (e) => {
        if (isPinLockVisible()) {
            if (e.key === 'Enter' && e.target && e.target.id === 'pin-unlock-input') {
                e.preventDefault();
                unlockWithPin();
            }
            return;
        }
        if (e.key === 'Escape') {
            if (closeMedsSortMenu()) {
                e.preventDefault();
                return;
            }
            if (closeTopModal()) e.preventDefault();
            return;
        }
        if (e.key === 'Enter' && e.target && e.target.id === 'backup-decrypt-input') {
            e.preventDefault();
            submitBackupPassModal();
            return;
        }
        if (e.key === 'Enter' && e.target && e.target.id === 'scan-capture-reg-input') {
            e.preventDefault();
            lookupByRegistrationFromCapture();
            return;
        }
        if (e.key === 'Enter' && e.target && e.target.id === 'scan-review-reg-input') {
            e.preventDefault();
            lookupByRegistrationInReview();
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
    if (uiState.dueWebTimer) clearInterval(uiState.dueWebTimer);
    uiState.dueWebTimer = setInterval(() => checkDueWeb(showToast, recordNotificationToInbox), 20000);
    startRotators();
    updateNav('daily');
    checkNotifyHealth();
    if (!safeGet('wellness_setup_done')) openSetup();
    if (canShare()) document.getElementById('share-btn')?.classList.remove('hidden');
    setupImportGuard();
    updateThemeButtons();
    updateWeekStartButtons();
    updateFeedbackToggles();
    updateDrugGuideSectionVisibility();
    renderProfileSettings();
    renderSettingsSummaries();
    updateMedsDrugGuideVisibility();
    updateMedsScannerVisibility();
    renderDailyView();
    initDailyMessage().catch(() => {});
    hydrateMediaCache().then(() => {
        renderDailyView();
        if (uiState.currentView === 'meds') renderMedsList();
        if (uiState.currentView === 'notes') renderNotesList();
    }).catch(() => {});
    syncStateToInbox();
    showPinLockIfNeeded();
    bumpActivity();
    maybeAutoUpdateDrugGuide().catch(() => {});
    if (uiState.maintTimer) clearTimeout(uiState.maintTimer);
    uiState.maintTimer = setTimeout(maintTick, 60000);
}
