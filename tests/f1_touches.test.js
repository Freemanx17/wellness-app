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
import { DAY_NAMES } from '../src/lib/constants.js';
import { getDict } from '../src/lib/i18n.js';
import { CURRENT_SCHEMA_VERSION, runMigrations, SCHEMA_VERSION_KEY } from '../src/lib/migrations.js';
import {
    computeStats,
    computeWeeklyProgress,
    getMedsForDate,
    getWeekDates,
    getWeekStart,
    orderedWeekdays,
    setWeekStart
} from '../src/lib/schedule.js';
import { renderCalendar, renderWeeklyAccordion } from '../src/views/calendar.js';
import { getMedsSort, setMedsSort, sortMedsList } from '../src/views/meds.js';
import { uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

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
        contains: (c) => set.has(c),
        toString: () => Array.from(set).join(' ')
    };
}

function makeEl(id = '', tag = 'DIV') {
    const attrs = {};
    let _innerHTML = '';
    const el = {
        id,
        tagName: tag.toUpperCase(),
        get innerHTML() { return _innerHTML; },
        set innerHTML(val) {
            _innerHTML = String(val ?? '');
            this.children = [];
        },
        innerText: '',
        open: false,
        dataset: {},
        style: {},
        children: [],
        className: '',
        classList: makeClassList(''),
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        appendChild(c) { this.children.push(c); return c; }
    };
    return el;
}

test('F1.أ & F1.ب: Arabic weekday names use ال, fr/en remain unchanged, and Weekly Summary is renamed to تقدّم العلاج', () => {
    const expectedAr = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    assert.deepEqual(DAY_NAMES, expectedAr);
    assert.deepEqual(getDict('ar').daysShort, expectedAr);
    assert.deepEqual(getDict('ar').dayNames, expectedAr);

    assert.deepEqual(getDict('fr').daysShort, ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam']);
    assert.deepEqual(getDict('en').daysShort, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);

    assert.equal(getDict('ar').weeklySummaryTitle, 'تقدّم العلاج');
    assert.equal(getDict('fr').weeklySummaryTitle, 'Progression du traitement');
    assert.equal(getDict('en').weeklySummaryTitle, 'Treatment progress');
    assert.ok(getDict('ar').modWeeklyTitle.includes('تقدّم العلاج'));
    assert.ok(getDict('fr').modWeeklyTitle.includes('Progression du traitement'));
    assert.ok(getDict('en').modWeeklyTitle.includes('Treatment progress'));
    assert.ok(getDict('ar').dailyMoreSub.includes('تقدّم العلاج'));

    const html = fs.readFileSync('index.html', 'utf8');
    const css = fs.readFileSync('src/styles/input.css', 'utf8');
    assert.equal(html.includes('خلاصة الأسبوع'), false);
    assert.equal(html.includes('ملخص الأسبوع'), false);
    assert.ok(html.includes('<div>الأحد</div><div>الإثنين</div><div>الثلاثاء</div><div>الأربعاء</div><div>الخميس</div><div>الجمعة</div><div>السبت</div>'));
    assert.ok(css.includes('#calendar-weekdays > div'));
    assert.ok(css.includes('.day-strip-dow'));
});

test('F1.ج: getWeekStart, orderedWeekdays, and getWeekDates handle 6/0/1 and cross month boundaries accurately', () => {
    const store = createMemoryStore();
    assert.equal(getWeekStart(store), 0);
    assert.deepEqual(orderedWeekdays(store), [0, 1, 2, 3, 4, 5, 6]);

    store.setItem('wellness_week_start', 'invalid');
    assert.equal(getWeekStart(store), 0);

    setWeekStart('6', store);
    assert.equal(getWeekStart(store), 6);
    assert.deepEqual(orderedWeekdays(store), [6, 0, 1, 2, 3, 4, 5]);

    setWeekStart('1', store);
    assert.equal(getWeekStart(store), 1);
    assert.deepEqual(orderedWeekdays(store), [1, 2, 3, 4, 5, 6, 0]);

    // Month boundary: Tue 2026-12-01 (Nov 2026 -> Dec 2026 transition)
    const dec1 = new Date(2026, 11, 1);
    assert.deepEqual(
        getWeekDates(dec1, 6).map(d => `${d.getMonth() + 1}-${d.getDate()}`),
        ['11-28', '11-29', '11-30', '12-1', '12-2', '12-3', '12-4']
    );
    assert.deepEqual(
        getWeekDates(dec1, 0).map(d => `${d.getMonth() + 1}-${d.getDate()}`),
        ['11-29', '11-30', '12-1', '12-2', '12-3', '12-4', '12-5']
    );
    assert.deepEqual(
        getWeekDates(dec1, 1).map(d => `${d.getMonth() + 1}-${d.getDate()}`),
        ['11-30', '12-1', '12-2', '12-3', '12-4', '12-5', '12-6']
    );

    // Month boundary: Sun 2026-03-01 (Feb 2026 -> Mar 2026 transition)
    const mar1 = new Date(2026, 2, 1);
    assert.deepEqual(
        getWeekDates(mar1, 6).map(d => `${d.getMonth() + 1}-${d.getDate()}`),
        ['2-28', '3-1', '3-2', '3-3', '3-4', '3-5', '3-6']
    );
    assert.deepEqual(
        getWeekDates(mar1, 0).map(d => `${d.getMonth() + 1}-${d.getDate()}`),
        ['3-1', '3-2', '3-3', '3-4', '3-5', '3-6', '3-7']
    );
    assert.deepEqual(
        getWeekDates(mar1, 1).map(d => `${d.getMonth() + 1}-${d.getDate()}`),
        ['2-23', '2-24', '2-25', '2-26', '2-27', '2-28', '3-1']
    );
});

test('F1.ج: renderCalendar, renderWeeklyAccordion, computeWeeklyProgress, and computeStats honor wellness_week_start (6, 0, 1)', () => {
    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    const prevCalDate = uiState.calendarDate;

    const elems = new Map([
        ['calendar-grid', makeEl('calendar-grid', 'DIV')],
        ['calendar-month-year', makeEl('calendar-month-year', 'H2')],
        ['calendar-weekdays', makeEl('calendar-weekdays', 'DIV')],
        ['weekly-accordion', makeEl('weekly-accordion', 'DIV')]
    ]);
    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_first_use: '2026-11-01',
        customMeds: JSON.stringify([
            {
                id: 'm_daily',
                name: 'دواء',
                dose: '1 قرص',
                type: 'pill',
                slots: [1],
                order: 1,
                schedule: { type: 'daily' },
                startDate: '2026-11-01'
            }
        ]),
        'meds_2026-11-29': JSON.stringify({ m_daily: true }),
        'meds_2026-11-30': JSON.stringify({ m_daily: true })
    });

    globalThis.localStorage = store;
    globalThis.document = {
        getElementById: (id) => elems.get(id) || null,
        createElement: (tag) => makeEl('', tag)
    };

    try {
        // Dec 1, 2026 is Tuesday (dow=2). Nov 1, 2026 is Sunday (dow=0).
        const cases = [
            // weekStart, Dec lead blanks, Nov lead blanks, first weekday header, second weekday header
            ['6', 3, 1, 'السبت', 'الأحد'],
            ['0', 2, 0, 'الأحد', 'الإثنين'],
            ['1', 1, 6, 'الإثنين', 'الثلاثاء']
        ];

        for (const [ws, decLead, novLead, firstLabel, secondLabel] of cases) {
            store.setItem('wellness_week_start', ws);

            uiState.calendarDate = new Date(2026, 11, 1); // Dec 2026
            renderCalendar();
            assert.equal(elems.get('calendar-grid').children.length, decLead + 31);
            assert.equal(elems.get('calendar-grid').children[decLead].tagName, 'BUTTON');
            assert.ok(elems.get('calendar-weekdays').innerHTML.startsWith(`<div>${firstLabel}</div><div>${secondLabel}</div>`));

            uiState.calendarDate = new Date(2026, 10, 1); // Nov 2026
            renderCalendar();
            assert.equal(elems.get('calendar-grid').children.length, novLead + 30);
            assert.equal(elems.get('calendar-grid').children[novLead].tagName, 'BUTTON');

            renderWeeklyAccordion();
            const weeklyItems = elems.get('weekly-accordion').children;
            assert.equal(weeklyItems.length, 7);
            assert.ok(weeklyItems[0].innerHTML.includes(firstLabel));
            assert.ok(weeklyItems[1].innerHTML.includes(secondLabel));
        }

        // Weekly progress & stats week boundaries on Wed 2026-12-02
        const now = new Date(2026, 11, 2, 10, 0, 0);
        store.setItem('wellness_week_start', '6'); // Sat 11-28..Fri 12-04 (elapsed up to today: 11-28,29,30,12-01,12-02 = 5 days, 2 done)
        const progSat = computeWeeklyProgress({ now, store, startDate: '2026-11-01' });
        assert.equal(progSat.cols[0].dow, 6);
        assert.equal(progSat.total, 5);
        assert.equal(progSat.done, 2);

        store.setItem('wellness_week_start', '0'); // Sun 11-29..Sat 12-05 (elapsed: 11-29,30,12-01,12-02 = 4 days, 2 done)
        const progSun = computeWeeklyProgress({ now, store, startDate: '2026-11-01' });
        assert.equal(progSun.cols[0].dow, 0);
        assert.equal(progSun.total, 4);
        assert.equal(progSun.done, 2);

        store.setItem('wellness_week_start', '1'); // Mon 11-30..Sun 12-06 (elapsed: 11-30,12-01,12-02 = 3 days, 1 done)
        const progMon = computeWeeklyProgress({ now, store, startDate: '2026-11-01' });
        assert.equal(progMon.cols[0].dow, 1);
        assert.equal(progMon.total, 3);
        assert.equal(progMon.done, 1);

        const stMon = computeStats(7, { now, store, startDate: '2026-11-01' });
        assert.deepEqual(stMon.wdOrdered.map(x => x.dow), [1, 2, 3, 4, 5, 6, 0]);
    } finally {
        uiState.calendarDate = prevCalDate;
        globalThis.document = prevDoc;
        globalThis.localStorage = prevStore;
    }
});

test('F1.د: meds sorting supports newest, oldest, name, and nextDose without altering Daily slot ordering', () => {
    const store = createMemoryStore({
        wellness_first_use: '2026-11-01'
    });
    assert.equal(getMedsSort(store), 'newest');
    setMedsSort('bad-mode', store);
    assert.equal(getMedsSort(store), 'newest');

    const meds = [
        {
            id: 'custom_1700000000001',
            name: 'Zyrtec',
            slots: [1],
            order: 1,
            times: { 1: '08:00' },
            schedule: { type: 'daily' },
            startDate: '2026-11-10'
        },
        {
            id: 'custom_1700000000003',
            name: 'Amoxicillin',
            slots: [3],
            order: 3,
            times: { 3: '21:30' },
            schedule: { type: 'daily' },
            startDate: '2026-11-15'
        },
        {
            id: 'custom_1700000000002',
            name: 'Metformin',
            slots: [2],
            order: 2,
            times: { 2: '13:00' },
            schedule: { type: 'daily' },
            startDate: '2026-11-15'
        }
    ];
    store.setItem('customMeds', JSON.stringify(meds));

    // Newest: 2026-11-15 (id ...003 before ...002), then 2026-11-10
    assert.deepEqual(
        sortMedsList(meds, 'newest').map(m => m.name),
        ['Amoxicillin', 'Metformin', 'Zyrtec']
    );

    // Oldest: 2026-11-10, then 2026-11-15 (id ...002 before ...003)
    assert.deepEqual(
        sortMedsList(meds, 'oldest').map(m => m.name),
        ['Zyrtec', 'Metformin', 'Amoxicillin']
    );

    // Name alphabetical
    assert.deepEqual(
        sortMedsList(meds, 'name', { lang: 'en' }).map(m => m.name),
        ['Amoxicillin', 'Metformin', 'Zyrtec']
    );

    // NextDose at 10:00 on 2026-11-20: Zyrtec is overdue (08:00), Metformin next upcoming (13:00), Amoxicillin (21:30).
    // Let's take Zyrtec & Metformin today so Amoxicillin is next today (21:30), then Zyrtec tomorrow 08:00, then Metformin tomorrow 13:00.
    const now = new Date(2026, 10, 20, 10, 0, 0);
    store.setItem('meds_2026-11-20', JSON.stringify({
        custom_1700000000001: true,
        custom_1700000000002: true
    }));
    assert.deepEqual(
        sortMedsList(meds, 'nextDose', { now, store }).map(m => m.name),
        ['Amoxicillin', 'Zyrtec', 'Metformin']
    );

    // Daily getMedsForDate remains strictly ordered by slot (order 1 -> 2 -> 3), unaffected by wellness_meds_sort
    setMedsSort('name', store);
    assert.deepEqual(
        getMedsForDate(now, { store }).map(m => m.order),
        [1, 2, 3]
    );
});

test('F1 Rule 4: schema v2 migration, legacy restore without data loss, and plaintext/encrypted backup support', async () => {
    // 1. Legacy backup without F1 fields restores cleanly and preserves all data
    const legacyStore = createMemoryStore({
        wellness_first_use: '2026-10-01',
        wellness_user_name: 'سمير',
        customMeds: JSON.stringify([{ id: 'custom_1', name: 'دواء', dose: '1', order: 1 }])
    });
    const legacyCode = buildBackupCode(legacyStore);
    const decodedLegacy = decodeBackupCode(legacyCode);
    assert.equal(decodedLegacy.ok, true);
    const targetLegacy = createMemoryStore();
    assert.equal(applyBackupSnapshot(decodedLegacy.data, targetLegacy), true);
    assert.equal(targetLegacy.getItem(SCHEMA_VERSION_KEY), String(CURRENT_SCHEMA_VERSION));
    assert.equal(getWeekStart(targetLegacy), 0);
    assert.equal(getMedsSort(targetLegacy), 'newest');
    assert.equal(targetLegacy.getItem('wellness_user_name'), 'سمير');

    // 2. Migration v2 normalizes corrupt weekStart/sort values safely
    const badPrefStore = createMemoryStore({
        wellness_schema_version: '1',
        wellness_week_start: '9',
        wellness_meds_sort: 'invalid'
    });
    const migRes = runMigrations(badPrefStore);
    assert.equal(migRes.fromVersion, 1);
    assert.equal(migRes.toVersion, CURRENT_SCHEMA_VERSION);
    assert.ok(migRes.applied.includes(2));
    assert.equal(badPrefStore.getItem('wellness_week_start'), '0');
    assert.equal(badPrefStore.getItem('wellness_meds_sort'), 'newest');

    // 3. New F1 fields round-trip in JSON, code, and encrypted JSON backups + reject invalid values
    const v2Store = createMemoryStore({
        wellness_first_use: '2026-11-01',
        wellness_week_start: '6',
        wellness_meds_sort: 'nextDose'
    });
    const jsonRes = parseBackupJSON(buildBackupJSON(v2Store));
    assert.equal(jsonRes.ok, true);
    assert.equal(jsonRes.data.wellness_week_start, '6');
    assert.equal(jsonRes.data.wellness_meds_sort, 'nextDose');

    const encJson = await buildEncryptedBackupJSON('Secret#2026', v2Store);
    const decRes = await decryptBackupJSON(encJson, 'Secret#2026');
    assert.equal(decRes.ok, true);
    assert.equal(decRes.data.wellness_week_start, '6');
    assert.equal(decRes.data.wellness_meds_sort, 'nextDose');

    assert.equal(validateBackup({ wellness_week_start: '3' }), null);
    assert.equal(validateBackup({ wellness_meds_sort: 'random' }), null);
});
