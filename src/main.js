import { hideSplashSafe, registerNativeBackButtonHandler } from './lib/native.js';
import { syncReminders } from './lib/notifications.js';
import { setStorageHooks } from './lib/storage.js';
import { handleHardwareBack, initApp, showToast } from './lib/ui.js';

setStorageHooks({
    onSync: () => syncReminders(showToast),
    onError: (msg) => showToast(msg, '⚠️')
});

window.addEventListener('DOMContentLoaded', () => {
    initApp();
    registerNativeBackButtonHandler(handleHardwareBack);
    hideSplashSafe();
});
