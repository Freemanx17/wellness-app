import { t } from '../lib/i18n.js';
import { daysWord, esc, getDateKey, getHighContrast, safeGet } from '../lib/storage.js';

const initNow = new Date();

export const uiState = {
    currentDate: initNow,
    activeTodayKey: getDateKey(initNow),
    calendarDate: new Date(initNow.getFullYear(), initNow.getMonth(), 1),
    isDark: safeGet('darkMode') === 'true',
    isHighContrast: getHighContrast(),
    currentView: 'daily',
    editingNoteId: null,
    editingApptId: null,
    missedTargetDate: null,
    toastTimer: null,
    celebrateNext: false,
    lastCheckedKey: null,
    importPrev: '',
    idleTimer: null,
    lastActivityAt: 0,
    isIdle: false,
    suppressCardClickUntil: 0,
    addMode: 'daily',
    addSlots: [1],
    addTimes: {},
    editingMedId: null,
    addDays: [],
    waterConfigOpen: false,
    detailContext: null,
    reportEditable: false,
    backgroundAt: 0,
    medsSearchQuery: '',
    medsFilter: 'all',
    metricsFilter: 'all',
    pinCountdownTimer: null,
    pinVerifying: false,
    pendingEncryptedBackupText: '',
    highlightTimer: null,
    highlightedEl: null,
    tipDismissed: false,
    calendarSelectedDateKey: null,
    selectedMood: 'happy',
    pendingMedPhotos: [],
    pendingNotePhotos: [],
    medPhotosDirty: false,
    notePhotosDirty: false,
    mediaPickContext: null
};

if (typeof document !== 'undefined') {
    if (uiState.isDark) document.documentElement.classList.add('dark');
    if (uiState.isHighContrast) document.documentElement.classList.add('high-contrast');
}

export const uiShell = {};

export function registerShellHandlers(handlers) {
    Object.assign(uiShell, handlers);
}

export function showToast(message, icon = '✨') {
    const toast = document.getElementById('toast-notification');
    if (!toast) return;
    document.getElementById('toast-message').innerText = message;
    document.getElementById('toast-icon').innerText = icon;
    toast.classList.remove('hidden');
    if (uiState.toastTimer) clearTimeout(uiState.toastTimer);
    uiState.toastTimer = setTimeout(() => { toast.classList.add('hidden'); }, 3000);
}

export function applyHighlightEffect(el, durationMs = 3000) {
    if (!el) return;
    if (uiState.highlightTimer) {
        clearTimeout(uiState.highlightTimer);
        uiState.highlightTimer = null;
    }
    if (uiState.highlightedEl && uiState.highlightedEl !== el) {
        uiState.highlightedEl.classList?.remove('notif-highlight');
    }
    el.classList?.remove('notif-highlight');
    void el.offsetWidth;
    el.classList?.add('notif-highlight');
    uiState.highlightedEl = el;
    uiState.highlightTimer = setTimeout(() => {
        el.classList?.remove('notif-highlight');
        if (uiState.highlightedEl === el) uiState.highlightedEl = null;
        uiState.highlightTimer = null;
    }, durationMs);
}

export function slotLabel(sl, lang) {
    if (sl === 1) return t('slotMorning', {}, lang);
    if (sl === 2) return t('slotNoon', {}, lang);
    return t('slotNight', {}, lang);
}

export function formatInvChips(inv, lang) {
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

export function isMedCourseEnded(med, now = new Date()) {
    if (!med.durationDays || !med.startDate) return false;
    const [y, m, d] = med.startDate.split('-').map(Number);
    const a = Date.UTC(y, m - 1, d);
    const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((b - a) / 86400000) >= med.durationDays;
}

export function clearBackupBoxes() {
    const ex = document.getElementById('export-code-box');
    const im = document.getElementById('import-code-box');
    const pwd = document.getElementById('backup-json-password');
    const pinNew = document.getElementById('pin-new-input');
    const pinConf = document.getElementById('pin-confirm-input');
    const info = document.getElementById('backup-info');
    const includeMedia = document.getElementById('backup-include-media');
    const mediaWarn = document.getElementById('backup-media-warning');
    if (ex) ex.value = '';
    if (im) im.value = '';
    if (pwd) pwd.value = '';
    if (pinNew) pinNew.value = '';
    if (pinConf) pinConf.value = '';
    if (info) info.innerText = '';
    if (includeMedia) includeMedia.checked = false;
    if (mediaWarn) mediaWarn.classList.add('hidden');
    uiState.importPrev = '';
}
