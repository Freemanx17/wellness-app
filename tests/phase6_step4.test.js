import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SECTIONS } from '../src/lib/constants.js';
import { getDict, SUPPORTED_LANGS, t } from '../src/lib/i18n.js';

test('.gitignore ignores .aistudio/ and README describes project accurately without GEMINI_API_KEY', () => {
    const gitignore = fs.readFileSync(path.resolve('.gitignore'), 'utf8');
    assert.ok(gitignore.split(/\r?\n/).some((line) => line.trim() === '.aistudio/'));

    const readme = fs.readFileSync(path.resolve('README.md'), 'utf8');
    assert.ok(readme.includes('Wellness'));
    assert.ok(readme.includes('npm run build'));
    assert.ok(readme.includes('npm run lint'));
    assert.ok(readme.includes('npm test'));
    assert.equal(readme.includes('GEMINI_API_KEY'), false);
});

test('every static aria-label in index.html uses a valid data-i18n-aria key across ar/fr/en', () => {
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    const tagsWithAria = [...html.matchAll(/<[^>]*\baria-label="([^"]*)"[^>]*>/g)];
    assert.ok(tagsWithAria.length >= 20);

    for (const match of tagsWithAria) {
        const tag = match[0];
        const i18nAriaMatch = tag.match(/\bdata-i18n-aria="([^"]+)"/);
        assert.ok(i18nAriaMatch, `Missing data-i18n-aria on element: ${tag}`);
        const key = i18nAriaMatch[1];
        for (const lang of SUPPORTED_LANGS) {
            const dict = getDict(lang);
            assert.equal(typeof dict[key], 'string', `Missing i18n key "${key}" for lang "${lang}"`);
            assert.ok(dict[key].trim().length > 0);
        }
    }
});

test('Settings About & Disclaimer section exists in SECTIONS, index.html, and ar/fr/en translations', () => {
    assert.ok(SECTIONS.includes('about'));
    const html = fs.readFileSync(path.resolve('index.html'), 'utf8');
    assert.ok(html.includes('id="sec-about"'));
    assert.ok(html.includes('data-section="about"'));

    const requiredKeys = [
        'secAbout',
        'aboutAppLine',
        'aboutDisclaimerMain',
        'aboutDisclaimerSources',
        'aboutPrivacyNote'
    ];
    for (const lang of SUPPORTED_LANGS) {
        for (const key of requiredKeys) {
            const val = t(key, {}, lang);
            assert.ok(val && val !== key, `Missing ${key} in ${lang}`);
        }
    }
});

test('applyTranslations updates data-i18n-aria labels when switching languages', async () => {
    const prevDoc = globalThis.document;
    const prevStore = globalThis.localStorage;
    const store = new Map();

    globalThis.localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
        key: (i) => [...store.keys()][i] ?? null,
        get length() { return store.size; }
    };

    const navEl = {
        dataset: { i18nAria: 'ariaMainNav' },
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k]; }
    };
    const hijriPlusEl = {
        dataset: { i18nAria: 'ariaHijriPlus' },
        attrs: {},
        setAttribute(k, v) { this.attrs[k] = v; },
        getAttribute(k) { return this.attrs[k]; }
    };

    globalThis.document = {
        documentElement: { lang: 'ar', dir: 'rtl' },
        title: '',
        getElementById: () => null,
        querySelectorAll: (sel) => (sel === '[data-i18n-aria]' ? [navEl, hijriPlusEl] : [])
    };

    try {
        const { applyTranslations } = await import('../src/lib/ui.js');
        const { setLang } = await import('../src/lib/i18n.js');

        setLang('fr');
        applyTranslations();
        assert.equal(navEl.getAttribute('aria-label'), t('ariaMainNav', {}, 'fr'));
        assert.equal(hijriPlusEl.getAttribute('aria-label'), t('ariaHijriPlus', {}, 'fr'));

        setLang('en');
        applyTranslations();
        assert.equal(navEl.getAttribute('aria-label'), t('ariaMainNav', {}, 'en'));
        assert.equal(hijriPlusEl.getAttribute('aria-label'), t('ariaHijriPlus', {}, 'en'));
    } finally {
        globalThis.document = prevDoc;
        globalThis.localStorage = prevStore;
    }
});
