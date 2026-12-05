import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { skeleton, parseTanzil, buildMessages } from '../scripts/build-daily-messages.mjs';
import {
    DAILY_MSG_STATE_KEY,
    DAILY_MSG_THEMES,
    DAILY_MSG_THEMES_KEY,
    dismissDailyMessageToday,
    getDailyMsgState,
    getDailyMsgThemes,
    getLocalizedSurahName,
    loadDailyMessages,
    pickDailyMessage,
    recordDailyMessageShown,
    setDailyMsgThemes,
    shouldShowDailyMessage,
    toggleDailyMsgTheme
} from '../src/lib/dailyMessage.js';
import { DEFAULT_MODULES, isModuleEnabled, setModuleEnabled } from '../src/lib/modules.js';
import { CURRENT_SCHEMA_VERSION, getSchemaVersion, runMigrations, SCHEMA_VERSION_KEY } from '../src/lib/migrations.js';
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

// Synthetic mini "Tanzil" file for LOGIC tests only (spelling approximates the real file; real text is never typed by hand).
const FAKE = ['# comment', '94|5|فَإِنَّ مَعَ ٱلْعُسْرِ يُسْرًا', '94|6|إِنَّ مَعَ ٱلْعُسْرِ يُسْرًا', '1|2|ٱلْحَمْدُ لِلَّهِ رَبِّ ٱلْعَـٰلَمِينَ'].join('\n');
const themes = { ease: ['a', 'b', 'c'], gratitude: ['a', 'b', 'c'] };

test('skeleton ignores diacritics, hamza and alif/yaa variants', () => {
    assert.equal(skeleton('يَـٰٓأَيُّهَا'), skeleton('يا ايها'));
    assert.equal(skeleton('ٱلصَّلَوٰةَ'), skeleton('الصلاة'));
});

test('parseTanzil reads sura|aya|text lines and skips comments', () => {
    const m = parseTanzil(FAKE);
    assert.equal(m.size, 3);
    assert.ok(m.get('94:5').includes('ٱلْعُسْرِ'));
});

test('a wrong reference is caught automatically (starts mismatch)', () => {
    const q = parseTanzil(FAKE);
    const ok = buildMessages({ themes, refs: [{ ref: '94:5', theme: 'ease', starts: 'فان مع العسر' }] }, q);
    assert.deepEqual(ok.errors.filter((e) => !e.includes('only')), []);
    const bad = buildMessages({ themes, refs: [{ ref: '94:5', theme: 'ease', starts: 'الحمد لله رب' }] }, q);
    assert.ok(bad.errors.some((e) => e.includes('94:5') && e.includes('does not start')));
});

test('missing verses, duplicates and unknown themes are errors', () => {
    const q = parseTanzil(FAKE);
    const r = buildMessages({ themes, refs: [{ ref: '1:2', theme: 'nope', starts: 'الحمد لله' }, { ref: '9:9', theme: 'ease', starts: 'x' }, { ref: '94:5', theme: 'ease', starts: 'فان مع' }, { ref: '94:5', theme: 'ease', starts: 'فان مع' }] }, q);
    assert.ok(r.errors.some((e) => e.includes('unknown theme')));
    assert.ok(r.errors.some((e) => e.includes('not found')));
    assert.ok(r.errors.some((e) => e.includes('duplicated')));
});

test('the real reference list is well-formed (references only, no Quran text)', () => {
    const refs = JSON.parse(readFileSync('data/daily-messages.refs.json', 'utf8'));
    assert.ok(refs.refs.length >= 50);
    assert.equal(new Set(refs.refs.map((r) => r.ref)).size, refs.refs.length);
    for (const r of refs.refs) { assert.match(r.ref, /^\d{1,3}:\d{1,3}$/); assert.ok(refs.themes[r.theme], r.ref); assert.ok(r.starts.length >= 6, r.ref); }
});

function createMemoryStore(initial = {}) {
    const map = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
    return {
        get length() { return map.size; },
        key(i) { return Array.from(map.keys())[i] ?? null; },
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
        clear() { map.clear(); }
    };
}

const SYNTHETIC_ITEMS = [
    { id: '1', sura: 1, aya: 1, surah: 'الفاتحة', text: 'msg-healing-1', theme: 'healing' },
    { id: '2', sura: 2, aya: 2, surah: 'البقرة', text: 'msg-ease-2', theme: 'ease' },
    { id: '3', sura: 3, aya: 3, surah: 'آل عمران', text: 'msg-patience-3', theme: 'patience' },
    { id: '4', sura: 10, aya: 4, surah: 'يونس', text: 'msg-trust-4', theme: 'trust' },
    { id: '5', sura: 13, aya: 5, surah: 'الرعد', text: 'msg-comfort-5', theme: 'comfort' }
];

test('F8: pickDailyMessage rotates deterministically without repeats until cycle completes and respects theme filter', () => {
    const seen = [];
    for (let day = 1; day <= SYNTHETIC_ITEMS.length; day++) {
        const picked = pickDailyMessage(SYNTHETIC_ITEMS, new Date(2026, 10, day));
        assert.ok(picked);
        seen.push(picked.id);
    }
    assert.equal(new Set(seen).size, SYNTHETIC_ITEMS.length);
    // Repeats after full cycle
    assert.equal(
        pickDailyMessage(SYNTHETIC_ITEMS, new Date(2026, 10, 6)).id,
        pickDailyMessage(SYNTHETIC_ITEMS, new Date(2026, 10, 1)).id
    );

    // Theme filter
    const onlyEaseAndTrust = [];
    for (let day = 1; day <= 4; day++) {
        const picked = pickDailyMessage(SYNTHETIC_ITEMS, new Date(2026, 10, day), ['ease', 'trust']);
        assert.ok(picked);
        assert.ok(['ease', 'trust'].includes(picked.theme));
        onlyEaseAndTrust.push(picked.id);
    }
    assert.equal(new Set(onlyEaseAndTrust).size, 2);

    // Empty items or empty theme filter returns null cleanly
    assert.equal(pickDailyMessage([], new Date(2026, 10, 1)), null);
    assert.equal(pickDailyMessage(SYNTHETIC_ITEMS, new Date(2026, 10, 1), []), null);
});

test('F8: shown counter allows 3 opens per day, supports dismiss for today, and resets on next day', () => {
    const store = createMemoryStore();
    const day1 = new Date(2026, 10, 29, 9, 0);
    const day2 = new Date(2026, 10, 30, 8, 0);

    assert.equal(shouldShowDailyMessage(day1, store), true);

    const open1 = recordDailyMessageShown(day1, store);
    assert.equal(open1.visible, true);
    assert.equal(open1.state.shown, 1);

    const open2 = recordDailyMessageShown(day1, store);
    assert.equal(open2.visible, true);
    assert.equal(open2.state.shown, 2);

    const open3 = recordDailyMessageShown(day1, store);
    assert.equal(open3.visible, true);
    assert.equal(open3.state.shown, 3);
    assert.equal(shouldShowDailyMessage(day1, store), false);

    // 4th open on same day hides quietly
    const open4 = recordDailyMessageShown(day1, store);
    assert.equal(open4.visible, false);
    assert.equal(open4.state.shown, 3);

    // Next day resets counter automatically
    assert.equal(shouldShowDailyMessage(day2, store), true);
    const nextOpen1 = recordDailyMessageShown(day2, store);
    assert.equal(nextOpen1.visible, true);
    assert.equal(nextOpen1.state.date, '2026-11-30');
    assert.equal(nextOpen1.state.shown, 1);
    assert.equal(nextOpen1.state.dismissed, false);

    // Dismissing hides for the rest of day2
    dismissDailyMessageToday(day2, store);
    assert.equal(shouldShowDailyMessage(day2, store), false);
    assert.equal(recordDailyMessageShown(day2, store).visible, false);
    assert.equal(getDailyMsgState(day2, store).dismissed, true);
});

test('F8: loadDailyMessages fails silently on missing (404), HTML fallback, corrupt JSON, or empty payload', async () => {
    const missing = await loadDailyMessages({ fetchFn: async () => ({ ok: false, status: 404 }) });
    assert.equal(missing, null);

    const htmlFallback = await loadDailyMessages({
        fetchFn: async () => ({ ok: true, text: async () => '<!doctype html><html></html>' })
    });
    assert.equal(htmlFallback, null);

    const corruptJson = await loadDailyMessages({
        fetchFn: async () => ({ ok: true, text: async () => '{broken json' })
    });
    assert.equal(corruptJson, null);

    const networkErr = await loadDailyMessages({
        fetchFn: async () => { throw new Error('offline'); }
    });
    assert.equal(networkErr, null);

    const valid = await loadDailyMessages({
        fetchFn: async () => ({ ok: true, text: async () => JSON.stringify({ items: SYNTHETIC_ITEMS }) })
    });
    assert.equal(valid.length, SYNTHETIC_ITEMS.length);
});

test('F8: dailyMessage module is enabled by default, disabling keeps data intact, and keeps >=1 theme', () => {
    assert.equal(DEFAULT_MODULES.dailyMessage, true);
    const store = createMemoryStore();
    assert.equal(isModuleEnabled('dailyMessage', store), true);
    assert.deepEqual(getDailyMsgThemes(store), DAILY_MSG_THEMES);

    setDailyMsgThemes(['ease'], store);
    // Turning off last theme is rejected cleanly
    const lastRes = toggleDailyMsgTheme('ease', false, store);
    assert.equal(lastRes.changed, false);
    assert.equal(lastRes.reason, 'last_theme');
    assert.deepEqual(getDailyMsgThemes(store), ['ease']);

    // Turning off module preserves theme preference
    setModuleEnabled('dailyMessage', false, store);
    assert.equal(isModuleEnabled('dailyMessage', store), false);
    assert.deepEqual(getDailyMsgThemes(store), ['ease']);
});

test('F8 Rule 4: schema v5 migration, legacy restore, and backup/restore with daily message keys', async () => {
    // Migration v5 normalizes corrupt state and themes cleanly
    const corruptStore = createMemoryStore({
        [SCHEMA_VERSION_KEY]: '4',
        [DAILY_MSG_STATE_KEY]: '{not valid',
        [DAILY_MSG_THEMES_KEY]: JSON.stringify([])
    });
    const migRes = runMigrations(corruptStore);
    assert.equal(migRes.toVersion, CURRENT_SCHEMA_VERSION);
    assert.ok(migRes.applied.includes(5));
    assert.deepEqual(JSON.parse(corruptStore.getItem(DAILY_MSG_THEMES_KEY)), DAILY_MSG_THEMES);
    assert.equal(JSON.parse(corruptStore.getItem(DAILY_MSG_STATE_KEY)).shown, 0);

    // Reject malformed backup payloads for F8 keys
    assert.equal(validateBackup({ [DAILY_MSG_STATE_KEY]: JSON.stringify({ date: 'bad', shown: 999, dismissed: 'no' }) }), null);
    assert.equal(validateBackup({ [DAILY_MSG_THEMES_KEY]: JSON.stringify([]) }), null);
    assert.equal(validateBackup({ [DAILY_MSG_THEMES_KEY]: JSON.stringify(['unknown_topic']) }), null);

    // Old backup without F8 fields restores cleanly
    const legacyStore = createMemoryStore({
        wellness_first_use: '2026-10-01',
        wellness_user_name: 'سلمى',
        customMeds: JSON.stringify([{ id: 'm1', name: 'دواء', dose: '1' }])
    });
    const legacyParsed = parseBackupJSON(buildBackupJSON(legacyStore));
    assert.equal(legacyParsed.ok, true);
    const restoredLegacy = createMemoryStore();
    assert.equal(applyBackupSnapshot(legacyParsed.data, restoredLegacy), true);
    assert.equal(getSchemaVersion(restoredLegacy), CURRENT_SCHEMA_VERSION);
    assert.equal(isModuleEnabled('dailyMessage', restoredLegacy), true);
    assert.deepEqual(getDailyMsgThemes(restoredLegacy), DAILY_MSG_THEMES);

    // New backup roundtrips state and themes across Code, JSON, Encrypted JSON
    const richStore = createMemoryStore({
        wellness_first_use: '2026-11-01',
        [DAILY_MSG_STATE_KEY]: JSON.stringify({ date: '2026-11-29', shown: 2, dismissed: false }),
        [DAILY_MSG_THEMES_KEY]: JSON.stringify(['healing', 'comfort'])
    });

    const decodedCode = decodeBackupCode(buildBackupCode(richStore));
    assert.equal(decodedCode.ok, true);
    const fromCode = createMemoryStore();
    assert.equal(applyBackupSnapshot(decodedCode.data, fromCode), true);
    assert.deepEqual(getDailyMsgThemes(fromCode), ['healing', 'comfort']);
    assert.equal(getDailyMsgState(new Date(2026, 10, 29), fromCode).shown, 2);

    const encJson = await buildEncryptedBackupJSON('Pass#2026', richStore);
    const decRes = await decryptBackupJSON(encJson, 'Pass#2026');
    assert.equal(decRes.ok, true);
    assert.deepEqual(JSON.parse(decRes.data[DAILY_MSG_THEMES_KEY]), ['healing', 'comfort']);
});

test('F8 UI: index.html places daily-message-card above next-dose-card and includes Tanzil attribution', () => {
    const html = readFileSync('index.html', 'utf8');
    const dailyMsgIdx = html.indexOf('id="daily-message-card"');
    const nextDoseIdx = html.indexOf('id="next-dose-card"');
    assert.ok(dailyMsgIdx > 0);
    assert.ok(nextDoseIdx > dailyMsgIdx, 'daily-message-card must appear above next-dose-card');
    assert.ok(html.includes('data-i18n="aboutTanzilAttribution"'));
    assert.ok(html.includes('Tanzil'));
    assert.equal(html.includes('id="daily-msg-themes-box"'), false, 'themes box should render directly under dailyMessage in settings.js');
});

function makeClassList(initial = '') {
    const set = new Set(String(initial).split(/\s+/).filter(Boolean));
    return {
        add: (...cls) => cls.forEach(c => c && set.add(c)),
        remove: (...cls) => cls.forEach(c => set.delete(c)),
        toggle: (c, force) => {
            if (force === undefined) {
                if (set.has(c)) { set.delete(c); return false; }
                set.add(c); return true;
            }
            if (force) { set.add(c); return true; }
            set.delete(c); return false;
        },
        contains: (c) => set.has(c)
    };
}

test('F8 UI & Settings: themes box sits directly under dailyMessage module and toggleSection compensates upper collapse jump', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;

    const store = createMemoryStore({ wellness_lang: 'ar' });
    const modulesBox = { innerHTML: '' };

    const secModules = { classList: makeClassList('') };
    const secAbout = { classList: makeClassList('hidden') };
    const chevModules = { style: { transform: 'rotate(180deg)' } };
    const chevAbout = { style: { transform: '' } };

    let simulatedScrollY = 500;
    const cardModules = {
        getBoundingClientRect: () => ({ top: 100 - simulatedScrollY })
    };
    const cardAbout = {
        getBoundingClientRect: () => {
            const collapsedDelta = secModules.classList.contains('hidden') ? 400 : 0;
            return { top: 620 - collapsedDelta - simulatedScrollY };
        }
    };
    secAbout.getBoundingClientRect = () => ({
        top: cardAbout.getBoundingClientRect().top + 56,
        bottom: cardAbout.getBoundingClientRect().top + 260
    });

    const btnModules = {
        attrs: { 'aria-expanded': 'true' },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k] ?? null; },
        closest(sel) { return sel === '.settings-accordion-card' ? cardModules : null; },
        getBoundingClientRect: () => ({ top: 68 }) // simulated sticky while expanded
    };
    const btnAbout = {
        attrs: { 'aria-expanded': 'false' },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        getAttribute(k) { return this.attrs[k] ?? null; },
        closest(sel) { return sel === '.settings-accordion-card' ? cardAbout : null; },
        getBoundingClientRect: () => ({ top: cardAbout.getBoundingClientRect().top })
    };

    const scrollCalls = [];
    globalThis.localStorage = store;
    globalThis.window = {
        innerHeight: 720,
        scrollBy: (xOrOpts, y) => {
            const dy = typeof xOrOpts === 'object' ? (xOrOpts.top || 0) : (y || 0);
            simulatedScrollY = Math.max(0, simulatedScrollY + dy);
            scrollCalls.push(dy);
        }
    };
    globalThis.document = {
        documentElement: { classList: makeClassList('') },
        getElementById: (id) => {
            if (id === 'modules-list') return modulesBox;
            if (id === 'sec-modules') return secModules;
            if (id === 'sec-about') return secAbout;
            if (id === 'chev-modules') return chevModules;
            if (id === 'chev-about') return chevAbout;
            return null;
        },
        querySelector: (sel) => {
            if (sel === 'header') return { getBoundingClientRect: () => ({ bottom: 60 }) };
            if (sel === '[data-action="toggle-section"][data-section="modules"]') return btnModules;
            if (sel === '[data-action="toggle-section"][data-section="about"]') return btnAbout;
            return null;
        }
    };

    try {
        const settings = await import('../src/views/settings.js');

        // 1. Themes box sits directly after dailyMessage and before water
        settings.renderModulesSettings();
        const html = modulesBox.innerHTML;
        const posDailyMsg = html.indexOf('data-module-key="dailyMessage"');
        const posThemes = html.indexOf('id="daily-msg-themes-box"');
        const posWater = html.indexOf('data-module-key="water"');
        assert.ok(posDailyMsg > 0 && posThemes > posDailyMsg && posWater > posThemes);

        // Disabling dailyMessage hides themes box without losing saved themes
        setDailyMsgThemes(['ease'], store);
        setModuleEnabled('dailyMessage', false, store);
        settings.renderModulesSettings();
        assert.equal(modulesBox.innerHTML.includes('id="daily-msg-themes-box"'), false);
        assert.deepEqual(getDailyMsgThemes(store), ['ease']);

        // 2. Opening "about" while tall "modules" above collapses compensates -400 jump so "about" stays at ~120px instead of jumping above screen
        const beforeTop = cardAbout.getBoundingClientRect().top;
        assert.equal(beforeTop, 120);
        settings.toggleSection('about');
        assert.equal(secAbout.classList.contains('hidden'), false);
        assert.equal(btnAbout.getAttribute('aria-expanded'), 'true');
        assert.ok(scrollCalls[0] < -350, 'compensates upward shift when upper section collapses');
        assert.equal(cardAbout.getBoundingClientRect().top, 120);
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
    }
});

test('F8 Asset & Runtime: built assets/data/daily-messages.json loads cleanly and renders daily message card', async () => {
    const built = JSON.parse(readFileSync('assets/data/daily-messages.json', 'utf8'));
    assert.ok(Array.isArray(built.items) && built.items.length >= 50);

    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore({ wellness_lang: 'ar' });
    const cardBox = { innerHTML: '', classList: makeClassList('hidden') };

    globalThis.localStorage = store;
    globalThis.document = {
        getElementById: (id) => (id === 'daily-message-card' ? cardBox : null)
    };

    try {
        const daily = await import('../src/views/daily.js');
        daily.resetDailyMessageRuntime();
        const res = await daily.initDailyMessage({
            loader: async () => built.items,
            now: new Date(),
            store
        });
        assert.equal(res.loaded, true);
        assert.equal(res.count, built.items.length);
        assert.equal(res.allowed, true);
        assert.equal(cardBox.classList.contains('hidden'), false);
        assert.ok(cardBox.innerHTML.includes('رسالة اليوم'));
        assert.ok(cardBox.innerHTML.includes('dismiss-daily-message'));

        // Disabling, resuming, then re-enabling in the same session restores the card without double-counting
        const now = new Date();
        assert.equal(getDailyMsgState(now, store).shown, 1);
        setModuleEnabled('dailyMessage', false, store);
        const offRes = await daily.initDailyMessage({ loader: async () => built.items, now, store });
        assert.equal(offRes.allowed, false);
        assert.equal(cardBox.classList.contains('hidden'), true);

        setModuleEnabled('dailyMessage', true, store);
        const onRes = await daily.initDailyMessage({ loader: async () => built.items, now, store });
        assert.equal(onRes.allowed, true);
        assert.equal(cardBox.classList.contains('hidden'), false);
        assert.equal(getDailyMsgState(now, store).shown, 1);

        // Dismissing hides for the rest of today even after re-init
        daily.dismissDailyMessage(now, store);
        assert.equal(cardBox.classList.contains('hidden'), true);
        const afterDismiss = await daily.initDailyMessage({ loader: async () => built.items, now, store });
        assert.equal(afterDismiss.allowed, false);
        assert.equal(cardBox.classList.contains('hidden'), true);

        daily.resetDailyMessageRuntime();
    } finally {
        globalThis.document = prevDoc;
        globalThis.localStorage = prevStore;
    }
});

test('F8 Localization: surah names localize in ar/fr/en while Quranic verse text remains verbatim Arabic', async () => {
    const built = JSON.parse(readFileSync('assets/data/daily-messages.json', 'utf8'));
    const hasArabic = (s) => /[\u0600-\u06FF]/.test(String(s || ''));

    // Every item in assets/data/daily-messages.json has localized fr/en surah names without Arabic leakage
    for (const item of built.items) {
        const arName = getLocalizedSurahName(item, 'ar');
        const frName = getLocalizedSurahName(item, 'fr');
        const enName = getLocalizedSurahName(item, 'en');
        assert.equal(arName, item.surah);
        assert.ok(frName.length > 0 && !hasArabic(frName), `Expected non-Arabic fr surah for ${item.id}, got ${frName}`);
        assert.ok(enName.length > 0 && !hasArabic(enName), `Expected non-Arabic en surah for ${item.id}, got ${enName}`);
        assert.ok(hasArabic(item.text), `Expected Arabic verse text for ${item.id}`);
    }

    // Specific check for Surah Al-Baqarah (by sura number and by Arabic name fallback)
    const baqaraItem = built.items.find(it => it.sura === 2);
    assert.ok(baqaraItem);
    assert.equal(getLocalizedSurahName(baqaraItem, 'ar'), 'البقرة');
    assert.equal(getLocalizedSurahName(baqaraItem, 'fr'), 'Al-Baqara');
    assert.equal(getLocalizedSurahName(baqaraItem, 'en'), 'Al-Baqarah');
    assert.equal(getLocalizedSurahName({ surah: 'البقرة' }, 'fr'), 'Al-Baqara');
    assert.equal(getLocalizedSurahName({ surah: 'البقرة' }, 'en'), 'Al-Baqarah');

    // Runtime render in French & English keeps verse Arabic while localizing surah name
    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    const store = createMemoryStore({ wellness_lang: 'fr' });
    const cardBox = { innerHTML: '', classList: makeClassList('hidden') };
    globalThis.localStorage = store;
    globalThis.document = {
        getElementById: (id) => (id === 'daily-message-card' ? cardBox : null)
    };

    try {
        const daily = await import('../src/views/daily.js');
        daily.resetDailyMessageRuntime();
        const now = new Date();
        await daily.initDailyMessage({
            loader: async () => [baqaraItem],
            now,
            store
        });
        assert.ok(cardBox.innerHTML.includes(`Sourate Al-Baqara — verset ${baqaraItem.aya}`));
        assert.ok(cardBox.innerHTML.includes(baqaraItem.text));
        assert.ok(cardBox.innerHTML.includes('dir="rtl"'));

        store.setItem('wellness_lang', 'en');
        daily.renderDailyMessageCard({ now, items: [baqaraItem], store });
        assert.ok(cardBox.innerHTML.includes(`Surah Al-Baqarah — Ayah ${baqaraItem.aya}`));
        assert.ok(cardBox.innerHTML.includes(baqaraItem.text));

        store.setItem('wellness_lang', 'ar');
        daily.renderDailyMessageCard({ now, items: [baqaraItem], store });
        assert.ok(cardBox.innerHTML.includes(`سورة البقرة — آية ${baqaraItem.aya}`));
        assert.ok(cardBox.innerHTML.includes(baqaraItem.text));

        daily.resetDailyMessageRuntime();
    } finally {
        globalThis.document = prevDoc;
        globalThis.localStorage = prevStore;
    }
});


