import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SECTIONS } from '../src/lib/constants.js';
import { ICONS } from '../src/lib/icons.js';
import { resetScrollLock } from '../src/lib/scrollLock.js';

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

function makeEl(id = '', tag = 'DIV', initialClass = '') {
    const attrs = {};
    const children = [];
    return {
        id,
        tagName: tag.toUpperCase(),
        innerHTML: '',
        innerText: '',
        textContent: '',
        value: '',
        readOnly: false,
        open: false,
        checked: false,
        disabled: false,
        placeholder: '',
        dataset: {},
        options: [],
        style: { setProperty() {}, right: '', insetInlineStart: '', opacity: '1', width: '', transform: '' },
        className: initialClass,
        classList: makeClassList(initialClass),
        children,
        setAttribute: (k, v) => { attrs[k] = String(v); },
        getAttribute: (k) => attrs[k] ?? null,
        removeAttribute: (k) => { delete attrs[k]; },
        hasAttribute: (k) => Object.hasOwn(attrs, k),
        appendChild: (c) => { children.push(c); return c; },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: () => {},
        focus: () => {},
        select: () => {},
        get offsetWidth() { return 100; }
    };
}

test('D5: index.html and input.css upgrade Settings, Drug Guide, 7 .sheet modals, and 4 .dialog-card modals without literal ✕', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    assert.equal(html.includes('✕'), false, 'index.html must not contain literal ✕ close glyphs');

    assert.ok(css.includes('.dialog-card {'));
    assert.ok(css.includes('html.high-contrast .dialog-card'));
    assert.ok(css.includes('#add-advanced-section > summary'));
    assert.ok(css.includes('#add-advanced-section[open] #add-adv-chev'));
    assert.ok(css.includes('[data-action="toggle-section"][aria-expanded="true"] .settings-chev'));

    const settingsHtml = html.slice(html.indexOf('id="view-settings"'), html.indexOf('id="view-appointments"'));
    assert.ok(settingsHtml.includes('data-i18n="navSettings"'));
    assert.equal((settingsHtml.match(/settings-accordion-card/g) || []).length, 15);
    assert.equal((settingsHtml.match(/class="list-row/g) || []).length, 15);
    assert.equal((settingsHtml.match(/class="segmented"/g) || []).length, 4);
    for (const sec of SECTIONS) {
        if (sec === 'stats' || sec === 'report') continue;
        assert.ok(settingsHtml.includes(`id="chev-${sec}"`), `missing chev-${sec}`);
        assert.ok(settingsHtml.includes(`id="sec-${sec}"`), `missing sec-${sec}`);
    }

    const guideHtml = html.slice(html.indexOf('id="view-drug-guide"'), html.indexOf('id="fab-add-med"'));
    assert.ok(guideHtml.includes('id="dg-search-icon"'));
    assert.ok(guideHtml.includes('class="field !ps-10"'));
    assert.ok(guideHtml.includes('bg-[var(--color-warning-bg)]'));

    const sheetIds = [
        'drug-guide-detail-modal',
        'add-modal',
        'detail-modal',
        'inbox-modal',
        'emergency-modal',
        'scanner-capture-modal',
        'scan-review-modal'
    ];
    for (let i = 0; i < sheetIds.length; i++) {
        const id = sheetIds[i];
        const start = html.indexOf(`id="${id}"`);
        assert.ok(start >= 0, `${id} exists`);
        const end = html.indexOf('<!-- Modal', start + 20);
        const block = end > start ? html.slice(start, end) : html.slice(start, start + 5000);
        assert.ok(block.includes('class="sheet'), `${id} uses .sheet`);
        assert.ok(block.includes('class="sheet-handle"'), `${id} has .sheet-handle`);
        assert.ok(block.includes('class="sheet-header"'), `${id} has .sheet-header`);
        assert.ok(block.includes('class="sheet-body') || block.includes('sheet-body modal-scroll'), `${id} has .sheet-body`);
        assert.ok(block.includes('class="icon-btn'), `${id} uses .icon-btn close button`);
    }

    for (const dialogId of ['custom-confirm-modal', 'setup-modal', 'pin-lock-overlay', 'backup-pass-modal']) {
        const start = html.indexOf(`id="${dialogId}"`);
        assert.ok(start >= 0, `${dialogId} exists`);
        const block = html.slice(start, start + 1400);
        assert.ok(block.includes('dialog-card'), `${dialogId} uses .dialog-card`);
    }
});

test('D5: Settings segmented controls, SVG icons, Setup/Emergency/Inbox, Drug Guide, and Scanner review UI', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevRaf = globalThis.requestAnimationFrame;

    const store = createMemoryStore({
        wellness_lang: 'ar',
        wellness_setup_done: '1',
        wellness_modules: JSON.stringify({ drugGuide: true, scanner: true, metrics: true, water: true }),
        wellness_med_profile: JSON.stringify({
            bloodType: 'O+',
            allergies: 'البنسلين',
            conditions: 'ارتفاع ضغط الدم',
            emergencyName: 'أحمد',
            emergencyPhone: '0550123456'
        }),
        customMeds: JSON.stringify([
            {
                id: 'med_d5_1',
                name: 'PARACETAMOL',
                dose: '1 قرص',
                type: 'pill',
                slots: [1],
                order: 1,
                timeStr: 'صباحاً',
                schedule: { type: 'daily' },
                startDate: '2025-01-01'
            }
        ]),
        wellness_inbox: JSON.stringify([
            {
                id: 'inb_1',
                dedupeKey: 'due_2026-01-01_med_d5_1',
                type: 'med',
                title: '💊 حان وقت جرعتك',
                body: 'PARACETAMOL — 1 قرص',
                createdAt: Date.now(),
                read: false
            }
        ])
    });

    const elems = new Map();
    const reg = (id, tag = 'DIV', cls = '') => {
        const el = makeEl(id, tag, cls);
        elems.set(id, el);
        return el;
    };

    const sectionBtns = {};
    [
        'view-daily', 'view-weekly', 'view-monthly', 'view-notes', 'view-settings',
        'view-appointments', 'view-metrics', 'view-reports', 'view-drug-guide',
        'medications-container', 'greeting-text', 'current-day-name', 'current-date-string', 'hijri-date',
        'header-logo-icon', 'inbox-btn', 'inbox-btn-icon', 'inbox-badge', 'fab-add-med',
        'day-strip-prev-icon', 'day-strip-next-icon', 'day-strip-days', 'today-indicator',
        'progress-text-label', 'progress-bar-wrap', 'progress-bar', 'streak-chip',
        'missed-badge', 'missed-badge-text', 'next-dose-card', 'daily-more-section',
        'daily-more-icon', 'daily-more-chev', 'insight-icon', 'insight-close-icon',
        'meds-guide-icon', 'meds-scanner-icon', 'meds-search-icon',
        'cal-prev-icon', 'cal-next-icon', 'calendar-weekdays',
        'appt-close-icon', 'note-close-icon', 'metric-close-icon',
        'dg-search-icon', 'dg-detail-close-icon', 'add-close-icon', 'add-adv-chev',
        'detail-close-icon', 'backup-pass-close-icon', 'inbox-close-icon', 'inbox-modal-icon',
        'emergency-close-icon', 'emergency-modal-icon', 'scanner-capture-close-icon', 'scan-review-close-icon',
        'confirm-icon', 'pin-lock-icon',
        'theme-dark', 'theme-light', 'font-1', 'font-2', 'font-3',
        'lang-ar', 'lang-fr', 'lang-en', 'motion-auto', 'motion-full', 'motion-low',
        'high-contrast-check', 'modules-list', 'guide-container', 'setup-card',
        'emergency-card-body', 'inbox-modal', 'inbox-list', 'inbox-mark-all-btn', 'inbox-clear-all-btn',
        'dg-search-disclaimer', 'dg-results-list', 'dg-detail-modal', 'drug-guide-detail-modal',
        'dg-detail-title', 'dg-detail-inn', 'dg-detail-disclaimer', 'dg-detail-body',
        'scan-review-body', 'scan-review-modal',
        'nav-daily', 'nav-meds', 'nav-monthly', 'nav-appointments', 'nav-settings', 'nav-indicator'
    ].forEach(id => reg(id, 'DIV', id.startsWith('view-') || id.endsWith('-modal') ? 'hidden' : ''));

    for (const sec of SECTIONS) {
        if (sec === 'stats' || sec === 'report') continue;
        reg('sec-' + sec, 'DIV', 'hidden');
        reg('chev-' + sec, 'SPAN', 'settings-chev');
        sectionBtns[sec] = reg('btn-sec-' + sec, 'BUTTON', 'list-row');
    }

    const docEl = makeEl('html', 'HTML');
    globalThis.localStorage = store;
    globalThis.requestAnimationFrame = (cb) => cb();
    globalThis.window = { localStorage: store, scrollTo() {}, scrollY: 0, matchMedia: () => ({ matches: false }), addEventListener: () => {} };
    globalThis.document = {
        documentElement: docEl,
        body: makeEl('body', 'BODY'),
        hidden: false,
        getElementById: (id) => elems.get(id) || null,
        querySelector: (sel) => {
            const m = sel.match(/^\[data-action="toggle-section"\]\[data-section="([a-zA-Z]+)"\]$/);
            if (m) return sectionBtns[m[1]] || null;
            return null;
        },
        querySelectorAll: () => [],
        createElement: (tag) => makeEl('', tag),
        addEventListener: () => {}
    };

    const { uiState } = await import('../src/views/shared.js');
    try {
        resetScrollLock(globalThis.document);
        const ui = await import('../src/lib/ui.js');
        const settings = await import('../src/views/settings.js');
        const modals = await import('../src/views/modals.js');
        const drugGuide = await import('../src/views/drugGuide.js');
        const scanner = await import('../src/views/scanner.js');

        ui.initApp();
        await new Promise((resolve) => setTimeout(resolve, 20));

        // 1. All Step D5 SVG icon slots populated
        for (const id of [
            'dg-search-icon', 'dg-detail-close-icon', 'add-close-icon', 'add-adv-chev',
            'detail-close-icon', 'backup-pass-close-icon', 'inbox-close-icon', 'inbox-modal-icon',
            'emergency-close-icon', 'emergency-modal-icon', 'scanner-capture-close-icon',
            'scan-review-close-icon', 'confirm-icon', 'pin-lock-icon'
        ]) {
            assert.ok(elems.get(id).innerHTML.includes('<svg'), `${id} populated with SVG`);
        }
        for (const sec of ['modules', 'drugGuide', 'profile', 'security', 'notify', 'battery', 'motion', 'hijri', 'backup', 'guide', 'theme', 'font', 'lang', 'name', 'about']) {
            assert.ok(elems.get('chev-' + sec).innerHTML.includes('<svg'), `chev-${sec} has chevron SVG`);
        }

        // 2. Segmented groups in Settings
        settings.setTheme(true);
        assert.equal(elems.get('theme-dark').className, 'segmented-btn is-active');
        assert.equal(elems.get('theme-dark').getAttribute('aria-pressed'), 'true');
        assert.equal(elems.get('theme-light').className, 'segmented-btn');

        settings.setFontScale(2);
        assert.equal(elems.get('font-2').className, 'segmented-btn is-active text-sm');
        assert.equal(elems.get('font-1').className, 'segmented-btn text-xs');

        settings.setMotion('low');
        assert.equal(elems.get('motion-low').className, 'segmented-btn is-active');
        assert.equal(elems.get('motion-auto').className, 'segmented-btn');

        settings.setAppLang('fr');
        assert.equal(elems.get('lang-fr').className, 'segmented-btn is-active');
        assert.equal(elems.get('lang-ar').className, 'segmented-btn');

        // 3. Accordion toggle + Settings templates
        settings.toggleSection('modules', true);
        assert.equal(elems.get('sec-modules').classList.contains('hidden'), false);
        assert.equal(sectionBtns.modules.getAttribute('aria-expanded'), 'true');
        assert.equal(elems.get('chev-modules').style.transform, 'rotate(180deg)');
        assert.ok(elems.get('modules-list').innerHTML.includes('bg-[var(--bg-subtle)]'));

        settings.toggleSection('guide', true);
        assert.ok(elems.get('guide-container').innerHTML.includes('class="card p-4 flex gap-3.5"'));
        assert.ok(elems.get('guide-container').innerHTML.includes('<svg'));

        // 4. Setup, Emergency Card, Inbox
        modals.renderSetup(0);
        assert.ok(elems.get('setup-card').innerHTML.includes('class="t-display'));
        assert.ok(elems.get('setup-card').innerHTML.includes('<svg'));

        modals.renderEmergencyCardBody();
        const emHtml = elems.get('emergency-card-body').innerHTML;
        assert.ok(emHtml.includes('<bdi>O+</bdi>'));
        assert.ok(emHtml.includes('<bdi>💊 PARACETAMOL</bdi>'));
        assert.ok(emHtml.includes('<svg'));

        store.setItem('wellness_inbox', JSON.stringify([
            {
                id: 'inb_1',
                dedupeKey: 'due_2026-01-01_med_d5_1',
                type: 'med',
                title: '💊 حان وقت جرعتك',
                body: 'PARACETAMOL — 1 قرص',
                createdAt: Date.now(),
                read: false
            }
        ]));
        modals.renderInboxList();
        const inboxHtml = elems.get('inbox-list').innerHTML;
        assert.equal((inboxHtml.match(/💊/g) || []).length, 1);
        assert.ok(inboxHtml.includes('icon-btn'));
        assert.ok(inboxHtml.includes(ICONS.trash));

        store.setItem('wellness_inbox', '[]');
        modals.renderInboxList();
        assert.ok(elems.get('inbox-list').innerHTML.includes(ICONS.emptyInbox));
        assert.equal(elems.get('inbox-list').innerHTML.includes('🔕'), false);

        // 5. Drug Guide results & detail
        const sampleGuide = {
            meta: { version: '1.0.0', disclaimer: { ar: 'إرشادي' } },
            dictionaries: {
                classes: { analg: ['مسكن', 'Analgésique', 'Analgesic'] },
                uses: {},
                flags: {},
                status: { reg: ['مسجل', 'Enregistré', 'Registered'] },
                refs: { forms: ['COMPRIME'], labs: ['SAIDAL'], countries: ['ALGERIE'] }
            },
            drugs: [
                {
                    id: 'paracetamol',
                    inn: 'PARACETAMOL',
                    q: 'paracetamol doliprane باراسيتامول 12b044',
                    name: { ar: 'باراسيتامول', fr: 'Paracétamol', en: 'Paracetamol' },
                    brands: ['DOLIPRANE'],
                    class: 'analg',
                    uses: [],
                    flags: [],
                    status: 'reg',
                    reviewStatus: 'unreviewed',
                    descriptionSource: null,
                    forms: [{ type: 'pill', strengths: ['500 MG'] }],
                    products: [['12B044', 'DOLIPRANE', 0, '500 MG', 'B/16', 0, 0, 'RE', 'I', 'L1', 1, 0]]
                }
            ]
        };
        drugGuide.renderDrugGuideResults({ guide: sampleGuide, lang: 'ar', query: 'DOLIPRANE', store });
        const dgListHtml = elems.get('dg-results-list').innerHTML;
        assert.ok(dgListHtml.includes('class="card p-4'));
        assert.ok(dgListHtml.includes(ICONS.chevronRight));
        assert.equal(dgListHtml.includes('›'), false);

        drugGuide.renderDrugGuideResults({ guide: sampleGuide, lang: 'ar', query: 'ZZZZZ_NONE', store });
        assert.ok(elems.get('dg-results-list').innerHTML.includes(ICONS.emptySearch));

        drugGuide.openDrugGuideDetail('paracetamol', { guide: sampleGuide, lang: 'ar' });
        const dgDetailHtml = elems.get('dg-detail-body').innerHTML;
        assert.ok(dgDetailHtml.includes('var(--bg-subtle)'));
        assert.ok(dgDetailHtml.includes('<bdi dir="ltr">12B044</bdi>'));

        // 6. Scanner review modal uses .field & design tokens
        const scanCardName = makeEl('scan-card-name', 'DIV', '');
        const scanMetaName = makeEl('scan-meta-name', 'DIV', '');
        const scanLowHintName = makeEl('scan-low-hint-name', 'P', '');
        elems.set('scan-card-name', scanCardName);
        elems.set('scan-meta-name', scanMetaName);
        elems.set('scan-low-hint-name', scanLowHintName);

        scanner.scanState.draft = {
            fields: {
                name: { value: 'DOLIPRANE', source: 'ocr', confidence: 'low' },
                strength: { value: '500 mg', source: 'ocr', confidence: 'medium' },
                type: { value: 'pill', source: 'manual', confidence: 'high' },
                expiryDate: { value: '', source: 'manual', confidence: 'low' },
                stock: { value: '16', source: 'guide', confidence: 'high' }
            },
            meta: {},
            rawText: 'DOLIPRANE 500 MG',
            diag: { method: 'brand', score: 0.9, reason: 'ok' }
        };
        scanner.renderScanReviewModal({ lang: 'ar' });
        const scanHtml = elems.get('scan-review-body').innerHTML;
        assert.ok(scanHtml.includes('class="field flex-1 min-w-0"'));
        assert.ok(scanHtml.includes('id="scan-rev-strength" data-scan-field="strength"'));
        assert.ok(scanHtml.includes('class="field"'));
        assert.ok(scanHtml.includes('var(--color-warning-bg)'));
        assert.ok(scanHtml.includes('var(--bg-subtle)'));

        scanner.updateScanField('name', 'DOLIPRANE 500');
        assert.ok(scanCardName.className.includes('var(--bg-subtle)'));
        assert.equal(scanLowHintName.className, 'hidden');
        await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
        clearInterval(uiState.rotatorTimer);
        clearInterval(uiState.dueWebTimer);
        clearTimeout(uiState.maintTimer);
        clearTimeout(uiState.idleTimer);
        clearTimeout(uiState.toastTimer);
        clearTimeout(uiState.highlightTimer);
        uiState.rotatorTimer = null;
        uiState.dueWebTimer = null;
        uiState.maintTimer = null;
        uiState.idleTimer = null;
        uiState.toastTimer = null;
        uiState.highlightTimer = null;
        resetScrollLock(globalThis.document);
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.requestAnimationFrame = prevRaf;
    }
});
