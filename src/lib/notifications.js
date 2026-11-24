import { getDoseMeta } from './dose.js';
import { getLang } from './i18n.js';
import { getWaterConfig, isModuleEnabled } from './modules.js';
import { apptDateTime, getAppointments, getMedsForDate } from './schedule.js';
import { getDateKey, getStartDate, getStore, readJSON, safeSet } from './storage.js';

let syncTimer = null;
const firedWeb = new Set();
let actionHandlerRef = null;
let receiveHandlerRef = null;
let actionsListenerAttached = false;

const NOTIFY_TEXT = {
    ar: {
        medDue: '💊 حان موعد دوائك',
        sensitiveSuffix: ' (جرعة حساسة)',
        medAgain: '⏰ لم تؤشّر جرعتك بعد',
        defaultAppt: 'موعد طبي',
        apptTomorrow: '🩺 موعد طبي غداً',
        apptToday: '🩺 موعدك الطبي اليوم',
        apptHour: '🩺 موعدك بعد ساعة',
        appt15: '🩺 موعدك بعد 15 دقيقة',
        syncFail: 'تعذّرت جدولة التنبيهات.',
        permDeniedCap: 'لم يُمنح إذن الإشعارات. فعّله من إعدادات الهاتف.',
        exactWarn: 'فعّل "المنبّهات والتذكيرات" للتطبيق ليصل التنبيه في ساعته بدقة (حقل 🔋 في الإعدادات).',
        permDeniedWeb: 'لم يُمنح إذن الإشعارات.',
        unsupported: 'الإشعارات غير مدعومة في هذه البيئة.',
        enabled: 'تم تفعيل التنبيهات!',
        enableFail: 'تعذّر تفعيل التنبيهات.',
        exactHint: 'افتح: الإعدادات ← التطبيقات ← Wellness ← المنبّهات والتذكيرات.',
        disabled: 'تم إيقاف التنبيهات.',
        testTitle: '🔔 تجربة التنبيه',
        testBody: 'التنبيهات تعمل بنجاح!',
        testNeedEnable: 'فعّل التنبيهات أولاً أو لا تدعمها هذه البيئة.',
        testScheduled: 'سيصلك تنبيه تجريبي بعد 10 ثوانٍ. يمكنك إغلاق التطبيق.',
        testFail: 'تعذّر إرسال التنبيه التجريبي.',
        healthNoPerm: 'إذن الإشعارات غير مفعّل، فلن تصلك تنبيهات الجرعات.',
        healthPermBtn: 'فعّل الإذن',
        healthOff: 'تنبيهات الأدوية متوقفة من الإعدادات.',
        healthOffBtn: 'تفعيل',
        healthExact: 'إذن "المنبّهات والتذكيرات" غير مفعّل، فقد تتأخر التنبيهات.',
        healthExactBtn: 'ضبط الآن',
        waterTitle: '💧 وقت شرب الماء',
        waterBody: 'اشرب كوباً من الماء ({ml} مل) للحفاظ على ترطيب جسمك.',
        actionTaken: '✓ تم الأخذ',
        actionSnooze10: '⏰ غفوة 10 د',
        toastSnoozed10: 'تم تأجيل التذكير 10 دقائق.'
    },
    fr: {
        medDue: '💊 Heure de votre médicament',
        sensitiveSuffix: ' (Dose sensible)',
        medAgain: '⏰ Dose non encore validée',
        defaultAppt: 'Rendez-vous médical',
        apptTomorrow: '🩺 Rendez-vous demain',
        apptToday: "🩺 Rendez-vous aujourd'hui",
        apptHour: '🩺 Rendez-vous dans 1 heure',
        appt15: '🩺 Rendez-vous dans 15 min',
        syncFail: 'Impossible de planifier les rappels.',
        permDeniedCap: "Autorisation de notification refusée. Activez-la dans les paramètres.",
        exactWarn: 'Autorisez les « Alarmes et rappels » pour garantir des alertes à l’heure.',
        permDeniedWeb: "Autorisation de notification refusée.",
        unsupported: 'Notifications non prises en charge ici.',
        enabled: 'Notifications activées !',
        enableFail: "Impossible d'activer les notifications.",
        exactHint: 'Ouvrez : Paramètres → Applications → Wellness → Alarmes et rappels.',
        disabled: 'Notifications désactivées.',
        testTitle: '🔔 Test de notification',
        testBody: 'Les notifications fonctionnent !',
        testNeedEnable: "Activez d'abord les notifications.",
        testScheduled: 'Une notification test arrivera dans 10 secondes.',
        testFail: "Échec de l'envoi du test.",
        healthNoPerm: 'Autorisation de notifications désactivée.',
        healthPermBtn: 'Autoriser',
        healthOff: 'Les rappels sont désactivés dans les paramètres.',
        healthOffBtn: 'Activer',
        healthExact: 'Alarmes exactes non autorisées : les rappels peuvent être retardés.',
        healthExactBtn: 'Régler',
        waterTitle: '💧 Pensez à boire de l’eau',
        waterBody: 'Prenez un verre d’eau ({ml} ml) pour rester hydraté.',
        actionTaken: '✓ Pris',
        actionSnooze10: '⏰ +10 min',
        toastSnoozed10: 'Rappel reporté de 10 minutes.'
    },
    en: {
        medDue: '💊 Time for your medication',
        sensitiveSuffix: ' (Sensitive dose)',
        medAgain: '⏰ Dose not marked taken yet',
        defaultAppt: 'Medical appointment',
        apptTomorrow: '🩺 Medical visit tomorrow',
        apptToday: '🩺 Medical visit today',
        apptHour: '🩺 Medical visit in 1 hour',
        appt15: '🩺 Medical visit in 15 min',
        syncFail: 'Could not schedule reminders.',
        permDeniedCap: 'Notification permission denied. Enable it in phone settings.',
        exactWarn: 'Allow "Alarms & reminders" so notifications arrive on time.',
        permDeniedWeb: 'Notification permission was not granted.',
        unsupported: 'Notifications are not supported in this environment.',
        enabled: 'Notifications enabled!',
        enableFail: 'Failed to enable notifications.',
        exactHint: 'Open: Settings → Apps → Wellness → Alarms & reminders.',
        disabled: 'Notifications disabled.',
        testTitle: '🔔 Notification Test',
        testBody: 'Notifications are working!',
        testNeedEnable: 'Enable notifications first or unsupported here.',
        testScheduled: 'A test notification will arrive in 10 seconds.',
        testFail: 'Failed to schedule test notification.',
        healthNoPerm: 'Notification permission is off; dose alerts will not arrive.',
        healthPermBtn: 'Enable Permission',
        healthOff: 'Medication reminders are turned off in settings.',
        healthOffBtn: 'Enable',
        healthExact: 'Exact alarms permission is off; alerts may be delayed.',
        healthExactBtn: 'Fix Now',
        waterTitle: '💧 Time to drink water',
        waterBody: 'Drink a glass of water ({ml} ml) to stay hydrated.',
        actionTaken: '✓ Taken',
        actionSnooze10: '⏰ Snooze 10m',
        toastSnoozed10: 'Reminder snoozed for 10 minutes.'
    }
};

function nt(store, lang) {
    const active = lang || getLang(store);
    return NOTIFY_TEXT[active] || NOTIFY_TEXT.ar;
}

export function notifyEnv() {
    if (typeof window === 'undefined') return 'none';
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications) return 'capacitor';
    if (window.AppInventor && typeof window.AppInventor.setWebViewString === 'function') return 'appinventor';
    if ('Notification' in window) return 'web';
    return 'none';
}

export function notifyEnabled(customStore) {
    const s = getStore(customStore);
    return !!(s && s.getItem('wellness_notify') === '1');
}

export function rem2On(customStore) {
    const s = getStore(customStore);
    return !s || s.getItem('wellness_rem2') !== '0';
}

export function buildReminders({ now = new Date(), store, startDate, lang } = {}) {
    const L = nt(store, lang);
    const sDate = startDate ?? getStartDate(store, now);
    const meds = [];
    const again = [];
    const appts = [];
    const horizon = now.getTime() + 30 * 86400000;
    const secondReminder = rem2On(store);

    for (let i = 0; i < 30; i++) {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
        const dateKey = getDateKey(day);
        const state = readJSON('meds_' + dateKey, {}, store);
        getMedsForDate(day, { store, startDate: sDate }).forEach(m => {
            const medKey = m.key || m.id;
            if (!m.time || state[medKey]) return;
            const meta = getDoseMeta(dateKey, medKey, store);
            if (meta && meta.status === 'skipped') return;
            const [h, mi] = m.time.split(':').map(Number);
            const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi);
            const body = `${m.name} — ${m.dose}` + (m.confirm ? L.sensitiveSuffix : '');
            const extra = { type: 'med', medKey, dateKey, medId: m.id, medName: m.name, medDose: m.dose, confirm: !!m.confirm };
            if (at > now) {
                meds.push({ at: at.getTime(), title: L.medDue, body, actionTypeId: 'MED_DOSE', extra });
            }
            const at2 = new Date(at.getTime() + 15 * 60000);
            if (secondReminder && i < 7 && at2 > now) {
                again.push({ at: at2.getTime(), title: L.medAgain, body, actionTypeId: 'MED_DOSE', extra });
            }
        });
    }

    getAppointments(store).forEach(a => {
        const dt = apptDateTime(a);
        const body = `${a.note || L.defaultAppt} — ${a.time}`;
        const extra = { type: 'appt', apptId: a.id, dateKey: a.date };
        [
            [new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1, 18, 0), L.apptTomorrow],
            [new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 8, 0), L.apptToday],
            [new Date(dt.getTime() - 3600000), L.apptHour],
            [new Date(dt.getTime() - 900000), L.appt15]
        ].forEach(([t, title]) => {
            if (t > now && t <= dt && t.getTime() < horizon) {
                appts.push({ at: t.getTime(), title, body, extra });
            }
        });
    });

    const water = [];
    if (isModuleEnabled('water', store)) {
        const wCfg = getWaterConfig(store);
        if (wCfg.remind) {
            const [sh, sm] = wCfg.startTime.split(':').map(Number);
            const [eh, em] = wCfg.endTime.split(':').map(Number);
            const startMin = (sh || 8) * 60 + (sm || 0);
            const endMin = (eh || 21) * 60 + (em || 0);
            const stepMin = Math.max(60, wCfg.everyHours * 60);
            if (endMin >= startMin) {
                for (let i = 0; i < 3; i++) {
                    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
                    const dk = getDateKey(day);
                    for (let mins = startMin; mins <= endMin; mins += stepMin) {
                        const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Math.floor(mins / 60), mins % 60);
                        if (at > now) {
                            water.push({
                                at: at.getTime(),
                                title: L.waterTitle,
                                body: L.waterBody.replace('{ml}', String(wCfg.cupMl)),
                                extra: { type: 'water', dateKey: dk }
                            });
                        }
                    }
                }
            }
        }
    }

    const byTime = (a, b) => a.at - b.at;
    const tag = (list, cap, base) => list.sort(byTime).slice(0, cap).map((r, i) => ({ ...r, id: base + i }));
    return [...tag(meds, 120, 1000), ...tag(again, 60, 3000), ...tag(appts, 40, 5000), ...tag(water, 20, 7000)];
}

export function syncReminders(onToast) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => doSync(onToast), 400);
}

export async function doSync(onToast) {
    const env = notifyEnv();
    if (env !== 'capacitor' && env !== 'appinventor') return;
    const list = notifyEnabled() ? buildReminders() : [];
    const L = nt();
    try {
        if (env === 'capacitor') {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            if (typeof LN.registerActionTypes === 'function') {
                try {
                    await LN.registerActionTypes({
                        types: [{
                            id: 'MED_DOSE',
                            actions: [
                                { id: 'taken', title: L.actionTaken },
                                { id: 'snooze10', title: L.actionSnooze10 }
                            ]
                        }]
                    });
                } catch {}
            }
            const pend = await LN.getPending();
            if (pend.notifications && pend.notifications.length) {
                await LN.cancel({ notifications: pend.notifications.map(n => ({ id: n.id })) });
            }
            const push = arr => LN.schedule({
                notifications: arr.map(r => {
                    const item = {
                        id: r.id,
                        title: r.title,
                        body: r.body,
                        schedule: { at: new Date(r.at), allowWhileIdle: true }
                    };
                    if (r.actionTypeId) item.actionTypeId = r.actionTypeId;
                    if (r.extra) item.extra = r.extra;
                    return item;
                })
            });
            if (list.length) {
                try { await push(list); } catch { await push(list.slice(0, 60)); }
            }
        } else {
            window.AppInventor.setWebViewString('WELLNESS_SYNC:' + JSON.stringify(list));
        }
    } catch {
        if (typeof onToast === 'function') onToast(L.syncFail, '⚠️');
    }
}

export async function registerNotificationActions(onAction, customStore, onReceive) {
    actionHandlerRef = onAction;
    if (typeof onReceive === 'function') receiveHandlerRef = onReceive;
    if (notifyEnv() !== 'capacitor') return;
    const LN = window.Capacitor.Plugins.LocalNotifications;
    const L = nt(customStore);
    try {
        if (typeof LN.registerActionTypes === 'function') {
            await LN.registerActionTypes({
                types: [{
                    id: 'MED_DOSE',
                    actions: [
                        { id: 'taken', title: L.actionTaken },
                        { id: 'snooze10', title: L.actionSnooze10 }
                    ]
                }]
            });
        }
        if (!actionsListenerAttached && typeof LN.addListener === 'function') {
            actionsListenerAttached = true;
            LN.addListener('localNotificationActionPerformed', (ev) => {
                const notif = (ev && ev.notification) || {};
                const extra = notif.extra || {};
                if (typeof receiveHandlerRef === 'function') receiveHandlerRef(notif);
                if (typeof actionHandlerRef === 'function') {
                    const actionId = ev && ev.actionId ? ev.actionId : 'tap';
                    actionHandlerRef(actionId, extra, notif);
                }
            });
            LN.addListener('localNotificationReceived', (notif) => {
                if (typeof receiveHandlerRef === 'function' && notif) {
                    receiveHandlerRef(notif);
                }
            });
        }
    } catch {}
}

export async function fetchDeliveredNotifications() {
    if (notifyEnv() !== 'capacitor') return [];
    const LN = window.Capacitor.Plugins.LocalNotifications;
    if (!LN || typeof LN.getDeliveredNotifications !== 'function') return [];
    try {
        const res = await LN.getDeliveredNotifications();
        return Array.isArray(res && res.notifications) ? res.notifications : [];
    } catch {
        return [];
    }
}

export async function scheduleSnoozeReminder(extra = {}, minutes = 10, onToast) {
    const L = nt();
    const delayMs = Math.max(1, minutes) * 60000;
    const body = extra.medName ? `${extra.medName} — ${extra.medDose || ''}`.trim() : L.medDue;
    const env = notifyEnv();
    try {
        if (env === 'capacitor') {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            const id = 8000 + Math.floor(Math.random() * 999);
            await LN.schedule({
                notifications: [{
                    id,
                    title: L.medDue,
                    body,
                    actionTypeId: 'MED_DOSE',
                    extra,
                    schedule: { at: new Date(Date.now() + delayMs), allowWhileIdle: true }
                }]
            });
        } else if (env === 'web' && Notification.permission === 'granted') {
            setTimeout(() => new Notification(L.medDue, { body }), delayMs);
        }
        onToast?.(L.toastSnoozed10, '⏰');
    } catch {}
}

export function checkDueWeb(onToast, onFire) {
    const env = notifyEnv();
    if (typeof document === 'undefined' || document.hidden || (env !== 'web' && env !== 'none') || !notifyEnabled()) return;
    if (firedWeb.size > 300) firedWeb.clear();
    const now = Date.now();
    buildReminders().forEach(r => {
        const k = r.at + r.title + r.body;
        if (r.at > now || now - r.at > 90000 || firedWeb.has(k)) return;
        firedWeb.add(k);
        try {
            if (env === 'web' && Notification.permission === 'granted') {
                new Notification(r.title, { body: r.body });
            }
        } catch {}
        if (typeof onFire === 'function') onFire(r);
        if (typeof onToast === 'function') onToast(r.title + ' — ' + r.body, '🔔');
    });
}

export async function enableNotifications(onToast) {
    const env = notifyEnv();
    const L = nt();
    try {
        if (env === 'capacitor') {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            let p = await LN.checkPermissions();
            if (p.display !== 'granted') p = await LN.requestPermissions();
            if (p.display !== 'granted') {
                onToast?.(L.permDeniedCap, '⚠️');
                return;
            }
            try {
                if (LN.checkExactNotificationSetting) {
                    const ex = await LN.checkExactNotificationSetting();
                    if (ex && ex.exact_alarm && ex.exact_alarm !== 'granted') {
                        onToast?.(L.exactWarn, '⚠️');
                    }
                }
            } catch {}
        } else if (env === 'web') {
            if ((await Notification.requestPermission()) !== 'granted') {
                onToast?.(L.permDeniedWeb, '⚠️');
                return;
            }
        } else if (env === 'none') {
            onToast?.(L.unsupported, '⚠️');
            return;
        }
        safeSet('wellness_notify', '1');
        onToast?.(L.enabled, '🔔');
        await doSync(onToast);
    } catch {
        onToast?.(L.enableFail, '⚠️');
    }
}

export async function openExactAlarmSettings(onToast) {
    const L = nt();
    try {
        const LN = window.Capacitor.Plugins.LocalNotifications;
        await LN.changeExactNotificationSetting();
    } catch {
        onToast?.(L.exactHint, 'ℹ️');
    }
}

export function disableNotifications(onToast) {
    const L = nt();
    safeSet('wellness_notify', '0');
    doSync(onToast);
    onToast?.(L.disabled, '🔕');
}

export async function testNotification(onToast) {
    const env = notifyEnv();
    const L = nt();
    try {
        if (env === 'capacitor') {
            await window.Capacitor.Plugins.LocalNotifications.schedule({
                notifications: [{
                    id: 999999,
                    title: L.testTitle,
                    body: L.testBody,
                    schedule: { at: new Date(Date.now() + 10000), allowWhileIdle: true }
                }]
            });
        } else if (env === 'appinventor') {
            window.AppInventor.setWebViewString('WELLNESS_TEST');
        } else if (env === 'web' && Notification.permission === 'granted') {
            setTimeout(() => new Notification(L.testTitle, { body: L.testBody }), 10000);
        } else {
            onToast?.(L.testNeedEnable, '⚠️');
            return;
        }
        onToast?.(L.testScheduled, '⏱️');
    } catch {
        onToast?.(L.testFail, '⚠️');
    }
}

export async function getNotifyHealthStatus() {
    const s = getStore();
    const L = nt(s);
    if (Date.now() < parseInt((s && s.getItem('wellness_health_snooze')) || '0', 10)) {
        return null;
    }
    if (notifyEnv() === 'capacitor') {
        try {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            const p = await LN.checkPermissions();
            if (p.display !== 'granted') {
                return { msg: L.healthNoPerm, label: L.healthPermBtn, action: 'health-enable' };
            }
            if (!notifyEnabled()) {
                return { msg: L.healthOff, label: L.healthOffBtn, action: 'health-enable' };
            }
            if (LN.checkExactNotificationSetting) {
                const ex = await LN.checkExactNotificationSetting();
                if (ex && ex.exact_alarm && ex.exact_alarm !== 'granted') {
                    return { msg: L.healthExact, label: L.healthExactBtn, action: 'exact-alarm' };
                }
            }
        } catch {}
    }
    return null;
}
