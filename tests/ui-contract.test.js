import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const walk = (d) => readdirSync(d).flatMap((n) => { const p = path.join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; });
const srcFiles = walk('src').filter((f) => f.endsWith('.js'));
const html = readFileSync('index.html', 'utf8');
const js = srcFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
const all = html + '\n' + js;
const baseline = JSON.parse(readFileSync('tests/fixtures/ui-actions.json', 'utf8')).actions;

test('no feature is lost: every baseline data-action still has a trigger in the UI', () => {
    const missing = baseline.filter((a) => !all.includes(`data-action="${a}"`));
    assert.deepEqual(missing, [], `Buttons/actions removed from the UI: ${missing.join(', ')}`);
});

test('no feature is lost: every baseline data-action still has a handler', () => {
    const missing = baseline.filter((a) => !new RegExp(`['"\`]${a}['"\`]`).test(js.replaceAll(`data-action="${a}"`, '')));
    assert.deepEqual(missing, [], `Actions without a handler: ${missing.join(', ')}`);
});

test('every element id read by the code exists in index.html or in a template', () => {
    const referenced = new Set([...js.matchAll(/getElementById\(\s*'([a-zA-Z0-9_\-]+)'\s*\)/g)].map((m) => m[1]));
    const defined = new Set([...all.matchAll(/\bid="([a-zA-Z0-9_\-]+)"/g)].map((m) => m[1]));
    const dynamicPrefixes = ['sec-', 'chev-', 'nav-', 'view-'];
    const missing = [...referenced].filter((id) => !defined.has(id) && !dynamicPrefixes.some((p) => id.startsWith(p)));
    assert.deepEqual(missing, [], `Elements referenced by JS but missing from HTML: ${missing.join(', ')}`);
});

test('all five main destinations stay reachable from the bottom navigation', () => {
    for (const v of ['daily', 'meds', 'monthly', 'appointments', 'settings']) {
        assert.ok(html.includes(`data-view="${v}"`), v);
    }
});

test('minimum touch target class is still used by primary controls', () => {
    assert.ok((all.match(/min-h-\[48px\]|btn-primary|btn-secondary|touch-target/g) || []).length > 100);
});
