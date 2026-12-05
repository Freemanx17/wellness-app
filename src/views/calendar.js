import { getDoseMeta } from '../lib/dose.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import { dayRingModel, describeMedSchedule, getMedsForDate, getMedsForWeekday, getWeekStart, orderedWeekdays } from '../lib/schedule.js';
import { closeModal, openModal } from '../lib/scrollLock.js';
import { esc, getDateKey, getStartDate, isValidYMD, medIcon, readArr, readJSON } from '../lib/storage.js';
import { uiShell, uiState } from './shared.js';

export { dayRingModel };

const MAX_CALENDAR_CELLS = 42;

export function changeMonth(amount) {
    uiState.calendarDate = new Date(uiState.calendarDate.getFullYear(), uiState.calendarDate.getMonth() + amount, 1);
    renderCalendar();
}

export function formatCalendarDayAria(dayNum, monthName, model, lang = getLang()) {
    if (!model || model.total <= 0) {
        return t('calendarDayAriaEmpty', { day: dayNum, month: monthName }, lang);
    }
    const base = t('calendarDayAria', {
        day: dayNum,
        month: monthName,
        done: model.done,
        total: model.total
    }, lang);
    let statusText = '';
    if (model.status === 'complete') statusText = t('legendDone', {}, lang);
    else if (model.status === 'missed') statusText = t('calendarDoseMissed', {}, lang);
    else if (model.status === 'partial') statusText = t('legendPartial', {}, lang);
    else statusText = t('legendScheduled', {}, lang);

    const extras = [statusText];
    if (model.isToday) extras.push(t('calendarTodayNote', {}, lang));
    if (model.isMonthly) extras.push(t('calendarMonthlyBadge', {}, lang));
    return `${base} (${extras.join(' · ')})`;
}

export function renderCalendar() {
    const grid = document.getElementById('calendar-grid');
    if (!grid) return;
    grid.innerHTML = '';
    const year = uiState.calendarDate.getFullYear();
    const month = uiState.calendarDate.getMonth();
    const lang = getLang();
    const dict = getDict(lang);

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

    let renderedCells = 0;
    for (let i = 0; i < leadBlank && renderedCells < MAX_CALENDAR_CELLS; i++) {
        const spacer = document.createElement('div');
        spacer.setAttribute('aria-hidden', 'true');
        grid.appendChild(spacer);
        renderedCells++;
    }

    for (let d = 1; d <= totalDays && renderedCells < MAX_CALENDAR_CELLS; d++) {
        const tempDate = new Date(year, month, d);
        const key = getDateKey(tempDate);
        const meds = getMedsForDate(tempDate, { startDate });
        const state = meds.length ? readJSON(`meds_${key}`, {}) : {};
        const done = meds.filter(m => state[m.key || m.id]).length;
        const model = dayRingModel({
            total: meds.length,
            done,
            dateKey: key,
            todayKey,
            isMonthly: meds.some(m => m.schedule && m.schedule.type === 'monthly')
        });

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = `cal-day-cell min-h-[48px] rounded-xl flex items-center justify-center relative transition cursor-pointer${model.isToday ? ' cal-day-today' : ''}`;
        cell.dataset.action = 'select-calendar-day';
        cell.dataset.dateKey = key;
        cell.dataset.status = model.status;
        if (model.isToday) cell.setAttribute('aria-current', 'date');
        cell.setAttribute('aria-label', formatCalendarDayAria(d, dict.monthNames[month], model, lang));

        const ringStyle = model.status === 'partial' ? ` style="--ring-deg:${model.deg}deg"` : '';
        const badgeHtml = model.total > 0
            ? `<span class="cal-day-badge tabular-nums" aria-hidden="true">${model.total}</span>`
            : '';
        const monthlyDotHtml = model.isMonthly
            ? '<span class="cal-day-monthly-dot" aria-hidden="true"></span>'
            : '';

        cell.innerHTML = `
            <span class="cal-day-ring cal-day-ring--${model.status}${model.isMonthly ? ' cal-day-ring--monthly' : ''}"${ringStyle} aria-hidden="true">
                <span class="cal-day-core">
                    <span class="cal-day-num tabular-nums">${d}</span>
                </span>
            </span>
            ${badgeHtml}
            ${monthlyDotHtml}
        `;
        grid.appendChild(cell);
        renderedCells++;
    }
}

export function openCalendarDaySheet(dateKey) {
    if (!isValidYMD(dateKey)) return;
    const modal = document.getElementById('calendar-day-modal');
    if (!modal) return;
    uiState.calendarSelectedDateKey = dateKey;

    const [yy, mm, dd] = dateKey.split('-').map(Number);
    const tempDate = new Date(yy, mm - 1, dd);
    const lang = getLang();
    const dict = getDict(lang);
    const todayKey = getDateKey(new Date());
    const startDate = getStartDate();
    const meds = getMedsForDate(tempDate, { startDate });
    const state = meds.length ? readJSON(`meds_${dateKey}`, {}) : {};
    const done = meds.filter(m => state[m.key || m.id]).length;
    const model = dayRingModel({
        total: meds.length,
        done,
        dateKey,
        todayKey,
        isMonthly: meds.some(m => m.schedule && m.schedule.type === 'monthly')
    });

    const titleEl = document.getElementById('calendar-day-title');
    if (titleEl) {
        const dayName = dict.dayNames[tempDate.getDay()] || '';
        const monthName = dict.monthNames[tempDate.getMonth()] || '';
        const sep = lang === 'ar' ? '، ' : ', ';
        titleEl.innerText = `${dayName}${sep}${dd} ${monthName} ${yy}`;
    }

    const subEl = document.getElementById('calendar-day-subtitle');
    if (subEl) {
        const summary = model.total > 0
            ? t('calendarDaySummary', { done: model.done, total: model.total }, lang)
            : t('calendarDayEmpty', {}, lang);
        subEl.innerText = model.isToday ? `${summary} • ${t('calendarTodayNote', {}, lang)}` : summary;
    }

    const bodyEl = document.getElementById('calendar-day-body');
    if (bodyEl) {
        if (meds.length === 0) {
            bodyEl.innerHTML = `<div class="p-4 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-center t-caption font-bold text-[var(--text-muted)]">${esc(t('calendarDayEmpty', {}, lang))}</div>`;
        } else {
            bodyEl.innerHTML = meds.map(m => {
                const medKey = m.key || m.id;
                const isTaken = Boolean(state[medKey]);
                const meta = getDoseMeta(dateKey, medKey);
                let pillLabel = t('calendarDoseScheduled', {}, lang);
                let pillCls = 'bg-slate-100 dark:bg-slate-800 text-[var(--text-muted)] border-[var(--border-subtle)]';
                if (isTaken) {
                    const takenTime = meta && meta.takenAt ? ` (${meta.takenAt})` : '';
                    pillLabel = `${t('calendarDoseTaken', {}, lang)}${takenTime}`;
                    pillCls = 'bg-[var(--color-success-bg)] text-[var(--color-success)] border-[var(--color-success-border)]';
                } else if (meta && meta.status === 'skipped') {
                    pillLabel = t('calendarDoseSkipped', {}, lang);
                    pillCls = 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border-[var(--border-subtle)]';
                } else if (dateKey < todayKey) {
                    pillLabel = t('calendarDoseMissed', {}, lang);
                    pillCls = 'bg-[var(--color-danger-bg)] text-[var(--color-danger)] border-[var(--color-danger-border)]';
                }
                const monthlyTag = m.schedule && m.schedule.type === 'monthly'
                    ? `<span class="px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 t-caption font-bold shrink-0">${esc(t('calendarMonthlyBadge', {}, lang))}</span>`
                    : '';
                return `
                    <div class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex items-center justify-between gap-2.5">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <span class="text-xl shrink-0" aria-hidden="true">${medIcon(m)}</span>
                            <div class="min-w-0">
                                <div class="flex items-center gap-1.5 min-w-0">
                                    <span class="t-body font-extrabold text-[var(--text-main)] truncate"><bdi>${esc(m.name)}</bdi></span>
                                    ${monthlyTag}
                                </div>
                                <div class="t-caption text-[var(--text-muted)] tabular-nums truncate"><bdi>${esc(m.timeStr || '')} · ${esc(m.dose || '')}</bdi></div>
                            </div>
                        </div>
                        <span class="px-2.5 py-1 rounded-full border t-caption font-extrabold shrink-0 tabular-nums ${pillCls}">${esc(pillLabel)}</span>
                    </div>
                `;
            }).join('');
        }
    }

    const openBtn = document.getElementById('calendar-day-open-btn');
    if (openBtn) openBtn.dataset.dateKey = dateKey;

    openModal('calendar-day-modal');
}

export function closeCalendarDaySheet() {
    closeModal('calendar-day-modal');
}

export function openCalendarDayInDaily(dateKey = uiState.calendarSelectedDateKey) {
    if (!isValidYMD(dateKey)) return;
    const [yy, mm, dd] = dateKey.split('-').map(Number);
    uiState.currentDate = new Date(yy, mm - 1, dd);
    closeCalendarDaySheet();
    if (typeof uiShell.switchView === 'function') uiShell.switchView('daily');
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
        const summary = describeMedSchedule(m, lang) || m.desc || '';
        note.innerHTML = `<span class="shrink-0" aria-hidden="true">${medIcon(m)}</span><span><bdi>${esc(m.name)}</bdi>: ${esc(summary)}</span>`;
        container.appendChild(note);
    });
}

