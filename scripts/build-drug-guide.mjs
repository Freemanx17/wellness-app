#!/usr/bin/env node
// Builds assets/data/drug-guide.json (+ latest.json manifest) from:
//   1) data/drug-guide.official.json  -> IDENTITY layer: official Algerian nomenclature (copied as-is, grouped by active substance)
//   2) data/drug-guide.source.mjs     -> DESCRIPTION layer: AI-assisted, UNREVIEWED notes (class, uses, flags, Arabic names)
// Usage:
//   node scripts/build-drug-guide.mjs [--version 2026.11.25] [--out assets/data] [--report build-report.json]
//        [--sign] [--require-reviewed] [--include-unlisted-kit] [--keep-admin-flags]
// Signing (optional): DRUG_GUIDE_PRIVATE_KEY (PEM, ECDSA P-256) in the environment.
import { createHash, createSign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROWS } from '../data/drug-guide.source.mjs';
import { CLASSES, USES, FLAGS, STATUS, MED_TYPES } from '../data/drug-guide.dicts.mjs';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : def; };
const today = new Date().toISOString().slice(0, 10);
const version = String(opt('version', today.replaceAll('-', '.')));
const outDir = String(opt('out', 'assets/data'));
const reportPath = String(opt('report', 'build-report.json'));
const officialPath = String(opt('official', 'data/drug-guide.official.json'));
const baseUrl = process.env.DRUG_GUIDE_BASE_URL || '';
const SCHEMA = 1;

export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}
export const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

const stripAcc = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const normLatin = (s) => stripAcc(s.toLowerCase()).replace(/[^a-z0-9 ]+/g, ' ');
const normArabic = (s) => s.replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const csv = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);

// ───────────── active-substance grouping (heuristic, always reported) ─────────────
const SALT = new Set(('CHLORHYDRATE DICHLORHYDRATE MONOCHLORHYDRATE TRICHLORHYDRATE BROMHYDRATE HYDROCHLORIDE DIHYDROCHLORIDE SODIQUE CALCIQUE POTASSIQUE MAGNESIQUE ZINCIQUE ' +
  'BESILATE MALEATE MESILATE TARTRATE SUCCINATE FUMARATE SULFATE PHOSPHATE ACETATE NITRATE BROMURE CITRATE TRIHYDRATE DIHYDRATE MONOHYDRATE HEMIHYDRATE ANHYDRE HYDRATE ' +
  'DICHLORBYDRATE SODIUM CALCIUM POTASSIUM DIPROPIONATE VALERATE PROXETIL AXETIL MEDOXOMIL DISOPROXIL DIGLUCONATE GLUCONATE CHLORURE DE D DU DES LA LE EN').split(' '));
const PREFIX2 = new Set(['ACIDE', 'VITAMINE', 'INSULINE', 'HUILE', 'EXTRAIT', 'FACTEUR', 'IMMUNOGLOBULINE', 'OXYDE', 'HYDROXYDE', 'CHARBON', 'VACCIN']);
function compKey(c) {
  let s = c.replace(/\s+SOUS FORME (DE|D')\s*.*$/, '').replace(/\s+EXPRIMEE? EN\s+.*$/, '').trim();
  const raw = s.split(/[\s']+/).filter(Boolean);
  let t = raw.filter((x) => !SALT.has(x));
  if (!t.length || t[0].length < 3) t = raw;
  const k0 = PREFIX2.has(t[0]) && t[1] ? `${t[0]} ${t[1]}` : t[0];
  return KEY_FIXES[k0] || k0;
}
export function cleanDci(raw) { return raw.replace(/\*+/g, '').replace(/\s+/g, ' ').trim(); }
export function substanceKey(dci) {
  let s = stripAcc(cleanDci(dci)).toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/\s+EXPRIMEE? EN\s+[A-Z' -]+?(?=\s*(\/|\+|$))/g, '');
  const parts = s.split(/\s*(?:\/|\+)\s*|\s+ET\s+/).map((p) => compKey(p.trim())).filter(Boolean);
  return [...new Set(parts)].sort().join('+');
}
// Spelling slips found in the supplied file; applied to the GROUPING KEY only (raw text is never changed).
const KEY_FIXES = { CARBOCITEINE: 'CARBOCISTEINE', CARBOCYSTEINE: 'CARBOCISTEINE', CADESARTAN: 'CANDESARTAN', CANDESSARTAN: 'CANDESARTAN', AMPLODIPINE: 'AMLODIPINE',
  CEFELAXINE: 'CEFALEXINE', CIOROFLOXACINE: 'CIPROFLOXACINE', CELEXOCIB: 'CELECOXIB', PROPANOLOL: 'PROPRANOLOL', ONDANSERTON: 'ONDANSETRON', ONDANSETROM: 'ONDANSETRON',
  TRANSTUZUMAB: 'TRASTUZUMAB', TRAVAPROST: 'TRAVOPROST', ROPINIROL: 'ROPINIROLE', HYDRACHLOROTHIAZIDE: 'HYDROCHLOROTHIAZIDE', 'ACIDE ACETYLSALICYTIQUE': 'ACIDE ACETYLSALICYLIQUE',
  MYCOPHENATE: 'MYCOPHENOLATE', DARBEPOETIN: 'DARBEPOETINE', ATROVASTATINE: 'ATORVASTATINE', NORADREALINE: 'NORADRENALINE', HYDROXYSINE: 'HYDROXYZINE', DIOSMECTILE: 'DIOSMECTITE',
  ANTIGENES: 'ANTIGENE', BISACODYL: 'BISACODYLE', CAFAZOLINE: 'CEFAZOLINE', CARBOMER: 'CARBOMERE', SALBUTAMOLE: 'SALBUTAMOL', DEBESILATE: 'DOBESILATE', PALMIRATE: 'PALMITATE' };
// Kit (French) names that differ from the national nomenclature's naming
const KIT_ALIASES = { COTRIMOXAZOLE: 'SULFAMETHOXAZOLE+TRIMETHOPRIME', 'VITAMINE D3': 'CHOLECALCIFEROL', 'VITAMINE B12': 'CYANOCOBALAMINE',
  'CALCIUM+VITAMINE D3': 'CALCIUM+CHOLECALCIFEROL', ASPIRINE: 'ACIDE ACETYLSALICYLIQUE', FERREUX: 'FER' };

// ───────────── presentation helpers ─────────────
function formType(f) {
  const s = stripAcc(f).toUpperCase();
  if (/SACHET|SUPPOSITOIRE|OVULE/.test(s)) return 'other';
  if (/GOUTTES|COLLYRE|AURICULAIRE/.test(s)) return 'drops';
  if (/INJECT|PERFUS|SERINGUE|STYLO|AMPOULE|LYOPHILISAT POUR/.test(s)) return 'injection';
  if (/BUVABLE|SIROP/.test(s)) return 'syrup';
  if (/TRANSDERMIQUE|PATCH|EMPLATRE/.test(s)) return 'patch';
  if (/SPRAY|AEROSOL|INHAL|NEBULIS|NASAL/.test(s)) return 'spray';
  // capsules BEFORE the gel/ointment rule: GELULE / GELLULE contain "GEL"
  if (/GEL{1,2}ULES?\b|CAPSULE/.test(s)) return 'pill';
  if (/CREME|POMMADE|GEL|LOTION|ONGUENT|EMULSION|PATE|SHAMPOO/.test(s)) return 'ointment';
  if (/COMPRIME|GELULE|CAPSULE|DRAGEE|PASTILLE|LYOPHILISAT ORAL/.test(s)) return 'pill';
  return 'other';
}
const normDose = (d) => d.trim().replace(/(\d)([A-Za-zµ%])/g, '$1 $2').replace(/\b(MG|MCG|G|ML|L|KG|MMOL|MEQ|MUI)\b/gi, (m) => m.toLowerCase());
const doseNum = (d) => parseFloat(d.replace(',', '.')) || 0;
const brandClean = (b) => b.replace(/[®™]/g, '').replace(/\s+/g, ' ').trim();
const LIST_CODE = (l) => { const s = l.trim().toUpperCase(); return s === 'LISTE I' ? 'liste1' : s === 'LISTE II' ? 'liste2' : s === 'STUPEFIANT' ? 'stupefiant' : 'unspecified'; };

// ───────────── load official nomenclature ─────────────
const officialText = readFileSync(officialPath, 'utf8');
const official = JSON.parse(officialText);
if (!Array.isArray(official) || !official.length) { console.error('official file must be a non-empty JSON array'); process.exit(1); }
const REQUIRED = ['registrationNumber', 'code', 'dci', 'brandName', 'form', 'dosage', 'packaging', 'list', 'hospitalUse', 'retailUse', 'laboratory', 'country', 'type', 'origin'];
official.forEach((r, i) => REQUIRED.forEach((k) => { if (!(k in r)) { console.error(`row ${i}: missing ${k}`); process.exit(1); } }));

const refs = { forms: [], labs: [], countries: [] };
const idxOf = (list, map, v) => { if (!map.has(v)) { map.set(v, list.length); list.push(v); } return map.get(v); };
const fMap = new Map(), lMap = new Map(), cMap = new Map();

const groups = new Map();
for (const r of official) {
  const key = substanceKey(r.dci);
  if (!key) { console.error('empty substance key for', r.dci); process.exit(1); }
  if (!groups.has(key)) groups.set(key, { key, raw: new Map(), rows: [] });
  const g = groups.get(key);
  g.rows.push(r);
  const c = cleanDci(r.dci);
  g.raw.set(c, (g.raw.get(c) || 0) + 1);
}

// kit rows keyed by substance
const kitByKey = new Map(), kitDup = [], kitUnmatched = [];
for (const r of ROWS) {
  const fr = r[2].split(/ — |\(/)[0].trim();
  let k = substanceKey(fr);
  k = KIT_ALIASES[k] || k;
  if (kitByKey.has(k)) { kitDup.push({ inn: r[0], key: k, keptFirst: kitByKey.get(k)[0] }); continue; }
  kitByKey.set(k, r);
}

const CLASSES_ALL = { ...CLASSES, unclassified: ['غير مصنّف في هذا الدليل', 'non classé dans ce guide', 'not classified in this guide'] };
const DROP = opt('keep-admin-flags', false) ? new Set() : new Set(['food', 'empty_stomach', 'cold_chain']);
const keepFlags = (flags) => flags.filter((f) => !DROP.has(f));
const usedClasses = new Set(), usedUses = new Set(), usedFlags = new Set();
const errors = [];
const drugs = [];

const buildDrug = ({ key, g, kit }) => {
  const rows = g?.rows || [];
  const variants = g ? [...g.raw].sort((a, b) => a[0].length - b[0].length || b[1] - a[1]).map((x) => x[0]) : [];
  const [inn, ar, fr, atc, cls, uses, , kitForms, kitBrands, flags] = kit || [];
  const id = `dz-${(kit ? inn : stripAcc(key).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))}`;
  const display = kit ? fr : (variants[0] ? variants[0].charAt(0) + variants[0].slice(1).toLowerCase() : key);
  // products (compact arrays; field order in dictionaries.productFields)
  const products = rows.map((r) => [
    r.registrationNumber, brandClean(r.brandName), idxOf(refs.forms, fMap, r.form.trim()), r.dosage.trim(), r.packaging.trim(),
    idxOf(refs.labs, lMap, r.laboratory.trim()), idxOf(refs.countries, cMap, r.country.trim()), r.type, r.origin, LIST_CODE(r.list),
    r.retailUse ? 1 : 0, r.hospitalUse ? 1 : 0,
  ]).sort((a, b) => a[1].localeCompare(b[1]) || a[3].localeCompare(b[3]) || a[0].localeCompare(b[0]));
  // forms by Wellness med type, strengths normalized (raw values stay in products)
  const byType = new Map();
  for (const r of rows) {
    const t = formType(r.form), d = r.dosage.trim() ? normDose(r.dosage) : '';
    if (!byType.has(t)) byType.set(t, new Set());
    if (d && /\d/.test(d)) byType.get(t).add(d);
  }
  let forms = [...byType].map(([type, set]) => ({ type, strengths: [...set].sort((a, b) => doseNum(a) - doseNum(b) || a.localeCompare(b)) }));
  forms = forms.map((f) => (f.strengths.length ? f : { type: f.type, strengths: ['—'] }));
  if (!rows.length && kit) forms = kitForms.split(';').map((c) => { const i = c.indexOf(':'); return { type: c.slice(0, i).trim(), strengths: c.slice(i + 1).split('|').map((x) => x.trim()).filter(Boolean) }; });
  const brandCount = new Map();
  for (const p of products) brandCount.set(p[1], (brandCount.get(p[1]) || 0) + 1);
  const brands = [...brandCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 12).map((x) => x[0]);
  const listCount = new Map();
  for (const p of products) listCount.set(p[9], (listCount.get(p[9]) || 0) + 1);
  const status = [...listCount].sort((a, b) => b[1] - a[1])[0]?.[0] || 'unspecified';
  const clsKey = kit ? cls : 'unclassified';
  const u = kit ? csv(uses) : [];
  const f = kit ? keepFlags(csv(flags)) : [];
  if (!CLASSES_ALL[clsKey]) errors.push(`${id}: unknown class ${clsKey}`);
  u.forEach((x) => { if (!USES[x]) errors.push(`${id}: unknown use ${x}`); usedUses.add(x); });
  f.forEach((x) => { if (!FLAGS[x]) errors.push(`${id}: unknown flag ${x}`); usedFlags.add(x); });
  if (atc && !/^[A-Z]\d{2}([A-Z]{1,2}(\d{2})?)?$/.test(atc)) errors.push(`${id}: bad ATC ${atc}`);
  usedClasses.add(clsKey);
  const qParts = [normLatin(display), ...variants.map(normLatin), ...(kit ? [normLatin(inn.replaceAll('-', ' ')), normArabic(ar)] : []), ...products.map((p) => normLatin(p[1]))];
  const q = [...new Set(qParts.join(' ').split(/\s+/).filter((t) => t.length > 1))].join(' ');
  return {
    id,
    inn: kit ? inn.replaceAll('-', ' ') : display.toLowerCase(),
    name: { ar: kit ? ar : '', fr: display, en: kit ? inn.replaceAll('-', ' ') : '' },
    atc: kit ? (atc || null) : null,
    class: clsKey, uses: u, status, forms, brands, flags: f, q,
    official: rows.length ? { productCount: products.length, codes: [...new Set(rows.map((r) => r.code))].sort(), dci: variants.slice(0, 8), key } : null,
    products,
    descriptionSource: kit ? 'ai-assisted' : null,
    source: rows.length ? 'Nomenclature nationale (Algérie), août 2026 — fichier fourni par le propriétaire de l’application' : 'Not in the supplied national nomenclature',
    reviewStatus: 'unreviewed', reviewedBy: null, verifiedAt: null,
  };
};

const matchedKitKeys = new Set();
for (const [key, g] of [...groups].sort((a, b) => a[0].localeCompare(b[0]))) {
  const kit = kitByKey.get(key) || null;
  if (kit) matchedKitKeys.add(key);
  drugs.push(buildDrug({ key, g, kit }));
}
for (const [k, r] of kitByKey) if (!matchedKitKeys.has(k)) kitUnmatched.push({ inn: r[0], key: k });
if (opt('include-unlisted-kit', false)) for (const [k, r] of kitByKey) if (!matchedKitKeys.has(k)) drugs.push(buildDrug({ key: k, g: null, kit: r }));

const seen = new Set();
drugs.forEach((d) => { if (seen.has(d.id)) { d.id = `${d.id}-${sha256(d.official?.key || d.id).slice(0, 6)}`; } seen.add(d.id); });
drugs.sort((a, b) => a.id.localeCompare(b.id));
if (new Set(drugs.map((d) => d.id)).size !== drugs.length) errors.push('duplicate ids after disambiguation');
const productTotal = drugs.reduce((n, d) => n + d.products.length, 0);
if (productTotal !== official.length && !opt('include-unlisted-kit', false)) errors.push(`product count ${productTotal} != official rows ${official.length}`);
if (opt('require-reviewed', false)) drugs.filter((d) => d.descriptionSource && d.reviewStatus !== 'reviewed').forEach((d) => errors.push(`${d.id}: not reviewed`));
if (errors.length) { console.error(`Validation failed (${errors.length} errors, first 15):\n` + errors.slice(0, 15).map((e) => ' - ' + e).join('\n')); process.exit(1); }

const dictFlags = Object.fromEntries(Object.entries(FLAGS).filter(([k]) => !DROP.has(k)));
const dictStatus = {
  liste1: ['القائمة I', 'Liste I', 'List I'],
  liste2: ['القائمة II', 'Liste II', 'List II'],
  stupefiant: ['مخدّر (Stupéfiant)', 'Stupéfiant', 'Narcotic (stupéfiant)'],
  unspecified: ['غير مذكورة في الملف', 'non précisée dans le fichier', 'not specified in the file'],
};
const dictClasses = CLASSES_ALL;
const data = {
  dictionaries: {
    classes: dictClasses, uses: USES, flags: dictFlags, status: dictStatus,
    productFields: ['registrationNumber', 'brandName', 'formRef', 'dosageRaw', 'packaging', 'labRef', 'countryRef', 'type(GE|RE|BIO|"")', 'origin(F|I)', 'list(liste1|liste2|stupefiant|unspecified)', 'retail(0|1)', 'hospital(0|1)'],
    refs,
  },
  drugs,
};
const checksum = sha256(canonical(data));
const guide = {
  meta: {
    schema: SCHEMA, name: 'Wellness local drug guide (Algeria)', version, date: today, count: drugs.length, productCount: productTotal,
    languages: ['ar', 'fr', 'en'],
    checksum: { algorithm: 'sha256', scope: 'canonical JSON of {dictionaries, drugs}', value: checksum },
    nomenclature: { title: 'Nomenclature nationale des produits pharmaceutiques (Algérie)', edition: 'août 2026', rows: official.length, inputSha256: sha256(officialText),
      note: 'Identity data (names, forms, strengths, laboratories, registration numbers) are copied as supplied; grouping by active substance is a search aid. Verify against the official publication.' },
    sources: ['National nomenclature file supplied by the app owner (edition août 2026)', 'AI-assisted descriptive notes (class, uses, cautions, Arabic names) — NOT medically reviewed'],
    notes: [
      'Descriptive notes exist only for substances with descriptionSource = "ai-assisted"; all other entries are identity-only.',
      'Entries carry reviewStatus = unreviewed until a pharmacist signs them off.',
      'The "status" field reports the list printed in the nomenclature (Liste I / II / stupéfiant); it is not an over-the-counter guarantee.',
    ],
    disclaimer: {
      ar: 'معلومة عامة وليست وصفة طبية. راجع طبيبك أو صيدلانيك. هذا الدليل لا يقدّم فحص تفاعلات ولا يغني عن النشرة الداخلية.',
      fr: 'Information générale, pas une ordonnance. Consultez votre médecin ou votre pharmacien. Ce guide n’effectue aucune vérification d’interactions et ne remplace pas la notice.',
      en: 'General information, not a prescription. Ask your doctor or pharmacist. This guide does not check drug interactions and does not replace the leaflet.',
    },
  },
  ...data,
};
mkdirSync(outDir, { recursive: true });
const guideText = JSON.stringify(guide) + '\n';
writeFileSync(path.join(outDir, 'drug-guide.json'), guideText);
const manifest = { schema: SCHEMA, version, date: today, count: drugs.length, url: `${baseUrl}drug-guide.json`, sha256: checksum, bytes: Buffer.byteLength(guideText),
  minAppVersion: '1.0.0', signature: null, signatureAlgorithm: 'ECDSA-P256-SHA256 (IEEE-P1363) over the UTF-8 bytes of the string  "<version>|<sha256>"' };
if (opt('sign', false)) {
  const pem = process.env.DRUG_GUIDE_PRIVATE_KEY;
  if (!pem) { console.error('--sign needs DRUG_GUIDE_PRIVATE_KEY'); process.exit(1); }
  const s = createSign('SHA256'); s.update(`${version}|${checksum}`);
  manifest.signature = s.sign({ key: pem, dsaEncoding: 'ieee-p1363' }).toString('base64');
}
writeFileSync(path.join(outDir, 'latest.json'), JSON.stringify(manifest, null, 1) + '\n');

const lev = (a, b) => { const m = a.length, n = b.length; if (Math.abs(m - n) > 2) return 9; const d = Array.from({ length: m + 1 }, (_, i) => [i, ...Array(n).fill(0)]); for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[m][n]; };
const keys = drugs.filter((d) => d.official).map((d) => d.official.key).filter((k) => !k.includes('+') && k.length >= 8).sort();
const nearDup = []; for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < Math.min(keys.length, i + 40); j++) if (lev(keys[i], keys[j]) <= 1) nearDup.push([keys[i], keys[j]]);
const report = {
  version, officialRows: official.length, drugGroups: drugs.length, rawDciStrings: new Set(official.map((r) => r.dci)).size,
  withDescription: drugs.filter((d) => d.descriptionSource).length,
  productsWithDescription: drugs.filter((d) => d.descriptionSource).reduce((n, d) => n + d.products.length, 0),
  droppedAdminFlags: [...DROP],
  kitRowsTotal: ROWS.length, kitDuplicatesIgnored: kitDup, kitNotFoundInNomenclature: kitUnmatched,
  groupsMergingManyDciSpellings: drugs.filter((d) => d.official && new Set(d.official.dci).size > 3).map((d) => ({ id: d.id, key: d.official.key, spellings: d.official.dci })).slice(0, 60),
  possibleSpellingDuplicateKeys: nearDup,
  emptyDosageProducts: official.filter((r) => !r.dosage.trim()).length,
  duplicateRegistrationNumbers: [...official.reduce((m, r) => m.set(r.registrationNumber, (m.get(r.registrationNumber) || 0) + 1), new Map())].filter(([, n]) => n > 1).map(([k]) => k),
};
writeFileSync(reportPath, JSON.stringify(report, null, 1) + '\n');
console.log(`OK  ${drugs.length} groups / ${productTotal} products  described ${report.withDescription}  version ${version}  sha256 ${checksum}${manifest.signature ? '  (signed)' : '  (unsigned)'}  bytes ${manifest.bytes}`);
