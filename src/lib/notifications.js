import { apptDateTime, getAppointments, getMedsForDate } from './schedule.js';
import { getDateKey, getStartDate, getStore, readJSON, safeSet } from './storage.js';

let syncTimer = null;
const firedWeb = new Set();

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

export function buildReminders({ now = new Date(), store, startDate } = {}) {
    const sDate = startDate ?? getStartDate(store, now);
    const meds = [];
    const again = [];
    const appts = [];
    const horizon = now.getTime() + 30 * 86400000;
    const secondReminder = rem2On(store);

    for (let i = 0; i < 30; i++) {
        const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
        const state = readJSON('meds_' + getDateKey(day), {}, store);
        getMedsForDate(day, { store, startDate: sDate }).forEach(m => {
            if (!m.time || state[m.key || m.id]) return;
            const [h, mi] = m.time.split(':').map(Number);
            const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, mi);
            const body = `${m.name} — ${m.dose}` + (m.confirm ? ' (جرعة حساسة)' : '');
            if (at > now) meds.push({ at: at.getTime(), title: '💊 حان موعد دوائك', body });
            const at2 = new Date(at.getTime() + 15 * 60000);
            if (secondReminder && i < 7 && at2 > now) {
                again.push({ at: at2.getTime(), title: '⏰ لم تؤشّر جرعتك بعد', body });
            }
        });
    }

    getAppointments(store).forEach(a => {
        const dt = apptDateTime(a);
        const body = `${a.note || 'موعد طبي'} — ${a.time}`;
        [
            [new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - 1, 18, 0), '🩺 موعد طبي غداً'],
            [new Date(dt.getFullYear(), dt.getMonth(), dt.getDate(), 8, 0), '🩺 موعدك الطبي اليوم'],
            [new Date(dt.getTime() - 3600000), '🩺 موعدك بعد ساعة'],
            [new Date(dt.getTime() - 900000), '🩺 موعدك بعد 15 دقيقة']
        ].forEach(([t, title]) => {
            if (t > now && t <= dt && t.getTime() < horizon) {
                appts.push({ at: t.getTime(), title, body });
            }
        });
    });

    const byTime = (a, b) => a.at - b.at;
    const tag = (list, cap, base) => list.sort(byTime).slice(0, cap).map((r, i) => ({ ...r, id: base + i }));
    return [...tag(meds, 120, 1000), ...tag(again, 60, 3000), ...tag(appts, 40, 5000)];
}

export function syncReminders(onToast) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => doSync(onToast), 400);
}

export async function doSync(onToast) {
    const env = notifyEnv();
    if (env !== 'capacitor' && env !== 'appinventor') return;
    const list = notifyEnabled() ? buildReminders() : [];
    try {
        if (env === 'capacitor') {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            const pend = await LN.getPending();
            if (pend.notifications && pend.notifications.length) {
                await LN.cancel({ notifications: pend.notifications.map(n => ({ id: n.id })) });
            }
            const push = arr => LN.schedule({
                notifications: arr.map(r => ({
                    id: r.id,
                    title: r.title,
                    body: r.body,
                    schedule: { at: new Date(r.at), allowWhileIdle: true }
                }))
            });
            if (list.length) {
                try { await push(list); } catch { await push(list.slice(0, 60)); }
            }
        } else {
            window.AppInventor.setWebViewString('WELLNESS_SYNC:' + JSON.stringify(list));
        }
    } catch {
        if (typeof onToast === 'function') onToast('تعذّرت جدولة التنبيهات.', '⚠️');
    }
}

export function checkDueWeb(onToast) {
    const env = notifyEnv();
    if (typeof document === 'undefined' || document.hidden || (env !== 'web' && env !== 'none') || !notifyEnabled()) return;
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
        if (typeof onToast === 'function') onToast(r.title + ' — ' + r.body, '🔔');
    });
}

export async function enableNotifications(onToast) {
    const env = notifyEnv();
    try {
        if (env === 'capacitor') {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            let p = await LN.checkPermissions();
            if (p.display !== 'granted') p = await LN.requestPermissions();
            if (p.display !== 'granted') {
                onToast?.('لم يُمنح إذن الإشعارات. فعّله من إعدادات الهاتف.', '⚠️');
                return;
            }
            try {
                if (LN.checkExactNotificationSetting) {
                    const ex = await LN.checkExactNotificationSetting();
                    if (ex && ex.exact_alarm && ex.exact_alarm !== 'granted') {
                        onToast?.('فعّل "المنبّهات والتذكيرات" للتطبيق ليصل التنبيه في ساعته بدقة (حقل 🔋 في الإعدادات).', '⚠️');
                    }
                }
            } catch {}
        } else if (env === 'web') {
            if ((await Notification.requestPermission()) !== 'granted') {
                onToast?.('لم يُمنح إذن الإشعارات.', '⚠️');
                return;
            }
        } else if (env === 'none') {
            onToast?.('الإشعارات غير مدعومة في هذه البيئة.', '⚠️');
            return;
        }
        safeSet('wellness_notify', '1');
        onToast?.('تم تفعيل التنبيهات!', '🔔');
        await doSync(onToast);
    } catch {
        onToast?.('تعذّر تفعيل التنبيهات.', '⚠️');
    }
}

export async function openExactAlarmSettings(onToast) {
    try {
        const LN = window.Capacitor.Plugins.LocalNotifications;
        await LN.changeExactNotificationSetting();
    } catch {
        onToast?.('افتح: الإعدادات ← التطبيقات ← Wellness ← المنبّهات والتذكيرات.', 'ℹ️');
    }
}

export function disableNotifications(onToast) {
    safeSet('wellness_notify', '0');
    doSync(onToast);
    onToast?.('تم إيقاف التنبيهات.', '🔕');
}

export async function testNotification(onToast) {
    const env = notifyEnv();
    try {
        if (env === 'capacitor') {
            await window.Capacitor.Plugins.LocalNotifications.schedule({
                notifications: [{
                    id: 999999,
                    title: '🔔 تجربة التنبيه',
                    body: 'التنبيهات تعمل بنجاح!',
                    schedule: { at: new Date(Date.now() + 10000), allowWhileIdle: true }
                }]
            });
        } else if (env === 'appinventor') {
            window.AppInventor.setWebViewString('WELLNESS_TEST');
        } else if (env === 'web' && Notification.permission === 'granted') {
            setTimeout(() => new Notification('🔔 تجربة التنبيه', { body: 'التنبيهات تعمل بنجاح!' }), 10000);
        } else {
            onToast?.('فعّل التنبيهات أولاً أو لا تدعمها هذه البيئة.', '⚠️');
            return;
        }
        onToast?.('سيصلك تنبيه تجريبي بعد 10 ثوانٍ. يمكنك إغلاق التطبيق.', '⏱️');
    } catch {
        onToast?.('تعذّر إرسال التنبيه التجريبي.', '⚠️');
    }
}

export async function getNotifyHealthStatus() {
    const s = getStore();
    if (Date.now() < parseInt((s && s.getItem('wellness_health_snooze')) || '0', 10)) {
        return null;
    }
    if (notifyEnv() === 'capacitor') {
        try {
            const LN = window.Capacitor.Plugins.LocalNotifications;
            const p = await LN.checkPermissions();
            if (p.display !== 'granted') {
                return { msg: 'إذن الإشعارات غير مفعّل، فلن تصلك تنبيهات الجرعات.', label: 'فعّل الإذن', action: 'health-enable' };
            }
            if (!notifyEnabled()) {
                return { msg: 'تنبيهات الأدوية متوقفة من الإعدادات.', label: 'تفعيل', action: 'health-enable' };
            }
            if (LN.checkExactNotificationSetting) {
                const ex = await LN.checkExactNotificationSetting();
                if (ex && ex.exact_alarm && ex.exact_alarm !== 'granted') {
                    return { msg: 'إذن "المنبّهات والتذكيرات" غير مفعّل، فقد تتأخر التنبيهات.', label: 'ضبط الآن', action: 'exact-alarm' };
                }
            }
        } catch {}
    }
    return null;
}
