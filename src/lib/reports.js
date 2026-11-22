import { apptDateTime, computeStats, getAppointments } from './schedule.js';
import { fmtKey, getDateKey, getStartDate, getUserName, readArr } from './storage.js';

export const pctOf = (d, t) => (t ? Math.round((d / t) * 100) : 0);

export function buildDoctorReport({ days = 30, now = new Date(), store, startDate } = {}) {
    const sDate = startDate ?? getStartDate(store, now);
    const st = computeStats(days, { now, store, startDate: sDate });
    const name = getUserName(store);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const startAnchor = start < new Date(sDate) ? new Date(sDate) : start;

    const lines = [
        `📋 تقرير الالتزام الدوائي${name ? ' — ' + name : ''}`,
        `الفترة: ${fmtKey(getDateKey(startAnchor))} إلى ${fmtKey(getDateKey(end))}`,
        '━━━━━━━━━━━━',
        '💊 الالتزام بالأدوية'
    ];

    if (!st.T) {
        lines.push('لا توجد جرعات مسجّلة في هذه الفترة.');
    } else {
        lines.push(`• الإجمالي: ${pctOf(st.D, st.T)}% (${st.D} من ${st.T} جرعة)`);
        st.meds.forEach(m => {
            lines.push(`• ${m.name}: ${pctOf(m.d, m.t)}% (${m.d}/${m.t})${m.d < m.t ? ' — فاتت ' + (m.t - m.d) : ''}`);
        });
    }

    const todayKey = getDateKey(now);
    const ap = getAppointments(store).map(a => ({ a, dt: apptDateTime(a) }));
    const past = ap
        .filter(x => x.dt < now && getDateKey(x.dt) >= getDateKey(start))
        .sort((x, y) => y.dt - x.dt)
        .slice(0, 5);
    const next = ap
        .filter(x => x.dt >= now)
        .sort((x, y) => x.dt - y.dt)
        .slice(0, 5);

    lines.push('━━━━━━━━━━━━', '🩺 المواعيد');
    if (!past.length && !next.length) lines.push('لا مواعيد مسجّلة.');
    past.forEach(x => lines.push(`• سابق: ${fmtKey(x.a.date)} ${x.a.time} — ${x.a.note || 'موعد طبي'}`));
    next.forEach(x => lines.push(`• قادم: ${fmtKey(x.a.date)} ${x.a.time} — ${x.a.note || 'موعد طبي'}`));

    const notes = readArr('wellness_structured_notes', store)
        .filter(n => n.date >= getDateKey(start) && n.date <= todayKey)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 8);

    lines.push('━━━━━━━━━━━━', '📝 الملاحظات والأعراض');
    if (!notes.length) lines.push('لا ملاحظات في هذه الفترة.');
    notes.forEach(n => lines.push(`• ${fmtKey(n.date)}: ${String(n.text).replace(/\s+/g, ' ').slice(0, 200)}`));

    lines.push('━━━━━━━━━━━━', '⚕️ تقرير مولَّد آلياً من تطبيق Wellness للتذكير والمتابعة، ولا يغني عن التقييم الطبي. يُحسب الالتزام حتى أمس.');
    return lines.join('\n');
}
