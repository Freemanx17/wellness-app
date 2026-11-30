#!/usr/bin/env node
// Builds assets/data/daily-messages.json from a VERIFIED Quran text file + our reference list.
// Usage: node scripts/build-daily-messages.mjs --quran data/quran-simple-clean.txt [--out assets/data/daily-messages.json]
// The Quran file is Tanzil's "Simple Clean" text (https://tanzil.net/download): lines "sura|aya|text", '#' = comment.
// Tanzil's licence allows verbatim redistribution with attribution; the text must not be altered. We never edit it.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

export const SURAH_AR = { 1: 'الفاتحة', 2: 'البقرة', 3: 'آل عمران', 6: 'الأنعام', 9: 'التوبة', 10: 'يونس', 11: 'هود', 12: 'يوسف', 13: 'الرعد', 16: 'النحل', 17: 'الإسراء', 18: 'الكهف', 20: 'طه', 21: 'الأنبياء', 25: 'الفرقان', 26: 'الشعراء', 29: 'العنكبوت', 31: 'لقمان', 33: 'الأحزاب', 39: 'الزمر', 42: 'الشورى', 48: 'الفتح', 64: 'التغابن', 65: 'الطلاق', 70: 'المعارج', 73: 'المزمل', 93: 'الضحى', 94: 'الشرح' };

/** Consonant skeleton: robust to diacritics, dagger-alif, hamza and alif/yaa spelling variants. */
export function skeleton(s) {
    return String(s).normalize('NFKD')
        .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')   // harakat, Quranic marks, tatweel
        .replace(/ة/g, 'ه')
        .replace(/[اأإآٱوىيئؤء\s]/g, '');                                       // vowel letters, hamza, spaces
}

export function parseTanzil(text) {
    const map = new Map();
    for (const line of text.split(/\r?\n/)) {
        if (!line || line.startsWith('#')) continue;
        const m = line.match(/^(\d+)\|(\d+)\|(.+)$/);
        if (m) map.set(`${+m[1]}:${+m[2]}`, m[3].trim());
    }
    return map;
}

export function buildMessages(refsFile, quran) {
    const errors = [];
    const items = [];
    const seen = new Set();
    for (const r of refsFile.refs) {
        if (seen.has(r.ref)) { errors.push(`${r.ref}: duplicated`); continue; }
        seen.add(r.ref);
        const text = quran.get(r.ref);
        if (!text) { errors.push(`${r.ref}: not found in the Quran file`); continue; }
        if (!skeleton(text).startsWith(skeleton(r.starts))) { errors.push(`${r.ref}: text does not start like "${r.starts}" -> wrong reference? (starts: ${text.slice(0, 30)})`); continue; }
        if (!refsFile.themes[r.theme]) { errors.push(`${r.ref}: unknown theme ${r.theme}`); continue; }
        const [sura, aya] = r.ref.split(':').map(Number);
        if (!SURAH_AR[sura]) { errors.push(`${r.ref}: surah name missing in SURAH_AR`); continue; }
        items.push({ id: r.ref, sura, aya, surah: SURAH_AR[sura], text, theme: r.theme });
    }
    if (items.length < 50) errors.push(`only ${items.length} verses (need at least 50)`);
    return { items, errors };
}

function main() {
    const a = process.argv.slice(2);
    const opt = (n, d) => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : d; };
    const quranPath = opt('quran'); if (!quranPath) { console.error('--quran <file> is required'); process.exit(2); }
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const refs = JSON.parse(readFileSync(path.join(root, 'data/daily-messages.refs.json'), 'utf8'));
    const quranText = readFileSync(quranPath, 'utf8');
    const { items, errors } = buildMessages(refs, parseTanzil(quranText));
    if (errors.length) { console.error('FAILED:\n' + errors.map((e) => ' - ' + e).join('\n')); process.exit(1); }
    const out = opt('out', path.join(root, 'assets/data/daily-messages.json'));
    const data = { meta: { schema: 1, count: items.length, source: 'Tanzil Quran Text (Simple Clean), https://tanzil.net', attribution: 'Quran text: Tanzil Project, unaltered', quranSha256: createHash('sha256').update(quranText).digest('hex'), themes: refs.themes }, items };
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(data) + '\n');
    console.log(`OK ${items.length} verses -> ${out}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
