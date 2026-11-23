export async function shareText(text, title) {
    try {
        const SH = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share;
        if (SH) {
            await SH.share({ title, text, dialogTitle: title });
            return true;
        }
        if (typeof navigator !== 'undefined' && navigator.share) {
            await navigator.share({ title, text });
            return true;
        }
    } catch {}
    return false;
}

export async function shareJsonFile(filename, content) {
    try {
        const plugins = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins;
        const FS = plugins && plugins.Filesystem;
        const SH = plugins && plugins.Share;
        if (FS && typeof FS.writeFile === 'function' && SH && typeof SH.share === 'function') {
            const res = await FS.writeFile({
                path: filename,
                data: String(content || ''),
                directory: 'CACHE',
                encoding: 'utf8'
            });
            if (res && res.uri) {
                try {
                    await SH.share({
                        title: filename,
                        files: [res.uri],
                        dialogTitle: filename
                    });
                    return { ok: true, mode: 'file' };
                } catch (e) {
                    const msg = String(e && e.message ? e.message : e || '').toLowerCase();
                    if (msg.includes('cancel')) return { ok: false, cancelled: true };
                }
            }
        }
        if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && typeof File !== 'undefined') {
            const file = new File([String(content || '')], filename, { type: 'application/json' });
            if (navigator.canShare({ files: [file] })) {
                try {
                    await navigator.share({ title: filename, files: [file] });
                    return { ok: true, mode: 'web-file' };
                } catch (e) {
                    if (e && e.name === 'AbortError') return { ok: false, cancelled: true };
                }
            }
        }
    } catch {}
    return { ok: false, cancelled: false };
}

export function canShare() {
    if (typeof window === 'undefined') return false;
    return !!(
        (typeof navigator !== 'undefined' && navigator.share) ||
        (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Share)
    );
}

export function registerNativeBackButtonHandler(onBack) {
    if (typeof window === 'undefined') return;
    const App = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (!App || typeof App.addListener !== 'function') return;

    try {
        App.addListener('backButton', async (event) => {
            if (typeof onBack === 'function' && onBack()) return;
            if (event && event.canGoBack) {
                window.history.back();
                return;
            }
            try {
                if (typeof App.exitApp === 'function') {
                    await App.exitApp();
                } else if (typeof App.minimizeApp === 'function') {
                    await App.minimizeApp();
                }
            } catch {}
        });
    } catch {}
}

export async function hideSplashSafe() {
    try {
        const Splash = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SplashScreen;
        if (Splash && typeof Splash.hide === 'function') {
            await Splash.hide();
        }
    } catch {}
}

export function registerAppStateListener({ onResume, onPause } = {}) {
    if (typeof window === 'undefined') return;
    const App = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (!App || typeof App.addListener !== 'function') return;
    try {
        App.addListener('appStateChange', (state) => {
            if (state && state.isActive) {
                if (typeof onResume === 'function') onResume();
            } else if (typeof onPause === 'function') {
                onPause();
            }
        });
    } catch {}
}
