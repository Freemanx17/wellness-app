// Registration-number ("مقرر التسجيل" / "N° d'enregistrement") reader for the national nomenclature.
// Official notation (nomenclature):   LLL/CC X SSS[/YY[/ZZ]]   e.g. "003/12 E 020/97/25"
//   LLL = laboratory/establishment code, CC X = therapeutic class + letter, SSS = product sequence.
// Printed on boxes (two layouts seen on real Algerian boxes):
//   "020/003 EN: 22/97 / 12 E"  ->  SSS/LLL ... CC X   ->  key "003/12 E 020"
//   "174/268 DE: 22/10 A"       ->  SSS/LLL ... CC X   ->  key "268/10 A 174"
// The 4-part key (LLL/CC X SSS) is unique for 5386 of 5425 official rows (checked); the years vary between renewals.

const DIG = '[0-9OoIl]';                 // digits + common OCR confusions (O->0, I/l->1)
const TOK3 = `(?<!${DIG})(${DIG}{3})(?!${DIG})`;
const SEP = '\\s*[\\/\\\\]\\s*';

const OFFICIAL_RE = new RegExp(`${TOK3}${SEP}(\\d{2})\\s*([A-Z])\\s*${TOK3}(?:${SEP}(\\d{2}))?(?:${SEP}(\\d{2}))?`, 'g');
const REVERSED_OFFICIAL_RE = new RegExp(`(?<!\\d)(\\d{2})(?:${SEP}(\\d{2}))?${SEP}(\\d{2})\\s*([A-Z])\\s*${TOK3}${SEP}${TOK3}`, 'g');
const PAIR_RE = new RegExp(`${TOK3}${SEP}${TOK3}`, 'g');
const CLASS_RE = /(?<!\d)(\d{2})\s*([A-Z])(?![A-Za-z])/;
const REG_PREFIX_RE = /(?:enreg(?:istrement)?|enr\.?|n°|nº|de\s*:|en\s*:|رقم|مقرر|التسجيل|ر\s*\.\s*م\s*\.\s*ت)/i;
const UNIT_AFTER_RE = /^\s*\(?\s*(?:(?:mg|g|ml|ui|iu|mcg|µg|ug)(?![a-z])|%)/i;
const SAME_LINE_CLASS_RE = /^[ \t]*(?:(?:(?:[Ee][Nn]|[Dd][Ee])\s*:?\s*(?:\d{2}(?:\s*[\/\\]\s*\d{2})*\s*[\/\\]?\s*)?)|(?:[\/\\:…\-][ \t]*))?(\d{2})\s*([A-Z])(?![A-Za-z])/;

const fixDigits = (s) => s.replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
const realDigits = (s) => (s.match(/\d/g) || []).length;
const makeKey = (lab, cc, letter, seq) => `${lab}/${cc} ${letter} ${seq}`;

/** Extract registration-number candidates from free OCR text or from what a user typed. */
export function parseRegistrationCandidates(rawText) {
    const text = String(rawText || '').replace(/[\u200E\u200F\u202A-\u202E]/g, '').replace(/\r/g, '');
    const out = [];
    const seen = new Set();
    const push = (c) => { if (!seen.has(c.key)) { seen.add(c.key); out.push(c); } };

    for (const m of text.matchAll(OFFICIAL_RE)) {
        if (realDigits(m[1]) < 1 || realDigits(m[4]) < 1) continue;
        const lab = fixDigits(m[1]), seq = fixDigits(m[4]);
        push({ key: makeKey(lab, m[2], m[3], seq), lab, cc: m[2], letter: m[3], seq, years: [m[5], m[6]].filter(Boolean), source: 'official', raw: m[0] });
    }
    for (const m of text.matchAll(REVERSED_OFFICIAL_RE)) {
        if (realDigits(m[5]) < 1 || realDigits(m[6]) < 1) continue;
        const seq = fixDigits(m[5]), lab = fixDigits(m[6]);
        push({ key: makeKey(lab, m[3], m[4], seq), lab, cc: m[3], letter: m[4], seq, years: [m[1], m[2]].filter(Boolean), source: 'official-reversed', raw: m[0] });
    }
    for (const m of text.matchAll(PAIR_RE)) {
        if (realDigits(m[1]) < 1 || realDigits(m[2]) < 1) continue;
        const pairEnd = m.index + m[0].length;
        const after8 = text.slice(pairEnd, pairEnd + 8);
        if (UNIT_AFTER_RE.test(after8)) continue;

        const before25 = text.slice(Math.max(0, m.index - 25), m.index);
        const hasPrefixCue = REG_PREFIX_RE.test(before25);

        const nlIdx = text.indexOf('\n', pairEnd);
        const sameLineEnd = nlIdx >= 0 ? Math.min(nlIdx, pairEnd + 90) : pairEnd + 90;
        const sameLineRest = text.slice(pairEnd, sameLineEnd);
        let c = sameLineRest.match(SAME_LINE_CLASS_RE);
        if (!c && hasPrefixCue) {
            const rest = text.slice(pairEnd, pairEnd + 90);
            c = rest.match(CLASS_RE);
        }
        if (!c) continue;
        const seq = fixDigits(m[1]), lab = fixDigits(m[2]);        // printed order is SEQ/LAB
        push({ key: makeKey(lab, c[1], c[2], seq), lab, cc: c[1], letter: c[2], seq, years: [], source: 'box', raw: (m[0] + ' … ' + `${c[1]} ${c[2]}`).trim() });
    }
    return out;
}

const indexCache = new WeakMap();
function regIndex(guide) {
    let idx = indexCache.get(guide);
    if (idx) return idx;
    idx = new Map();
    for (const drug of guide.drugs || []) {
        for (const product of drug.products || []) {
            const m = String(product[0]).match(/^(\d{3})\/(\d{2}) ([A-Z]) (\d{3})/);
            if (!m) continue;
            const key = makeKey(m[1], m[2], m[3], m[4]);
            if (!idx.has(key)) idx.set(key, []);
            idx.get(key).push({ drug, product });
        }
    }
    indexCache.set(guide, idx);
    return idx;
}

/**
 * Look the candidates up in the local guide.
 * Returns { candidates, hits:[{drug, product, exact, key}], notFound:[key] }.
 * `exact` is true when the full printed number (with years) equals the official one.
 */
export function findByRegistration(guide, input) {
    const candidates = Array.isArray(input) ? input : parseRegistrationCandidates(input);
    const result = { candidates, hits: [], notFound: [] };
    if (!guide || !Array.isArray(guide.drugs) || !candidates.length) return result;
    const idx = regIndex(guide);
    for (const c of candidates) {
        const found = idx.get(c.key);
        if (!found) { result.notFound.push(c.key); continue; }
        for (const f of found) {
            const full = String(f.product[0]).replace(/\s+/g, '');
            const exact = c.years.length > 0 && full === `${c.key}/${c.years.join('/')}`.replace(/\s+/g, '');
            result.hits.push({ drug: f.drug, product: f.product, exact, key: c.key });
        }
    }
    result.hits.sort((a, b) => Number(b.exact) - Number(a.exact));
    return result;
}

/** Placeholder text for the manual registration field (both printed layouts). */
export const REGISTRATION_EXAMPLES = ['003/12 E 020/97/25', '020/003  …  12 E'];
