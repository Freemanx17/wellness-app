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
