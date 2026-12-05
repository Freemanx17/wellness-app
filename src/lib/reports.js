import { getDoseLogs } from './dose.js';
import { computeMoodCounts, getHealthMetrics, isModuleEnabled, MOOD_STATES } from './modules.js';
import { getMedProfile, hasMedProfileData } from './profile.js';
import { apptDateTime, computeStats, getAppointments } from './schedule.js';
import { esc, fmtKey, getDateKey, getStartDate, getUserName, readArr, resolveMedIdFromKey } from './storage.js';

export const pctOf = (d, t) => (t ? Math.round((d / t) * 100) : 0);

const REPORT_TEXT = {
    ar: {
        title: name => `📋 تقرير الالتزام الدوائي${name ? ' — ' + name : ''}`,
        period: (a, b) => `الفترة: ${a} إلى ${b}`,
        medsHeader: '💊 الالتزام بالأدوية',
        noMeds: 'لا توجد جرعات مسجّلة في هذه الفترة.',
        total: (p, d, t) => `• الإجمالي: ${p}% (${d} من ${t} جرعة)`,
        medRow: (n, p, d, t) => `• ${n}: ${p}% (${d}/${t})${d < t ? ' — فاتت ' + (t - d) : ''}`,
        skippedHeader: '⏭️ الجرعات المتخطّاة وأسبابها',
        skipReasons: {
            forgot: 'نسيان',
            side_effects: 'أعراض جانبية',
            out_of_stock: 'نفاد الدواء',
            doctor_advice: 'توجيه الطبيب',
            other: 'سبب آخر'
        },
        apptsHeader: '🩺 المواعيد',
        noAppts: 'لا مواعيد مسجّلة.',
        past: 'سابق',
        next: 'قادم',
        defaultAppt: 'موعد طبي',
        notesHeader: '📝 الملاحظات والأعراض',
        noNotes: 'لا ملاحظات في هذه الفترة.',
        metricsHeader: '📊 القياسات الصحية',
        metricNames: { bp: 'ضغط الدم', glucose: 'السكر', weight: 'الوزن', hr: 'نبض القلب', temp: 'درجة الحرارة', spo2: 'الأكسجين في الدم' },
        disclaimer: '⚕️ تقرير مولَّد آلياً من تطبيق Wellness للتذكير والمتابعة، ولا يغني عن التقييم الطبي. يُحسب الالتزام حتى أمس.',
        printTitle: 'تقرير Wellness الطبي',
        profileHeader: '🪪 البطاقة الطبية',
        bloodType: 'فصيلة الدم',
        allergies: 'الحساسية',
        conditions: 'الأمراض المزمنة',
        emergency: 'جهة الطوارئ',
        moodHeader: 'الحالة المزاجية (آخر 30 يوماً)',
        moodLabels: {
            happy: 'سعيد',
            neutral: 'محايد',
            sad: 'حزين',
            frustrated: 'محبط',
            very_bad: 'سيئ جداً',
            exhausted: 'منهك'
        }
    },
    fr: {
        title: name => `📋 Rapport d'observance${name ? ' — ' + name : ''}`,
        period: (a, b) => `Période : ${a} au ${b}`,
        medsHeader: '💊 Suivi des médicaments',
        noMeds: 'Aucune prise enregistrée sur cette période.',
        total: (p, d, t) => `• Total : ${p}% (${d} sur ${t} doses)`,
        medRow: (n, p, d, t) => `• ${n} : ${p}% (${d}/${t})${d < t ? ' — ' + (t - d) + ' manquée(s)' : ''}`,
        skippedHeader: '⏭️ Doses ignorées et motifs',
        skipReasons: {
            forgot: 'Oubli',
            side_effects: 'Effets secondaires',
            out_of_stock: 'Rupture de stock',
            doctor_advice: 'Avis médical',
            other: 'Autre'
        },
        apptsHeader: '🩺 Rendez-vous',
        noAppts: 'Aucun rendez-vous enregistré.',
        past: 'Passé',
        next: 'À venir',
        defaultAppt: 'Rendez-vous médical',
        notesHeader: '📝 Notes et symptômes',
        noNotes: 'Aucune note sur cette période.',
        metricsHeader: '📊 Mesures de santé',
        metricNames: { bp: 'Tension', glucose: 'Glycémie', weight: 'Poids', hr: 'Pouls', temp: 'Température', spo2: 'Oxygène sanguin (SpO₂)' },
        disclaimer: "⚕️ Rapport généré automatiquement par Wellness à titre d'organisation uniquement ; il ne remplace pas un avis médical.",
        printTitle: 'Rapport médical Wellness',
        profileHeader: '🪪 Profil médical',
        bloodType: 'Groupe sanguin',
        allergies: 'Allergies',
        conditions: 'Affections chroniques',
        emergency: 'Contact d’urgence',
        moodHeader: 'Humeur (30 derniers jours)',
        moodLabels: {
            happy: 'Heureux',
            neutral: 'Neutre',
            sad: 'Triste',
            frustrated: 'Frustré',
            very_bad: 'Très mal',
            exhausted: 'Épuisé'
        }
    },
    en: {
        title: name => `📋 Medication Adherence Report${name ? ' — ' + name : ''}`,
        period: (a, b) => `Period: ${a} to ${b}`,
        medsHeader: '💊 Medication Adherence',
        noMeds: 'No doses recorded during this period.',
        total: (p, d, t) => `• Overall: ${p}% (${d} of ${t} doses)`,
        medRow: (n, p, d, t) => `• ${n}: ${p}% (${d}/${t})${d < t ? ' — ' + (t - d) + ' missed' : ''}`,
        skippedHeader: '⏭️ Skipped Doses & Reasons',
        skipReasons: {
            forgot: 'Forgot',
            side_effects: 'Side effects',
            out_of_stock: 'Out of stock',
            doctor_advice: 'Doctor advice',
            other: 'Other'
        },
        apptsHeader: '🩺 Appointments',
        noAppts: 'No appointments recorded.',
        past: 'Past',
        next: 'Upcoming',
        defaultAppt: 'Medical appointment',
        notesHeader: '📝 Notes & Symptoms',
        noNotes: 'No notes recorded during this period.',
        metricsHeader: '📊 Health Metrics',
        metricNames: { bp: 'Blood Pressure', glucose: 'Blood Glucose', weight: 'Weight', hr: 'Heart Rate', temp: 'Temperature', spo2: 'Blood Oxygen (SpO₂)' },
        disclaimer: '⚕️ Automatically generated by Wellness for personal tracking only; does not replace professional medical advice.',
        printTitle: 'Wellness Medical Report',
        profileHeader: '🪪 Medical Profile',
        bloodType: 'Blood Type',
        allergies: 'Allergies',
        conditions: 'Conditions',
        emergency: 'Emergency Contact',
        moodHeader: 'Mood (Last 30 days)',
        moodLabels: {
            happy: 'Happy',
            neutral: 'Neutral',
            sad: 'Sad',
            frustrated: 'Frustrated',
            very_bad: 'Very bad',
            exhausted: 'Exhausted'
        }
    }
};

export function buildDoctorReport({ days = 30, now = new Date(), store, startDate, lang = 'ar' } = {}) {
    const L = REPORT_TEXT[lang] || REPORT_TEXT.ar;
    const sDate = startDate ?? getStartDate(store, now);
    const st = computeStats(days, { now, store, startDate: sDate });
    const name = getUserName(store);
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const [sy, sm, sd] = sDate.split('-').map(Number);
    const sDateLocal = new Date(sy, sm - 1, sd);
    const startAnchor = start < sDateLocal ? sDateLocal : start;

    const lines = [
        L.title(name),
        L.period(fmtKey(getDateKey(startAnchor)), fmtKey(getDateKey(end)))
    ];

    const prof = getMedProfile(store);
    if (hasMedProfileData(prof)) {
        lines.push('━━━━━━━━━━━━', L.profileHeader);
        if (prof.bloodType) lines.push(`• ${L.bloodType}: ${prof.bloodType}`);
        if (prof.allergies) lines.push(`• ${L.allergies}: ${prof.allergies}`);
        if (prof.conditions) lines.push(`• ${L.conditions}: ${prof.conditions}`);
        if (prof.emergencyName || prof.emergencyPhone) {
            lines.push(`• ${L.emergency}: ${[prof.emergencyName, prof.emergencyPhone].filter(Boolean).join(' — ')}`);
        }
    }

    lines.push('━━━━━━━━━━━━', L.medsHeader);

    if (!st.T) {
        lines.push(L.noMeds);
    } else {
        lines.push(L.total(pctOf(st.D, st.T), st.D, st.T));
        st.meds.forEach(m => {
            lines.push(L.medRow(m.name, pctOf(m.d, m.t), m.d, m.t));
        });
    }

    const todayKey = getDateKey(now);
    const startKey = getDateKey(startAnchor);
    const doseLogs = getDoseLogs(store);
    const medsList = readArr('customMeds', store);
    const skippedItems = [];
    Object.keys(doseLogs)
        .filter(dk => dk >= startKey && dk <= todayKey)
        .sort((a, b) => b.localeCompare(a))
        .forEach(dk => {
            const dayMap = doseLogs[dk];
            if (!dayMap || typeof dayMap !== 'object') return;
            Object.entries(dayMap).forEach(([mk, meta]) => {
                if (!meta || meta.status !== 'skipped') return;
                const medId = resolveMedIdFromKey(mk, medsList);
                const medObj = medsList.find(x => x.id === medId);
                const medName = (medObj && medObj.name) || medId;
                const reasonLabel = (L.skipReasons && L.skipReasons[meta.reason]) || meta.reason || '';
                skippedItems.push(`• ${fmtKey(dk)}: ${medName} — ${reasonLabel}`);
            });
        });

    if (skippedItems.length) {
        lines.push('━━━━━━━━━━━━', L.skippedHeader, ...skippedItems.slice(0, 12));
    }

    const ap = getAppointments(store).map(a => ({ a, dt: apptDateTime(a) }));
    const past = ap
        .filter(x => x.dt < now && getDateKey(x.dt) >= getDateKey(start))
        .sort((x, y) => y.dt - x.dt)
        .slice(0, 5);
    const next = ap
        .filter(x => x.dt >= now)
        .sort((x, y) => x.dt - y.dt)
        .slice(0, 5);

    lines.push('━━━━━━━━━━━━', L.apptsHeader);
    if (!past.length && !next.length) lines.push(L.noAppts);
    past.forEach(x => lines.push(`• ${L.past}: ${fmtKey(x.a.date)} ${x.a.time} — ${x.a.note || L.defaultAppt}`));
    next.forEach(x => lines.push(`• ${L.next}: ${fmtKey(x.a.date)} ${x.a.time} — ${x.a.note || L.defaultAppt}`));

    const notes = readArr('wellness_structured_notes', store)
        .filter(n => n.date >= getDateKey(start) && n.date <= todayKey)
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 8);

    lines.push('━━━━━━━━━━━━', L.notesHeader);
    if (!notes.length) lines.push(L.noNotes);
    notes.forEach(n => lines.push(`• ${fmtKey(n.date)}: ${String(n.text).replace(/\s+/g, ' ').slice(0, 200)}`));

    if (isModuleEnabled('metrics', store)) {
        const metrics = getHealthMetrics(store)
            .filter(m => m.date >= getDateKey(start) && m.date <= todayKey)
            .slice(0, 10);
        if (metrics.length) {
            lines.push('━━━━━━━━━━━━', L.metricsHeader);
            metrics.forEach(m => {
                const label = (L.metricNames && L.metricNames[m.type]) || m.type;
                lines.push(`• ${fmtKey(m.date)} ${m.time || ''}: ${label} — ${m.value} ${m.unit || ''}${m.note ? ' (' + m.note + ')' : ''}`.trim());
            });
        }
    }

    if (isModuleEnabled('mood', store)) {
        const moodCounts = computeMoodCounts(days, { now, store });
        if (moodCounts.total > 0) {
            lines.push('━━━━━━━━━━━━', L.moodHeader);
            for (const m of MOOD_STATES) {
                const c = moodCounts[m] || 0;
                if (c > 0) {
                    lines.push(`• ${(L.moodLabels && L.moodLabels[m]) || m}: ${c}`);
                }
            }
        }
    }

    lines.push('━━━━━━━━━━━━', L.disclaimer);
    return lines.join('\n');
}

export function buildPrintableReportHtml(reportText, lang = 'ar') {
    const L = REPORT_TEXT[lang] || REPORT_TEXT.ar;
    const dir = lang === 'ar' ? 'rtl' : 'ltr';
    const safeText = esc(String(reportText || ''));
    return `<!DOCTYPE html>
<html lang="${esc(lang)}" dir="${dir}">
<head>
<meta charset="UTF-8">
<title>${esc(L.printTitle)}</title>
<style>
    @page { margin: 16mm; }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; color: #0f172a; line-height: 1.75; margin: 0; padding: 24px; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #4338ca; padding-bottom: 12px; margin-bottom: 18px; }
    h1 { font-size: 18px; margin: 0; color: #312e81; }
    .meta { font-size: 12px; color: #475569; }
    pre { font-family: inherit; white-space: pre-wrap; word-break: break-word; font-size: 13px; margin: 0; background: #f8fafc; padding: 16px; border-radius: 12px; border: 1px solid #e2e8f0; }
</style>
</head>
<body>
<header>
    <h1>${esc(L.printTitle)}</h1>
    <span class="meta">${esc(new Date().toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : lang === 'fr' ? 'fr-FR' : 'en-US'))}</span>
</header>
<pre>${safeText}</pre>
</body>
</html>`;
}
