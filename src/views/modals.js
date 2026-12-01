import { DEFAULT_TIMES, MED_TYPES } from '../lib/constants.js';
import { decryptBackupJSON } from '../lib/backup.js';
import {
    applyDoseSkipped,
    currentHHMM,
    getDoseMeta,
    getInventoryStatus,
    MEAL_MODES,
    refillMedStock,
    SKIP_REASONS,
    updateDoseTakenTime
} from '../lib/dose.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS, medFormIconSvg } from '../lib/icons.js';
import {
    getPinLockoutState,
    recordPinFailure,
    resetPinLockout,
    verifyAndMigratePin
} from '../lib/idb.js';
import {
    addInboxItem,
    clearInbox,
    deleteInboxItem,
    getInbox,
    getUnreadInboxCount,
    markAllInboxRead,
    markInboxRead
} from '../lib/inbox.js';
import {
    captureMediaViaCapacitor,
    defaultMediaRepo,
    getCachedMediaForOwner,
    MAX_MEDIA_PER_ITEM,
    removeCachedMedia,
    removeCachedOwnerMedia,
    resizeImageToMediaPayloads,
    upsertCachedMedia
} from '../lib/media.js';
import { enableNotifications, fetchDeliveredNotifications, isDoseResolved } from '../lib/notifications.js';
import { getMedProfile, hasMedProfileData } from '../lib/profile.js';
import { apptDateTime, getAppointments, getMedsForDate, orderedWeekdays } from '../lib/schedule.js';
import {
    daysWord,
    esc,
    fmtKey,
    getDateKey,
    getStartDate,
    getStore,
    getUserName,
    guessType,
    isFutureDate,
    isValidHHMM,
    isValidYMD,
    medIcon,
    readArr,
    readJSON,
    resolveMedIdFromKey,
    safeGet,
    safeSet,
    setStartDate
} from '../lib/storage.js';
import { closeModal, openModal } from '../lib/scrollLock.js';
import { formatInvChips, isMedCourseEnded, showToast, slotLabel, uiShell, uiState } from './shared.js';

export function syncExpiryDateEmptyState() {
    const inp = typeof document !== 'undefined' ? document.getElementById('custom-expiry') : null;
    const wrap = typeof document !== 'undefined' ? document.getElementById('custom-expiry-wrap') : null;
    if (wrap && wrap.dataset) {
        wrap.dataset.empty = inp && String(inp.value || '').trim() ? 'false' : 'true';
    }
}

export function showCustomConfirm(title, text, onYesCallback, yesLabel = t('confirmYesDelete'), danger = true) {
    document.getElementById('confirm-title').innerText = title;
    document.getElementById('confirm-text').innerText = text;
    const yesBtn = document.getElementById('confirm-yes-btn');
    yesBtn.innerText = yesLabel;
    yesBtn.className = danger ? 'flex-1 btn-danger btn-danger-solid' : 'flex-1 btn-primary';
    openModal('custom-confirm-modal');
    yesBtn.onclick = function () {
        closeCustomConfirm();
        onYesCallback();
    };
}

export function closeCustomConfirm() {
    closeModal('custom-confirm-modal');
}

export function cancelCustomConfirm() {
    closeCustomConfirm();
    uiShell.renderDailyView();
}

export function openDetailModal(medId, medKey = null) {
    const med = readArr('customMeds').find(m => m.id === medId);
    if (!med) return;
    const lang = getLang();
    const dict = getDict(lang);
    const dateKey = getDateKey(uiState.currentDate);
    uiState.detailContext = { medId, medKey, dateKey };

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
            ? `<span class="t-caption font-semibold bg-[var(--bg-subtle)] text-[var(--text-muted)] border border-[var(--border-subtle)] px-2.5 py-0.5 rounded-lg">${esc(fmtKey(med.expiryDate))}</span>`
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
    const isFuture = isFutureDate(uiState.currentDate);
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

    renderDetailPhotos(med.id, lang);

    const editBtn = document.getElementById('modal-edit-btn');
    editBtn.classList.remove('hidden');
    editBtn.onclick = () => openEditMed(med.id);

    openModal('detail-modal');
    defaultMediaRepo.listByOwner('med', med.id).then(items => {
        if (items.length || getCachedMediaForOwner('med', med.id).length) {
            for (const it of items) upsertCachedMedia(it);
            if (uiState.detailContext?.medId === med.id) renderDetailPhotos(med.id);
        }
    }).catch(() => {});
}

export function refillMedFromModal() {
    const ctx = uiState.detailContext;
    if (!ctx || !ctx.medId) return;
    const inp = document.getElementById('detail-refill-qty');
    const nextStock = refillMedStock(ctx.medId, inp ? inp.value : '');
    if (nextStock === null) {
        if (inp) inp.focus();
        return;
    }
    if (inp) inp.value = '';
    openDetailModal(ctx.medId, ctx.medKey);
    uiShell.updateInventoryAlert();
    uiShell.renderDailyView();
    if (uiState.currentView === 'meds') uiShell.renderMedsList();
    showToast(t('toastRefilled', { n: nextStock }), '📦');
}

export function closeDetailModal() {
    uiState.detailContext = null;
    closeModal('detail-modal');
}

export function saveDoseTakenTimeFromModal() {
    const ctx = uiState.detailContext;
    if (!ctx || !ctx.medKey) return;
    const val = document.getElementById('detail-taken-at').value;
    if (!updateDoseTakenTime(ctx.dateKey, ctx.medKey, val)) return;
    showToast(t('toastTakenTimeSaved'), '⏰');
    uiShell.renderDailyView();
}

export function skipDoseFromModal() {
    const ctx = uiState.detailContext;
    if (!ctx || !ctx.medKey) return;
    const todayKeyNow = getDateKey(new Date());
    if (ctx.dateKey > todayKeyNow) {
        showToast(t('toastFutureLocked'), '⚠️');
        return;
    }
    const state = readJSON(`meds_${ctx.dateKey}`, {});
    if (state[ctx.medKey] && ctx.dateKey < todayKeyNow) {
        showToast(t('toastPastLocked'), '🔒');
        return;
    }
    const reason = document.getElementById('detail-skip-reason').value || 'other';
    const medObj = { id: ctx.medId, key: ctx.medKey };
    applyDoseSkipped(ctx.dateKey, medObj, reason);
    closeDetailModal();
    showToast(t('toastDoseSkipped'), '⏭️');
    uiShell.renderDailyView();
    updateInboxBadge();
}

export function openAddModal() {
    initAddForm();
    uiState.editingMedId = null;
    const alertBox = document.getElementById('add-guide-prescription-alert');
    if (alertBox) alertBox.classList.add('hidden');
    document.getElementById('add-modal-title').innerText = t('addMedModalTitle');
    document.getElementById('btn-save-med').innerText = t('saveAndAdd');
    openModal('add-modal');
}

export function openAddFromDrugGuide({ name = '', type = 'pill', strength = '' } = {}) {
    initAddForm();
    uiState.editingMedId = null;
    const g = x => document.getElementById(x);
    if (g('custom-name')) g('custom-name').value = String(name || '');
    if (g('custom-dose')) g('custom-dose').value = '';
    if (g('custom-strength')) g('custom-strength').value = String(strength || '');
    const chosenType = MED_TYPES[type] ? type : 'pill';
    if (g('custom-type')) g('custom-type').value = chosenType;
    renderMedTypePicker(chosenType);

    // Leave dose, frequency (repeat), and schedule times empty so user enters from prescription
    uiState.addSlots = [];
    uiState.addTimes = {};
    uiState.addDays = [];
    renderAddSlots();
    setAddMode(null);
    const schedSec = g('add-schedule-section');
    if (schedSec) schedSec.open = true;

    const alertBox = g('add-guide-prescription-alert');
    if (alertBox) {
        alertBox.innerText = t('drugGuideEnterDoseAlert');
        alertBox.classList.remove('hidden');
    }
    if (g('add-modal-title')) g('add-modal-title').innerText = t('addMedModalTitle');
    if (g('btn-save-med')) g('btn-save-med').innerText = t('saveAndAdd');
    openModal('add-modal');
}

export function openAddFromScan({ name = '', type = 'pill', strength = '', expiryDate = '', stock = '', saveBoxPhoto = false, boxPhotos = [] } = {}) {
    initAddForm();
    uiState.editingMedId = null;
    const g = x => document.getElementById(x);
    if (g('custom-name')) g('custom-name').value = String(name || '');
    if (g('custom-dose')) g('custom-dose').value = '';
    if (g('custom-strength')) g('custom-strength').value = String(strength || '');
    const chosenType = MED_TYPES[type] ? type : 'pill';
    if (g('custom-type')) g('custom-type').value = chosenType;
    renderMedTypePicker(chosenType);
    if (g('custom-expiry')) g('custom-expiry').value = isValidYMD(expiryDate) ? expiryDate : '';
    syncExpiryDateEmptyState();
    if (g('custom-stock')) g('custom-stock').value = stock !== '' && stock !== null && stock !== undefined ? String(stock) : '';

    // Never infer or prefill dose, repeat schedule, or intake times from the box
    uiState.addSlots = [];
    uiState.addTimes = {};
    uiState.addDays = [];
    renderAddSlots();
    setAddMode(null);
    const schedSec = g('add-schedule-section');
    if (schedSec) schedSec.open = true;
    const stockSec = g('add-stock-section');
    if (stockSec && String(stock || '').trim() !== '') stockSec.open = true;
    const advSec = g('add-advanced-section');
    if (advSec && isValidYMD(expiryDate)) advSec.open = true;

    if (saveBoxPhoto === true && Array.isArray(boxPhotos) && boxPhotos.length > 0) {
        uiState.pendingMedPhotos = boxPhotos
            .slice(0, MAX_MEDIA_PER_ITEM)
            .filter(p => p && p.fullDataUrl)
            .map(p => ({ ...p, isPending: true }));
        renderMedFormPhotos();
        const photosSec = g('add-photos-section');
        if (photosSec && uiState.pendingMedPhotos.length > 0) photosSec.open = true;
    }

    const alertBox = g('add-guide-prescription-alert');
    if (alertBox) {
        alertBox.innerText = t('scanPrescriptionBanner');
        alertBox.classList.remove('hidden');
    }
    if (g('add-modal-title')) g('add-modal-title').innerText = t('addMedModalTitle');
    if (g('btn-save-med')) g('btn-save-med').innerText = t('saveAndAdd');
    openModal('add-modal');
}

export function closeAddModal() {
    closeModal('add-modal');
}

export function openEditMed(id) {
    const m = readArr('customMeds').find(x => x.id === id);
    if (!m) return;
    closeDetailModal();
    initAddForm();
    const alertBox = document.getElementById('add-guide-prescription-alert');
    if (alertBox) alertBox.classList.add('hidden');
    uiState.editingMedId = id;
    const g = x => document.getElementById(x);
    g('custom-name').value = m.name;
    g('custom-dose').value = m.dose === '-' ? '' : m.dose;
    if (g('custom-strength')) g('custom-strength').value = m.strength || '';
    const editType = MED_TYPES[m.type] ? m.type : guessType(m);
    g('custom-type').value = editType;
    renderMedTypePicker(editType);
    uiState.addSlots = [...(m.slots && m.slots.length ? m.slots : [m.order || 2])];
    uiState.addTimes = { ...(m.times || {}) };
    renderAddSlots();
    const schedType = m.schedule ? m.schedule.type : 'weekdays';
    if (schedType === 'daily') setAddMode('daily');
    else if (schedType === 'weekdays') { uiState.addDays = [...(m.days || [])]; setAddMode('days'); }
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
    syncExpiryDateEmptyState();
    g('custom-confirm').checked = !!m.confirm;
    const schedSec = g('add-schedule-section');
    if (schedSec) schedSec.open = schedType !== 'daily' || Boolean(m.durationDays) || (Boolean(m.startDate) && m.startDate !== getDateKey(new Date()));
    const stockSec = g('add-stock-section');
    if (stockSec) stockSec.open = typeof m.stock === 'number' && Number.isFinite(m.stock);
    const advSec = g('add-advanced-section');
    if (advSec) advSec.open = (Boolean(m.meal) && m.meal !== 'any') || Boolean(m.expiryDate) || Boolean(m.confirm);
    const existingPhotos = getCachedMediaForOwner('med', id);
    uiState.pendingMedPhotos = existingPhotos.map(p => ({ ...p, isPending: false }));
    uiState.medPhotosDirty = false;
    renderMedFormPhotos();
    const photosSec = g('add-photos-section');
    if (photosSec) photosSec.open = existingPhotos.length > 0;
    defaultMediaRepo.listByOwner('med', id).then(items => {
        if (uiState.editingMedId !== id) return;
        for (const it of items) upsertCachedMedia(it);
        if (items.length && !uiState.medPhotosDirty) {
            uiState.pendingMedPhotos = items.map(p => ({ ...p, isPending: false }));
            renderMedFormPhotos();
            if (photosSec) photosSec.open = true;
        }
    }).catch(() => {});
    g('add-modal-title').innerText = t('editMedModalTitle');
    g('btn-save-med').innerText = t('saveChanges');
    openModal('add-modal');
}

export function renderMedTypePicker(selectedType, lang = getLang()) {
    const picker = typeof document !== 'undefined' ? document.getElementById('custom-type-picker') : null;
    const sel = typeof document !== 'undefined' ? document.getElementById('custom-type') : null;
    const active = MED_TYPES[selectedType] ? selectedType : (MED_TYPES[sel?.value] ? sel.value : 'pill');
    if (sel && sel.value !== active) sel.value = active;
    if (!picker) return;
    const dict = getDict(lang);
    picker.innerHTML = Object.entries(MED_TYPES).map(([k, v]) => {
        const isSelected = k === active;
        const label = (dict.medTypes && dict.medTypes[k]) || v[1];
        return `<button type="button" role="radio" aria-checked="${isSelected ? 'true' : 'false'}" data-action="pick-med-type" data-value="${esc(k)}" class="med-type-tile${isSelected ? ' is-active' : ''}">
            <span class="med-type-tile-icon med-type-${esc(k)}" aria-hidden="true">${medFormIconSvg(k, 'w-4 h-4')}</span>
            <span class="med-type-tile-label">${esc(label)}</span>
        </button>`;
    }).join('');
}

export function selectMedType(type) {
    const clean = MED_TYPES[type] ? type : 'pill';
    const sel = document.getElementById('custom-type');
    if (sel) sel.value = clean;
    renderMedTypePicker(clean);
}

function initAddForm() {
    const lang = getLang();
    const dict = getDict(lang);
    const typeSel = document.getElementById('custom-type');
    typeSel.innerHTML = Object.entries(MED_TYPES).map(([k, v]) => `<option value="${k}">${v[0]} ${esc((dict.medTypes && dict.medTypes[k]) || v[1])}</option>`).join('');
    typeSel.value = 'pill';
    renderMedTypePicker('pill', lang);
    const mealSel = document.getElementById('custom-meal');
    if (mealSel) {
        mealSel.innerHTML = MEAL_MODES.map(k => `<option value="${k}">${esc((dict.mealModes && dict.mealModes[k]) || k)}</option>`).join('');
        mealSel.value = 'any';
    }
    document.getElementById('custom-name').value = '';
    document.getElementById('custom-dose').value = '';
    const strEl = document.getElementById('custom-strength');
    if (strEl) strEl.value = '';
    const alertBox = document.getElementById('add-guide-prescription-alert');
    if (alertBox) alertBox.classList.add('hidden');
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
    syncExpiryDateEmptyState();
    document.getElementById('custom-confirm').checked = false;
    ['add-schedule-section', 'add-stock-section', 'add-advanced-section', 'add-photos-section'].forEach(secId => {
        const sec = document.getElementById(secId);
        if (sec) {
            sec.open = false;
            sec.removeAttribute?.('open');
        }
    });
    const bodyEl = document.getElementById('add-modal-body');
    if (bodyEl) bodyEl.scrollTop = 0;
    uiState.addDays = [];
    uiState.addSlots = [1];
    uiState.addTimes = {};
    uiState.pendingMedPhotos = [];
    uiState.medPhotosDirty = false;
    renderAddSlots();
    renderMedFormPhotos();
    setAddMode('daily');
}

export function updateAddSchedSummary() {
    const el = typeof document !== 'undefined' ? document.getElementById('add-sched-summary') : null;
    if (!el) return;
    const lang = getLang();
    const keyMap = { daily: 'modeDaily', days: 'modeDays', monthly: 'modeMonthly', interval: 'modeInterval' };
    const k = keyMap[uiState.addMode];
    el.innerText = k ? t(k, {}, lang) : '—';
}

export function setAddMode(mode) {
    uiState.addMode = mode || null;
    ['daily', 'days', 'monthly', 'interval'].forEach(m => {
        const btn = document.getElementById('add-mode-' + m);
        if (!btn) return;
        btn.className = 'w-full ' + (m === mode ? 'btn-primary' : 'btn-secondary');
        btn.setAttribute('aria-pressed', String(m === mode));
    });
    document.getElementById('add-days-box').classList.toggle('hidden', mode !== 'days');
    document.getElementById('add-month-box').classList.toggle('hidden', mode !== 'monthly');
    document.getElementById('add-every-box').classList.toggle('hidden', mode !== 'interval');
    updateAddSchedSummary();
    renderAddDays();
}

function renderAddDays() {
    const box = document.getElementById('add-days-box');
    const dict = getDict();
    box.innerHTML = '';
    orderedWeekdays().forEach(dow => {
        const active = uiState.addDays.includes(dow);
        const b = document.createElement('button');
        b.type = 'button';
        b.innerText = dict.daysShort[dow];
        b.className = (active ? 'btn-primary' : 'btn-secondary') + ' !px-3 !py-2';
        b.setAttribute('aria-pressed', String(active));
        b.addEventListener('click', () => {
            uiState.addDays = uiState.addDays.includes(dow) ? uiState.addDays.filter(x => x !== dow) : [...uiState.addDays, dow];
            renderAddDays();
        });
        box.appendChild(b);
    });
}

function renderAddSlots() {
    const box = document.getElementById('add-slots-box');
    box.innerHTML = '';
    [1, 2, 3].forEach(sl => {
        const active = uiState.addSlots.includes(sl);
        const b = document.createElement('button');
        b.type = 'button';
        b.innerText = ({ 1: '🌅 ', 2: '☀️ ', 3: '🌙 ' })[sl] + slotLabel(sl);
        b.className = (active ? 'btn-primary' : 'btn-secondary') + ' w-full !px-1.5 !py-2 t-caption text-center leading-tight';
        b.setAttribute('aria-pressed', String(active));
        b.addEventListener('click', () => {
            uiState.addSlots = uiState.addSlots.includes(sl) ? uiState.addSlots.filter(x => x !== sl) : [...uiState.addSlots, sl];
            renderAddSlots();
        });
        box.appendChild(b);
    });

    const tb = document.getElementById('add-times-box');
    tb.innerHTML = '';
    [...uiState.addSlots].sort((a, b) => a - b).forEach(sl => {
        const row = document.createElement('div');
        row.className = 'flex items-center justify-between gap-3 t-caption text-[var(--text-muted)]';
        const lab = document.createElement('span');
        lab.innerText = t('slotTimePrefix') + slotLabel(sl);
        const inp = document.createElement('input');
        inp.type = 'time';
        inp.value = uiState.addTimes[sl] || DEFAULT_TIMES[sl];
        inp.className = 'date-time-field !w-auto min-w-[120px] !py-2 !rounded-xl';
        inp.addEventListener('input', () => { uiState.addTimes[sl] = inp.value; });
        row.appendChild(lab);
        row.appendChild(inp);
        tb.appendChild(row);
    });
}

export function onDurationChange() {
    const isCustom = document.getElementById('custom-duration').value === 'custom';
    document.getElementById('custom-duration-days').classList.toggle('hidden', !isCustom);
}

export function saveCustomMed() {
    const lang = getLang();
    const dict = getDict(lang);
    const name = document.getElementById('custom-name').value.trim();
    const dose = document.getElementById('custom-dose').value.trim();
    const strength = (document.getElementById('custom-strength')?.value || '').trim();
    if (!name) { showToast(t('toastEnterMedName', {}, lang), '⚠️'); return; }
    if (uiState.addSlots.length === 0) { showToast(t('toastPickSlot', {}, lang), '⚠️'); return; }
    const slots = [...uiState.addSlots].sort((a, b) => a - b);

    const openSched = () => {
        const schedSec = document.getElementById('add-schedule-section');
        if (schedSec) schedSec.open = true;
    };
    let schedule;
    let days = [0, 1, 2, 3, 4, 5, 6];
    let whenText;
    if (uiState.addMode === 'daily') {
        schedule = { type: 'daily' };
        whenText = lang === 'fr' ? 'Quotidien' : lang === 'en' ? 'Daily' : 'يؤخذ يومياً';
    } else if (uiState.addMode === 'days') {
        if (uiState.addDays.length === 0) { openSched(); showToast(t('toastPickDay', {}, lang), '⚠️'); return; }
        days = [...uiState.addDays].sort((a, b) => a - b);
        schedule = { type: 'weekdays' };
        const dayLabels = orderedWeekdays().filter(x => days.includes(x)).map(x => dict.dayNames[x]).join(lang === 'ar' ? '، ' : ', ');
        whenText = lang === 'ar' ? 'يؤخذ أيام: ' + dayLabels : dayLabels;
    } else if (uiState.addMode === 'monthly') {
        const n = parseInt(document.getElementById('custom-month-day').value, 10);
        if (!n || n < 1 || n > 31) { openSched(); showToast(t('toastBadMonthDay', {}, lang), '⚠️'); return; }
        schedule = { type: 'monthly', dayOfMonth: n };
        whenText = lang === 'fr'
            ? `Chaque ${n} du mois`
            : lang === 'en'
                ? `Day ${n} of each month`
                : `يؤخذ يوم ${n} من كل شهر` + (n > 28 ? ' (وفي آخر يوم من الأشهر الأقصر)' : '');
    } else if (uiState.addMode === 'interval') {
        const n = parseInt(document.getElementById('custom-every').value, 10);
        if (!n || n < 2 || n > 365) { openSched(); showToast(t('toastBadInterval', {}, lang), '⚠️'); return; }
        schedule = { type: 'interval', every: n };
        whenText = lang === 'fr' ? `Tous les ${n} jours` : lang === 'en' ? `Every ${n} days` : `يؤخذ كل ${n} أيام`;
    } else {
        openSched();
        showToast(t('toastPickRepeat', {}, lang), '⚠️');
        return;
    }

    let durationDays = null;
    const dv = document.getElementById('custom-duration').value;
    if (dv === 'custom') {
        const n = parseInt(document.getElementById('custom-duration-days').value, 10);
        if (!n || n < 1 || n > 365) { openSched(); showToast(t('toastBadDuration', {}, lang), '⚠️'); return; }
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
    const wasEdit = !!uiState.editingMedId;
    const existing = wasEdit ? list.find(x => x.id === uiState.editingMedId) : null;
    const medObj = {
        id: uiState.editingMedId || 'custom_' + Date.now(),
        createdAt: (existing && typeof existing.createdAt === 'number' && Number.isFinite(existing.createdAt) && existing.createdAt > 0) ? existing.createdAt : Date.now(),
        slots,
        name,
        ...(strength ? { strength } : {}),
        times: Object.fromEntries(slots.map(sl => [sl, isValidHHMM(uiState.addTimes[sl]) ? uiState.addTimes[sl] : DEFAULT_TIMES[sl]])),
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
        const ix = list.findIndex(x => x.id === uiState.editingMedId);
        if (ix >= 0) list[ix] = medObj;
        else list.push(medObj);
    } else {
        list.push(medObj);
    }
    const pendingPhotos = (uiState.pendingMedPhotos || []).slice(0, MAX_MEDIA_PER_ITEM);
    uiState.editingMedId = null;
    uiState.pendingMedPhotos = [];
    uiState.medPhotosDirty = false;
    safeSet('customMeds', JSON.stringify(list));
    closeAddModal();
    showToast(t(wasEdit ? 'toastMedUpdated' : 'toastMedAdded', {}, lang), '💊');
    syncOwnerMediaList(defaultMediaRepo, 'med', medObj.id, pendingPhotos).then(() => {
        uiShell.renderDailyView?.();
        if (!document.getElementById('view-meds')?.classList.contains('hidden')) uiShell.renderMedsList?.();
    }).catch(() => {});
    uiShell.renderDailyView();
    if (!document.getElementById('view-meds')?.classList.contains('hidden')) uiShell.renderMedsList();
}

export function deleteCustomMed(id, name, opts = {}) {
    closeDetailModal();
    showCustomConfirm(t('deleteMedTitle'), t('deleteMedText', { name }), () => {
        const repo = opts.mediaRepo || defaultMediaRepo;
        const list = readArr('customMeds').filter(m => m.id !== id);
        safeSet('customMeds', JSON.stringify(list));
        removeCachedOwnerMedia('med', id);
        void repo.deleteByOwner('med', id).catch(() => {});
        showToast(t('toastMedDeleted'), '🗑️');
        uiShell.renderDailyView();
        if (!document.getElementById('view-meds')?.classList.contains('hidden')) uiShell.renderMedsList();
    });
}

export function openSetup() {
    renderSetup(0);
    openModal('setup-modal');
}

export function closeSetup() {
    safeSet('wellness_setup_done', '1');
    closeModal('setup-modal');
    uiShell.checkNotifyHealth();
}

export function renderSetup(step) {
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
    const stepIcons = [ICONS.sparkles, ICONS.bell, ICONS.smartphone];
    const [, title, desc, primaryBtn, secondaryBtn] = (copy[lang] || copy.ar)[step];
    const dots = [0, 1, 2].map(i => `<span class="inline-block w-2.5 h-2.5 rounded-full mx-0.5 ${i === step ? 'bg-[var(--color-primary)]' : 'bg-[var(--border-subtle)]'}"></span>`).join('');
    const buttons = step === 0
        ? `<button type="button" data-action="setup-step" data-step="1" class="w-full btn-primary">${esc(primaryBtn)}</button><button type="button" data-action="close-setup" class="w-full btn-secondary">${esc(secondaryBtn)}</button>`
        : step === 1
            ? `<button type="button" data-action="setup-enable" class="w-full btn-primary">${esc(primaryBtn)}</button><button type="button" data-action="setup-step" data-step="2" class="w-full btn-secondary">${esc(secondaryBtn)}</button>`
            : `<button type="button" data-action="exact-alarm" class="w-full btn-secondary">${esc(primaryBtn)}</button><button type="button" data-action="close-setup" class="w-full btn-primary">${esc(secondaryBtn)}</button>`;

    document.getElementById('setup-card').innerHTML = `<div class="w-14 h-14 rounded-2xl bg-[var(--color-primary-soft)] text-[var(--color-primary-text)] flex items-center justify-center mx-auto" aria-hidden="true">${stepIcons[step] || ICONS.sparkles}</div><h3 class="t-display text-[var(--text-main)]">${esc(title)}</h3><p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(desc)}</p><div class="space-y-2 pt-1">${buttons}</div><div>${dots}</div>`;
}

export async function setupEnable() {
    await enableNotifications(showToast);
    renderSetup(2);
}

export function renderEmergencyCardBody() {
    const body = document.getElementById('emergency-card-body');
    if (!body) return;
    const lang = getLang();
    const prof = getMedProfile();
    const userName = getUserName();
    const activeMeds = readArr('customMeds')
        .filter(m => !isMedCourseEnded(m))
        .sort((a, b) => a.order - b.order);

    if (!hasMedProfileData(prof) && !activeMeds.length) {
        body.innerHTML = `<div class="p-6 text-center t-caption text-[var(--text-muted)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl leading-relaxed">${esc(t('emergencyCardEmpty', {}, lang))}</div>`;
        return;
    }

    const blocks = [];
    if (userName || prof.bloodType) {
        blocks.push(`
            <div class="bg-[var(--color-danger-bg)] border border-[var(--color-danger-border)] p-4 rounded-2xl flex items-center justify-between gap-3">
                <div class="t-body font-extrabold text-[var(--text-main)] truncate"><bdi>${esc(userName || 'Wellness')}</bdi></div>
                ${prof.bloodType ? `<span class="px-3 py-1 rounded-xl bg-[var(--color-danger)] text-white font-black t-body shrink-0"><bdi>${esc(prof.bloodType)}</bdi></span>` : ''}
            </div>
        `);
    }
    if (prof.allergies) {
        blocks.push(`<div class="bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] p-3.5 rounded-2xl space-y-1"><div class="font-extrabold t-caption text-[var(--color-warning)] flex items-center gap-1.5"><span aria-hidden="true">${ICONS.alertTriangle}</span><span>${esc(t('allergiesLabel', {}, lang))}</span></div><p class="t-body text-[var(--text-main)] leading-relaxed font-semibold">${esc(prof.allergies)}</p></div>`);
    }
    if (prof.conditions) {
        blocks.push(`<div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-3.5 rounded-2xl space-y-1"><div class="font-extrabold t-caption text-[var(--text-main)]">${esc(t('conditionsLabel', {}, lang))}</div><p class="t-body text-[var(--text-main)] leading-relaxed">${esc(prof.conditions)}</p></div>`);
    }
    if (prof.emergencyName || prof.emergencyPhone) {
        const telClean = prof.emergencyPhone.replace(/[^\d+]/g, '');
        const phoneHtml = telClean
            ? `<a href="tel:${esc(telClean)}" class="inline-flex items-center gap-1 font-extrabold t-body text-[var(--color-primary-text)] underline" dir="ltr"><bdi>${esc(prof.emergencyPhone)}</bdi></a>`
            : '';
        blocks.push(`<div class="bg-[var(--color-primary-soft)] border border-[var(--border-subtle)] p-3.5 rounded-2xl space-y-1"><div class="font-extrabold t-caption text-[var(--color-primary-text)]">${esc(t('emergencyNameLabel', {}, lang))}</div><div class="flex items-center justify-between gap-2 flex-wrap"><span class="font-bold t-body text-[var(--text-main)]"><bdi>${esc(prof.emergencyName)}</bdi></span>${phoneHtml}</div></div>`);
    }
    if (activeMeds.length) {
        blocks.push(`<div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-3.5 rounded-2xl space-y-2"><div class="font-extrabold t-caption text-[var(--text-main)] flex items-center gap-1.5"><span class="text-[var(--color-primary-text)]" aria-hidden="true">${ICONS.pill}</span><span>${esc(t('emergencyActiveMeds', {}, lang))}</span></div><div class="space-y-1.5">${activeMeds.map(m => `<div class="flex justify-between gap-2 border-b last:border-b-0 border-[var(--border-subtle)] pb-1.5 last:pb-0 t-caption"><span class="font-bold text-[var(--text-main)] truncate"><bdi>${medIcon(m)} ${esc(m.name)}</bdi></span><span class="text-[var(--text-muted)] shrink-0"><bdi>${esc(m.dose)}</bdi></span></div>`).join('')}</div></div>`);
    }
    body.innerHTML = blocks.join('');
}

export function openEmergencyCard() {
    renderEmergencyCardBody();
    openModal('emergency-modal');
}

export function closeEmergencyCard() {
    closeModal('emergency-modal');
}

export function openBackupPassModal(rawText, showWrongErr = false) {
    uiState.pendingEncryptedBackupText = rawText;
    const modal = document.getElementById('backup-pass-modal');
    const inp = document.getElementById('backup-decrypt-input');
    const err = document.getElementById('backup-decrypt-err');
    if (!modal || !inp) return;
    inp.value = '';
    if (err) err.classList.toggle('hidden', !showWrongErr);
    openModal(modal);
    setTimeout(() => inp.focus(), 60);
}

export function closeBackupPassModal() {
    uiState.pendingEncryptedBackupText = '';
    const inp = document.getElementById('backup-decrypt-input');
    const err = document.getElementById('backup-decrypt-err');
    if (inp) inp.value = '';
    if (err) err.classList.add('hidden');
    closeModal('backup-pass-modal');
}

export async function submitBackupPassModal() {
    const inp = document.getElementById('backup-decrypt-input');
    const err = document.getElementById('backup-decrypt-err');
    const pwd = inp ? inp.value : '';
    if (!pwd) {
        showToast(t('toastBackupPassRequired'), '⚠️');
        if (inp) inp.focus();
        return;
    }
    const dec = await decryptBackupJSON(uiState.pendingEncryptedBackupText, pwd);
    if (dec.ok) {
        closeBackupPassModal();
        const inlinePwd = document.getElementById('backup-json-password');
        if (inlinePwd) inlinePwd.value = '';
        uiShell.applyResolvedSnapshot(dec.data, dec.media);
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
    if (uiState.pinCountdownTimer) {
        clearInterval(uiState.pinCountdownTimer);
        uiState.pinCountdownTimer = null;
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
        if (!uiState.pinCountdownTimer) {
            uiState.pinCountdownTimer = setInterval(refreshPinLockoutUI, 500);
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

export function isPinLockVisible() {
    const overlay = document.getElementById('pin-lock-overlay');
    return !!(overlay && !overlay.classList.contains('hidden'));
}

export function showPinLockIfNeeded() {
    const stored = safeGet('wellness_pin_hash');
    if (!stored) return;
    const overlay = document.getElementById('pin-lock-overlay');
    const inp = document.getElementById('pin-unlock-input');
    const err = document.getElementById('pin-unlock-err');
    if (!overlay || !inp) return;
    inp.value = '';
    if (err) err.classList.add('hidden');
    openModal(overlay);
    refreshPinLockoutUI();
    if (!inp.disabled) setTimeout(() => inp.focus(), 80);
}

export async function unlockWithPin() {
    if (uiState.pinVerifying) return;
    const stored = safeGet('wellness_pin_hash');
    if (!stored) {
        stopPinCountdown();
        closeModal('pin-lock-overlay');
        return;
    }
    const lockState = getPinLockoutState();
    if (lockState.isLocked) {
        refreshPinLockoutUI();
        return;
    }
    const inp = document.getElementById('pin-unlock-input');
    const err = document.getElementById('pin-unlock-err');
    uiState.pinVerifying = true;
    try {
        const res = await verifyAndMigratePin(inp ? inp.value : '', stored);
        if (res.valid) {
            await resetPinLockout();
            stopPinCountdown();
            closeModal('pin-lock-overlay');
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
        uiState.pinVerifying = false;
    }
}

function inboxDedupeKey(item = {}) {
    const extra = item.extra || {};
    if (extra.type === 'med' && extra.dateKey && extra.medKey) {
        return `due_${extra.dateKey}_${extra.medKey}`;
    }
    if (extra.type === 'appt' && extra.apptId) {
        if (extra.stage) return `appt_${extra.stage}_${extra.dateKey || ''}_${extra.apptId}`;
        return `appt_${extra.dateKey || ''}_${extra.apptId}`;
    }
    if (extra.type === 'water' && extra.dateKey) {
        if (extra.slotMin !== undefined) return `water_${extra.dateKey}_${extra.slotMin}`;
        return `water_${extra.dateKey}_${Math.floor((item.at || Date.now()) / 3600000)}`;
    }
    return `notif_${item.id || ''}_${String(item.title || '').trim()}_${String(item.body || '').trim()}`;
}

function inboxTargetFromExtra(extra = {}) {
    if (extra.type === 'appt') {
        return { view: 'appointments', apptId: extra.apptId || '', dateKey: extra.dateKey || '' };
    }
    if (extra.type === 'inventory') {
        return { view: 'meds', medId: extra.medId || '' };
    }
    if (extra.type === 'water') {
        return { view: 'daily', dateKey: extra.dateKey || '', kind: 'water' };
    }
    if (extra.dateKey || extra.medId || extra.medKey) {
        return {
            view: 'daily',
            dateKey: extra.dateKey || '',
            medId: extra.medId || (extra.medKey ? resolveMedIdFromKey(extra.medKey, readArr('customMeds')) : ''),
            medKey: extra.medKey || ''
        };
    }
    return null;
}

export function updateInboxBadge() {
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

export function recordNotificationToInbox(item, opts = {}) {
    if (!item) return null;
    const extra = item.extra || {};
    const store = opts.store;
    if (extra.type === 'med') {
        if (extra.dateKey && extra.medKey && isDoseResolved(extra.dateKey, extra.medKey, store)) return null;
        const meds = readArr('customMeds', store);
        const resolvedId = extra.medId || (extra.medKey ? resolveMedIdFromKey(extra.medKey, meds) : '');
        if (resolvedId && !meds.some(m => m && m.id === resolvedId)) return null;
    }
    if (extra.type === 'appt' && extra.apptId) {
        if (!getAppointments(store).some(a => a && a.id === extra.apptId)) return null;
    }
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
    }, store);
    if (!opts.silentBadge) updateInboxBadge();
    return entry;
}

function getSyncedTodayKeys(todayKey) {
    try {
        const s = getStore();
        const raw = s ? JSON.parse(s.getItem('wellness_inbox_synced') || 'null') : null;
        if (raw && raw.day === todayKey && Array.isArray(raw.keys)) return new Set(raw.keys);
    } catch {}
    return new Set();
}

function saveSyncedTodayKeys(todayKey, set) {
    try {
        const s = getStore();
        if (s) s.setItem('wellness_inbox_synced', JSON.stringify({ day: todayKey, keys: [...set].slice(-120) }));
    } catch {}
}

export async function syncStateToInbox() {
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
            if (!m.time || !isValidHHMM(m.time)) return;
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
        if (!isValidYMD(a.date)) return;
        const dt = apptDateTime(a);
        if (Number.isNaN(dt.getTime())) return;
        const isToday = a.date === todayKey && dt >= now;
        const isTomorrow = a.date === tomorrowKey;
        if (!isToday && !isTomorrow) return;
        const stage = isToday ? 'today' : 'tomorrow';
        pushIfNew({
            dedupeKey: `appt_${stage}_${a.date}_${a.id}`,
            type: 'appt',
            title: t(isToday ? 'apptTodayTitle' : 'apptTomorrowTitle', {}, lang),
            body: `${a.note || t('defaultApptName', {}, lang)} — ${a.time}`,
            target: { view: 'appointments', apptId: a.id, dateKey: a.date }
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

function cleanInboxTitle(title) {
    const raw = String(title || '').trim();
    const cleaned = raw.replace(/^(?:💊|🩺|💧|📦|🔔|⏰)\s*/u, '').trim();
    return cleaned || raw;
}

export function renderInboxList() {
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
        box.innerHTML = `<div class="p-8 text-center t-caption text-[var(--text-muted)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl space-y-2.5"><div class="text-[var(--color-primary)]" aria-hidden="true">${ICONS.emptyInbox}</div><div>${esc(t('inboxEmpty', {}, lang))}</div></div>`;
        return;
    }

    box.innerHTML = list.map(item => {
        const unreadCls = item.read
            ? 'bg-[var(--bg-subtle)] border-[var(--border-subtle)]'
            : 'bg-[var(--color-primary-soft)] border-[var(--color-primary)]/50';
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
                            <span class="t-caption font-extrabold text-[var(--text-main)] truncate">${esc(cleanInboxTitle(item.title))}</span>
                        </div>
                        <span class="t-caption font-semibold text-[var(--text-muted)] shrink-0 tabular-nums">${esc(formatInboxTime(item.createdAt, lang))}</span>
                    </div>
                    ${item.body ? `<p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(item.body)}</p>` : ''}
                </button>
                <button type="button" data-action="inbox-delete" data-id="${esc(item.id)}" aria-label="${esc(t('inboxDeleteOne', {}, lang))}" class="icon-btn shrink-0 text-[var(--color-danger)]">
                    ${ICONS.trash}
                </button>
            </div>`;
    }).join('');
}

export async function openInboxModal() {
    await syncStateToInbox();
    renderInboxList();
    openModal('inbox-modal');
}

export function closeInboxModal() {
    closeModal('inbox-modal');
}

export function navigateNotificationTarget(target) {
    closeInboxModal();
    closeDetailModal();

    if (!target || !target.view) {
        uiShell.switchView?.('daily');
        return;
    }

    if (target.view === 'appointments') {
        uiShell.switchView?.('appointments');
        if (target.apptId) {
            const exists = getAppointments().some(a => a && a.id === target.apptId);
            if (exists) {
                uiShell.focusApptCard?.(target.apptId);
            } else {
                showToast(t('notifApptNotFound'), 'ℹ️');
            }
        }
        return;
    }

    if (target.view === 'daily') {
        if (isValidYMD(target.dateKey)) {
            const [yy, mm, dd] = target.dateKey.split('-').map(Number);
            uiState.currentDate = new Date(yy, mm - 1, dd);
        }
        uiShell.switchView?.('daily');

        if (target.kind === 'water') {
            uiShell.focusWaterCard?.();
            return;
        }

        if (target.medKey || target.medId) {
            const meds = readArr('customMeds');
            const resolvedId = target.medId || resolveMedIdFromKey(target.medKey, meds);
            const medExists = resolvedId ? meds.some(m => m && m.id === resolvedId) : false;
            const focused = uiShell.focusDoseCard?.({ medId: resolvedId || target.medId, medKey: target.medKey || '' });
            if (!focused && !medExists) {
                showToast(t('notifMedNotFound'), 'ℹ️');
            }
        }
        return;
    }

    uiShell.switchView?.(target.view);
}

export function openInboxEntry(id) {
    const item = getInbox().find(x => x.id === id);
    if (!item) return;
    markInboxRead(id);
    updateInboxBadge();
    navigateNotificationTarget(item.target);
}

export function deleteSingleInboxEntry(id) {
    deleteInboxItem(id);
    updateInboxBadge();
    renderInboxList();
}

export function markAllInboxEntriesRead() {
    markAllInboxRead();
    updateInboxBadge();
    renderInboxList();
    showToast(t('inboxAllReadToast'), '✓');
}

export function clearAllInboxEntries() {
    if (getInbox().length === 0) return;
    showCustomConfirm(t('inboxClearConfirmTitle'), t('inboxClearConfirmText'), () => {
        clearInbox();
        updateInboxBadge();
        renderInboxList();
        showToast(t('inboxClearedToast'), '🗑️');
    });
}

export function markNotificationInboxRead(notif, extra = {}) {
    const key = inboxDedupeKey({ id: notif && notif.id, title: notif && notif.title, body: notif && notif.body, extra });
    const match = getInbox().find(x => x.dedupeKey === key);
    if (match && !match.read) {
        markInboxRead(match.id);
        updateInboxBadge();
    }
}

export function closeTopModal() {
    const mediaViewerModal = document.getElementById('media-viewer-modal');
    if (mediaViewerModal && !mediaViewerModal.classList.contains('hidden')) {
        closeMediaViewer();
        return true;
    }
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
    const apptFormModal = document.getElementById('appt-form-modal');
    if (apptFormModal && !apptFormModal.classList.contains('hidden')) {
        closeModal(apptFormModal);
        return true;
    }
    const noteFormModal = document.getElementById('note-form-modal');
    if (noteFormModal && !noteFormModal.classList.contains('hidden')) {
        closeModal(noteFormModal);
        return true;
    }
    const metricFormModal = document.getElementById('metric-form-modal');
    if (metricFormModal && !metricFormModal.classList.contains('hidden')) {
        closeModal(metricFormModal);
        return true;
    }
    const moodFormModal = document.getElementById('mood-form-modal');
    if (moodFormModal && !moodFormModal.classList.contains('hidden')) {
        closeModal(moodFormModal);
        return true;
    }
    const calendarDayModal = document.getElementById('calendar-day-modal');
    if (calendarDayModal && !calendarDayModal.classList.contains('hidden')) {
        closeModal(calendarDayModal);
        return true;
    }
    const profileFormModal = document.getElementById('profile-form-modal');
    if (profileFormModal && !profileFormModal.classList.contains('hidden')) {
        closeModal(profileFormModal);
        return true;
    }
    const scanCropModal = document.getElementById('scan-crop-modal');
    if (scanCropModal && !scanCropModal.classList.contains('hidden')) {
        if (typeof uiShell.cancelScanCrop === 'function') {
            uiShell.cancelScanCrop();
        } else {
            const cancelBtn = scanCropModal.querySelector?.('[data-action="scan-crop-cancel"]');
            if (cancelBtn && typeof cancelBtn.click === 'function') cancelBtn.click();
            else closeModal(scanCropModal);
        }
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
    const scanReviewModal = document.getElementById('scan-review-modal');
    if (scanReviewModal && !scanReviewModal.classList.contains('hidden')) {
        closeModal(scanReviewModal);
        return true;
    }
    const scannerCaptureModal = document.getElementById('scanner-capture-modal');
    if (scannerCaptureModal && !scannerCaptureModal.classList.contains('hidden')) {
        closeModal(scannerCaptureModal);
        return true;
    }
    const dgDetailModal = document.getElementById('drug-guide-detail-modal');
    if (dgDetailModal && !dgDetailModal.classList.contains('hidden')) {
        closeModal(dgDetailModal);
        return true;
    }
    const setupModal = document.getElementById('setup-modal');
    if (setupModal && !setupModal.classList.contains('hidden')) {
        closeSetup();
        return true;
    }
    return false;
}

export async function syncOwnerMediaList(repo = defaultMediaRepo, ownerType, ownerId, desiredList = []) {
    const cleanDesired = (Array.isArray(desiredList) ? desiredList : [])
        .filter(p => p && p.fullDataUrl)
        .slice(0, MAX_MEDIA_PER_ITEM);
    const existing = await repo.listByOwner(ownerType, ownerId);
    const existingIds = new Set(existing.map(x => x.id));
    const keptExistingIds = new Set(
        cleanDesired
            .filter(p => p.id && !p.isPending && existingIds.has(p.id))
            .map(p => p.id)
    );

    for (const row of existing) {
        if (!keptExistingIds.has(row.id)) {
            await repo.deleteById(row.id);
            removeCachedMedia(row.id, ownerType, ownerId);
        }
    }

    for (const item of cleanDesired) {
        if (item.id && !item.isPending && keptExistingIds.has(item.id)) {
            upsertCachedMedia(item);
            continue;
        }
        const saved = await repo.addMedia({
            ownerType,
            ownerId,
            fullDataUrl: item.fullDataUrl,
            thumbDataUrl: item.thumbDataUrl,
            width: item.width,
            height: item.height,
            mime: item.mime,
            bytes: item.bytes
        });
        upsertCachedMedia(saved);
    }
    return repo.listByOwner(ownerType, ownerId);
}

export function renderMedFormPhotos(lang = getLang()) {
    const summaryEl = typeof document !== 'undefined' ? document.getElementById('med-form-photos-summary') : null;
    const box = typeof document !== 'undefined' ? document.getElementById('med-form-photos-box') : null;
    const list = uiState.pendingMedPhotos || [];
    if (summaryEl) {
        summaryEl.innerText = list.length > 0 ? t('photosCountBadge', { count: list.length }, lang) : '';
    }
    if (!box) return;
    const atLimit = list.length >= MAX_MEDIA_PER_ITEM;
    const gridHtml = list.length > 0
        ? `<div class="media-thumb-grid">${list.map((p, idx) => `
            <div class="media-thumb-card">
                <button type="button" data-action="open-media-viewer" data-pending-target="med-form" data-index="${idx}" aria-label="${esc(t('photoViewFullAria', {}, lang))}" class="w-full h-full block">
                    <img src="${esc(p.thumbDataUrl || p.fullDataUrl)}" alt="" class="media-thumb-img">
                </button>
                <button type="button" data-action="crop-med-form-photo" data-index="${idx}" aria-label="${esc(t('photoCropBtn', {}, lang))}" class="media-crop-overlay">${ICONS.crop}</button>
                <button type="button" data-action="delete-med-form-photo" data-index="${idx}" aria-label="${esc(t('photoDeleteBtn', {}, lang))}" class="media-delete-overlay">${ICONS.trash}</button>
            </div>`).join('')}</div>`
        : '';

    box.innerHTML = `
        <div class="flex items-center justify-between gap-2">
            <span class="t-caption text-[var(--text-muted)]">${esc(t('photoCapHint', {}, lang))}</span>
            <span class="t-caption font-bold text-[var(--color-primary-text)] tabular-nums">${esc(t('photosCountBadge', { count: list.length }, lang))}</span>
        </div>
        ${gridHtml}
        <div class="grid grid-cols-2 gap-2">
            <button type="button" data-action="add-med-photo" data-source="CAMERA" ${atLimit ? 'disabled' : ''} class="btn-secondary t-caption ${atLimit ? 'opacity-50 cursor-not-allowed' : ''}">
                <span aria-hidden="true">${ICONS.camera}</span>
                <span>${esc(t('photoAddCameraBtn', {}, lang))}</span>
            </button>
            <button type="button" data-action="add-med-photo" data-source="PHOTOS" ${atLimit ? 'disabled' : ''} class="btn-secondary t-caption ${atLimit ? 'opacity-50 cursor-not-allowed' : ''}">
                <span aria-hidden="true">${ICONS.image}</span>
                <span>${esc(t('photoAddGalleryBtn', {}, lang))}</span>
            </button>
        </div>
        <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('mediaPrivacyNotice', {}, lang))}</p>
    `;
}

export function renderDetailPhotos(medId, lang = getLang()) {
    const box = typeof document !== 'undefined' ? document.getElementById('detail-photos-box') : null;
    if (!box) return;
    const list = getCachedMediaForOwner('med', medId);
    const atLimit = list.length >= MAX_MEDIA_PER_ITEM;
    const galleryHtml = list.length > 0
        ? `<div class="space-y-2.5">${list.map(p => `
            <div class="media-detail-card">
                <button type="button" data-action="open-media-viewer" data-owner-type="med" data-owner-id="${esc(medId)}" data-media-id="${esc(p.id)}" aria-label="${esc(t('photoViewFullAria', {}, lang))}" class="w-full block">
                    <img src="${esc(p.fullDataUrl || p.thumbDataUrl)}" alt="" class="media-detail-img">
                </button>
                <button type="button" data-action="crop-detail-photo" data-media-id="${esc(p.id)}" data-med-id="${esc(medId)}" aria-label="${esc(t('photoCropBtn', {}, lang))}" class="media-crop-overlay">${ICONS.crop}</button>
                <button type="button" data-action="delete-detail-photo" data-media-id="${esc(p.id)}" data-med-id="${esc(medId)}" aria-label="${esc(t('photoDeleteBtn', {}, lang))}" class="media-delete-overlay">${ICONS.trash}</button>
            </div>`).join('')}</div>`
        : '';

    box.innerHTML = `
        <div class="flex items-center justify-between gap-2">
            <span class="t-caption font-extrabold text-[var(--text-main)]">${esc(t('medPhotosTitle', {}, lang))}</span>
            <span class="t-caption font-bold text-[var(--color-primary-text)] tabular-nums">${esc(t('photosCountBadge', { count: list.length }, lang))}</span>
        </div>
        ${galleryHtml}
        <div class="grid grid-cols-2 gap-2">
            <button type="button" data-action="add-detail-photo" data-source="CAMERA" ${atLimit ? 'disabled' : ''} class="btn-secondary t-caption ${atLimit ? 'opacity-50 cursor-not-allowed' : ''}">
                <span aria-hidden="true">${ICONS.camera}</span>
                <span>${esc(t('photoAddCameraBtn', {}, lang))}</span>
            </button>
            <button type="button" data-action="add-detail-photo" data-source="PHOTOS" ${atLimit ? 'disabled' : ''} class="btn-secondary t-caption ${atLimit ? 'opacity-50 cursor-not-allowed' : ''}">
                <span aria-hidden="true">${ICONS.image}</span>
                <span>${esc(t('photoAddGalleryBtn', {}, lang))}</span>
            </button>
        </div>
        <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('mediaPrivacyNotice', {}, lang))}</p>
    `;
}

export function deleteMedFormPhoto(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || !Array.isArray(uiState.pendingMedPhotos)) return;
    uiState.pendingMedPhotos = uiState.pendingMedPhotos.filter((_, pos) => pos !== i);
    uiState.medPhotosDirty = true;
    renderMedFormPhotos();
}

export async function deleteDetailMedia(mediaId, medIdOverride = null, opts = {}) {
    if (!mediaId) return false;
    const repo = opts.mediaRepo || defaultMediaRepo;
    const medId = medIdOverride || uiState.detailContext?.medId || '';
    removeCachedMedia(mediaId, 'med', medId);
    await repo.deleteById(mediaId);
    if (uiState.detailContext?.medId === medId) {
        renderDetailPhotos(medId);
    }
    uiShell.renderDailyView?.();
    if (uiState.currentView === 'meds') uiShell.renderMedsList?.();
    showToast(t('photoDeletedToast'), '🗑️');
    return true;
}

function isMedCropTarget(target) {
    return target === 'med-form' || target === 'detail';
}

function shouldCropMedPhoto(target, opts = {}) {
    if (!isMedCropTarget(target) || opts.skipCrop) return false;
    if (opts.forceCrop || typeof opts.openCrop === 'function') return true;
    return Boolean(uiShell.canInteractiveCrop?.(opts));
}

export async function applyCapturedMediaPayload(target, payload, opts = {}) {
    if (!payload || !payload.fullDataUrl) return false;
    const lang = opts.lang || getLang();
    const repo = opts.mediaRepo || defaultMediaRepo;

    if (target === 'med-form') {
        const cur = uiState.pendingMedPhotos || [];
        const repIdx = Number(opts.replaceIndex);
        if (Number.isInteger(repIdx) && repIdx >= 0 && repIdx < cur.length) {
            const next = cur.slice();
            next[repIdx] = { ...payload, isPending: true };
            uiState.pendingMedPhotos = next;
        } else {
            if (cur.length >= MAX_MEDIA_PER_ITEM) {
                showToast(t('photoMaxReachedToast', {}, lang), 'ℹ️');
                return false;
            }
            uiState.pendingMedPhotos = [...cur, { ...payload, isPending: true }];
        }
        uiState.medPhotosDirty = true;
        renderMedFormPhotos(lang);
        const sec = typeof document !== 'undefined' ? document.getElementById('add-photos-section') : null;
        if (sec) sec.open = true;
        showToast(t('photoAddedToast', {}, lang), '📷');
        return true;
    }

    if (target === 'note-form') {
        const cur = uiState.pendingNotePhotos || [];
        if (cur.length >= MAX_MEDIA_PER_ITEM) {
            showToast(t('photoMaxReachedToast', {}, lang), 'ℹ️');
            return false;
        }
        uiState.pendingNotePhotos = [...cur, { ...payload, isPending: true }];
        uiState.notePhotosDirty = true;
        uiShell.renderNoteFormPhotos?.(lang);
        showToast(t('photoAddedToast', {}, lang), '📷');
        return true;
    }

    if (target === 'detail') {
        const medId = opts.medId || uiState.detailContext?.medId;
        if (!medId) return false;
        if (opts.replaceMediaId) {
            removeCachedMedia(opts.replaceMediaId, 'med', medId);
            await repo.deleteById(opts.replaceMediaId);
        } else {
            const cur = getCachedMediaForOwner('med', medId);
            if (cur.length >= MAX_MEDIA_PER_ITEM) {
                showToast(t('photoMaxReachedToast', {}, lang), 'ℹ️');
                return false;
            }
        }
        const saved = await repo.addMedia({
            ownerType: 'med',
            ownerId: medId,
            fullDataUrl: payload.fullDataUrl,
            thumbDataUrl: payload.thumbDataUrl,
            width: payload.width,
            height: payload.height,
            mime: payload.mime,
            bytes: payload.bytes
        });
        upsertCachedMedia(saved);
        if (uiState.detailContext?.medId === medId) {
            renderDetailPhotos(medId, lang);
        }
        uiShell.renderDailyView?.();
        if (uiState.currentView === 'meds') uiShell.renderMedsList?.();
        showToast(t('photoAddedToast', {}, lang), '📷');
        return true;
    }

    return false;
}

export function cropMedFormPhoto(index, opts = {}) {
    const idx = Number(index);
    const list = uiState.pendingMedPhotos || [];
    const item = Number.isInteger(idx) && idx >= 0 && idx < list.length ? list[idx] : null;
    if (!item) return false;
    const src = item.fullDataUrl || item.thumbDataUrl || '';
    if (!src) return false;
    const lang = opts.lang || getLang();
    const openCrop = opts.openCrop || uiShell.openMediaCropModal;
    if (typeof openCrop !== 'function') return false;
    openCrop({
        previewUrl: src,
        source: 'EXISTING',
        lang,
        opts,
        onComplete: (payload) => applyCapturedMediaPayload('med-form', payload, { ...opts, replaceIndex: idx, lang })
    });
    return true;
}

export function cropDetailPhoto(mediaId, medIdOverride = null, opts = {}) {
    const medId = medIdOverride || uiState.detailContext?.medId || '';
    if (!mediaId || !medId) return false;
    const list = getCachedMediaForOwner('med', medId);
    const item = list.find(x => x.id === mediaId);
    const src = item ? (item.fullDataUrl || item.thumbDataUrl || '') : '';
    if (!src) return false;
    const lang = opts.lang || getLang();
    const openCrop = opts.openCrop || uiShell.openMediaCropModal;
    if (typeof openCrop !== 'function') return false;
    openCrop({
        previewUrl: src,
        source: 'EXISTING',
        lang,
        opts,
        onComplete: (payload) => applyCapturedMediaPayload('detail', payload, { ...opts, medId, replaceMediaId: mediaId, lang })
    });
    return true;
}

export async function triggerMediaCapture({ target = 'med-form', source = 'PHOTOS' } = {}, opts = {}) {
    const lang = opts.lang || getLang();
    const medId = opts.medId || uiState.detailContext?.medId || null;
    const count = target === 'med-form'
        ? (uiState.pendingMedPhotos || []).length
        : target === 'note-form'
            ? (uiState.pendingNotePhotos || []).length
            : (medId ? getCachedMediaForOwner('med', medId).length : 0);

    if (count >= MAX_MEDIA_PER_ITEM) {
        showToast(t('photoMaxReachedToast', {}, lang), 'ℹ️');
        return { ok: false, reason: 'max-reached' };
    }

    const wantCrop = shouldCropMedPhoto(target, opts);
    try {
        const cap = await captureMediaViaCapacitor(source, opts.plugins, { rawOnly: wantCrop });
        if (cap.rawSrc && wantCrop) {
            const openCrop = opts.openCrop || uiShell.openMediaCropModal;
            if (typeof openCrop === 'function') {
                openCrop({
                    previewUrl: cap.rawSrc,
                    source,
                    lang,
                    opts,
                    onComplete: (payload) => applyCapturedMediaPayload(target, payload, { ...opts, medId, lang })
                });
                return { ok: true, pendingCrop: true };
            }
            const fallbackPayload = await (opts.resizeFn || resizeImageToMediaPayloads)(cap.rawSrc);
            await applyCapturedMediaPayload(target, fallbackPayload, { ...opts, medId, lang });
            return { ok: true, payload: fallbackPayload };
        }
        if (cap.payload) {
            await applyCapturedMediaPayload(target, cap.payload, { ...opts, medId, lang });
            return { ok: true, payload: cap.payload };
        }
        if (cap.cancelled) {
            return { ok: false, reason: 'cancelled' };
        }
        if (cap.fallbackWeb && typeof document !== 'undefined') {
            uiState.mediaPickContext = { target, source, medId };
            const fileInp = document.getElementById('media-file-input');
            if (fileInp) {
                if (source === 'CAMERA') fileInp.setAttribute?.('capture', 'environment');
                else fileInp.removeAttribute?.('capture');
                fileInp.value = '';
                fileInp.click();
                return { ok: false, reason: 'web-file-picker' };
            }
        }
        return { ok: false, reason: 'unavailable' };
    } catch (err) {
        const msg = String(err?.message || err || '').toLowerCase();
        if (msg.includes('cancel')) {
            return { ok: false, reason: 'cancelled' };
        }
        showToast(t('photoLoadFailedToast', {}, lang), '⚠️');
        return { ok: false, reason: 'error' };
    }
}

export async function handleMediaFilePicked(inputEl, opts = {}) {
    const lang = opts.lang || getLang();
    const file = inputEl && inputEl.files && inputEl.files[0];
    const ctx = uiState.mediaPickContext || { target: 'med-form', source: 'PHOTOS' };
    uiState.mediaPickContext = null;
    if (!file) return null;
    try {
        if (shouldCropMedPhoto(ctx.target, opts)) {
            const openCrop = opts.openCrop || uiShell.openMediaCropModal;
            if (typeof openCrop === 'function') {
                openCrop({
                    file,
                    source: ctx.source || 'PHOTOS',
                    lang,
                    opts,
                    onComplete: (payload) => applyCapturedMediaPayload(ctx.target, payload, { ...opts, medId: ctx.medId, lang })
                });
                return { ok: true, pendingCrop: true };
            }
        }
        const payload = await (opts.resizeFn || resizeImageToMediaPayloads)(file);
        const ok = await applyCapturedMediaPayload(ctx.target, payload, { ...opts, medId: ctx.medId, lang });
        return { ok, payload };
    } catch {
        showToast(t('photoLoadFailedToast', {}, lang), '⚠️');
        return { ok: false, reason: 'error' };
    } finally {
        if (inputEl) inputEl.value = '';
    }
}

export function openMediaViewer(src) {
    if (!src || typeof document === 'undefined') return false;
    const img = document.getElementById('media-viewer-img');
    const modal = document.getElementById('media-viewer-modal');
    if (!img || !modal) return false;
    img.src = src;
    openModal(modal);
    return true;
}

export function openMediaViewerFromTrigger(el) {
    if (!el || !el.dataset) return false;
    const ds = el.dataset;
    let src = ds.src || '';
    if (!src && ds.pendingTarget === 'med-form') {
        const item = (uiState.pendingMedPhotos || [])[Number(ds.index)];
        src = item ? (item.fullDataUrl || item.thumbDataUrl || '') : '';
    } else if (!src && ds.pendingTarget === 'note-form') {
        const item = (uiState.pendingNotePhotos || [])[Number(ds.index)];
        src = item ? (item.fullDataUrl || item.thumbDataUrl || '') : '';
    } else if (!src && ds.ownerType && ds.ownerId) {
        const list = getCachedMediaForOwner(ds.ownerType, ds.ownerId);
        const item = ds.mediaId ? list.find(x => x.id === ds.mediaId) : list[0];
        src = item ? (item.fullDataUrl || item.thumbDataUrl || '') : '';
    }
    return openMediaViewer(src);
}

export function closeMediaViewer() {
    if (typeof document === 'undefined') return;
    const img = document.getElementById('media-viewer-img');
    if (img) img.removeAttribute?.('src');
    closeModal('media-viewer-modal');
}
