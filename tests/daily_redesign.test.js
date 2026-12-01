import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDict, t } from '../src/lib/i18n.js';
import { getDateKey } from '../src/lib/storage.js';
import { applyDoseTaken } from '../src/lib/dose.js';

function createMemoryStore(initial = {}) {
    const data = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
    return {
        get length() { return data.size; },
        key: (i) => Array.from(data.keys())[i] ?? null,
        getItem: (k) => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k)
    };
}

function makeClassList(initial = '') {
    const set = new Set(String(initial).split(/\s+/).filter(Boolean));
    return {
        add: (...cls) => cls.forEach(c => set.add(c)),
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

function makeEl(id = '', initialClass = '') {
    const attrs = {};
    return {
        id,
        innerHTML: '',
        innerText: '',
        value: '',
        checked: false,
        open: false,
        children: [],
        dataset: {},
        style: {},
        scrollIntoViewCalls: 0,
        classList: makeClassList(initialClass),
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        appendChild(c) { this.children.push(c); return c; },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        scrollIntoView() { this.scrollIntoViewCalls++; }
    };
}

function setupDailyDom(initialStore = {}) {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevMM = globalThis.matchMedia;

    const ids = [
        'greeting-text', 'header-sub', 'current-day-name', 'current-date-string', 'hijri-date',
        'missed-badge', 'missed-badge-text', 'next-dose-card', 'day-strip-days', 'today-indicator',
        'progress-text-label', 'progress-bar-wrap', 'progress-bar', 'streak-chip',
        'celebration-card', 'medications-container', 'insight-banner', 'insight-title', 'insight-text',
        'daily-more-section', 'upcoming-card', 'weekly-summary', 'water-card', 'metrics-card',
        'appt-alert', 'inventory-alert', 'backup-reminder', 'health-alert'
    ];
    const hiddenIds = new Set(['missed-badge', 'next-dose-card', 'today-indicator', 'streak-chip', 'water-card', 'metrics-card', 'appt-alert', 'inventory-alert', 'backup-reminder', 'health-alert']);
    const elems = new Map(ids.map(id => [id, makeEl(id, hiddenIds.has(id) ? 'hidden' : '')]));

    const medContainer = elems.get('medications-container');
    Object.defineProperty(medContainer, 'innerHTML', {
        get() { return this._innerHTML || ''; },
        set(v) { this._innerHTML = String(v ?? ''); this.children = []; }
    });
    const waterCard = elems.get('water-card');
    Object.defineProperty(waterCard, 'innerHTML', {
        get() { return this._innerHTML || ''; },
        set(v) {
            this._innerHTML = String(v ?? '');
            waterCard.firstElementChild = this._innerHTML.trim() ? makeEl('', 'water-inner') : null;
        }
    });

    const store = createMemoryStore(initialStore);
    globalThis.localStorage = store;
    globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
    globalThis.document = {
        hidden: false,
        documentElement: { classList: makeClassList('') },
        getElementById: (id) => elems.get(id) || null,
        createElement: (tag) => makeEl('', tag),
        querySelector: () => null,
        querySelectorAll: () => []
    };
    globalThis.window = {
        scrollTo() {},
        matchMedia: globalThis.matchMedia,
        localStorage: store
    };

    return {
        elems,
        store,
        restore() {
            globalThis.document = prevDoc;
            globalThis.window = prevWin;
            globalThis.localStorage = prevStore;
            globalThis.matchMedia = prevMM;
        }
    };
}

test('D2: 3-language parity for all new D2 i18n keys', () => {
    const d2Keys = [
        'tomorrowLabel', 'nextDoseTitle', 'nextDoseMarkTaken', 'nextDoseNow',
        'nextDoseInMin', 'nextDoseInHours', 'nextDoseInHoursMin', 'nextDoseOverdue',
        'nextDoseTomorrowAt', 'nextDoseMoreCount', 'progressCountOf',
        'dailyMoreTitle', 'dailyMoreSub', 'ariaDismissTip', 'ariaDayStrip'
    ];
    for (const k of d2Keys) {
        for (const lang of ['ar', 'fr', 'en']) {
            assert.equal(typeof getDict(lang)[k], 'string', `Missing ${lang}.${k}`);
            assert.ok(getDict(lang)[k].length > 0, `Empty ${lang}.${k}`);
        }
    }
    assert.equal(t('progressCountOf', { done: 3, total: 4 }, 'ar'), '3 من 4');
    assert.equal(t('progressCountOf', { done: 3, total: 4 }, 'fr'), '3 sur 4');
    assert.equal(t('progressCountOf', { done: 3, total: 4 }, 'en'), '3 of 4');
});

test('D2: index.html includes compact header, greeting+message hero card, classic day navigator card, next-dose-card, tip bar below doses, daily-more-section, and safe bottom padding', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const dailyHtml = html.slice(html.indexOf('id="view-daily"'), html.indexOf('id="view-meds"'));

    assert.ok(html.includes('main-safe-bottom'));
    assert.ok(dailyHtml.includes('id="daily-hero-card"'));
    assert.ok(dailyHtml.includes('id="greeting-text"'));
    assert.ok(dailyHtml.includes('id="daily-date-card"'));
    assert.ok(dailyHtml.includes('id="current-day-name"'));
    assert.ok(dailyHtml.includes('id="hijri-date"'));
    assert.ok(!html.includes('id="header-day-tag"'));

    const posHero = dailyHtml.indexOf('id="daily-hero-card"');
    const posMsg = dailyHtml.indexOf('id="daily-message-card"');
    const posDateCard = dailyHtml.indexOf('id="daily-date-card"');
    const posNext = dailyHtml.indexOf('id="next-dose-card"');
    const posMeds = dailyHtml.indexOf('id="medications-container"');
    const posTip = dailyHtml.indexOf('id="insight-banner"');
    const posMore = dailyHtml.indexOf('id="daily-more-section"');

    assert.ok(posHero > 0 && posMsg > posHero && posDateCard > posMsg && posNext > posDateCard && posMeds > posNext && posTip > posMeds && posMore > posTip);
});

test('D2: renderNextDoseCard, 7-day strip, slim progress, depleted-only stock chips, dismissible tip, and daily-more persistence', async () => {
    const now = new Date();
    const todayKey = getDateKey(now);
    const futureDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 10);
    const expirySoon = getDateKey(futureDate);

    const env = setupDailyDom({
        wellness_first_use: todayKey,
        wellness_lang: 'ar',
        wellness_modules: JSON.stringify({ water: true, upcoming: true, weeklySummary: true }),
        wellness_daily_more_open: '1',
        customMeds: JSON.stringify([
            {
                id: 'm_healthy',
                name: 'باراسيتامول',
                dose: '1 قرص',
                type: 'pill',
                slots: [1],
                times: { 1: '08:00' },
                order: 1,
                schedule: { type: 'daily' },
                startDate: todayKey,
                stock: 30,
                lowStockThreshold: 5
            },
            {
                id: 'm_low',
                name: 'أموكسيسيلين',
                dose: '1 كبسولة',
                type: 'syrup',
                slots: [3],
                times: { 3: '21:30' },
                order: 3,
                schedule: { type: 'daily' },
                startDate: todayKey,
                stock: 2,
                lowStockThreshold: 5,
                expiryDate: expirySoon
            }
        ])
    });

    try {
        const { renderDailyView, renderNextDoseCard, changeDay, goToToday, dismissDailyTip, focusWaterCard } = await import('../src/views/daily.js');
        const { uiState } = await import('../src/views/shared.js');
        uiState.currentDate = new Date(now);
        uiState.tipDismissed = false;

        renderDailyView();

        // 1. Classic day navigator displays today pill badge on today
        assert.equal(env.elems.get('today-indicator').classList.contains('hidden'), false);
        assert.ok(env.elems.get('today-indicator').innerHTML.includes(t('todayLabel', {}, 'ar')));
        assert.equal(env.elems.get('today-indicator').innerHTML.includes('data-action="go-today"'), false);

        // 2. Progress label formats as "0% (0/2)"
        assert.equal(env.elems.get('progress-text-label').innerText, '0% (0/2)');

        // 3. Next dose card shows pending med with complete-slot button
        const nextCardHtml = env.elems.get('next-dose-card').innerHTML;
        assert.equal(env.elems.get('next-dose-card').classList.contains('hidden'), false);
        assert.match(nextCardHtml, /data-action="complete-slot"/);
        assert.match(nextCardHtml, /أخذتها/);

        // 4. Daily rows show med-type badge, dose-circle-check, depleted stock ONLY (NOT 30 healthy stock!)
        const medChildren = env.elems.get('medications-container').children;
        const wraps = medChildren.filter(c => String(c.className || '').includes('dose-swipe-wrap'));
        assert.equal(wraps.length, 2);
        assert.ok(wraps[0].innerHTML.includes('med-type-pill'));
        assert.ok(wraps[0].innerHTML.includes('dose-circle-check'));
        assert.equal(wraps[0].innerHTML.includes(t('stockLeftBadge', { n: 30 }, 'ar')), false, 'Healthy stock count must not clutter daily row');
        assert.ok(wraps[1].innerHTML.includes('med-type-syrup'));
        assert.ok(wraps[1].innerHTML.includes(t('stockLowBadge', { n: 2 }, 'ar')), 'Low stock badge must appear on daily row');

        // 5. Daily-more restores open state from wellness_daily_more_open
        assert.equal(env.elems.get('daily-more-section').open, true);

        // 6. Dismissing tip hides #insight-banner
        dismissDailyTip();
        assert.equal(env.elems.get('insight-banner').classList.contains('hidden'), true);

        // 7. Navigating away from today reveals go-today button and hides next-dose-card
        changeDay(1);
        assert.equal(env.elems.get('today-indicator').classList.contains('hidden'), false);
        assert.ok(env.elems.get('today-indicator').innerHTML.includes('data-action="go-today"'));
        assert.equal(env.elems.get('next-dose-card').classList.contains('hidden'), true);

        // 8. Returning to today & marking all today's doses taken falls back to tomorrow's dose in next-dose-card
        goToToday();
        applyDoseTaken(todayKey, { id: 'm_healthy', key: 'm_healthy' }, true, { now, store: env.store });
        applyDoseTaken(todayKey, { id: 'm_low', key: 'm_low' }, true, { now, store: env.store });
        renderNextDoseCard(now);
        const tomorrowCardHtml = env.elems.get('next-dose-card').innerHTML;
        assert.equal(env.elems.get('next-dose-card').classList.contains('hidden'), false);
        assert.ok(tomorrowCardHtml.includes('غداً'));
        assert.equal(tomorrowCardHtml.includes('data-action="complete-slot"'), false);

        // 9. focusWaterCard opens #daily-more-section even if it was closed
        env.elems.get('daily-more-section').open = false;
        assert.equal(focusWaterCard(), true);
        assert.equal(env.elems.get('daily-more-section').open, true);

        // 10. Checked daily dose rows preserve readable <bdi> name without line-through and show takenAt badge
        renderDailyView();
        const checkedWraps = env.elems.get('medications-container').children.filter(c => String(c.className || '').includes('dose-swipe-wrap'));
        assert.equal(checkedWraps[0].innerHTML.includes('line-through'), false);
        assert.ok(checkedWraps[0].innerHTML.includes('<bdi>باراسيتامول</bdi>'));
        assert.ok(checkedWraps[0].innerHTML.includes('✓ '));
    } finally {
        env.restore();
    }
});

test('D2 regression: main-safe-bottom lives in @layer utilities without p-4 override and swipe wrapper matches 1rem radius', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const mainMatch = html.match(/<main\b[^>]*>/);
    assert.ok(mainMatch, '<main> tag missing');
    assert.ok(mainMatch[0].includes('main-safe-bottom'));
    assert.equal(/\bp-4\b/.test(mainMatch[0]), false, '<main> must not use p-4 which overrides main-safe-bottom');
    assert.ok(/\bpx-3\b/.test(mainMatch[0]) && /\bpt-2\.5\b/.test(mainMatch[0]));

    const css = fs.readFileSync('src/styles/input.css', 'utf8');
    const utilBlock = css.slice(css.indexOf('@layer utilities'));
    assert.ok(utilBlock.includes('.main-safe-bottom'), '.main-safe-bottom must be in @layer utilities');
    assert.match(css, /\.dose-swipe-wrap\s*\{[^}]*border-radius:\s*1rem/);
});
