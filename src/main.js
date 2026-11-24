import { idbWrite, initStorageMirror } from './lib/idb.js';
import { runMigrations, SCHEMA_VERSION_KEY } from './lib/migrations.js';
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
    try {
        const mig = runMigrations();
        if (mig.applied.length > 0) {
            const ver = localStorage.getItem(SCHEMA_VERSION_KEY);
            if (ver !== null) idbWrite(SCHEMA_VERSION_KEY, ver);
            const meds = localStorage.getItem('customMeds');
            if (meds !== null) idbWrite('customMeds', meds);
            const notes = localStorage.getItem('wellness_structured_notes');
            if (notes !== null) idbWrite('wellness_structured_notes', notes);
        }
    } catch {}
    initApp();
    registerNativeBackButtonHandler(handleHardwareBack);
    registerAppStateListener({ onResume: handleAppResume, onPause: handleAppPause });
    hideSplashSafe();
});
