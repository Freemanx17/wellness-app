import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS, metricIconSvg, MOOD_COLORS, moodFaceSvg } from '../lib/icons.js';
import {
    defaultMediaRepo,
    getCachedMediaForOwner,
    MAX_MEDIA_PER_ITEM,
    removeCachedOwnerMedia,
    upsertCachedMedia
} from '../lib/media.js';
import {
    addHealthMetric,
    addMoodEntry,
    computeMoodCounts,
    deleteHealthMetric,
    deleteMoodEntry,
    getHealthMetrics,
    getMetricsSummary,
    getMoodDayBuckets,
    getMoodLog,
    hasConsecutiveMoodDays,
    METRIC_TYPES,
    METRIC_UNITS,
    MOOD_STATES
} from '../lib/modules.js';
import { apptDateTime, getAppointments } from '../lib/schedule.js';
import { closeModal, openModal } from '../lib/scrollLock.js';
import { dayLabel, daysBetween, esc, fmtKey, getDateKey, readArr, relDays, safeSet } from '../lib/storage.js';
import { showToast, uiShell, uiState, applyHighlightEffect } from './shared.js';

export function initNotesView() {
    const dateInp = document.getElementById('note-date-input');
    if (dateInp) dateInp.value = getDateKey(uiState.currentDate);
    resetNoteForm({ keepOpen: true });
    renderNotesList();
}

export function openNoteSheet() {
    resetNoteForm({ keepOpen: true });
    const dateInp = document.getElementById('note-date-input');
    if (dateInp) dateInp.value = getDateKey(uiState.currentDate);
    openModal('note-form-modal');
}

export function closeNoteSheet() {
    resetNoteForm();
}

export function renderNoteFormPhotos(lang = getLang()) {
    const box = typeof document !== 'undefined' ? document.getElementById('note-form-photos-box') : null;
    if (!box) return;
    const list = uiState.pendingNotePhotos || [];
    const atLimit = list.length >= MAX_MEDIA_PER_ITEM;
    const gridHtml = list.length > 0
        ? `<div class="media-thumb-grid">${list.map((p, idx) => `
            <div class="media-thumb-card">
                <button type="button" data-action="open-media-viewer" data-pending-target="note-form" data-index="${idx}" aria-label="${esc(t('photoViewFullAria', {}, lang))}" class="w-full h-full block">
                    <img src="${esc(p.thumbDataUrl || p.fullDataUrl)}" alt="" class="media-thumb-img">
                </button>
                <button type="button" data-action="delete-note-form-photo" data-index="${idx}" aria-label="${esc(t('photoDeleteBtn', {}, lang))}" class="media-delete-overlay">${ICONS.trash}</button>
            </div>`).join('')}</div>`
        : '';

    box.innerHTML = `
        <div class="flex items-center justify-between gap-2">
            <span class="t-caption font-extrabold text-[var(--text-main)]">${esc(t('notePhotosTitle', {}, lang))}</span>
            <span class="t-caption font-bold text-[var(--color-primary-text)] tabular-nums">${esc(t('photosCountBadge', { count: list.length }, lang))}</span>
        </div>
        ${gridHtml}
        <div class="grid grid-cols-2 gap-2">
            <button type="button" data-action="add-note-photo" data-source="CAMERA" ${atLimit ? 'disabled' : ''} class="btn-secondary t-caption ${atLimit ? 'opacity-50 cursor-not-allowed' : ''}">
                <span aria-hidden="true">${ICONS.camera}</span>
                <span>${esc(t('photoAddCameraBtn', {}, lang))}</span>
            </button>
            <button type="button" data-action="add-note-photo" data-source="PHOTOS" ${atLimit ? 'disabled' : ''} class="btn-secondary t-caption ${atLimit ? 'opacity-50 cursor-not-allowed' : ''}">
                <span aria-hidden="true">${ICONS.image}</span>
                <span>${esc(t('photoAddGalleryBtn', {}, lang))}</span>
            </button>
        </div>
        <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('mediaPrivacyNotice', {}, lang))}</p>
    `;
}

export function deleteNoteFormPhoto(idx) {
    const i = Number(idx);
    if (!Number.isInteger(i) || i < 0 || !Array.isArray(uiState.pendingNotePhotos)) return;
    uiState.pendingNotePhotos = uiState.pendingNotePhotos.filter((_, pos) => pos !== i);
    uiState.notePhotosDirty = true;
    renderNoteFormPhotos();
}

export function saveStructuredNote() {
    const lang = getLang();
    const dateVal = document.getElementById('note-date-input')?.value;
    const textVal = document.getElementById('note-text-input')?.value.trim();

    if (!dateVal || !textVal) {
        showToast(t('toastEnterNote', {}, lang), '⚠️');
        return;
    }

    let notesList = readArr('wellness_structured_notes');
    const targetId = uiState.editingNoteId || ('note_' + Date.now());
    const pendingPhotos = (uiState.pendingNotePhotos || []).slice(0, MAX_MEDIA_PER_ITEM);

    if (uiState.editingNoteId) {
        notesList = notesList.map(n => n.id === uiState.editingNoteId ? { ...n, date: dateVal, text: textVal, updatedAt: Date.now() } : n);
        showToast(t('toastNoteUpdated', {}, lang), '✏️');
    } else {
        notesList.push({ id: targetId, date: dateVal, text: textVal, createdAt: Date.now() });
        showToast(t('toastNoteSaved', {}, lang), '✅');
    }

    safeSet('wellness_structured_notes', JSON.stringify(notesList));
    resetNoteForm();
    renderNotesList();
    if (uiShell.syncOwnerMediaList) {
        uiShell.syncOwnerMediaList(defaultMediaRepo, 'note', targetId, pendingPhotos).then(() => {
            renderNotesList();
        }).catch(() => {});
    }
}

export function editNote(id) {
    const note = readArr('wellness_structured_notes').find(n => n.id === id);
    if (!note) return;

    uiState.editingNoteId = id;
    const dateInp = document.getElementById('note-date-input');
    const textInp = document.getElementById('note-text-input');
    const titleEl = document.getElementById('note-form-title');
    const saveBtn = document.getElementById('btn-save-note');
    if (dateInp) dateInp.value = note.date;
    if (textInp) textInp.value = note.text;
    if (titleEl) titleEl.innerText = t('editNoteTitle');
    if (saveBtn) saveBtn.innerText = t('saveChanges');
    const existing = getCachedMediaForOwner('note', id);
    uiState.pendingNotePhotos = existing.map(p => ({ ...p, isPending: false }));
    uiState.notePhotosDirty = false;
    renderNoteFormPhotos();
    defaultMediaRepo.listByOwner('note', id).then(items => {
        if (uiState.editingNoteId !== id) return;
        for (const it of items) upsertCachedMedia(it);
        if (items.length && !uiState.notePhotosDirty) {
            uiState.pendingNotePhotos = items.map(p => ({ ...p, isPending: false }));
            renderNoteFormPhotos();
        }
    }).catch(() => {});
    openModal('note-form-modal');
}

export function deleteNote(id, opts = {}) {
    uiShell.showCustomConfirm(t('deleteNoteTitle'), t('deleteNoteText'), () => {
        const repo = opts.mediaRepo || defaultMediaRepo;
        const notesList = readArr('wellness_structured_notes').filter(n => n.id !== id);
        safeSet('wellness_structured_notes', JSON.stringify(notesList));
        removeCachedOwnerMedia('note', id);
        void repo.deleteByOwner('note', id).catch(() => {});
        showToast(t('toastNoteDeleted'), '🗑️');
        resetNoteForm();
        renderNotesList();
    });
}

export function resetNoteForm(opts = {}) {
    uiState.editingNoteId = null;
    uiState.pendingNotePhotos = [];
    uiState.notePhotosDirty = false;
    const textInp = document.getElementById('note-text-input');
    const titleEl = document.getElementById('note-form-title');
    const saveBtn = document.getElementById('btn-save-note');
    if (textInp) textInp.value = '';
    if (titleEl) titleEl.innerText = t('addNoteTitle');
    if (saveBtn) saveBtn.innerText = t('saveNote');
    renderNoteFormPhotos();
    if (!opts.keepOpen) closeModal('note-form-modal');
}

export function renderNotesList() {
    const container = document.getElementById('notes-list-container');
    if (!container) return;
    container.innerHTML = '';
    const lang = getLang();
    const notesList = readArr('wellness_structured_notes').sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    if (notesList.length === 0) {
        container.innerHTML = `<div class="p-6 text-center t-caption bg-[var(--bg-subtle)] rounded-2xl space-y-2"><div class="text-[var(--color-primary-text)] dark:text-indigo-300">${ICONS.emptyNotes}</div><div>${esc(t('noNotes', {}, lang))}</div></div>`;
        return;
    }

    notesList.forEach(n => {
        const item = document.createElement('div');
        item.className = 'bg-[var(--bg-subtle)] p-3 rounded-2xl border border-[var(--border-subtle)] flex justify-between items-start gap-2.5 transition hover:border-[var(--color-primary)]';
        const notePhotos = getCachedMediaForOwner('note', n.id);
        const thumbsHtml = notePhotos.length > 0
            ? `<div class="flex flex-wrap gap-2 pt-2">${notePhotos.map(p => `
                <button type="button" data-action="open-media-viewer" data-owner-type="note" data-owner-id="${esc(n.id)}" data-media-id="${esc(p.id)}" aria-label="${esc(t('photoViewFullAria', {}, lang))}" class="w-14 h-14 rounded-xl overflow-hidden border border-[var(--border-subtle)] shrink-0 bg-[var(--bg-surface)]">
                    <img src="${esc(p.thumbDataUrl || p.fullDataUrl)}" alt="" class="w-full h-full object-cover">
                </button>`).join('')}</div>`
            : '';
        item.innerHTML = `
            <div class="flex-1 min-w-0 space-y-1.5">
                <div class="cursor-pointer space-y-1.5" role="button" tabindex="0" data-action="edit-note" data-id="${esc(n.id)}">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="t-caption font-bold tabular-nums bg-indigo-100 dark:bg-indigo-900/60 text-[var(--color-primary-text)] dark:text-indigo-300 px-2.5 py-0.5 rounded-md"><bdi>${esc(n.date)}</bdi></span>
                        <span class="t-caption">${esc(t('tapToEdit', {}, lang))}</span>
                    </div>
                    <p class="t-body whitespace-pre-wrap leading-relaxed"><bdi>${esc(n.text)}</bdi></p>
                </div>
                ${thumbsHtml}
            </div>
            <button type="button" data-action="delete-note" data-id="${esc(n.id)}" aria-label="${esc(t('deleteNoteTitle', {}, lang))}" class="icon-btn shrink-0 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                ${ICONS.trash}
            </button>
        `;
        container.appendChild(item);
    });
}

export function initApptView() {
    resetApptForm({ keepOpen: true });
    renderApptList();
}

export function openApptSheet() {
    resetApptForm({ keepOpen: true });
    openModal('appt-form-modal');
}

export function closeApptSheet() {
    resetApptForm();
}

export function resetApptForm(opts = {}) {
    uiState.editingApptId = null;
    const dateInp = document.getElementById('appt-date-input');
    const timeInp = document.getElementById('appt-time-input');
    const noteInp = document.getElementById('appt-note-input');
    const titleEl = document.getElementById('appt-form-title');
    const saveBtn = document.getElementById('btn-save-appt');
    if (dateInp) dateInp.value = getDateKey(new Date());
    if (timeInp) timeInp.value = '09:00';
    if (noteInp) noteInp.value = '';
    if (titleEl) titleEl.innerText = t('addApptTitle');
    if (saveBtn) saveBtn.innerText = t('saveAppt');
    if (!opts.keepOpen) closeModal('appt-form-modal');
}

export function saveAppointment() {
    const lang = getLang();
    const date = document.getElementById('appt-date-input')?.value;
    const time = document.getElementById('appt-time-input')?.value;
    const note = document.getElementById('appt-note-input')?.value.trim() || '';
    if (!date || !time) {
        showToast(t('toastEnterAppt', {}, lang), '⚠️');
        return;
    }
    let list = getAppointments();
    if (uiState.editingApptId) {
        list = list.map(a => a.id === uiState.editingApptId ? { ...a, date, time, note } : a);
        showToast(t('toastApptUpdated', {}, lang), '✏️');
    } else {
        list.push({ id: 'appt_' + Date.now(), date, time, note });
        showToast(t('toastApptSaved', {}, lang), '🩺');
    }
    safeSet('wellness_appointments', JSON.stringify(list));
    resetApptForm();
    renderApptList();
    uiShell.updateApptAlert();
    uiShell.renderUpcoming();
}

export function editAppointment(id) {
    const a = getAppointments().find(x => x.id === id);
    if (!a) return;
    uiState.editingApptId = id;
    const dateInp = document.getElementById('appt-date-input');
    const timeInp = document.getElementById('appt-time-input');
    const noteInp = document.getElementById('appt-note-input');
    const titleEl = document.getElementById('appt-form-title');
    const saveBtn = document.getElementById('btn-save-appt');
    if (dateInp) dateInp.value = a.date;
    if (timeInp) timeInp.value = a.time;
    if (noteInp) noteInp.value = a.note || '';
    if (titleEl) titleEl.innerText = t('editApptTitle');
    if (saveBtn) saveBtn.innerText = t('saveChanges');
    openModal('appt-form-modal');
}

export function deleteAppointment(id) {
    uiShell.showCustomConfirm(t('deleteApptTitle'), t('deleteApptText'), () => {
        const list = getAppointments().filter(a => a.id !== id);
        safeSet('wellness_appointments', JSON.stringify(list));
        showToast(t('toastApptDeleted'), '🗑️');
        resetApptForm();
        renderApptList();
        uiShell.updateApptAlert();
        uiShell.renderUpcoming();
    });
}

export function renderApptList() {
    const container = document.getElementById('appt-list-container');
    if (!container) return;
    const now = new Date();
    const todayKey = getDateKey(now);
    const lang = getLang();
    const dict = getDict(lang);
    const all = getAppointments().map(a => ({ a, dt: apptDateTime(a) }));
    const upcoming = all.filter(x => x.dt >= now).sort((x, y) => x.dt - y.dt);
    const past = all.filter(x => x.dt < now).sort((x, y) => y.dt - x.dt);

    const item = (x, isPast) => {
        const rel = isPast ? '' : `<span class="t-caption font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-2.5 py-0.5 rounded-md">${esc(relDays(daysBetween(todayKey, x.dt), lang))}</span>`;
        return `
            <div data-appt-id="${esc(x.a.id)}" class="bg-[var(--bg-subtle)] p-3 rounded-2xl border border-[var(--border-subtle)] flex justify-between items-start gap-2.5 transition hover:border-[var(--color-primary)] ${isPast ? 'opacity-65' : ''}">
                <div class="flex-1 min-w-0 cursor-pointer space-y-1.5" role="button" tabindex="0" data-action="edit-appt" data-id="${esc(x.a.id)}">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="t-caption font-bold tabular-nums bg-indigo-100 dark:bg-indigo-900/60 text-[var(--color-primary-text)] dark:text-indigo-300 px-2.5 py-0.5 rounded-md"><bdi>${esc(dayLabel(x.dt, dict.dayNames))}/${x.dt.getFullYear()} • ${esc(x.a.time)}</bdi></span>
                        ${rel}
                    </div>
                    <p class="t-body font-semibold leading-relaxed"><bdi>${esc(x.a.note || t('defaultApptName', {}, lang))}</bdi></p>
                    <span class="t-caption">${esc(t('tapToEdit', {}, lang))}</span>
                </div>
                <button type="button" data-action="delete-appt" data-id="${esc(x.a.id)}" aria-label="${esc(t('deleteApptTitle', {}, lang))}" class="icon-btn shrink-0 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                    ${ICONS.trash}
                </button>
            </div>`;
    };

    if (all.length === 0) {
        container.innerHTML = `<div class="p-6 text-center t-caption bg-[var(--bg-subtle)] rounded-2xl space-y-2"><div class="text-[var(--color-primary-text)] dark:text-indigo-300">${ICONS.emptyAppts}</div><div>${esc(t('noAppts', {}, lang))}</div></div>`;
        return;
    }
    let html = '';
    if (upcoming.length) html += `<h4 class="section-title mb-2">${esc(t('upcomingAppts', {}, lang))}</h4>` + upcoming.map(x => item(x, false)).join('');
    if (past.length) html += `<h4 class="section-title pt-2 mb-2">${esc(t('pastAppts', {}, lang))}</h4>` + past.map(x => item(x, true)).join('');
    container.innerHTML = html;
}

export function focusApptCard(apptId) {
    if (!apptId) return false;
    const container = document.getElementById('appt-list-container');
    if (!container) return false;
    const cards = Array.from(container.querySelectorAll('[data-appt-id]'));
    const card = cards.find(el => el.dataset && el.dataset.apptId === apptId);
    if (!card) return false;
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

export function renderMetricTypePicker(selectedType, lang = getLang(), dict = getDict(lang)) {
    const picker = typeof document !== 'undefined' ? document.getElementById('metric-type-picker') : null;
    const sel = typeof document !== 'undefined' ? document.getElementById('metric-type-input') : null;
    const active = METRIC_TYPES.includes(selectedType) ? selectedType : (METRIC_TYPES.includes(sel?.value) ? sel.value : 'bp');
    if (sel && sel.value !== active) sel.value = active;
    if (!picker) return;
    picker.innerHTML = METRIC_TYPES.map(k => {
        const isSelected = k === active;
        const label = (dict.metricTypes && dict.metricTypes[k]) || k;
        const unit = METRIC_UNITS[k] || '';
        return `<button type="button" role="radio" aria-checked="${isSelected ? 'true' : 'false'}" data-action="pick-metric-type" data-value="${esc(k)}" class="metric-type-tile${isSelected ? ' is-active' : ''}">
            <span class="metric-icon-badge metric-tone-${esc(k)}" aria-hidden="true">${metricIconSvg(k, 'w-5 h-5')}</span>
            <span class="t-caption font-extrabold text-[var(--text-main)] text-center leading-tight">${esc(label)}</span>
            <span class="metric-type-tile-unit" dir="ltr">${esc(unit)}</span>
        </button>`;
    }).join('');
}

export function selectMetricType(type) {
    const clean = METRIC_TYPES.includes(type) ? type : 'bp';
    const sel = document.getElementById('metric-type-input');
    if (sel) sel.value = clean;
    updateMetricPlaceholder();
}

export function renderMetricsFilterChips(lang = getLang(), dict = getDict(lang)) {
    const rail = typeof document !== 'undefined' ? document.getElementById('metrics-filter-chips') : null;
    if (!rail) return;
    const active = METRIC_TYPES.includes(uiState.metricsFilter) ? uiState.metricsFilter : 'all';
    const allBtn = `<button type="button" data-action="pick-metrics-filter" data-value="all" aria-pressed="${active === 'all' ? 'true' : 'false'}" class="chip metric-filter-chip${active === 'all' ? ' is-active' : ''}">
        <span class="metric-filter-chip-icon" aria-hidden="true">${ICONS.layers}</span>
        <span>${esc(t('metricFilterAll', {}, lang))}</span>
    </button>`;
    const metricBtns = METRIC_TYPES.map(k => {
        const isSelected = active === k;
        const label = (dict.metricTypes && dict.metricTypes[k]) || k;
        return `<button type="button" data-action="pick-metrics-filter" data-value="${esc(k)}" aria-pressed="${isSelected ? 'true' : 'false'}" class="chip metric-filter-chip${isSelected ? ' is-active' : ''}">
            <span class="metric-filter-chip-icon" aria-hidden="true">${metricIconSvg(k, 'w-4 h-4')}</span>
            <span>${esc(label)}</span>
        </button>`;
    }).join('');
    rail.innerHTML = allBtn + metricBtns;
}

export function selectMetricsFilter(val) {
    const clean = METRIC_TYPES.includes(val) ? val : 'all';
    uiState.metricsFilter = clean;
    const filterSel = document.getElementById('metrics-filter-type');
    if (filterSel) filterSel.value = clean;
    renderMetricsFilterChips();
    renderMetricsList();
}

function prepareMetricFormInputs(lang, dict) {
    const sel = document.getElementById('metric-type-input');
    if (sel) {
        sel.innerHTML = METRIC_TYPES.map(k => `<option value="${k}">${esc((dict.metricTypes && dict.metricTypes[k]) || k)} (${esc(METRIC_UNITS[k])})</option>`).join('');
        if (!METRIC_TYPES.includes(sel.value)) sel.value = 'bp';
    }
    const now = new Date();
    const dateInp = document.getElementById('metric-date-input');
    const timeInp = document.getElementById('metric-time-input');
    const valInp = document.getElementById('metric-value-input');
    const noteInp = document.getElementById('metric-note-input');
    if (dateInp) dateInp.value = getDateKey(uiState.currentDate);
    if (timeInp) timeInp.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (valInp) valInp.value = '';
    if (noteInp) noteInp.value = '';
    updateMetricPlaceholder();
}

export function openMetricSheet() {
    const lang = getLang();
    const dict = getDict(lang);
    prepareMetricFormInputs(lang, dict);
    openModal('metric-form-modal');
}

export function closeMetricSheet() {
    const valInp = document.getElementById('metric-value-input');
    const noteInp = document.getElementById('metric-note-input');
    if (valInp) valInp.value = '';
    if (noteInp) noteInp.value = '';
    closeModal('metric-form-modal');
}

export function initMetricsView() {
    const lang = getLang();
    const dict = getDict(lang);
    prepareMetricFormInputs(lang, dict);
    const filterSel = document.getElementById('metrics-filter-type');
    if (filterSel) {
        filterSel.innerHTML = `<option value="all">${esc(t('metricFilterAll', {}, lang))}</option>` +
            METRIC_TYPES.map(k => `<option value="${k}">${esc((dict.metricTypes && dict.metricTypes[k]) || k)}</option>`).join('');
        filterSel.value = METRIC_TYPES.includes(uiState.metricsFilter) ? uiState.metricsFilter : 'all';
        uiState.metricsFilter = filterSel.value;
    }
    renderMetricsFilterChips(lang, dict);
    renderMetricsList();
}

export function updateMetricPlaceholder() {
    const sel = document.getElementById('metric-type-input');
    const valInp = document.getElementById('metric-value-input');
    if (!sel) return;
    const lang = getLang();
    const dict = getDict(lang);
    const type = METRIC_TYPES.includes(sel.value) ? sel.value : 'bp';
    if (valInp) {
        valInp.placeholder = (dict.metricPlaceholders && dict.metricPlaceholders[type]) || '';
    }
    const preview = document.getElementById('metric-type-preview');
    if (preview) {
        preview.className = `metric-icon-badge metric-tone-${type}`;
        preview.innerHTML = metricIconSvg(type, 'w-6 h-6');
    }
    renderMetricTypePicker(type, lang, dict);
}

export function saveMetric() {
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
    closeMetricSheet();
    showToast(t('toastMetricSaved', {}, lang), '📊');
    renderMetricsList();
}

export function deleteMetric(id) {
    uiShell.showCustomConfirm(t('deleteMetricTitle'), t('deleteMetricText'), () => {
        deleteHealthMetric(id);
        showToast(t('toastMetricDeleted'), '🗑️');
        renderMetricsList();
    });
}

function renderMetricsSummary(lang, dict) {
    const box = document.getElementById('metrics-summary-box');
    if (!box) return;
    const tile = (txt) => `<div class="bg-indigo-50/75 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-800/50 rounded-2xl px-3 py-2 t-caption font-bold text-[var(--text-main)] tabular-nums">${esc(txt)}</div>`;

    if (uiState.metricsFilter === 'all') {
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
            return `<div class="bg-indigo-50/75 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-800/50 rounded-2xl px-2.5 py-2 flex items-center gap-2 min-w-0"><span class="metric-icon-badge metric-tone-${esc(k)} !w-8 !h-8" aria-hidden="true">${metricIconSvg(k, 'w-5 h-5')}</span><div class="min-w-0 flex-1 space-y-0.5"><div class="t-caption font-bold truncate">${esc(label)} (${sum.count})</div><div class="t-body font-black text-[var(--color-primary-text)] dark:text-indigo-300 truncate tabular-nums"><bdi>${esc(val)}</bdi></div></div></div>`;
        }).join('');
        return;
    }

    const sum = getMetricsSummary(uiState.metricsFilter);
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

export function renderMetricsList() {
    const container = document.getElementById('metrics-list-container');
    if (!container) return;
    const lang = getLang();
    const dict = getDict(lang);
    renderMetricsSummary(lang, dict);
    const all = getHealthMetrics();
    const list = uiState.metricsFilter === 'all' ? all : all.filter(m => m.type === uiState.metricsFilter);
    if (!list.length) {
        container.innerHTML = `<div class="p-6 text-center t-caption bg-[var(--bg-subtle)] rounded-2xl space-y-2"><div class="text-[var(--color-primary-text)] dark:text-indigo-300">${ICONS.emptyMetrics}</div><div>${esc(t('noMetrics', {}, lang))}</div></div>`;
        return;
    }
    container.innerHTML = list.map(m => `
        <div class="bg-[var(--bg-subtle)] p-3 rounded-2xl border border-[var(--border-subtle)] flex justify-between items-center gap-2.5">
            <div class="flex items-center gap-2.5 flex-1 min-w-0">
                <span class="metric-icon-badge metric-tone-${esc(m.type)}" aria-hidden="true">${metricIconSvg(m.type, 'w-6 h-6')}</span>
                <div class="space-y-0.5 flex-1 min-w-0">
                    <div class="flex items-center gap-1.5 flex-wrap">
                        <span class="t-caption font-bold bg-indigo-100 dark:bg-indigo-900/60 text-[var(--color-primary-text)] dark:text-indigo-300 px-2 py-0.5 rounded-md">${esc((dict.metricTypes && dict.metricTypes[m.type]) || m.type)}</span>
                        <span class="t-body font-black tabular-nums"><bdi>${esc(m.value)} ${esc(m.unit || METRIC_UNITS[m.type] || '')}</bdi></span>
                    </div>
                    <p class="t-caption tabular-nums truncate"><bdi>${esc(fmtKey(m.date))} • ${esc(m.time || '')}</bdi>${m.note ? ` — <bdi>${esc(m.note)}</bdi>` : ''}</p>
                </div>
            </div>
            <button type="button" data-action="delete-metric" data-id="${esc(m.id)}" aria-label="${esc(t('deleteMetricTitle', {}, lang))}" class="icon-btn shrink-0 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                ${ICONS.trash}
            </button>
        </div>
    `).join('');
}

export const MOOD_I18N_KEY = {
    happy: 'moodHappy',
    neutral: 'moodNeutral',
    sad: 'moodSad',
    frustrated: 'moodFrustrated',
    very_bad: 'moodVeryBad',
    exhausted: 'moodExhausted'
};

export function moodLabel(mood, lang = getLang()) {
    return t(MOOD_I18N_KEY[mood] || 'moodNeutral', {}, lang);
}

function renderMoodPicker(selectedMood, lang = getLang()) {
    const grid = document.getElementById('mood-picker-grid');
    if (!grid) return;
    grid.innerHTML = MOOD_STATES.map(m => {
        const active = m === selectedMood;
        const label = moodLabel(m, lang);
        return `
            <button type="button" data-action="select-mood-choice" data-mood="${esc(m)}" aria-pressed="${active ? 'true' : 'false'}" class="mood-choice-btn${active ? ' is-active' : ''}">
                ${moodFaceSvg(m, 'w-9 h-9')}
                <span class="t-caption font-bold text-[var(--text-main)] text-center leading-tight">${esc(label)}</span>
            </button>`;
    }).join('');
}

function prepareMoodFormInputs(preselectedMood) {
    const now = new Date();
    const dateInp = document.getElementById('mood-date-input');
    const timeInp = document.getElementById('mood-time-input');
    const noteInp = document.getElementById('mood-note-input');
    if (dateInp) dateInp.value = getDateKey(uiState.currentDate);
    if (timeInp) timeInp.value = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (noteInp) noteInp.value = '';
    uiState.selectedMood = MOOD_STATES.includes(preselectedMood) ? preselectedMood : 'happy';
    renderMoodPicker(uiState.selectedMood);
}

export function initMoodView() {
    prepareMoodFormInputs(uiState.selectedMood);
    renderMoodView();
}

export function openMoodSheet(preselectedMood) {
    prepareMoodFormInputs(preselectedMood);
    openModal('mood-form-modal');
}

export function closeMoodSheet() {
    const noteInp = document.getElementById('mood-note-input');
    if (noteInp) noteInp.value = '';
    closeModal('mood-form-modal');
}

export function selectMoodChoice(mood) {
    if (!MOOD_STATES.includes(mood)) return;
    uiState.selectedMood = mood;
    renderMoodPicker(mood);
}

export function saveMoodFromSheet() {
    const lang = getLang();
    const mood = uiState.selectedMood;
    if (!MOOD_STATES.includes(mood)) {
        showToast(t('toastSelectMood', {}, lang), '⚠️');
        return;
    }
    const date = document.getElementById('mood-date-input')?.value || getDateKey(new Date());
    const time = document.getElementById('mood-time-input')?.value || '12:00';
    const note = document.getElementById('mood-note-input')?.value.trim() || '';
    addMoodEntry({ mood, date, time, note });
    closeMoodSheet();
    showToast(t('toastMoodSaved', {}, lang), '✅');
    renderMoodView();
    uiShell.renderDailyView?.();
}

export function deleteMood(id) {
    uiShell.showCustomConfirm(t('deleteMoodTitle'), t('deleteMoodText'), () => {
        deleteMoodEntry(id);
        showToast(t('toastMoodDeleted'), '🗑️');
        renderMoodView();
        uiShell.renderDailyView?.();
    });
}

export function renderMoodView() {
    const lang = getLang();
    const now = new Date();
    const bar = document.getElementById('mood-30d-bar');
    if (bar) {
        const buckets = getMoodDayBuckets(30, { now });
        bar.innerHTML = buckets.map(b => {
            const c = b.mood ? (MOOD_COLORS[b.mood]?.bar || '#94a3b8') : '';
            const tip = b.mood
                ? `${fmtKey(b.dateKey)}: ${moodLabel(b.mood, lang)}`
                : fmtKey(b.dateKey);
            const style = c ? `background-color:${c};` : '';
            return `<span class="mood-bar-seg" style="${style}" title="${esc(tip)}" aria-label="${esc(tip)}"></span>`;
        }).join('');
    }

    const counters = document.getElementById('mood-counters');
    if (counters) {
        const counts = computeMoodCounts(30, { now });
        counters.innerHTML = MOOD_STATES.map(m => `
            <div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-xl p-2 flex items-center gap-2 min-w-0">
                ${moodFaceSvg(m, 'w-7 h-7')}
                <div class="min-w-0 flex-1">
                    <div class="t-caption text-[var(--text-muted)] truncate">${esc(moodLabel(m, lang))}</div>
                    <div class="t-body font-black tabular-nums">${counts[m] || 0}</div>
                </div>
            </div>`).join('');
    }

    const supportNote = document.getElementById('mood-support-note');
    if (supportNote) {
        const cutoffMs = now.getTime() - 30 * 86400000;
        const recent = getMoodLog().filter(e => e.ts >= cutoffMs);
        const showSupport = hasConsecutiveMoodDays(recent, 'very_bad', 3);
        supportNote.innerText = showSupport ? t('moodThreeDaysSupport', {}, lang) : '';
        supportNote.classList.toggle('hidden', !showSupport);
    }

    const listBox = document.getElementById('mood-list-container');
    if (!listBox) return;
    const entries = getMoodLog();
    if (!entries.length) {
        listBox.innerHTML = `<div class="p-6 text-center t-caption bg-[var(--bg-subtle)] rounded-2xl space-y-2"><div class="text-[var(--color-primary-text)] dark:text-indigo-300">${ICONS.emptyMood}</div><div>${esc(t('noMoodLogs', {}, lang))}</div></div>`;
        return;
    }

    listBox.innerHTML = entries.map(e => {
        const dt = new Date(e.ts);
        const dk = getDateKey(dt);
        const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        return `
            <div class="bg-[var(--bg-subtle)] p-3 rounded-2xl border border-[var(--border-subtle)] flex items-start justify-between gap-2.5">
                <div class="flex items-start gap-2.5 min-w-0 flex-1">
                    ${moodFaceSvg(e.mood, 'w-10 h-10')}
                    <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span class="t-body font-extrabold text-[var(--text-main)]">${esc(moodLabel(e.mood, lang))}</span>
                            <span class="t-caption text-[var(--text-muted)] tabular-nums"><bdi>${esc(fmtKey(dk))} • ${esc(hhmm)}</bdi></span>
                        </div>
                        ${e.note ? `<p class="t-caption text-[var(--text-main)] leading-relaxed whitespace-pre-wrap"><bdi>${esc(e.note)}</bdi></p>` : ''}
                    </div>
                </div>
                <button type="button" data-action="delete-mood" data-id="${esc(e.id)}" aria-label="${esc(t('deleteMoodTitle', {}, lang))}" class="icon-btn shrink-0 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40">
                    ${ICONS.trash}
                </button>
            </div>`;
    }).join('');
}

