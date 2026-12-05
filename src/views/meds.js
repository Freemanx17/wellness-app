import { DEFAULT_TIMES, MED_TYPES } from '../lib/constants.js';
import { getDoseMeta, getInventoryStatus } from '../lib/dose.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import { getCachedPrimaryThumb } from '../lib/media.js';
import { isModuleEnabled } from '../lib/modules.js';
import { describeMedSchedule, expandSlots, medOccursOn } from '../lib/schedule.js';
import { daysBetween, esc, getDateKey, getStartDate, medIcon, readArr, readJSON, safeGet, safeSet } from '../lib/storage.js';
import { formatInvChips, isMedCourseEnded, slotLabel, uiState } from './shared.js';
import { updateMedsScannerVisibility } from './scanner.js';

export const MEDS_SORT_KEY = 'wellness_meds_sort';
export const VALID_MEDS_SORTS = ['newest', 'oldest', 'name', 'nextDose'];

const MEDS_SORT_META = [
    { value: 'newest', i18nKey: 'medsSortNewest', icon: ICONS.sparkles },
    { value: 'oldest', i18nKey: 'medsSortOldest', icon: ICONS.clock },
    { value: 'name', i18nKey: 'medsSortName', icon: ICONS.type },
    { value: 'nextDose', i18nKey: 'medsSortNextDose', icon: ICONS.bell }
];

export function getMedsSort(customStore) {
    const val = safeGet(MEDS_SORT_KEY, 'newest', customStore);
    return VALID_MEDS_SORTS.includes(val) ? val : 'newest';
}

export function renderMedsSortDropdown(sortMode = getMedsSort(), lang = getLang()) {
    if (typeof document === 'undefined') return;
    const clean = VALID_MEDS_SORTS.includes(sortMode) ? sortMode : 'newest';
    const currentMeta = MEDS_SORT_META.find(m => m.value === clean) || MEDS_SORT_META[0];
    const labelEl = document.getElementById('meds-sort-label');
    if (labelEl) labelEl.innerText = t(currentMeta.i18nKey, {}, lang);
    const menuEl = document.getElementById('meds-sort-menu');
    if (!menuEl) return;
    menuEl.innerHTML = MEDS_SORT_META.map(opt => {
        const active = opt.value === clean;
        return `<button type="button" role="option" aria-selected="${active ? 'true' : 'false'}" data-action="pick-meds-sort" data-value="${esc(opt.value)}" class="neu-dropdown-option${active ? ' is-active' : ''}">
            <span class="neu-dropdown-option-icon" aria-hidden="true">${opt.icon}</span>
            <span class="flex-1 truncate">${esc(t(opt.i18nKey, {}, lang))}</span>
            <span class="neu-dropdown-option-check" aria-hidden="true">${active ? ICONS.check : ''}</span>
        </button>`;
    }).join('');
}

export function closeMedsSortMenu() {
    if (typeof document === 'undefined') return false;
    const menuEl = document.getElementById('meds-sort-menu');
    const triggerEl = document.getElementById('meds-sort-trigger');
    const wasOpen = Boolean(menuEl && !menuEl.classList?.contains('hidden'));
    if (menuEl) menuEl.classList?.add('hidden');
    if (triggerEl) triggerEl.setAttribute?.('aria-expanded', 'false');
    return wasOpen;
}

export function toggleMedsSortMenu(forceOpen) {
    if (typeof document === 'undefined') return false;
    const menuEl = document.getElementById('meds-sort-menu');
    const triggerEl = document.getElementById('meds-sort-trigger');
    if (!menuEl) return false;
    const isCurrentlyOpen = !menuEl.classList.contains('hidden');
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : !isCurrentlyOpen;
    if (nextOpen) renderMedsSortDropdown();
    menuEl.classList.toggle('hidden', !nextOpen);
    if (triggerEl) triggerEl.setAttribute('aria-expanded', String(nextOpen));
    return nextOpen;
}

export function selectMedsSortOption(mode) {
    closeMedsSortMenu();
    return setMedsSort(mode);
}

export function setMedsSort(mode, customStore) {
    const clean = VALID_MEDS_SORTS.includes(mode) ? mode : 'newest';
    safeSet(MEDS_SORT_KEY, clean, { store: customStore });
    if (typeof document !== 'undefined') renderMedsList();
    return clean;
}

function medCreationOrder(med, fallbackIdx = 0) {
    if (med && Number.isFinite(med.createdAt)) return med.createdAt;
    const match = String(med?.id || '').match(/(\d{10,})/);
    if (match) return parseInt(match[1], 10);
    return fallbackIdx;
}

function nextDoseTimestamp(med, { now = new Date(), store, startDate } = {}) {
    if (!med || typeof med !== 'object') return Infinity;
    const sDate = startDate ?? getStartDate(store, now);
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = getDateKey(today);
    const nowMins = now.getHours() * 60 + now.getMinutes();

    for (let i = 0; i <= 366; i++) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        const dk = getDateKey(d);
        if (dk < sDate) continue;
        if (!medOccursOn(med, d)) continue;
        const slots = expandSlots(med);
        if (!slots.length) continue;

        const dayState = i === 0 ? readJSON(`meds_${todayKey}`, {}, store) : {};
        const candidates = slots
            .filter(sl => {
                if (i !== 0) return true;
                const mk = sl.key || sl.id;
                if (dayState[mk]) return false;
                const dm = getDoseMeta(todayKey, mk, store);
                if (dm && dm.status === 'skipped') return false;
                return true;
            })
            .map(sl => {
                const [hh, mm] = String(sl.time || DEFAULT_TIMES[sl.order] || '08:00').split(':').map(Number);
                const mins = (Number.isFinite(hh) ? hh : 8) * 60 + (Number.isFinite(mm) ? mm : 0);
                return { mins };
            })
            .sort((a, b) => a.mins - b.mins);

        if (!candidates.length) continue;
        if (i === 0) {
            const upcoming = candidates.find(c => c.mins >= nowMins) || candidates[0];
            return d.getTime() + upcoming.mins * 60000;
        }
        return d.getTime() + candidates[0].mins * 60000;
    }
    return Infinity;
}

export function sortMedsList(meds, mode = 'newest', { now = new Date(), store, startDate, lang = 'ar' } = {}) {
    const cleanMode = VALID_MEDS_SORTS.includes(mode) ? mode : 'newest';
    const items = (Array.isArray(meds) ? meds : []).map((item, idx) => ({
        item,
        idx,
        created: medCreationOrder(item, idx),
        startKey: typeof item?.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.startDate) ? item.startDate : '',
        nextTs: cleanMode === 'nextDose' ? nextDoseTimestamp(item, { now, store, startDate }) : 0
    }));

    items.sort((a, b) => {
        if (cleanMode === 'oldest') {
            const sa = a.startKey || '9999-99-99';
            const sb = b.startKey || '9999-99-99';
            if (sa !== sb) return sa.localeCompare(sb);
            if (a.created !== b.created) return a.created - b.created;
            return a.idx - b.idx;
        }
        if (cleanMode === 'name') {
            const cmp = String(a.item?.name || '').localeCompare(String(b.item?.name || ''), lang, { sensitivity: 'base' });
            if (cmp !== 0) return cmp;
            return a.idx - b.idx;
        }
        if (cleanMode === 'nextDose') {
            if (a.nextTs !== b.nextTs) return a.nextTs - b.nextTs;
            return a.idx - b.idx;
        }
        // newest (default)
        if (a.startKey !== b.startKey) return b.startKey.localeCompare(a.startKey);
        if (a.created !== b.created) return b.created - a.created;
        return b.idx - a.idx;
    });

    return items.map(x => x.item);
}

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
    const slotTxt = (m.slots || [m.order]).map(x => slotLabel(x, lang)).join(' + ');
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

    const scheduleSummary = describeMedSchedule(m, lang) || m.desc || '';
    const line3Html = badges
        ? `<div class="flex flex-wrap items-center gap-1.5">${badges}</div>`
        : (scheduleSummary ? `<p class="t-caption text-slate-600 dark:text-slate-300 truncate"><bdi>${esc(scheduleSummary)}</bdi></p>` : '');

    const medThumb = getCachedPrimaryThumb('med', m.id);
    const avatarHtml = medThumb
        ? `<img src="${esc(medThumb)}" alt="" class="med-thumb-badge">`
        : `<div class="med-icon-badge med-type-${esc(typeSlug)}" aria-hidden="true">${medIcon(m)}</div>`;

    return `<div role="button" tabindex="0" data-action="open-detail" data-id="${esc(m.id)}" class="card p-3.5 flex items-center gap-3 cursor-pointer min-h-[68px] hover:border-[var(--color-primary)]/40 transition-colors">
        ${avatarHtml}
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
    const sortMode = getMedsSort();
    const sortSel = document.getElementById('meds-sort-select');
    if (sortSel) sortSel.value = sortMode;
    renderMedsSortDropdown(sortMode, lang);
    const all = sortMedsList(readArr('customMeds'), sortMode, { lang });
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
            const scheduleSummary = describeMedSchedule(m, lang) || m.desc || '';
            const hay = `${m.name || ''} ${m.strength || ''} ${m.dose || ''} ${scheduleSummary}`.toLowerCase();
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
