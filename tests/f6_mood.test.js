import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    applyBackupSnapshot,
    buildBackupCode,
    buildBackupJSON,
    decodeBackupCode,
    parseBackupJSON,
    validateBackup
} from '../src/lib/backup.js';
import { getDict } from '../src/lib/i18n.js';
import { moodFaceSvg } from '../src/lib/icons.js';
import { CURRENT_SCHEMA_VERSION, runMigrations, SCHEMA_VERSION_KEY } from '../src/lib/migrations.js';
import {
    addMoodEntry,
    computeMoodCounts,
    deleteMoodEntry,
    dismissMoodPromptToday,
    getMoodDayBuckets,
    getMoodLog,
    getModules,
    hasConsecutiveMoodDays,
    hasMoodForDate,
    isModuleEnabled,
    isMoodPromptDismissed,
    MOOD_LOG_KEY,
    MOOD_STATES,
    setModuleEnabled
} from '../src/lib/modules.js';
import { buildDoctorReport } from '../src/lib/reports.js';
import { getScrollLockCount, resetScrollLock } from '../src/lib/scrollLock.js';
import { getDateKey } from '../src/lib/storage.js';
import { createMemoryStore } from './helpers.js';

function makeEl(id = '', tag = 'DIV', initialClass = '') {
    const classes = new Set(String(initialClass).split(/\s+/).filter(Boolean));
    const attrs = new Map();
    const el = {
        id,
        tagName: tag,
        value: '',
        innerHTML: '',
        innerText: '',
        style: {},
        dataset: {},
        classList: {
            add: (...xs) => xs.forEach(x => classes.add(x)),
            remove: (...xs) => xs.forEach(x => classes.delete(x)),
            toggle: (x, force) => {
                if (force === undefined) {
                    if (classes.has(x)) { classes.delete(x); return false; }
                    classes.add(x); return true;
                }
                if (force) classes.add(x); else classes.delete(x);
                return !!force;
            },
            contains: (x) => classes.has(x)
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        removeAttribute: (k) => attrs.delete(k),
        get offsetWidth() { return 100; }
    };
    return el;
}

test('F6: mood module defaults on, hiding preserves saved mood log, and 6 SVG faces contain no emoji', () => {
    const store = createMemoryStore();
    assert.equal(getModules(store).mood, true);
    assert.equal(isModuleEnabled('mood', store), true);
    assert.deepEqual(MOOD_STATES, ['happy', 'neutral', 'sad', 'frustrated', 'very_bad', 'exhausted']);

    const entry = addMoodEntry({
        mood: 'happy',
        date: '2026-11-28',
        time: '09:15',
        note: 'شعور جيد'
    }, store);
    assert.ok(entry && entry.id.startsWith('mood_'));
    assert.equal(getMoodLog(store).length, 1);

    setModuleEnabled('mood', false, store);
    assert.equal(isModuleEnabled('mood', store), false);
    assert.equal(getMoodLog(store).length, 1);

    setModuleEnabled('mood', true, store);
    assert.equal(getMoodLog(store).length, 1);

    for (const m of MOOD_STATES) {
        const svg = moodFaceSvg(m);
        assert.ok(svg.startsWith('<svg '), `${m} renders inline svg`);
        assert.equal(/[\u{1F300}-\u{1FAFF}]/u.test(svg), false, `${m} SVG must not contain emoji`);
    }
});

test('F6: mood CRUD, schema migration v4, and backup export/validate/restore', () => {
    const legacyStore = createMemoryStore({
        wellness_schema_version: '3',
        wellness_mood_prompt_dismissed: 'bad-date',
        [MOOD_LOG_KEY]: JSON.stringify([
            { id: 'm1', mood: 'happy', ts: '2026-11-25T10:00:00', note: '  صباح هادئ  ' },
            { id: 'm2', mood: 'exhausted', date: '2026-11-26', time: '22:00' },
            { id: 'm_bad', mood: 'unknown_state', ts: 1700000000000 },
            { id: 'm_no_ts', mood: 'sad' }
        ])
    });

    const migRes = runMigrations(legacyStore);
    assert.equal(migRes.toVersion, CURRENT_SCHEMA_VERSION);
    assert.ok(migRes.applied.includes(4));
    assert.equal(legacyStore.getItem(SCHEMA_VERSION_KEY), String(CURRENT_SCHEMA_VERSION));
    assert.equal(legacyStore.getItem('wellness_mood_prompt_dismissed'), '');

    const migratedLog = getMoodLog(legacyStore);
    assert.equal(migratedLog.length, 2);
    assert.equal(migratedLog[0].id, 'm2');
    assert.equal(migratedLog[1].id, 'm1');
    assert.equal(migratedLog[1].note, 'صباح هادئ');

    // Invalid mood rejected on add
    assert.equal(addMoodEntry({ mood: 'angry', date: '2026-11-27' }, legacyStore), null);

    // Backup roundtrip (code + JSON)
    const code = buildBackupCode(legacyStore);
    const decoded = decodeBackupCode(code);
    assert.equal(decoded.ok, true);
    assert.ok(decoded.data[MOOD_LOG_KEY]);

    const json = buildBackupJSON(legacyStore);
    const parsed = parseBackupJSON(json);
    assert.equal(parsed.ok, true);

    const restored = createMemoryStore();
    assert.equal(applyBackupSnapshot(parsed.data, restored), true);
    assert.equal(getMoodLog(restored).length, 2);

    // Delete works
    deleteMoodEntry('m1', restored);
    assert.equal(getMoodLog(restored).length, 1);

    // Backup validation rejects invalid mood states and invalid dismissed dates
    assert.equal(validateBackup({ [MOOD_LOG_KEY]: JSON.stringify([{ id: 'x', ts: 1700000000000, mood: 'invalid' }]) }), null);
    assert.equal(validateBackup({ [MOOD_LOG_KEY]: JSON.stringify([{ id: 'x', ts: -5, mood: 'happy' }]) }), null);
    assert.equal(validateBackup({ wellness_mood_prompt_dismissed: 'not-a-date' }), null);
    assert.ok(validateBackup({ wellness_mood_prompt_dismissed: '2026-11-29' }));
});

test('F6: 3-consecutive-days very_bad rule works strictly on calendar days', () => {
    const tsAt = (y, m, d, hh = 12) => new Date(y, m - 1, d, hh, 0, 0).getTime();

    assert.equal(hasConsecutiveMoodDays([], 'very_bad', 3), false);

    // 3 entries on only 2 calendar days => false
    const twoDaysMultiple = [
        { id: '1', mood: 'very_bad', ts: tsAt(2026, 11, 20, 9) },
        { id: '2', mood: 'very_bad', ts: tsAt(2026, 11, 20, 20) },
        { id: '3', mood: 'very_bad', ts: tsAt(2026, 11, 21, 10) }
    ];
    assert.equal(hasConsecutiveMoodDays(twoDaysMultiple, 'very_bad', 3), false);

    // Gap day (Nov 20, 21, 23) => false
    const withGap = [
        { id: '1', mood: 'very_bad', ts: tsAt(2026, 11, 20) },
        { id: '2', mood: 'very_bad', ts: tsAt(2026, 11, 21) },
        { id: '3', mood: 'happy', ts: tsAt(2026, 11, 22) },
        { id: '4', mood: 'very_bad', ts: tsAt(2026, 11, 23) }
    ];
    assert.equal(hasConsecutiveMoodDays(withGap, 'very_bad', 3), false);

    // 3 consecutive calendar days => true (even if other moods also logged that week)
    const threeConsecutive = [
        { id: '1', mood: 'very_bad', ts: tsAt(2026, 11, 24, 18) },
        { id: '2', mood: 'very_bad', ts: tsAt(2026, 11, 25, 9) },
        { id: '3', mood: 'neutral', ts: tsAt(2026, 11, 25, 19) },
        { id: '4', mood: 'very_bad', ts: tsAt(2026, 11, 26, 11) }
    ];
    assert.equal(hasConsecutiveMoodDays(threeConsecutive, 'very_bad', 3), true);
});

test('F6: 30-day buckets, counts, and doctor report includes counts only when enabled and non-empty', () => {
    const store = createMemoryStore({ wellness_first_use: '2026-11-01' });
    const now = new Date(2026, 10, 29, 14, 0, 0);

    // Empty mood log => report omits mood section
    const emptyReport = buildDoctorReport({ days: 30, now, store, lang: 'ar' });
    assert.equal(emptyReport.includes('الحالة المزاجية'), false);

    addMoodEntry({ mood: 'happy', date: '2026-11-27', time: '09:00', note: 'ملاحظة خاصة جداً' }, store);
    addMoodEntry({ mood: 'happy', date: '2026-11-28', time: '10:00' }, store);
    addMoodEntry({ mood: 'exhausted', date: '2026-11-29', time: '11:00' }, store);

    const buckets = getMoodDayBuckets(30, { now, store });
    assert.equal(buckets.length, 30);
    assert.equal(buckets[29].dateKey, '2026-11-29');
    assert.equal(buckets[29].mood, 'exhausted');
    assert.equal(buckets[28].mood, 'happy');
    assert.equal(buckets[0].mood, null);

    const counts = computeMoodCounts(30, { now, store });
    assert.equal(counts.happy, 2);
    assert.equal(counts.exhausted, 1);
    assert.equal(counts.total, 3);

    const reportAr = buildDoctorReport({ days: 30, now, store, lang: 'ar' });
    assert.ok(reportAr.includes('الحالة المزاجية (آخر 30 يوماً)'));
    assert.ok(reportAr.includes('• سعيد: 2'));
    assert.ok(reportAr.includes('• منهك: 1'));
    // Must be counts ONLY — private mood note must NOT appear in doctor report
    assert.equal(reportAr.includes('ملاحظة خاصة جداً'), false);

    // Disable mood module => report omits mood section
    setModuleEnabled('mood', false, store);
    const hiddenReport = buildDoctorReport({ days: 30, now, store, lang: 'ar' });
    assert.equal(hiddenReport.includes('الحالة المزاجية'), false);
});

test('F6: i18n parity, required non-diagnostic copy, and UI Care/Daily workflow', async () => {
    const keys = [
        'tabMood', 'modMoodTitle', 'modMoodDesc', 'moodHappy', 'moodNeutral',
        'moodSad', 'moodFrustrated', 'moodVeryBad', 'moodExhausted',
        'moodLogSheetTitle', 'moodDailyPromptTitle', 'moodDisclaimerNote', 'moodThreeDaysSupport'
    ];
    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        for (const k of keys) {
            assert.equal(typeof dict[k], 'string', `missing ${k} in ${lang}`);
            assert.ok(dict[k].length > 0, `empty ${k} in ${lang}`);
        }
    }
    const ar = getDict('ar');
    assert.equal(ar.moodDisclaimerNote, 'للمتابعة الشخصية، ولا يغني عن استشارة مختص');
    assert.equal(ar.moodThreeDaysSupport, 'إن استمر شعورك السيئ فمن المفيد التحدث مع طبيبك أو شخص تثق به');

    const html = fs.readFileSync('index.html', 'utf8');
    assert.ok(html.includes('id="view-mood"'));
    assert.ok(html.includes('id="mood-form-modal"'));
    assert.ok(html.includes('id="mood-daily-card"'));

    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;

    const todayKey = getDateKey(new Date());
    const store = createMemoryStore({ wellness_lang: 'ar' });
    const elems = new Map();
    [
        ['mood-daily-card', 'DIV', 'hidden'],
        ['mood-form-modal', 'DIV', 'hidden'],
        ['mood-picker-grid', 'DIV', ''],
        ['mood-date-input', 'INPUT', 'date-time-field'],
        ['mood-time-input', 'INPUT', 'date-time-field'],
        ['mood-note-input', 'TEXTAREA', 'field'],
        ['mood-30d-bar', 'DIV', 'mood-bar-30d'],
        ['mood-counters', 'DIV', ''],
        ['mood-support-note', 'DIV', 'hidden'],
        ['mood-list-container', 'DIV', '']
    ].forEach(([id, tag, cls]) => elems.set(id, makeEl(id, tag, cls)));

    globalThis.localStorage = store;
    globalThis.window = { localStorage: store };
    globalThis.document = {
        documentElement: makeEl('html', 'HTML'),
        body: makeEl('body', 'BODY'),
        getElementById: (id) => elems.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: (tag) => makeEl('', tag)
    };

    try {
        resetScrollLock(globalThis.document);
        const daily = await import('../src/views/daily.js');
        const care = await import('../src/views/care.js');

        // Daily card shows once today before logging or dismissing
        daily.renderMoodDailyCard(new Date(), true);
        assert.equal(elems.get('mood-daily-card').classList.contains('hidden'), false);
        assert.ok(elems.get('mood-daily-card').innerHTML.includes('كيف تشعر اليوم؟'));

        // Dismiss hides for today
        dismissMoodPromptToday(todayKey, store);
        assert.equal(isMoodPromptDismissed(todayKey, store), true);
        daily.renderMoodDailyCard(new Date(), true);
        assert.equal(elems.get('mood-daily-card').classList.contains('hidden'), true);

        // Open sheet, select mood, save
        care.openMoodSheet('very_bad');
        assert.equal(elems.get('mood-form-modal').classList.contains('hidden'), false);
        assert.equal(getScrollLockCount(globalThis.document), 1);
        care.selectMoodChoice('sad');
        elems.get('mood-date-input').value = todayKey;
        elems.get('mood-time-input').value = '14:20';
        elems.get('mood-note-input').value = 'متعب قليلاً';
        care.saveMoodFromSheet();

        assert.equal(elems.get('mood-form-modal').classList.contains('hidden'), true);
        assert.equal(getScrollLockCount(globalThis.document), 0);
        assert.equal(hasMoodForDate(todayKey, store), true);
        assert.ok(elems.get('mood-list-container').innerHTML.includes('<bdi>متعب قليلاً</bdi>'));
        assert.equal((elems.get('mood-30d-bar').innerHTML.match(/class="mood-bar-seg"/g) || []).length, 30);
    } finally {
        resetScrollLock(globalThis.document);
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
    }
});
