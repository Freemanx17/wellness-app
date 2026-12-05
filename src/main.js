import { t } from './lib/i18n.js';
import { idbWrite, initStorageMirror } from './lib/idb.js';
import { runMigrations, SCHEMA_VERSION_KEY } from './lib/migrations.js';
import { hideSplashSafe, registerAppStateListener, registerNativeBackButtonHandler } from './lib/native.js';
import { syncReminders } from './lib/notifications.js';
import { safeGet, setStorageHooks } from './lib/storage.js';
import { handleAppPause, handleAppResume, handleHardwareBack, initApp, showToast } from './lib/ui.js';

setStorageHooks({
    onSync: () => syncReminders(showToast),
    onError: (msg) => showToast(t(msg || 'toastStorageError'), '⚠️'),
    onMirror: (key, val) => { idbWrite(key, val); }
});

window.addEventListener('DOMContentLoaded', async () => {
    try { await initStorageMirror(); } catch {}
    try {
        const mig = runMigrations();
        if (mig.applied.length > 0) {
            const ver = safeGet(SCHEMA_VERSION_KEY);
            if (ver !== null) idbWrite(SCHEMA_VERSION_KEY, ver);
            const meds = safeGet('customMeds');
            if (meds !== null) idbWrite('customMeds', meds);
            const notes = safeGet('wellness_structured_notes');
            if (notes !== null) idbWrite('wellness_structured_notes', notes);
        }
    } catch {}
    initApp();
    registerNativeBackButtonHandler(handleHardwareBack);
    registerAppStateListener({ onResume: handleAppResume, onPause: handleAppPause });
    hideSplashSafe();
});
