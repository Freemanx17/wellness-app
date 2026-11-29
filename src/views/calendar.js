import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import { getMedsForDate, getMedsForWeekday, getWeekStart, orderedWeekdays } from '../lib/schedule.js';
import { esc, getDateKey, getStartDate, medIcon, readArr, readJSON } from '../lib/storage.js';
import { uiState } from './shared.js';

export function changeMonth(amount) {
    uiState.calendarDate = new Date(uiState.calendarDate.getFullYear(), uiState.calendarDate.getMonth() + amount, 1);
    renderCalendar();
}

export function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    if (!grid) return;
    grid.innerHTML = '';
    const year = uiState.calendarDate.getFullYear();
    const month = uiState.calendarDate.getMonth();
    const dict = getDict();

    const firstDayIndex = new Date(year, month, 1).getDay();
    const weekStart = getWeekStart();
    const leadBlank = (firstDayIndex - weekStart + 7) % 7;
    const totalDays = new Date(year, month + 1, 0).getDate();
    const todayKey = getDateKey(new Date());
    const startDate = getStartDate();

    const titleEl = document.getElementById('calendar-month-year');
    if (titleEl) titleEl.innerText = `${dict.monthNames[month]} ${year}`;

    const weekdaysEl = document.getElementById('calendar-weekdays');
    if (weekdaysEl && Array.isArray(dict.daysShort)) {
        weekdaysEl.innerHTML = orderedWeekdays(weekStart).map(dow => `<div>${esc(dict.daysShort[dow])}</div>`).join('');
    }

    for (let i = 0; i < leadBlank; i++) {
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
        cell.className = `min-h-[48px] rounded-xl flex flex-col items-center justify-center t-caption font-bold tabular-nums border transition cursor-pointer ${isToday ? 'border-[var(--color-primary)] bg-indigo-50 dark:bg-indigo-950/40 text-[var(--color-primary-text)] dark:text-indigo-300 font-black' : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-main)] hover:border-[var(--color-primary)]'}`;
        cell.dataset.action = 'select-calendar-day';
        cell.dataset.dateKey = key;
        cell.setAttribute('aria-label', `${d} ${dict.monthNames[month]}`);
        cell.innerHTML = `
            <span class="tabular-nums">${d}</span>
            <span class="w-2 h-2 rounded-full mt-1 ${dotClass}${ring}" aria-hidden="true"></span>
        `;
        grid.appendChild(cell);
    }
}

export function renderWeeklyAccordion() {
    const container = document.getElementById('weekly-accordion');
    if (!container) return;
    container.innerHTML = '';
    const lang = getLang();
    const dict = getDict(lang);
    const todayDow = new Date().getDay();

    orderedWeekdays().forEach(dow => {
        const meds = getMedsForWeekday(dow);
        const isToday = dow === todayDow;

        const item = document.createElement('details');
        if (isToday) item.open = true;
        item.className = `card overflow-hidden${isToday ? ' ring-1 ring-[var(--color-primary)]/40' : ''}`;
        const rowsHtml = meds.length
            ? meds.map(m => `
                <div class="flex items-center justify-between gap-3 py-1.5 text-[var(--text-main)]">
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="shrink-0" aria-hidden="true">${medIcon(m)}</span>
                        <span class="t-body font-bold truncate"><bdi>${esc(m.name)}</bdi></span>
                    </div>
                    <span class="t-caption font-semibold text-[var(--color-primary-text)] dark:text-indigo-300 shrink-0 tabular-nums"><bdi>${esc(m.timeStr)} · ${esc(m.dose)}</bdi></span>
                </div>`).join('')
            : `<p class="t-caption py-1">${esc(t('noMedsDayShort', {}, lang))}</p>`;

        item.innerHTML = `
            <summary class="list-row justify-between select-none list-none cursor-pointer">
                <span class="flex items-center gap-2 min-w-0">
                    <span class="t-heading">${esc(dict.dayNames[dow])}</span>
                    ${isToday ? `<span class="px-2 py-0.5 rounded-full bg-indigo-50 dark:bg-indigo-950/50 text-[var(--color-primary-text)] dark:text-indigo-300 t-caption font-bold shrink-0">${esc(t('todayTag', {}, lang))}</span>` : ''}
                </span>
                <span class="flex items-center gap-2 shrink-0">
                    <span class="t-caption font-bold text-[var(--color-primary-text)] dark:text-indigo-300 tabular-nums">${esc(t('medsCountLabel', { n: meds.length }, lang))}</span>
                    <span class="weekly-chev inline-flex text-[var(--text-muted)] transition-transform duration-200" aria-hidden="true">${ICONS.chevronDown}</span>
                </span>
            </summary>
            <div class="px-4 pb-3.5 pt-2 border-t border-[var(--border-subtle)] space-y-1">
                ${rowsHtml}
            </div>
        `;
        container.appendChild(item);
    });

    readArr('customMeds').filter(m => m.schedule && (m.schedule.type === 'monthly' || m.schedule.type === 'interval')).forEach(m => {
        const note = document.createElement('div');
        note.className = 'card p-4 bg-indigo-50/70 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800/50 t-caption font-bold text-indigo-800 dark:text-indigo-200 flex items-center gap-2';
        note.innerHTML = `<span class="shrink-0" aria-hidden="true">${medIcon(m)}</span><span><bdi>${esc(m.name)}</bdi>: ${esc(m.desc || '')}</span>`;
        container.appendChild(note);
    });
}

