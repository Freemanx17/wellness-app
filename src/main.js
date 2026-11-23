import { idbWrite, initStorageMirror } from './lib/idb.js';
import { hideSplashSafe, registerAppStateListener, registerNativeBackButtonHandler } from './lib/native.js';
import { syncReminders } from './lib/notifications.js';
import { setStorageHooks } from './lib/storage.js';
import { handleAppPause, handleAppResume, handleHardwareBack, initApp, showToast } from './lib/ui.js';

setStorageHooks({
    onSync: () => syncReminders(showToast),
    onError: (msg) => showToast(msg, '⚠️'),
    onMirror: (key, val) => { idbWrite(key, val); }
});

window.addEventListener('DOMContentLoaded', async () => {
    try { await initStorageMirror(); } catch {}
    initApp();
    registerNativeBackButtonHandler(handleHardwareBack);
    registerAppStateListener({ onResume: handleAppResume, onPause: handleAppPause });
    hideSplashSafe();
});
