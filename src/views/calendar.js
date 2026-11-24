import { CHIP_ORDER } from '../lib/constants.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { getMedsForDate, getMedsForWeekday } from '../lib/schedule.js';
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
    const totalDays = new Date(year, month + 1, 0).getDate();
    const todayKey = getDateKey(new Date());
    const startDate = getStartDate();

    document.getElementById('calendar-month-year').innerText = `${dict.monthNames[month]} ${year}`;

    for (let i = 0; i < firstDayIndex; i++) {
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
        cell.className = `min-h-[48px] rounded-2xl flex flex-col items-center justify-center text-xs font-bold border transition cursor-pointer ${isToday ? 'border-[var(--color-primary)] bg-indigo-50 dark:bg-indigo-950/40 text-[var(--color-primary)] dark:text-indigo-300' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 text-slate-800 dark:text-slate-100 hover:border-[var(--color-primary)]'}`;
        cell.dataset.action = 'select-calendar-day';
        cell.dataset.dateKey = key;
        cell.setAttribute('aria-label', `${d} ${dict.monthNames[month]}`);
        cell.innerHTML = `
            <span>${d}</span>
            <span class="w-2.5 h-2.5 rounded-full mt-1 ${dotClass}${ring}" aria-hidden="true"></span>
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

    CHIP_ORDER.forEach(dow => {
        const meds = getMedsForWeekday(dow);

        const item = document.createElement('div');
        item.className = 'bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-4 shadow-sm';
        item.innerHTML = `
            <div class="flex justify-between items-center font-bold text-xs text-slate-800 dark:text-slate-100">
                <span>📅 ${esc(dict.dayNames[dow])}</span>
                <span class="text-[var(--color-primary)] dark:text-indigo-300 text-xs font-bold">${esc(t('medsCountLabel', { n: meds.length }, lang))}</span>
            </div>
            <div class="mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                ${meds.map(m => `<div class="text-xs flex justify-between gap-2 text-slate-700 dark:text-slate-200"><span>${medIcon(m)} ${esc(m.name)}</span><span class="text-[var(--color-primary)] dark:text-indigo-300 font-medium">${esc(m.timeStr)} - ${esc(m.dose)}</span></div>`).join('')}
            </div>
        `;
        container.appendChild(item);
    });

    readArr('customMeds').filter(m => m.schedule && (m.schedule.type === 'monthly' || m.schedule.type === 'interval')).forEach(m => {
        const note = document.createElement('div');
        note.className = 'bg-indigo-50 dark:bg-indigo-950/30 rounded-3xl border border-indigo-200 dark:border-indigo-800/50 p-4 text-xs font-bold text-indigo-800 dark:text-indigo-200';
        note.innerText = `${medIcon(m)} ${m.name}: ${m.desc}`;
        container.appendChild(note);
    });
}
