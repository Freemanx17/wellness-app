import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import {
    addHealthMetric,
    deleteHealthMetric,
    getHealthMetrics,
    getMetricsSummary,
    METRIC_TYPES,
    METRIC_UNITS
} from '../lib/modules.js';
import { apptDateTime, getAppointments } from '../lib/schedule.js';
import { dayLabel, daysBetween, esc, fmtKey, getDateKey, readArr, relDays, safeSet } from '../lib/storage.js';
import { showToast, uiShell, uiState, applyHighlightEffect } from './shared.js';

export function initNotesView() {
    document.getElementById('note-date-input').value = getDateKey(uiState.currentDate);
    resetNoteForm();
    renderNotesList();
}

export function saveStructuredNote() {
    const lang = getLang();
    const dateVal = document.getElementById('note-date-input').value;
    const textVal = document.getElementById('note-text-input').value.trim();

    if (!dateVal || !textVal) {
        showToast(t('toastEnterNote', {}, lang), '⚠️');
        return;
    }

    let notesList = readArr('wellness_structured_notes');

    if (uiState.editingNoteId) {
        notesList = notesList.map(n => n.id === uiState.editingNoteId ? { ...n, date: dateVal, text: textVal, updatedAt: Date.now() } : n);
        showToast(t('toastNoteUpdated', {}, lang), '✏️');
    } else {
        notesList.push({ id: 'note_' + Date.now(), date: dateVal, text: textVal, createdAt: Date.now() });
        showToast(t('toastNoteSaved', {}, lang), '✅');
    }

    safeSet('wellness_structured_notes', JSON.stringify(notesList));
    resetNoteForm();
    renderNotesList();
}

export function editNote(id) {
    const note = readArr('wellness_structured_notes').find(n => n.id === id);
    if (!note) return;

    uiState.editingNoteId = id;
    document.getElementById('note-date-input').value = note.date;
    document.getElementById('note-text-input').value = note.text;
    document.getElementById('note-form-title').innerText = t('editNoteTitle');
    document.getElementById('btn-save-note').innerText = t('saveChanges');
    document.getElementById('btn-cancel-edit').classList.remove('hidden');
}

export function deleteNote(id) {
    uiShell.showCustomConfirm(t('deleteNoteTitle'), t('deleteNoteText'), () => {
        const notesList = readArr('wellness_structured_notes').filter(n => n.id !== id);
        safeSet('wellness_structured_notes', JSON.stringify(notesList));
        showToast(t('toastNoteDeleted'), '🗑️');
        resetNoteForm();
        renderNotesList();
    });
}

export function resetNoteForm() {
    uiState.editingNoteId = null;
    document.getElementById('note-text-input').value = '';
    document.getElementById('note-form-title').innerText = t('addNoteTitle');
    document.getElementById('btn-save-note').innerText = t('saveNote');
    document.getElementById('btn-cancel-edit').classList.add('hidden');
}

export function renderNotesList() {
    const container = document.getElementById('notes-list-container');
    if (!container) return;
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

export function initApptView() {
    resetApptForm();
    renderApptList();
}

export function resetApptForm() {
    uiState.editingApptId = null;
    document.getElementById('appt-date-input').value = getDateKey(new Date());
    document.getElementById('appt-time-input').value = '09:00';
    document.getElementById('appt-note-input').value = '';
    document.getElementById('appt-form-title').innerText = t('addApptTitle');
    document.getElementById('btn-save-appt').innerText = t('saveAppt');
    document.getElementById('btn-cancel-appt').classList.add('hidden');
}

export function saveAppointment() {
    const lang = getLang();
    const date = document.getElementById('appt-date-input').value;
    const time = document.getElementById('appt-time-input').value;
    const note = document.getElementById('appt-note-input').value.trim();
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
    document.getElementById('appt-date-input').value = a.date;
    document.getElementById('appt-time-input').value = a.time;
    document.getElementById('appt-note-input').value = a.note || '';
    document.getElementById('appt-form-title').innerText = t('editApptTitle');
    document.getElementById('btn-save-appt').innerText = t('saveChanges');
    document.getElementById('btn-cancel-appt').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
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
        const rel = isPast ? '' : `<span class="text-xs font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-md">${esc(relDays(daysBetween(todayKey, x.dt), lang))}</span>`;
        return `
            <div data-appt-id="${esc(x.a.id)}" class="bg-slate-50 dark:bg-slate-800/80 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 flex justify-between items-start gap-3 ${isPast ? 'opacity-65' : ''}">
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

export function initMetricsView() {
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
        filterSel.value = METRIC_TYPES.includes(uiState.metricsFilter) ? uiState.metricsFilter : 'all';
        uiState.metricsFilter = filterSel.value;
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
    renderMetricsList();
}

export function updateMetricPlaceholder() {
    const sel = document.getElementById('metric-type-input');
    const valInp = document.getElementById('metric-value-input');
    if (!sel || !valInp) return;
    const dict = getDict();
    valInp.placeholder = (dict.metricPlaceholders && dict.metricPlaceholders[sel.value]) || '';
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
    document.getElementById('metric-value-input').value = '';
    document.getElementById('metric-note-input').value = '';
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
    const tile = (txt) => `<div class="bg-indigo-50/75 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-800/50 rounded-2xl px-3 py-2 font-bold text-slate-800 dark:text-slate-100">${esc(txt)}</div>`;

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
            return `<div class="bg-indigo-50/75 dark:bg-indigo-950/35 border border-indigo-200/70 dark:border-indigo-800/50 rounded-2xl px-3 py-2 space-y-0.5"><div class="text-[11px] font-bold text-slate-600 dark:text-slate-300 truncate">${esc(label)} (${sum.count})</div><div class="font-black text-[var(--color-primary)] dark:text-indigo-300 truncate">${esc(val)}</div></div>`;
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
