import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Phase 1 Neumorphic Design System: unified light, dark, and high-contrast tokens', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    const rootBlock = css.slice(css.indexOf(':root {'), css.indexOf('html.dark {'));
    const darkBlock = css.slice(css.indexOf('html.dark {'), css.indexOf('html.high-contrast {'));
    const hcBlock = css.slice(css.indexOf('html.high-contrast {'), css.indexOf('html.dark.high-contrast {'));
    const darkHcBlock = css.slice(css.indexOf('html.dark.high-contrast {'), css.indexOf('/* دعم حجم خط النظام'));

    // Light cool soft surfaces & semantic palette preserved
    assert.ok(rootBlock.includes('--bg-app: #eef2f7;'));
    assert.ok(rootBlock.includes('--bg-surface: #f4f7fb;'));
    assert.ok(rootBlock.includes('--bg-surface-elevated: #f8fafd;'));
    assert.ok(rootBlock.includes('--bg-subtle: #e7ecf4;'));
    for (const semantic of ['--color-primary:', '--color-success:', '--color-warning:', '--color-danger:', '--color-info:']) {
        assert.ok(rootBlock.includes(semantic), `Missing light semantic token ${semantic}`);
    }

    // Unified shadow, radius, height, and motion tokens
    for (const token of [
        '--neu-shadow-raised-sm:', '--neu-shadow-raised:', '--neu-shadow-raised-lg:',
        '--neu-shadow-inset-sm:', '--neu-shadow-inset:', '--neu-shadow-pressed:',
        '--neu-shadow-floating:', '--neu-shadow-primary:', '--neu-shadow-danger:',
        '--neu-focus-ring:', '--radius-card:', '--radius-container:', '--radius-field:',
        '--radius-btn:', '--radius-pill:', '--height-field:', '--height-btn:',
        '--motion-fast:', '--motion-base:', '--ease-soft:'
    ]) {
        assert.ok(rootBlock.includes(token), `Missing :root token ${token}`);
    }

    // Dark mode multi-level surfaces and balanced dual shadows
    assert.ok(darkBlock.includes('--bg-app: #141928;'));
    assert.ok(darkBlock.includes('--bg-surface: #1b2236;'));
    assert.ok(darkBlock.includes('--bg-surface-elevated: #222b42;'));
    assert.ok(darkBlock.includes('--bg-subtle: #111624;'));
    for (const sh of ['--neu-shadow-raised:', '--neu-shadow-inset:', '--neu-shadow-pressed:', '--neu-shadow-floating:']) {
        assert.ok(darkBlock.includes(sh), `Missing dark shadow token ${sh}`);
    }

    // High-contrast light & dark neutralize soft shadows in favor of clear borders
    for (const [label, block] of [['html.high-contrast', hcBlock], ['html.dark.high-contrast', darkHcBlock]]) {
        assert.ok(block.includes('--neu-shadow-raised: none;'), `${label} must disable raised shadow`);
        assert.ok(block.includes('--neu-shadow-inset: none;'), `${label} must disable inset shadow`);
        assert.ok(block.includes('--neu-shadow-floating: none;'), `${label} must disable floating shadow`);
    }
});

test('Phase 1 Neumorphic Design System: reusable primitives, local fonts, and calm/reduced-motion support', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    for (const cls of [
        '.neu-raised {', '.neu-raised-sm {', '.neu-raised-lg {',
        '.neu-inset {', '.neu-inset-sm {', '.neu-floating {',
        '.neu-btn-soft {', '.neu-btn-pressed {'
    ]) {
        assert.ok(css.includes(cls), `Missing reusable Neumorphic class ${cls}`);
    }

    // Core primitives wired to unified Neumorphic tokens
    assert.match(css, /\.card\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised\)/);
    assert.match(css, /\.field\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-inset\)/);
    assert.match(css, /\.date-time-field\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-inset\)/);
    assert.match(css, /\.btn-primary\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-primary\)/);
    assert.match(css, /\.btn-secondary\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/);
    assert.match(css, /\.sheet\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-floating\)/);
    assert.match(css, /\.dialog-card\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-floating\)/);

    // Local Arabic fonts preserved with zero external CDN imports
    assert.ok(css.includes("'Tajawal'"));
    assert.ok(css.includes("'Aref Ruqaa'"));
    assert.equal(css.includes('fonts.googleapis.com'), false, 'Must not import external CDN fonts');

    // Reduced motion and Calm Mode suppress interactive transitions cleanly
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.neu-btn-soft/);
    assert.match(css, /html\.calm\s+\.neu-btn-soft/);
});

function parseHexColor(hex) {
    const clean = hex.trim().replace(/^#/, '');
    assert.match(clean, /^[0-9a-fA-F]{6}$/, `Expected 6-digit hex color, got ${hex}`);
    return [
        parseInt(clean.slice(0, 2), 16),
        parseInt(clean.slice(2, 4), 16),
        parseInt(clean.slice(4, 6), 16)
    ];
}

function relativeLuminance(hex) {
    const [r, g, b] = parseHexColor(hex).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexA);
    const l2 = relativeLuminance(hexB);
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
}

function extractCssVars(block) {
    const vars = {};
    for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
        vars[m[1]] = m[2].trim();
    }
    return vars;
}

test('Phase 1 High-Contrast Regression: WCAG contrast ratios across all 4 theme modes', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    const rootVars = extractCssVars(css.slice(css.indexOf(':root {'), css.indexOf('html.dark {')));
    const darkVars = { ...rootVars, ...extractCssVars(css.slice(css.indexOf('html.dark {'), css.indexOf('html.high-contrast {'))) };
    const hcRaw = extractCssVars(css.slice(css.indexOf('html.high-contrast {'), css.indexOf('html.dark.high-contrast {')));
    const hcVars = { ...rootVars, ...hcRaw };
    const darkHcRaw = extractCssVars(css.slice(css.indexOf('html.dark.high-contrast {'), css.indexOf('/* دعم حجم خط النظام')));
    const darkHcVars = { ...darkVars, ...hcRaw, ...darkHcRaw };

    // Explicitly catch the original Dark High-Contrast regression
    assert.ok(darkHcRaw['--color-primary-soft'], 'html.dark.high-contrast must explicitly define --color-primary-soft');
    assert.notEqual(darkHcRaw['--color-primary-text'].toLowerCase(), '#000000', 'html.dark.high-contrast --color-primary-text must not be black');
    assert.ok(hcRaw['--color-on-primary'], 'html.high-contrast should explicitly define --color-on-primary');

    const themes = [
        { name: 'light', vars: rootVars, minPrimaryText: 4.5, minOnPrimary: 4.5 },
        { name: 'dark', vars: darkVars, minPrimaryText: 4.5, minOnPrimary: 4.4 },
        { name: 'light high-contrast', vars: hcVars, minPrimaryText: 7.0, minOnPrimary: 4.5 },
        { name: 'dark high-contrast', vars: darkHcVars, minPrimaryText: 7.0, minOnPrimary: 7.0 }
    ];

    for (const { name, vars, minPrimaryText, minOnPrimary } of themes) {
        // --text-main on all primary surfaces
        for (const bgKey of ['--bg-surface', '--bg-surface-elevated', '--bg-subtle']) {
            const ratio = contrastRatio(vars['--text-main'], vars[bgKey]);
            assert.ok(ratio >= 7.0, `${name}: --text-main (${vars['--text-main']}) on ${bgKey} (${vars[bgKey]}) contrast ${ratio.toFixed(2)} < 7.0`);
        }

        // --color-primary-text on all interactive button/card surfaces (guards .day-nav-pill:hover, .btn-secondary:hover, .neu-btn-soft:hover, .settings-row-icon)
        for (const bgKey of ['--bg-surface', '--bg-surface-elevated', '--bg-subtle']) {
            const ratio = contrastRatio(vars['--color-primary-text'], vars[bgKey]);
            assert.ok(ratio >= minPrimaryText, `${name}: --color-primary-text (${vars['--color-primary-text']}) on ${bgKey} (${vars[bgKey]}) contrast ${ratio.toFixed(2)} < ${minPrimaryText}`);
        }

        // --color-primary-text on solid --color-primary-soft (guards go-today, active mood buttons, HC hover states)
        if (/^#[0-9a-fA-F]{6}$/.test(vars['--color-primary-soft'])) {
            const softRatio = contrastRatio(vars['--color-primary-text'], vars['--color-primary-soft']);
            assert.ok(softRatio >= minPrimaryText, `${name}: --color-primary-text (${vars['--color-primary-text']}) on --color-primary-soft (${vars['--color-primary-soft']}) contrast ${softRatio.toFixed(2)} < ${minPrimaryText}`);
        }

        // --color-on-primary on --color-primary (guards .btn-primary, active .chip, active .segmented-btn, active .day-nav-pill in HC, active bottom nav)
        const onPrimaryRatio = contrastRatio(vars['--color-on-primary'], vars['--color-primary']);
        assert.ok(onPrimaryRatio >= minOnPrimary, `${name}: --color-on-primary (${vars['--color-on-primary']}) on --color-primary (${vars['--color-primary']}) contrast ${onPrimaryRatio.toFixed(2)} < ${minOnPrimary}`);
    }

    // Solid danger button in dark & dark high-contrast meets WCAG AA (>= 4.5:1)
    assert.match(css, /html\.dark\s+\.btn-danger\.btn-danger-solid,\s*html\.dark\.high-contrast\s+\.btn-danger\.btn-danger-solid\s*\{[^}]*background-color:\s*#be123c;[^}]*color:\s*#ffffff;/);
    assert.ok(contrastRatio('#ffffff', '#be123c') >= 4.5);
});

test('Phase 1 High-Contrast Regression: .day-nav-pill interactive states and high-contrast component safeguards', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    // Complete .day-nav-pill state coverage (base + high-contrast)
    for (const pattern of [
        /\.day-nav-pill:hover:not\(:disabled\)\s*\{[^}]*color:\s*var\(--color-primary-text\)/,
        /\.day-nav-pill:active:not\(:disabled\)\s*\{[^}]*color:\s*var\(--text-main\)/,
        /\.day-nav-pill:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--color-primary\)/,
        /\.day-nav-pill:disabled,\s*\.day-nav-pill\[aria-disabled="true"\]/,
        /html\.high-contrast\s+\.day-nav-pill\s*\{[^}]*color:\s*var\(--text-main\)/,
        /html\.high-contrast\s+\.day-nav-pill:hover:not\(:disabled\)\s*\{[^}]*background-color:\s*var\(--color-primary-soft\);[^}]*color:\s*var\(--color-primary-text\)/,
        /html\.high-contrast\s+\.day-nav-pill:active:not\(:disabled\)\s*\{[^}]*background-color:\s*var\(--color-primary\);[^}]*color:\s*var\(--color-on-primary\)/,
        /html\.high-contrast\s+\.day-nav-pill:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--color-primary\)/
    ]) {
        assert.match(css, pattern, `Missing .day-nav-pill rule matching ${pattern}`);
    }

    // Secondary audit: high-contrast safeguards for nav, today/go-today, chips, segmented, buttons, selects, calendar badge, mood, scanner chips
    for (const pattern of [
        /html\.high-contrast\s+\.bottom-nav-wrap\s*>\s*div/,
        /html\.high-contrast\s+\.bottom-nav-wrap\s+\[data-action="switch-view"\]:not\(\[aria-current="page"\]\)/,
        /html\.dark\.high-contrast\s+\.bottom-nav-wrap\s+\[aria-current="page"\]/,
        /html\.dark\.high-contrast\s+#today-indicator\s*>\s*span/,
        /html\.dark\.high-contrast\s+#header-logo-icon/,
        /html\.dark\.high-contrast\s+\[data-action="dg-select-form"\]\.text-white/,
        /html\.high-contrast\s+\[data-action="go-today"\]\s*\{[^}]*background-color:\s*var\(--color-primary-soft\);[^}]*color:\s*var\(--color-primary-text\)/,
        /html\.high-contrast\s+\.btn-secondary:hover:not\(:disabled\)/,
        /html\.high-contrast\s+\.btn-secondary:active:not\(:disabled\)/,
        /html\.high-contrast\s+\.neu-btn-soft:hover:not\(:disabled\)/,
        /html\.high-contrast\s+\.neu-btn-soft:active:not\(:disabled\)/,
        /html\.high-contrast\s+\.chip\s*\{[^}]*color:\s*var\(--text-main\)/,
        /html\.high-contrast\s+\.segmented-btn\s*\{[^}]*color:\s*var\(--text-main\)/,
        /select\.field\s+option\s*\{[^}]*background-color:\s*var\(--bg-surface\);[^}]*color:\s*var\(--text-main\)/,
        /\.cal-day-today\s+\.cal-day-badge\s*\{[^}]*color:\s*var\(--color-on-primary\)/,
        /html\.high-contrast\s+\.mood-choice-btn,\s*html\.high-contrast\s+\.mood-daily-face-btn/,
        /html\.high-contrast\s+\.scan-slot-chip\.is-active/
    ]) {
        assert.match(css, pattern, `Missing high-contrast safeguard matching ${pattern}`);
    }
});

test('Phase 1 High-Contrast Regression: repeated yesterday/tomorrow/today navigation preserves indicator contract', async () => {
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    const prevStore = globalThis.localStorage;
    const prevMM = globalThis.matchMedia;

    const data = new Map([['app_lang', 'ar'], ['theme_mode', 'dark'], ['high_contrast', '1']]);
    const store = {
        get length() { return data.size; },
        key: (i) => Array.from(data.keys())[i] ?? null,
        getItem: (k) => (data.has(k) ? data.get(k) : null),
        setItem: (k, v) => data.set(k, String(v)),
        removeItem: (k) => data.delete(k)
    };

    const makeClassList = (initial = '') => {
        const set = new Set(String(initial).split(/\s+/).filter(Boolean));
        return {
            add: (...cls) => cls.forEach((c) => set.add(c)),
            remove: (...cls) => cls.forEach((c) => set.delete(c)),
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
    };

    const makeEl = (id = '') => ({
        id,
        innerHTML: '',
        innerText: '',
        children: [],
        dataset: {},
        style: {},
        classList: makeClassList(''),
        setAttribute() {},
        getAttribute: () => null,
        appendChild(c) { this.children.push(c); return c; },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        scrollIntoView() {}
    });

    const ids = [
        'greeting-text', 'header-sub', 'current-day-name', 'current-date-string', 'hijri-date',
        'missed-badge', 'missed-badge-text', 'next-dose-card', 'day-strip-days', 'today-indicator',
        'progress-text-label', 'progress-bar-wrap', 'progress-bar', 'streak-chip',
        'celebration-card', 'medications-container', 'insight-banner', 'insight-title', 'insight-text',
        'daily-more-section', 'upcoming-card', 'weekly-summary', 'water-card', 'metrics-card',
        'appt-alert', 'inventory-alert', 'backup-reminder', 'health-alert'
    ];
    const elems = new Map(ids.map((id) => [id, makeEl(id)]));

    globalThis.localStorage = store;
    globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
    globalThis.document = {
        hidden: false,
        documentElement: { classList: makeClassList('dark high-contrast') },
        getElementById: (id) => elems.get(id) || null,
        createElement: () => makeEl(''),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {}
    };
    globalThis.window = {
        location: { hash: '' },
        addEventListener() {},
        removeEventListener() {}
    };

    try {
        const { changeDay, goToToday } = await import('../src/views/daily.js');
        const todayInd = elems.get('today-indicator');

        goToToday();
        assert.ok(todayInd.innerHTML.includes('<span'), 'Today view must render Today badge');
        assert.equal(todayInd.innerHTML.includes('data-action="go-today"'), false);

        // Tap Yesterday multiple times
        changeDay(-1);
        assert.ok(todayInd.innerHTML.includes('data-action="go-today"'), 'Yesterday view must render Back to Today button');
        changeDay(-1);
        assert.ok(todayInd.innerHTML.includes('data-action="go-today"'), '2 days ago view must render Back to Today button');

        // Tap Tomorrow back to Today
        changeDay(1);
        assert.ok(todayInd.innerHTML.includes('data-action="go-today"'));
        changeDay(1);
        assert.ok(todayInd.innerHTML.includes('<span') && !todayInd.innerHTML.includes('data-action="go-today"'), 'Returning to Today via Tomorrow must restore Today badge');

        // Tap Tomorrow into future, then Go Today
        changeDay(1);
        assert.ok(todayInd.innerHTML.includes('data-action="go-today"'), 'Tomorrow view must render Back to Today button');
        goToToday();
        assert.ok(todayInd.innerHTML.includes('<span') && !todayInd.innerHTML.includes('data-action="go-today"'), 'goToToday must restore Today badge');
    } finally {
        globalThis.document = prevDoc;
        globalThis.window = prevWin;
        globalThis.localStorage = prevStore;
        globalThis.matchMedia = prevMM;
    }
});

