import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
    closeModal,
    getScrollLockCount,
    lockScroll,
    openModal,
    resetScrollLock,
    unlockScroll
} from '../src/lib/scrollLock.js';
import { getDict } from '../src/lib/i18n.js';
import { addInboxItem } from '../src/lib/inbox.js';
import { uiState } from '../src/views/shared.js';
import { createMemoryStore } from './helpers.js';

function makeClassList(initial = '') {
    const set = new Set(String(initial).split(/\s+/).filter(Boolean));
    return {
        add: (...cls) => cls.forEach(c => c && set.add(c)),
        remove: (...cls) => cls.forEach(c => set.delete(c)),
        toggle: (c, force) => (
            force === undefined
                ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true))
                : (force ? (set.add(c), true) : (set.delete(c), false))
        ),
        contains: (c) => set.has(c)
    };
}

function makeEl(id = '', cls = '') {
    const listeners = new Map();
    const attrs = new Map();
    return {
        id,
        className: cls,
        classList: makeClassList(cls),
        dataset: {},
        style: { setProperty() {} },
        children: [],
        value: '',
        checked: false,
        open: false,
        disabled: false,
        scrollTop: 0,
        _innerHTML: '',
        _innerText: '',
        get innerText() { return this._innerText; },
        set innerText(v) { this._innerText = String(v ?? ''); },
        get innerHTML() { return this._innerHTML; },
        set innerHTML(v) { this._innerHTML = String(v ?? ''); if (this._innerHTML === '') this.children = []; },
        appendChild(child) { this.children.push(child); return child; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        removeAttribute(k) { attrs.delete(k); if (k === 'open') this.open = false; },
        hasAttribute(k) { return attrs.has(k); },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        scrollIntoViewCalls: 0,
        scrollIntoView(opts) {
            this.scrollIntoViewCalls += 1;
            this.lastScrollOpts = opts;
        }
    };
}

test('F1: scrollLock nested modal counter locks on first modal and unlocks only after last modal closes', () => {
    const scrollCalls = [];
    const fakeDoc = {
        documentElement: {
            classList: makeClassList(''),
            scrollTop: 0
        }
    };
    const fakeWin = {
        scrollY: 420,
        scrollTo: (x, y) => scrollCalls.push([x, y])
    };

    assert.equal(getScrollLockCount(fakeDoc), 0);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), false);

    // Open 1st modal
    assert.equal(lockScroll(fakeDoc, fakeWin), 1);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), true);
    assert.equal(scrollCalls.length, 0);

    // Open 2nd nested modal (e.g. confirm dialog on top of inbox)
    fakeWin.scrollY = 0;
    assert.equal(lockScroll(fakeDoc, fakeWin), 2);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), true);
    assert.equal(scrollCalls.length, 0);

    // Close 1st nested modal -> still locked, still at count 1
    assert.equal(unlockScroll(fakeDoc, fakeWin), 1);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), true);
    assert.equal(scrollCalls.length, 0);

    // Close last modal -> unlocked and scroll restored to 420
    assert.equal(unlockScroll(fakeDoc, fakeWin), 0);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), false);
    assert.deepEqual(scrollCalls, [[0, 420]]);

    // Extra unlock never goes negative
    assert.equal(unlockScroll(fakeDoc, fakeWin), 0);
    assert.equal(getScrollLockCount(fakeDoc), 0);

    // Centralized openModal / closeModal idempotency
    const m1 = makeEl('m1', 'fixed inset-0 hidden');
    const m2 = makeEl('m2', 'fixed inset-0 hidden');
    fakeDoc.getElementById = (id) => (id === 'm1' ? m1 : id === 'm2' ? m2 : null);

    openModal('m1', fakeDoc, fakeWin);
    openModal('m1', fakeDoc, fakeWin); // double-open must not increment lock twice
    assert.equal(getScrollLockCount(fakeDoc), 1);

    openModal('m2', fakeDoc, fakeWin);
    assert.equal(getScrollLockCount(fakeDoc), 2);

    closeModal('m2', fakeDoc, fakeWin);
    assert.equal(getScrollLockCount(fakeDoc), 1);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), true);

    closeModal('m1', fakeDoc, fakeWin);
    closeModal('m1', fakeDoc, fakeWin); // already hidden must not decrement again
    assert.equal(getScrollLockCount(fakeDoc), 0);
    assert.equal(fakeDoc.documentElement.classList.contains('modal-open'), false);
});

test('F1-F4: backdrop close, openSettings(stats) scrollIntoView, single inbox icon, and add-modal structure', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevRAF = globalThis.requestAnimationFrame;

    const scrollCalls = [];
    const docListeners = {};
    const ids = [
        'view-daily', 'view-meds', 'view-settings', 'view-monthly', 'view-weekly', 'view-notes', 'view-appointments', 'view-metrics', 'view-drug-guide',
        'sec-stats', 'sec-notify', 'sec-display', 'sec-profile', 'sec-security', 'sec-backup', 'sec-modules', 'sec-drug-guide', 'sec-battery', 'sec-guide',
        'stats-range-sel', 'stats-body',
        'inbox-modal', 'inbox-list', 'inbox-badge', 'inbox-mark-all-btn', 'inbox-clear-all-btn',
        'custom-confirm-modal', 'confirm-icon', 'confirm-title', 'confirm-text', 'confirm-yes-btn', 'confirm-no-btn',
        'add-modal', 'add-modal-title', 'add-modal-body', 'add-advanced-section', 'add-guide-prescription-alert', 'btn-save-med',
        'add-mode-daily', 'add-mode-days', 'add-mode-monthly', 'add-mode-interval',
        'add-days-box', 'add-month-box', 'add-every-box',
        'custom-name', 'custom-type', 'custom-strength', 'custom-dose',
        'custom-start', 'custom-expiry', 'custom-expiry-wrap', 'custom-duration', 'custom-duration-days',
        'custom-month-day', 'custom-every', 'custom-stock', 'custom-low-stock', 'custom-meal', 'custom-confirm',
        'add-slots-box', 'add-times-box',
        'detail-modal', 'setup-modal', 'backup-pass-modal', 'emergency-modal', 'scanner-capture-modal', 'scan-review-modal', 'drug-guide-detail-modal', 'pin-lock-overlay',
        'nav-daily', 'nav-meds', 'nav-monthly', 'nav-appointments', 'nav-settings', 'nav-indicator', 'fab-add-med',
        'meds-list', 'meds-search-input',
        'toast-notification', 'toast-message', 'toast-icon',
        'current-day-name', 'header-day-tag', 'current-date-string', 'hijri-date',
        'greeting-text', 'today-indicator', 'insight-title', 'insight-text',
        'medications-container', 'progress-text-label', 'progress-bar', 'progress-bar-wrap',
        'streak-chip', 'celebration-card', 'missed-badge', 'missed-badge-text',
        'inventory-alert', 'water-card', 'metrics-card', 'upcoming-card', 'appt-alert',
        'backup-reminder', 'weekly-summary'
    ];
    const hiddenByDefault = new Set([
        'view-meds', 'view-settings', 'view-monthly', 'view-weekly', 'view-notes', 'view-appointments', 'view-metrics', 'view-drug-guide',
        'sec-stats', 'sec-notify', 'sec-display', 'sec-profile', 'sec-security', 'sec-backup', 'sec-modules', 'sec-drug-guide', 'sec-battery', 'sec-guide',
        'inbox-modal', 'custom-confirm-modal', 'add-modal', 'detail-modal', 'setup-modal', 'backup-pass-modal',
        'emergency-modal', 'scanner-capture-modal', 'scan-review-modal', 'drug-guide-detail-modal', 'pin-lock-overlay'
    ]);
    const elems = new Map(ids.map(id => [id, makeEl(id, hiddenByDefault.has(id) ? 'hidden' : '')]));

    const statsToggleHeader = makeEl('', 'w-full');
    statsToggleHeader.dataset = { action: 'toggle-section', section: 'stats' };
    const chevronStats = makeEl('chev-stats', '');

    elems.get('add-advanced-section').open = true;
    elems.get('add-advanced-section').setAttribute('open', '');

    const store = createMemoryStore({ wellness_lang: 'ar' });
    globalThis.localStorage = store;
    globalThis.requestAnimationFrame = (cb) => { cb(); return 1; };
    globalThis.window = {
        scrollY: 310,
        scrollTo: (x, y) => scrollCalls.push([x, y]),
        addEventListener() {},
        localStorage: store
    };
    globalThis.document = {
        hidden: false,
        _wellnessEventsBound: false,
        documentElement: {
            lang: 'ar',
            dir: 'rtl',
            scrollTop: 310,
            classList: makeClassList(''),
            style: { setProperty() {} }
        },
        getElementById: (id) => {
            if (id === 'chev-stats') return chevronStats;
            return elems.get(id) || null;
        },
        createElement: (tag) => makeEl('', tag),
        querySelector: (sel) => {
            if (sel === '[data-action="toggle-section"][data-section="stats"]') return statsToggleHeader;
            return null;
        },
        querySelectorAll: () => [],
        addEventListener: (type, fn) => {
            if (!docListeners[type]) docListeners[type] = [];
            docListeners[type].push(fn);
        }
    };

    try {
        resetScrollLock(globalThis.document);
        const { bindEvents, openSettings, switchView } = await import('../src/lib/ui.js');
        const {
            clearAllInboxEntries,
            openAddModal,
            openInboxModal,
            renderInboxList
        } = await import('../src/views/modals.js');

        bindEvents();

        // F2: openSettings('stats') preserves scroll during switchView then scrolls stats header into view
        openSettings('stats');
        assert.equal(elems.get('view-settings').classList.contains('hidden'), false);
        assert.equal(elems.get('sec-stats').classList.contains('hidden'), false);
        assert.equal(statsToggleHeader.scrollIntoViewCalls, 1);
        assert.deepEqual(statsToggleHeader.lastScrollOpts, { behavior: 'smooth', block: 'start' });
        assert.equal(scrollCalls.length, 0);

        // switchView without section scrolls back to top (0, 0)
        switchView('meds');
        assert.deepEqual(scrollCalls, [[0, 0]]);
        assert.equal(globalThis.document.documentElement.scrollTop, 0);

        // F3: Inbox list renders only ONE medication emoji per entry (never 💊 ... 💊)
        addInboxItem({
            id: 'inb_1',
            type: 'med',
            title: '💊 حان موعد دوائك',
            body: 'دواء تجريبي'
        });
        await openInboxModal();
        renderInboxList();
        const rowHtml = elems.get('inbox-list').innerHTML;
        const pillMatches = rowHtml.match(/💊/g) || [];
        assert.equal(pillMatches.length, 1);
        assert.equal(getScrollLockCount(globalThis.document), 1);

        // F3: Clear all triggers confirmation dialog (nested count -> 2)
        clearAllInboxEntries();
        assert.equal(elems.get('custom-confirm-modal').classList.contains('hidden'), false);
        assert.equal(getScrollLockCount(globalThis.document), 2);

        // F1: Backdrop click closes top confirm modal, then inbox modal
        for (const fn of docListeners.click || []) {
            fn({ target: elems.get('custom-confirm-modal') });
        }
        assert.equal(elems.get('custom-confirm-modal').classList.contains('hidden'), true);
        assert.equal(getScrollLockCount(globalThis.document), 1);

        for (const fn of docListeners.click || []) {
            fn({ target: elems.get('inbox-modal') });
        }
        assert.equal(elems.get('inbox-modal').classList.contains('hidden'), true);
        assert.equal(getScrollLockCount(globalThis.document), 0);

        // F1: PIN lock overlay must NEVER close via backdrop click
        openModal('pin-lock-overlay');
        assert.equal(getScrollLockCount(globalThis.document), 1);
        for (const fn of docListeners.click || []) {
            fn({ target: elems.get('pin-lock-overlay') });
        }
        assert.equal(elems.get('pin-lock-overlay').classList.contains('hidden'), false);
        closeModal('pin-lock-overlay');
        assert.equal(getScrollLockCount(globalThis.document), 0);

        // F4: openAddModal resets advanced <details> collapsed, syncs expiry empty placeholder, renders 3-col slots & .date-time-field
        openAddModal();
        assert.equal(elems.get('add-advanced-section').open, false);
        assert.equal(elems.get('custom-expiry-wrap').dataset.empty, 'true');
        const slotBtns = elems.get('add-slots-box').children;
        assert.equal(slotBtns.length, 3);
        assert.ok(slotBtns.every(btn => /\bw-full\b/.test(btn.className)));
        const timeRows = elems.get('add-times-box').children;
        assert.equal(timeRows.length, 1);
        assert.match(timeRows[0].children[1].className, /\bdate-time-field\b/);
        closeModal('add-modal');
    } finally {
        clearTimeout(uiState.idleTimer);
        clearTimeout(uiState.toastTimer);
        clearTimeout(uiState.highlightTimer);
        clearTimeout(uiState.maintTimer);
        clearInterval(uiState.rotatorTimer);
        clearInterval(uiState.dueWebTimer);
        resetScrollLock(globalThis.document);
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.requestAnimationFrame = prevRAF;
    }
});

test('F1-F4: HTML structure, CSS scroll-lock/date-time-field rules, and 3-language i18n keys', () => {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    const css = fs.readFileSync(path.resolve('src/styles/input.css'), 'utf8');

    // F1 CSS
    assert.match(css, /html\.modal-open,\s*html\.modal-open\s+body\s*\{[^}]*overflow:\s*hidden/);
    assert.match(css, /\.modal-scroll\s*\{[^}]*overscroll-behavior:\s*contain/);
    assert.match(css, /scroll-margin-top:/);
    assert.match(css, /\.date-time-field\s*\{/);
    assert.match(css, /\.date-field-wrap\[data-empty="true"\]\s+\.date-empty-placeholder/);

    // F3 Inbox button hierarchy (Mark All primary, Clear All secondary, not btn-danger)
    assert.match(html, /id="inbox-mark-all-btn"[^>]*btn-primary/);
    assert.match(html, /id="inbox-clear-all-btn"[^>]*btn-secondary/);
    assert.doesNotMatch(html, /id="inbox-clear-all-btn"[^>]*btn-danger/);

    // F4 Add modal sticky footer outside scrollable body + labels + 2-col + 3-col + collapsed <details>
    assert.match(html, /id="add-modal-body"[^>]*overscroll-contain/);
    assert.match(html, /for="custom-name"/);
    assert.match(html, /for="custom-type"/);
    assert.match(html, /for="custom-strength"/);
    assert.match(html, /for="custom-dose"/);
    assert.match(html, /grid grid-cols-2 gap-2\.5[^]*id="custom-strength"[^]*id="custom-dose"/);
    assert.match(html, /id="add-slots-box" class="grid grid-cols-3 gap-1\.5"/);
    assert.match(html, /id="custom-start"[^>]*class="date-time-field"/);
    assert.match(html, /id="custom-expiry"[^>]*class="date-time-field"/);
    assert.match(html, /id="custom-expiry-wrap"/);
    assert.match(html, /<details id="add-advanced-section"/);
    assert.doesNotMatch(html, /<details id="add-advanced-section"[^>]*\bopen\b/);

    const bodyIdx = html.indexOf('id="add-modal-body"');
    const detailsEndIdx = html.indexOf('</details>', bodyIdx);
    const saveBtnIdx = html.indexOf('id="btn-save-med"');
    assert.ok(bodyIdx !== -1 && detailsEndIdx !== -1 && saveBtnIdx > detailsEndIdx);

    // 3 languages parity for new keys
    const requiredKeys = [
        'medNameLabel',
        'medTypeLabel',
        'addSecBasic',
        'addSecSchedule',
        'addSecStock',
        'addSecAdvanced',
        'pickDatePlaceholder'
    ];
    for (const lang of ['ar', 'fr', 'en']) {
        const dict = getDict(lang);
        for (const k of requiredKeys) {
            assert.equal(typeof dict[k], 'string', `missing ${k} in ${lang}`);
            assert.ok(dict[k].trim().length > 0, `empty ${k} in ${lang}`);
        }
    }
});
