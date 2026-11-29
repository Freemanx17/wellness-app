import { safeGet, safeSet } from './storage.js';

export const SOUND_CHECK_KEY = 'wellness_sound_check';
export const CONFETTI_DOSE_KEY = 'wellness_confetti_dose';

let sharedAudioCtx = null;

export function isSoundCheckEnabled(customStore) {
    return safeGet(SOUND_CHECK_KEY, null, customStore) !== '0';
}

export function setSoundCheckEnabled(enabled, customStore) {
    safeSet(SOUND_CHECK_KEY, enabled ? '1' : '0', { store: customStore });
    return !!enabled;
}

export function isDoseConfettiEnabled(customStore) {
    return safeGet(CONFETTI_DOSE_KEY, null, customStore) !== '0';
}

export function setDoseConfettiEnabled(enabled, customStore) {
    safeSet(CONFETTI_DOSE_KEY, enabled ? '1' : '0', { store: customStore });
    return !!enabled;
}

export function isReducedMotionActive(win = typeof window !== 'undefined' ? window : null) {
    try {
        return !!(win && typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
        return false;
    }
}

export function isCalmModeActive(doc = typeof document !== 'undefined' ? document : null) {
    try {
        return !!(doc && doc.documentElement && doc.documentElement.classList && doc.documentElement.classList.contains('calm'));
    } catch {
        return false;
    }
}

export function shouldPlayCheckChime({ checked = true, userGesture = true, store } = {}) {
    if (!checked || !userGesture) return false;
    return isSoundCheckEnabled(store);
}

export function shouldLaunchDoseConfetti({
    checked = true,
    fullCelebration = false,
    calm,
    reducedMotion,
    store
} = {}) {
    if (!checked || fullCelebration) return false;
    if (!isDoseConfettiEnabled(store)) return false;
    const isCalm = calm !== undefined ? !!calm : isCalmModeActive();
    const isReduced = reducedMotion !== undefined ? !!reducedMotion : isReducedMotionActive();
    if (isCalm || isReduced) return false;
    return true;
}

export function decideDoseFeedback({
    checked = true,
    userGesture = true,
    fullCelebration = false,
    calm,
    reducedMotion,
    store
} = {}) {
    return {
        chime: shouldPlayCheckChime({ checked, userGesture, store }),
        doseConfetti: shouldLaunchDoseConfetti({ checked, fullCelebration, calm, reducedMotion, store })
    };
}

export function resetAudioContextForTest() {
    sharedAudioCtx = null;
}

export function playCheckChime(opts = {}) {
    const AudioCtx = opts.AudioContext
        || (typeof globalThis !== 'undefined' ? (globalThis.AudioContext || globalThis.webkitAudioContext) : null);
    if (!AudioCtx) return { played: false, reason: 'unavailable' };

    try {
        let ctx = opts.context || sharedAudioCtx;
        if (!ctx || ctx.state === 'closed') {
            ctx = new AudioCtx();
            if (!opts.context) sharedAudioCtx = ctx;
        }
        if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
            try {
                const res = ctx.resume();
                if (res && typeof res.catch === 'function') res.catch(() => {});
            } catch {}
        }
        const now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
        const notes = [
            { freq: 523.25, startOffset: 0, duration: 0.11 },
            { freq: 659.25, startOffset: 0.08, duration: 0.15 }
        ];
        const peakGain = 0.07;

        for (const n of notes) {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            if (osc.frequency && typeof osc.frequency.setValueAtTime === 'function') {
                osc.frequency.setValueAtTime(n.freq, now + n.startOffset);
            } else if (osc.frequency) {
                osc.frequency.value = n.freq;
            }
            const tStart = now + n.startOffset;
            const tPeak = tStart + 0.015;
            const tEnd = tStart + n.duration;
            if (gain.gain && typeof gain.gain.setValueAtTime === 'function') {
                gain.gain.setValueAtTime(0.0001, tStart);
                if (typeof gain.gain.linearRampToValueAtTime === 'function') {
                    gain.gain.linearRampToValueAtTime(peakGain, tPeak);
                } else {
                    gain.gain.setValueAtTime(peakGain, tPeak);
                }
                if (typeof gain.gain.exponentialRampToValueAtTime === 'function') {
                    gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
                } else if (typeof gain.gain.linearRampToValueAtTime === 'function') {
                    gain.gain.linearRampToValueAtTime(0.0001, tEnd);
                }
            }
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(tStart);
            osc.stop(tEnd);
        }
        return { played: true, totalDurationMs: 230, notesCount: notes.length };
    } catch {
        return { played: false, reason: 'error' };
    }
}
