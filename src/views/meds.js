import { MED_TYPES } from '../lib/constants.js';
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
        btn.className = active ? 'chip is-active' : 'chip';
        btn.setAttribute('aria-pressed', String(active));
    });
}

function getMedTypeSlug(med) {
    return (med && MED_TYPES[med.type]) ? med.type : 'other';
}

function renderMedListItem(m, lang, dict) {
    const typeSlug = getMedTypeSlug(m);
    const slotTxt = (m.slots || [m.order]).map(x => slotLabel(x)).join(' + ');
    const metaParts = [];
    if (m.dose) metaParts.push(`<bdi>${esc(m.dose)}</bdi>`);
    if (slotTxt) metaParts.push(esc(slotTxt));
    if (m.meal && m.meal !== 'any' && dict.mealModes && dict.mealModes[m.meal]) {
        metaParts.push(esc(dict.mealModes[m.meal]));
    }
    const line2Html = metaParts.join(' · ');

    let badges = '';
    if (m.durationDays && m.startDate) {
        const idx = daysBetween(m.startDate, new Date());
        if (idx >= m.durationDays) badges += `<span class="t-caption font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 rounded-md">${esc(t('medEnded', {}, lang))}</span>`;
        else if (idx < 0) badges += `<span class="t-caption font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded-md">${esc(t('medNotStarted', {}, lang))}</span>`;
    }
    badges += formatInvChips(getInventoryStatus(m), lang);

    const line3Html = badges
        ? `<div class="flex flex-wrap items-center gap-1.5">${badges}</div>`
        : (m.desc ? `<p class="t-caption text-slate-600 dark:text-slate-300 truncate"><bdi>${esc(m.desc)}</bdi></p>` : '');

    return `<div role="button" tabindex="0" data-action="open-detail" data-id="${esc(m.id)}" class="card p-3.5 flex items-center gap-3 cursor-pointer min-h-[68px] hover:border-[var(--color-primary)]/40 transition-colors">
        <div class="med-icon-badge med-type-${esc(typeSlug)}" aria-hidden="true">${medIcon(m)}</div>
        <div class="flex-1 min-w-0 space-y-1">
            <div class="flex items-baseline justify-between gap-2 min-w-0">
                <h4 class="t-body font-bold text-slate-900 dark:text-slate-100 truncate min-w-0"><bdi>${esc(m.name)}</bdi></h4>
                ${m.strength ? `<span class="t-caption font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-2 py-0.5 rounded-md shrink-0 max-w-[40%] truncate"><bdi>${esc(m.strength)}</bdi></span>` : ''}
            </div>
            ${line2Html ? `<p class="t-caption font-medium text-[var(--color-primary)] dark:text-indigo-300 truncate">${line2Html}</p>` : ''}
            ${line3Html}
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
        box.innerHTML = `<div class="card p-8 text-center t-body text-slate-600 dark:text-slate-300 leading-relaxed space-y-3">
            <div class="text-[var(--color-primary)] dark:text-indigo-300">${ICONS.emptyMeds}</div>
            <div>${t('noMedsList', {}, lang)}</div>
            <button type="button" data-action="open-add-modal" class="btn-primary mx-auto">${esc(t('addFirstMed', {}, lang))}</button>
        </div>`;
        return;
    }

    const q = uiState.medsSearchQuery.trim().toLowerCase();
    const filtered = all.filter(m => {
        if (q) {
            const hay = `${m.name || ''} ${m.strength || ''} ${m.dose || ''} ${m.desc || ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        if (uiState.medsFilter === 'active') return !isMedCourseEnded(m);
        if (uiState.medsFilter === 'alerts') return getInventoryStatus(m).hasAlert;
        return true;
    });

    if (filtered.length === 0) {
        box.innerHTML = `<div class="card p-6 text-center t-body text-slate-600 dark:text-slate-300 space-y-2"><div class="text-slate-400">${ICONS.emptySearch}</div><div>${esc(t('noMatchingMeds', {}, lang))}</div></div>`;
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
        html += `<details class="card overflow-hidden">
            <summary class="list-row justify-between select-none t-body font-bold text-slate-700 dark:text-slate-200">
                <span class="flex items-center gap-2 min-w-0">
                    <span class="text-slate-500 dark:text-slate-300 shrink-0" aria-hidden="true">${ICONS.package}</span>
                    <span class="truncate">${esc(t('archivedMedsHeader', {}, lang))} (${endedList.length})</span>
                </span>
                <span class="text-slate-500 dark:text-slate-300 shrink-0" aria-hidden="true">${ICONS.chevronDown}</span>
            </summary>
            <div class="p-3 pt-2 space-y-2.5 border-t border-slate-200/70 dark:border-slate-800/70">${endedList.map(m => renderMedListItem(m, lang, dict)).join('')}</div>
        </details>`;
    }
    box.innerHTML = html;
}
