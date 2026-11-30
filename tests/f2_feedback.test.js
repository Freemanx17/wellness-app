import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    buildEncryptedBackupJSON,
    decodeBackupCode,
    decryptBackupJSON,
    parseBackupJSON,
    validateBackup
} from '../src/lib/backup.js';
import {
    CONFETTI_DOSE_KEY,
    decideDoseFeedback,
    isDoseConfettiEnabled,
    isSoundCheckEnabled,
    playCheckChime,
    resetAudioContextForTest,
    setDoseConfettiEnabled,
    setSoundCheckEnabled,
    shouldLaunchDoseConfetti,
    shouldPlayCheckChime,
    SOUND_CHECK_KEY
} from '../src/lib/feedback.js';
import { CURRENT_SCHEMA_VERSION, getSchemaVersion, runMigrations, SCHEMA_VERSION_KEY } from '../src/lib/migrations.js';
import { launchConfetti } from '../src/views/daily.js';
import { createMemoryStore } from './helpers.js';

function makeEl(id = '', tag = 'DIV') {
    const attrs = {};
    const children = [];
    const classes = new Set();
    return {
        id,
        tagName: tag.toUpperCase(),
        innerHTML: '',
        innerText: '',
        checked: false,
        dataset: {},
        style: {},
        children,
        classList: {
            add: (...c) => c.forEach(x => x && classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
            contains: (c) => classes.has(c)
        },
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        appendChild(c) { children.push(c); return c; },
        remove() {},
        querySelectorAll(sel) {
            if (sel === '.confetti-piece') return children.filter(c => c.className === 'confetti-piece');
            return [];
        }
    };
}

test('F2 decision logic (DOM-free): defaults on, respects toggles, uncheck, gesture, full celebration, calm, and reduced-motion', () => {
    const store = createMemoryStore();
    assert.equal(isSoundCheckEnabled(store), true);
    assert.equal(isDoseConfettiEnabled(store), true);

    // Default active state on user-checked dose (not completing whole day)
    assert.deepEqual(
        decideDoseFeedback({ checked: true, userGesture: true, fullCelebration: false, calm: false, reducedMotion: false, store }),
        { chime: true, doseConfetti: true }
    );

    // Unchecking never triggers chime or confetti
    assert.deepEqual(
        decideDoseFeedback({ checked: false, userGesture: true, fullCelebration: false, calm: false, reducedMotion: false, store }),
        { chime: false, doseConfetti: false }
    );

    // Without user gesture: chime is suppressed (browser WebAudio policy), confetti logic independent
    assert.equal(shouldPlayCheckChime({ checked: true, userGesture: false, store }), false);

    // Calm mode suppresses dose confetti, but chime stays independent and still plays
    assert.deepEqual(
        decideDoseFeedback({ checked: true, userGesture: true, fullCelebration: false, calm: true, reducedMotion: false, store }),
        { chime: true, doseConfetti: false }
    );

    // prefers-reduced-motion suppresses dose confetti, but chime still plays
    assert.deepEqual(
        decideDoseFeedback({ checked: true, userGesture: true, fullCelebration: false, calm: false, reducedMotion: true, store }),
        { chime: true, doseConfetti: false }
    );

    // Full-day completion keeps chime, skips duplicate light dose confetti
    assert.deepEqual(
        decideDoseFeedback({ checked: true, userGesture: true, fullCelebration: true, calm: false, reducedMotion: false, store }),
        { chime: true, doseConfetti: false }
    );

    // Independent toggles in storage
    setSoundCheckEnabled(false, store);
    assert.equal(isSoundCheckEnabled(store), false);
    assert.equal(shouldPlayCheckChime({ checked: true, userGesture: true, store }), false);
    assert.equal(shouldLaunchDoseConfetti({ checked: true, calm: false, reducedMotion: false, store }), true);

    setSoundCheckEnabled(true, store);
    setDoseConfettiEnabled(false, store);
    assert.equal(isDoseConfettiEnabled(store), false);
    assert.equal(shouldPlayCheckChime({ checked: true, userGesture: true, store }), true);
    assert.equal(shouldLaunchDoseConfetti({ checked: true, calm: false, reducedMotion: false, store }), false);
});

test('F2 WebAudio chime: two soft tones <= 250ms, lazy creation, and silent fallback when AudioContext unavailable or failing', () => {
    resetAudioContextForTest();

    // Missing AudioContext -> degrades silently
    const prevAC = globalThis.AudioContext;
    const prevWebkitAC = globalThis.webkitAudioContext;
    globalThis.AudioContext = undefined;
    globalThis.webkitAudioContext = undefined;
    try {
        assert.deepEqual(playCheckChime(), { played: false, reason: 'unavailable' });
    } finally {
        globalThis.AudioContext = prevAC;
        globalThis.webkitAudioContext = prevWebkitAC;
    }

    // Throwing AudioContext -> degrades silently
    class BrokenAudioContext {
        constructor() { throw new Error('AudioContext blocked'); }
    }
    assert.deepEqual(playCheckChime({ AudioContext: BrokenAudioContext }), { played: false, reason: 'error' });

    // Valid mock AudioContext -> two short soft sine tones <= 250ms
    const oscs = [];
    const gains = [];
    let resumed = false;
    class MockAudioContext {
        constructor() {
            this.state = 'suspended';
            this.currentTime = 1.0;
            this.destination = { id: 'dest' };
        }
        resume() {
            resumed = true;
            this.state = 'running';
            return Promise.resolve();
        }
        createOscillator() {
            const o = {
                type: '',
                freqValues: [],
                startedAt: null,
                stoppedAt: null,
                connectedTo: null,
                frequency: { setValueAtTime: (f, t) => o.freqValues.push([f, t]) },
                connect: (d) => { o.connectedTo = d; },
                start: (t) => { o.startedAt = t; },
                stop: (t) => { o.stoppedAt = t; }
            };
            oscs.push(o);
            return o;
        }
        createGain() {
            const g = {
                ramps: [],
                connectedTo: null,
                gain: {
                    setValueAtTime: (v, t) => g.ramps.push(['set', v, t]),
                    linearRampToValueAtTime: (v, t) => g.ramps.push(['lin', v, t]),
                    exponentialRampToValueAtTime: (v, t) => g.ramps.push(['exp', v, t])
                },
                connect: (d) => { g.connectedTo = d; }
            };
            gains.push(g);
            return g;
        }
    }

    const res = playCheckChime({ AudioContext: MockAudioContext });
    assert.equal(res.played, true);
    assert.equal(res.notesCount, 2);
    assert.ok(res.totalDurationMs <= 250);
    assert.equal(resumed, true);
    assert.equal(oscs.length, 2);
    assert.equal(oscs[0].type, 'sine');
    assert.equal(oscs[1].type, 'sine');
    assert.ok(oscs[1].stoppedAt - oscs[0].startedAt <= 0.251);
    const maxGain = Math.max(...gains.flatMap(g => g.ramps.map(r => r[1])));
    assert.ok(maxGain > 0 && maxGain <= 0.1, `Expected gentle gain <= 0.1, got ${maxGain}`);
});

test('F2 light dose confetti uses ~14 pieces and <= 700ms while respecting calm/reduced-motion', () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevSetTimeout = globalThis.setTimeout;
    const timeouts = [];

    const docEl = makeEl('html', 'HTML');
    globalThis.document = {
        documentElement: docEl,
        createElement: (tag) => makeEl('', tag)
    };
    globalThis.window = {
        matchMedia: () => ({ matches: false })
    };
    globalThis.setTimeout = (fn, ms) => {
        timeouts.push({ fn, ms });
        return 1;
    };

    try {
        const host = makeEl('card', 'DIV');
        const launched = launchConfetti(host, { mode: 'dose' });
        assert.equal(launched, true);
        assert.equal(host.children.length, 14);
        assert.equal(host.children[0].className, 'confetti-piece');
        assert.equal(host.children[0].style.animationDuration, '600ms');
        assert.ok(timeouts.some(t => t.ms <= 700));

        // Calm mode blocks confetti
        docEl.classList.add('calm');
        const hostCalm = makeEl('card2', 'DIV');
        assert.equal(launchConfetti(hostCalm, { mode: 'dose' }), false);
        assert.equal(hostCalm.children.length, 0);
        docEl.classList.remove('calm');

        // Reduced motion blocks confetti
        globalThis.window = { matchMedia: () => ({ matches: true }) };
        const hostRm = makeEl('card3', 'DIV');
        assert.equal(launchConfetti(hostRm, { mode: 'dose' }), false);
        assert.equal(hostRm.children.length, 0);
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.setTimeout = prevSetTimeout;
    }
});

test('F2 Settings UI + Backup/Restore & Migration (Rule 4): legacy and new backups preserve sound/confetti prefs', async () => {
    const html = fs.readFileSync('index.html', 'utf8');
    assert.ok(html.includes('data-section="feedback"'));
    assert.ok(html.includes('id="sound-check-toggle"'));
    assert.ok(html.includes('id="confetti-dose-toggle"'));

    // Migration normalizes corrupted values to '1' and bumps schema to v3
    const badStore = createMemoryStore({
        [SCHEMA_VERSION_KEY]: '2',
        [SOUND_CHECK_KEY]: 'loud',
        [CONFETTI_DOSE_KEY]: 'extra'
    });
    const migRes = runMigrations(badStore);
    assert.ok(migRes.applied.includes(3));
    assert.equal(getSchemaVersion(badStore), CURRENT_SCHEMA_VERSION);
    assert.equal(badStore.getItem(SOUND_CHECK_KEY), '1');
    assert.equal(badStore.getItem(CONFETTI_DOSE_KEY), '1');

    // Validation rejects bad values
    assert.equal(validateBackup({ [SOUND_CHECK_KEY]: 'yes' }), null);
    assert.equal(validateBackup({ [CONFETTI_DOSE_KEY]: '2' }), null);

    // Legacy backup (v2, without F2 keys) restores cleanly without data loss and defaults F2 features to ON
    const legacyStore = createMemoryStore({
        wellness_first_use: '2026-10-01',
        wellness_user_name: 'أمل',
        wellness_week_start: '6',
        customMeds: JSON.stringify([{ id: 'm1', name: 'دواء', dose: '1 قرص' }])
    });
    const legacyParsed = parseBackupJSON(buildBackupJSON(legacyStore));
    assert.equal(legacyParsed.ok, true);
    const restoredLegacy = createMemoryStore();
    assert.equal(applyBackupSnapshot(legacyParsed.data, restoredLegacy), true);
    assert.equal(getSchemaVersion(restoredLegacy), CURRENT_SCHEMA_VERSION);
    assert.equal(restoredLegacy.getItem('wellness_user_name'), 'أمل');
    assert.equal(isSoundCheckEnabled(restoredLegacy), true);
    assert.equal(isDoseConfettiEnabled(restoredLegacy), true);

    // New backup (Code, JSON, Encrypted JSON) includes and restores explicit '0' states
    const newStore = createMemoryStore({
        wellness_first_use: '2026-11-01',
        wellness_user_name: 'كريم',
        [SOUND_CHECK_KEY]: '0',
        [CONFETTI_DOSE_KEY]: '0'
    });

    const codeTarget = createMemoryStore();
    const decodedCode = decodeBackupCode(buildBackupCode(newStore));
    assert.equal(decodedCode.ok, true);
    assert.equal(applyBackupSnapshot(decodedCode.data, codeTarget), true);
    assert.equal(codeTarget.getItem(SOUND_CHECK_KEY), '0');
    assert.equal(codeTarget.getItem(CONFETTI_DOSE_KEY), '0');
    assert.equal(isSoundCheckEnabled(codeTarget), false);
    assert.equal(isDoseConfettiEnabled(codeTarget), false);

    const encJson = await buildEncryptedBackupJSON('Secret123!', newStore);
    const encRes = await decryptBackupJSON(encJson, 'Secret123!');
    assert.equal(encRes.ok, true);
    const encTarget = createMemoryStore();
    assert.equal(applyBackupSnapshot(encRes.data, encTarget), true);
    assert.equal(isSoundCheckEnabled(encTarget), false);
    assert.equal(isDoseConfettiEnabled(encTarget), false);
});
