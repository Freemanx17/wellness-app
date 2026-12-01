import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Phase 3 Neumorphic Surfaces & Modals: sheets, dialogs, progress track, badges, dose cards, and inputs use unified tokens', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    for (const pattern of [
        /\.sheet-handle\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-inset-sm\)/,
        /\.sheet-footer\s*\{[^}]*env\(safe-area-inset-bottom/,
        /\.field:hover:not\(:disabled\):not\(:focus\)\s*\{/,
        /\.date-time-field:hover:not\(:disabled\):not\(:focus\)\s*\{/,
        /#header-logo-icon\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-primary\)/,
        /#progress-bar-wrap\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-inset-sm\)/,
        /#progress-bar\s*\{[^}]*linear-gradient\(/,
        /#toast-notification\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-floating\)/,
        /\.dose-circle-check\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-inset-sm\)/,
        /\.dose-swipe-wrap\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.med-icon-badge\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.metric-icon-badge\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.settings-row-icon\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.scan-slot-chip\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.cal-day-core\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.mood-bar-30d\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-inset-sm\)/,
        /\.mood-choice-btn\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/,
        /\.mood-daily-face-btn\s*\{[^}]*box-shadow:\s*var\(--neu-shadow-raised-sm\)/
    ]) {
        assert.match(css, pattern, `Missing Phase 3 Neumorphic surface rule matching ${pattern}`);
    }

    // High-contrast mode cleanly strips soft shadows and uses crisp borders across all upgraded surfaces
    for (const pattern of [
        /html\.high-contrast\s+\.sheet-handle\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+#header-logo-icon\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+#progress-bar-wrap\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+#progress-bar\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+#toast-notification\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.dose-circle-check\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.dose-swipe-wrap\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.med-icon-badge\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.metric-icon-badge\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.settings-row-icon\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.cal-day-core\s*\{[^}]*box-shadow:\s*none;/,
        /html\.high-contrast\s+\.mood-bar-30d\s*\{[^}]*box-shadow:\s*none;/
    ]) {
        assert.match(css, pattern, `Missing High-Contrast shadow neutralization rule matching ${pattern}`);
    }
});

test('Phase 3 Neumorphic Surfaces & Modals: smooth modal/sheet/toast entrance animations respect Calm Mode and reduced motion', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    for (const pattern of [
        /@keyframes\s+backdropFadeIn/,
        /@keyframes\s+sheetSlideUp/,
        /@keyframes\s+dialogPopIn/,
        /@keyframes\s+toastSlideDown/,
        /\[role="dialog"\]:not\(\.hidden\)\s*\{[^}]*animation:\s*backdropFadeIn/,
        /\[role="dialog"\]:not\(\.hidden\)\s*>\s*\.sheet\s*\{[^}]*animation:\s*sheetSlideUp/,
        /\[role="dialog"\]:not\(\.hidden\)\s*>\s*\.dialog-card\s*\{[^}]*animation:\s*dialogPopIn/,
        /#toast-notification:not\(\.hidden\)\s*\{[^}]*animation:\s*toastSlideDown/
    ]) {
        assert.match(css, pattern, `Missing modal/toast motion rule matching ${pattern}`);
    }

    const reducedBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'), css.indexOf('html.calm .logo-pulse'));
    const calmBlock = css.slice(css.indexOf('html.calm .logo-pulse'), css.indexOf('/* ================= قصّ صورة علبة الدواء'));

    for (const [label, block] of [['prefers-reduced-motion', reducedBlock], ['html.calm', calmBlock]]) {
        assert.ok(block.includes('[role="dialog"]:not(.hidden) > .sheet'), `${label} must suppress sheet entrance animation`);
        assert.ok(block.includes('[role="dialog"]:not(.hidden) > .dialog-card'), `${label} must suppress dialog entrance animation`);
        assert.ok(block.includes('#toast-notification:not(.hidden)'), `${label} must suppress toast entrance animation`);
        assert.ok(block.includes('.mood-choice-btn'), `${label} must suppress mood button transitions`);
    }
});
