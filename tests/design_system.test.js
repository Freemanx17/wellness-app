import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ICONS } from '../src/lib/icons.js';
import { getDict } from '../src/lib/i18n.js';

test('D1: input.css defines typography scale, component primitives, med-type soft tokens, and theme/fs modes', () => {
    const css = fs.readFileSync('src/styles/input.css', 'utf8');

    for (const cls of [
        '.t-caption', '.t-body', '.t-title', '.t-heading', '.t-display',
        '.card', '.card-flat', '.section-title', '.chip', '.list-row',
        '.segmented', '.segmented-btn', '.sheet', '.field', '.icon-btn',
        '.med-icon-badge', '.med-type-pill', '.med-type-syrup', '.med-type-injection',
        '.med-type-drops', '.med-type-ointment', '.med-type-spray', '.med-type-patch'
    ]) {
        assert.ok(css.includes(cls), `Missing CSS class ${cls}`);
    }

    assert.match(css, /font-size:\s*calc\(100%\s*\*\s*var\(--fs,\s*1\)\)/);
    assert.match(css, /html\.dark\s*\{[^}]*--med-pill-bg/);
    assert.match(css, /html\.high-contrast\s*\{[^}]*--med-pill-bg/);
    assert.match(css, /html\.dark\.high-contrast\s*\{[^}]*--med-pill-bg/);
});

test('D1: icons.js provides unified stroke-width 1.75 SVG icons and empty state illustrations', () => {
    const uiIconKeys = [
        'home', 'pill', 'calendar', 'calendarDays', 'stethoscope', 'settings',
        'plus', 'close', 'trash', 'check', 'chevronDown', 'chevronLeft', 'chevronRight',
        'lock', 'droplet', 'heartPulse', 'sliders', 'shield', 'printer', 'download',
        'upload', 'bell', 'search', 'camera', 'image', 'barcode', 'book', 'info',
        'helpCircle', 'user', 'clock', 'edit', 'copy', 'share', 'refresh',
        'alertTriangle', 'fileText', 'listChecks', 'barChart', 'moon', 'sun',
        'globe', 'type', 'activity', 'package', 'utensils', 'flame', 'sparkles',
        'smartphone', 'database', 'layers'
    ];
    for (const k of uiIconKeys) {
        assert.equal(typeof ICONS[k], 'string', `Missing UI icon ${k}`);
        assert.match(ICONS[k], /stroke="currentColor"/, `${k} must use currentColor`);
        assert.match(ICONS[k], /stroke-width="1\.75"/, `${k} must use stroke-width="1.75"`);
    }

    for (const k of ['emptyMeds', 'emptyCalendar', 'emptyNotes', 'emptyAppts', 'emptyInbox', 'emptyMetrics', 'emptySearch', 'emptyDrugGuide']) {
        assert.equal(typeof ICONS[k], 'string', `Missing empty illustration ${k}`);
        assert.match(ICONS[k], /<svg/, `${k} must be an SVG`);
    }
});

test('D1 + user request: expiryLabel updated to تاريخ نهاية الصلاحية (إختياري) in Arabic', () => {
    const html = fs.readFileSync('index.html', 'utf8');
    assert.equal(getDict('ar').expiryLabel, 'تاريخ نهاية الصلاحية (إختياري):');
    assert.match(html, /data-i18n="expiryLabel">تاريخ نهاية الصلاحية \(إختياري\):<\/label>/);
});
