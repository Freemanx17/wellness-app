import { getInventoryStatus } from '../lib/dose.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import { isModuleEnabled } from '../lib/modules.js';
import { daysBetween, esc, medIcon, readArr } from '../lib/storage.js';
import { formatInvChips, isMedCourseEnded, slotLabel, uiState } from './shared.js';
import { updateMedsScannerVisibility } from './scanner.js';

export function updateMedsDrugGuideVisibility() {
    const entry = document.getElementById('meds-drug-guide-entry');
    if (entry) entry.classList.toggle('hidden', !isModuleEnabled('drugGuide'));
    updateMedsScannerVisibility();
}

function updateMedsFilterButtons() {
    ['all', 'active', 'alerts'].forEach(mode => {
        const btn = document.getElementById(`meds-filter-${mode}`);
        if (!btn) return;
        const active = uiState.medsFilter === mode;
        btn.className = `${active ? 'btn-primary' : 'btn-secondary'} text-xs px-3 py-1.5 min-h-[38px]`;
        btn.setAttribute('aria-pressed', String(active));
    });
}

function renderMedListItem(m, lang, dict) {
    let badges = '';
    if (m.strength) {
        badges += `<span class="text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-2 py-0.5 rounded-md">${esc(m.strength)}</span>`;
    }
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

export function setMedsFilter(filter) {
    uiState.medsFilter = filter || 'all';
    renderMedsList();
}

export function renderMedsList() {
    updateMedsDrugGuideVisibility();
    const box = document.getElementById('meds-list');
    if (!box) return;
    const lang = getLang();
    const dict = getDict(lang);
    updateMedsFilterButtons();
    const all = readArr('customMeds').sort((a, b) => a.order - b.order);
    if (all.length === 0) {
        box.innerHTML = `<div class="bg-white dark:bg-slate-900 p-8 rounded-3xl text-center text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 leading-relaxed space-y-3"><div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyMeds}</div><div>${t('noMedsList', {}, lang)}</div></div>`;
        return;
    }

    const q = uiState.medsSearchQuery.trim().toLowerCase();
    const filtered = all.filter(m => {
        if (q) {
            const hay = `${m.name || ''} ${m.dose || ''} ${m.desc || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (uiState.medsFilter === 'active') return !isMedCourseEnded(m);
        if (uiState.medsFilter === 'alerts') return getInventoryStatus(m).hasAlert;
        return true;
    });

    if (filtered.length === 0) {
        box.innerHTML = `<div class="bg-white dark:bg-slate-900 p-6 rounded-3xl text-center text-xs text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800">${esc(t('noMatchingMeds', {}, lang))}</div>`;
        return;
    }

    if (uiState.medsFilter === 'active') {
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
