import { MED_TYPES } from './constants.js';
import { describeDrug, describeProduct, searchDrugs, searchProducts } from './drugGuide.js';

export const SCAN_SOURCES = ['gs1', 'guide', 'ocr', 'manual'];
export const SCAN_CONFIDENCE = ['high', 'medium', 'low'];

const FIXED_GS1_AI_LENGTHS = {
    '00': 18,
    '01': 14,
    '02': 14,
    '11': 6,
    '12': 6,
    '13': 6,
    '15': 6,
    '16': 6,
    '17': 6,
    '20': 2
};

const VARIABLE_GS1_AIS = ['10', '21', '22', '30', '37', '240', '241', '710', '711', '712', '713', '714', '715'];

function normalizeText(s) {
    return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[إأآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .trim();
}

export function guessMedTypeFromText(rawText, fallback = 'pill') {
    const s = normalizeText(rawText).toUpperCase();
    if (!s) return MED_TYPES[fallback] ? fallback : 'pill';
    if (/(SACHET|SUPPOSITOIRE|SUPPO|OVULE|GRANULE|تحاميل|أكياس|كيس|لبوس)/.test(s)) return 'other';
    if (/(GOUTTE|COLLYRE|AURICULAIRE|OPHTALMIQUE|DROPS|EYE|EAR|قطر|قطرة|قطرات)/.test(s)) return 'drops';
    if (/(INJECT|PERFUS|SERINGUE|STYLO|AMPOULE|LYOPHILISAT|VIAL|IM\/IV|S\/C|حقن|حقنة|أمبول|إبرة)/.test(s)) return 'injection';
    if (/(BUVABLE|SIROP|SYRUP|ORAL SOLUTION|SUSPENSION|ELIXIR|شراب|معلق فموي|محلول فموي)/.test(s)) return 'syrup';
    if (/(TRANSDERMIQUE|PATCH|EMPLATRE|لصق|لصقة|لاصق)/.test(s)) return 'patch';
    if (/(SPRAY|AEROSOL|INHAL|NEBULIS|NASAL|PUFF|بخاخ|رذاذ|استنشاق)/.test(s)) return 'spray';
    if (/(CREME|CREAM|POMMADE|OINTMENT|GEL|LOTION|ONGUENT|EMULSION|PATE|SHAMPOO|BAUME|كريم|مرهم|جل|دهون)/.test(s)) return 'ointment';
    if (/(COMPRIME|GELULE|CAPSULE|TABLET|TAB\b|CAP\b|DRAGEE|PASTILLE|PILL|COMP\.|CP\b|GL\.|قرص|أقراص|كبسول|كبسولة|برشام|حبة|حبوب)/.test(s)) return 'pill';
    return MED_TYPES[fallback] ? fallback : 'other';
}

export function bytesToBarcodeString(bytes) {
    if (!Array.isArray(bytes) || bytes.length === 0) return '';
    return bytes.map((b) => String.fromCharCode(b & 0xff)).join('');
}

function isValidCalendarYMD(year, month, day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function lastDayOfMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatYMD(year, month, day) {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseGS1ExpiryYYMMDD(yymmdd, refYear = new Date().getFullYear()) {
    const clean = String(yymmdd || '').trim();
    if (!/^\d{6}$/.test(clean)) return null;
    const yy = parseInt(clean.slice(0, 2), 10);
    const mm = parseInt(clean.slice(2, 4), 10);
    let dd = parseInt(clean.slice(4, 6), 10);
    if (mm < 1 || mm > 12) return null;

    // GS1 General Specifications section 7.12: sliding window based on current century
    const century = Math.floor(refYear / 100) * 100;
    let year = century + yy;
    const diff = year - refYear;
    if (diff > 50) year -= 100;
    else if (diff < -50) year += 100;

    if (dd === 0) {
        dd = lastDayOfMonth(year, mm);
    }
    if (!isValidCalendarYMD(year, mm, dd)) return null;
    return formatYMD(year, mm, dd);
}

function verifyGtinCheckDigit(digits) {
    if (!/^\d{8,14}$/.test(digits)) return false;
    const body = digits.slice(0, -1);
    const check = parseInt(digits.slice(-1), 10);
    let sum = 0;
    for (let i = 0; i < body.length; i++) {
        const d = parseInt(body[body.length - 1 - i], 10);
        sum += d * (i % 2 === 0 ? 3 : 1);
    }
    const calc = (10 - (sum % 10)) % 10;
    return calc === check;
}

function parseBracketedGS1(clean) {
    const ais = {};
    const re = /\((\d{2,4})\)([^(\x1d]*)/g;
    let m;
    let count = 0;
    while ((m = re.exec(clean)) !== null) {
        const ai = m[1];
        const val = m[2].trim();
        ais[ai] = val;
        count++;
    }
    return count > 0 ? ais : null;
}

function parseRawGS1(clean) {
    const ais = {};
    let idx = 0;
    const n = clean.length;
    const gs = '\x1d';

    while (idx < n) {
        if (clean[idx] === gs) {
            idx++;
            continue;
        }
        const ai2 = clean.slice(idx, idx + 2);
        const ai3 = clean.slice(idx, idx + 3);

        if (Object.prototype.hasOwnProperty.call(FIXED_GS1_AI_LENGTHS, ai2)) {
            const len = FIXED_GS1_AI_LENGTHS[ai2];
            const start = idx + 2;
            const end = start + len;
            if (end > n) break;
            const val = clean.slice(start, end);
            if ((ai2 === '01' || ai2 === '02' || ai2 === '00' || ai2 === '17' || ai2 === '11' || ai2 === '15') && !/^\d+$/.test(val)) {
                break;
            }
            ais[ai2] = val;
            idx = end;
            continue;
        }

        let varAi = null;
        if (VARIABLE_GS1_AIS.includes(ai3)) varAi = ai3;
        else if (VARIABLE_GS1_AIS.includes(ai2)) varAi = ai2;
        if (!varAi) break;

        const start = idx + varAi.length;
        const nextGs = clean.indexOf(gs, start);
        let val;
        if (nextGs >= 0) {
            val = clean.slice(start, nextGs);
            idx = nextGs + 1;
        } else {
            val = clean.slice(start);
            idx = n;
        }
        if (val) ais[varAi] = val.trim();
    }
    return Object.keys(ais).length > 0 ? ais : null;
}

export function parseGS1Barcode(rawInput, refYear = new Date().getFullYear()) {
    const base = typeof rawInput === 'object' && rawInput !== null
        ? (rawInput.rawValue || bytesToBarcodeString(rawInput.bytes) || rawInput.displayValue || '')
        : String(rawInput || '');

    let clean = base
        .replace(/<GS>|\{GS\}|\\x1d|\\u001d/gi, '\x1d')
        .replace(/^\](?:d2|C1|e0|Q3|J1)/i, '')
        .replace(/^[\x1d\s]+|[\s]+$/g, '');

    if (!clean) {
        return {
            isGS1: false,
            format: 'raw',
            raw: '',
            gtin: null,
            ean13: null,
            expiryDate: null,
            expiryRaw: null,
            lot: null,
            serial: null,
            nhrn: null,
            ais: {}
        };
    }

    let ais = null;
    if (/^\(\d{2,4}\)/.test(clean)) {
        ais = parseBracketedGS1(clean);
    } else if (/^(01\d{14}|02\d{14}|17\d{6}|10[^\x1d]{1,20}\x1d|71\d)/.test(clean)) {
        ais = parseRawGS1(clean);
    }

    if (ais && (ais['01'] || ais['17'] || ais['10'] || ais['21'] || ais['710'] || ais['711'] || ais['712'] || ais['713'] || ais['714'] || ais['715'])) {
        const gtinRaw = ais['01'] || ais['02'] || null;
        const gtin = gtinRaw && /^\d{14}$/.test(gtinRaw) ? gtinRaw : (gtinRaw && /^\d{8,14}$/.test(gtinRaw) ? gtinRaw.padStart(14, '0') : null);
        const ean13 = gtin && gtin.startsWith('0') ? gtin.slice(1) : null;
        const expiryRaw = ais['17'] || null;
        const expiryDate = expiryRaw ? parseGS1ExpiryYYMMDD(expiryRaw, refYear) : null;
        const nhrn = ais['710'] || ais['711'] || ais['712'] || ais['713'] || ais['714'] || ais['715'] || null;

        return {
            isGS1: true,
            format: 'gs1',
            raw: clean,
            gtin,
            ean13,
            expiryDate,
            expiryRaw,
            lot: ais['10'] || null,
            serial: ais['21'] || null,
            nhrn,
            ais
        };
    }

    const digitsOnly = clean.replace(/\s+/g, '');
    if (/^\d{13}$/.test(digitsOnly)) {
        return {
            isGS1: false,
            format: 'ean13',
            raw: digitsOnly,
            gtin: '0' + digitsOnly,
            ean13: digitsOnly,
            expiryDate: null,
            expiryRaw: null,
            lot: null,
            serial: null,
            nhrn: null,
            ais: {},
            validCheckDigit: verifyGtinCheckDigit(digitsOnly)
        };
    }
    if (/^\d{12}$/.test(digitsOnly)) {
        return {
            isGS1: false,
            format: 'upca',
            raw: digitsOnly,
            gtin: '00' + digitsOnly,
            ean13: '0' + digitsOnly,
            expiryDate: null,
            expiryRaw: null,
            lot: null,
            serial: null,
            nhrn: null,
            ais: {},
            validCheckDigit: verifyGtinCheckDigit(digitsOnly)
        };
    }
    if (/^\d{8}$/.test(digitsOnly)) {
        return {
            isGS1: false,
            format: 'ean8',
            raw: digitsOnly,
            gtin: digitsOnly.padStart(14, '0'),
            ean13: null,
            expiryDate: null,
            expiryRaw: null,
            lot: null,
            serial: null,
            nhrn: null,
            ais: {},
            validCheckDigit: verifyGtinCheckDigit(digitsOnly)
        };
    }

    return {
        isGS1: false,
        format: 'raw',
        raw: clean,
        gtin: null,
        ean13: null,
        expiryDate: null,
        expiryRaw: null,
        lot: null,
        serial: null,
        nhrn: null,
        ais: {}
    };
}

const MONTH_NAME_MAP = {
    jan: 1, janv: 1, janvier: 1, january: 1, يناير: 1, جانفي: 1,
    feb: 2, fev: 2, fevr: 2, fevrier: 2, february: 2, فبراير: 2, فيفري: 2,
    mar: 3, mars: 3, march: 3, مارس: 3,
    apr: 4, avr: 4, avril: 4, april: 4, أبريل: 4, أفريل: 4,
    may: 5, mai: 5, ماي: 5, مايو: 5,
    jun: 6, juin: 6, june: 6, يونيو: 6, جوان: 6,
    jul: 7, juil: 7, juillet: 7, july: 7, يوليو: 7, جويلية: 7,
    aug: 8, aou: 8, aout: 8, august: 8, أغسطس: 8, أوت: 8,
    sep: 9, sept: 9, septembre: 9, september: 9, سبتمبر: 9,
    oct: 10, octo: 10, octobre: 10, october: 10, أكتوبر: 10,
    nov: 11, novem: 11, novembre: 11, november: 11, نوفمبر: 11,
    dec: 12, decem: 12, decembre: 12, december: 12, ديسمبر: 12
};

export function extractExpiryFromText(rawText) {
    const text = String(rawText || '');
    if (!text.trim()) return { value: null, rawMatch: null, confidence: 'low' };

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const candidates = [];

    const EXP_KW_RE = /\b(?:EXP(?:IRY|IRE|IRES|IRATION)?|P[EÉ]R(?:EMP(?:TION)?)?|VAL(?:ID(?:E|ITE)?)?|USE\s*BY|BB|D\.?P\.?|D\.?L\.?U\.?O?|[AÀ]\s*UTILISER)\b|تاريخ\s*الانتهاء|انتهاء|صلاحية|صالحية|ينتهي/i;
    const MFG_KW_RE = /\b(?:MFG|FAB(?:R)?|PROD(?:UCTION)?|DOM)\b|تاريخ\s*(?:الصنع|الانتاج|الإنتاج)/i;

    const addCandidate = (year, month, day, rawMatch, line, isFullDate, hasExpKeyword) => {
        if (year < 2020 || year > 2045) return;
        const resolvedDay = day || lastDayOfMonth(year, month);
        if (!isValidCalendarYMD(year, month, resolvedDay)) return;
        const isMfg = MFG_KW_RE.test(line) && !EXP_KW_RE.test(line);
        if (isMfg) return;

        let score = 0;
        if (hasExpKeyword) score += 3;
        if (isFullDate) score += 2;
        else score += 1;

        const confidence = (hasExpKeyword && isFullDate) ? 'high' : (hasExpKeyword || isFullDate ? 'medium' : 'low');
        candidates.push({
            value: formatYMD(year, month, resolvedDay),
            rawMatch,
            score,
            confidence
        });
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const prevLine = i > 0 ? lines[i - 1] : '';
        const hasExpKw = EXP_KW_RE.test(line) || (EXP_KW_RE.test(prevLine) && !/\d{4}/.test(prevLine));

        // 1) YYYY-MM-DD or YYYY/MM/DD
        for (const m of line.matchAll(/\b(20[2-4]\d)[\/\-.](0?[1-9]|1[0-2])[\/\-.](0?[1-9]|[12]\d|3[01])\b/g)) {
            addCandidate(Number(m[1]), Number(m[2]), Number(m[3]), m[0], line, true, hasExpKw);
        }

        // 2) DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
        for (const m of line.matchAll(/\b(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](20[2-4]\d)\b/g)) {
            addCandidate(Number(m[3]), Number(m[2]), Number(m[1]), m[0], line, true, hasExpKw);
        }

        // 3) MM/YYYY, MM-YYYY, MM.YYYY, MM YYYY
        for (const m of line.matchAll(/(?:^|[^\d\/-])(0?[1-9]|1[0-2])[\/\-. ](20[2-4]\d)\b/g)) {
            addCandidate(Number(m[2]), Number(m[1]), null, m[0].trim(), line, false, hasExpKw);
        }

        // 4) YYYY/MM or YYYY-MM
        for (const m of line.matchAll(/\b(20[2-4]\d)[\/\-](0?[1-9]|1[0-2])(?![\/\-\d])/g)) {
            addCandidate(Number(m[1]), Number(m[2]), null, m[0], line, false, hasExpKw);
        }

        // 5) Month name + year (e.g. EXP MAI 2027, AUG 26, 15 OCT 2026)
        const monthRe = /(?:^|[^\p{L}])(?:(0?[1-9]|[12]\d|3[01])\s+)?([A-Za-zÀ-ÿ\u0621-\u064A]{3,10})[\s\-\/.]+(20[2-4]\d|[2-4]\d)\b/gu;
        for (const m of line.matchAll(monthRe)) {
            const normMonth = normalizeText(m[2]);
            const monthNum = MONTH_NAME_MAP[normMonth] || MONTH_NAME_MAP[m[2].toLowerCase()];
            if (!monthNum) continue;
            const rawY = m[3];
            const year = rawY.length === 2 ? 2000 + Number(rawY) : Number(rawY);
            const day = m[1] ? Number(m[1]) : null;
            addCandidate(year, monthNum, day, m[0].trim(), line, !!day, hasExpKw);
        }

        // 6) MM/YY (only when anchored by EXP/PER/VAL keyword)
        if (hasExpKw) {
            for (const m of line.matchAll(/(?:^|[^\d\/-])(0?[1-9]|1[0-2])[\/\-]([2-4]\d)(?!\d)/g)) {
                addCandidate(2000 + Number(m[2]), Number(m[1]), null, m[0].trim(), line, false, true);
            }
        }
    }

    if (!candidates.length) return { value: null, rawMatch: null, confidence: 'low' };
    candidates.sort((a, b) => b.score - a.score || b.value.localeCompare(a.value));
    const best = candidates[0];
    return {
        value: best.value,
        rawMatch: best.rawMatch,
        confidence: best.confidence
    };
}

export function extractStrengthFromText(rawText) {
    const text = String(rawText || '');
    if (!text.trim()) return { value: '', confidence: 'low' };

    // Match compound strengths like "500 mg / 5 ml", "875mg/125mg", or single strengths like "500 mg", "1 g", "100 UI"
    const unitPattern = '(?:mg|mcg|ug|µg|g|ml|ui|iu|%|mmol|meq)';
    const compoundRe = new RegExp(`\\b(\\d+(?:[.,]\\d+)?\\s*${unitPattern}(?:\\s*\\/\\s*\\d+(?:[.,]\\d+)?\\s*${unitPattern})+)\\b`, 'ig');
    const singleRe = new RegExp(`\\b(\\d+(?:[.,]\\d+)?\\s*${unitPattern})\\b`, 'ig');

    const compoundMatches = [...text.matchAll(compoundRe)];
    if (compoundMatches.length > 0) {
        const clean = compoundMatches[0][1].replace(/\s+/g, ' ').replace(/,/g, '.').trim();
        return { value: clean, confidence: 'medium' };
    }

    const singleMatches = [...text.matchAll(singleRe)]
        .map((m) => m[1].replace(/\s+/g, ' ').replace(/,/g, '.').trim())
        // Ignore obvious volume-only bottle sizes like "150 ml" or "200 ml" when followed by nothing else if a mg/g exists, or filter later
        .filter((s) => !/^(?:100|120|150|200|250|300|500)\s*ml$/i.test(s));

    if (singleMatches.length > 0) {
        return { value: singleMatches[0], confidence: 'medium' };
    }
    return { value: '', confidence: 'low' };
}

export function extractPackStockFromText(rawText) {
    const text = String(rawText || '');
    if (!text.trim()) return { value: '', confidence: 'low' };

    const patterns = [
        { re: /(?:bo[iî]te\s*de|flacon\s*de|pack\s*of|box\s*of)\s*(\d{1,3})\b/i, conf: 'medium' },
        { re: /\b(\d{1,3})\s*(?:comprim[eé]s?|g[eé]lules?|capsules?|sachets?|suppositoires?|tablets?|caps?|ampoules?|قرص|أقراص|كبسولة|كبسولات|أكياس|تحاميل)\b/i, conf: 'medium' },
        { re: /\b[Bb]\s*\/\s*(\d{1,3})\b/, conf: 'low' }
    ];

    for (const { re, conf } of patterns) {
        const m = text.match(re);
        if (m) {
            const n = parseInt(m[1], 10);
            if (Number.isFinite(n) && n >= 1 && n <= 500) {
                return { value: String(n), confidence: conf };
            }
        }
    }
    return { value: '', confidence: 'low' };
}

const OCR_NOISE_LINE_RE = /^(?:exp|per|fab|mfg|lot|batch|ppa|prix|liste|list|voie|usage|oral|conserver|laboratoire|labo|produit|marque|enreg|n°|tel|fax|www\.|http|barcode|\d[\d\s\-\/.:]+)$/i;

export function extractNameCandidatesFromText(rawText) {
    const lines = String(rawText || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/[|*_~`]+/g, ' ').replace(/\s+/g, ' ').trim())
        .filter((l) => l.length >= 3);

    const scored = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\d+$/.test(line.replace(/[\s\-\/.]/g, ''))) continue;
        if (OCR_NOISE_LINE_RE.test(line)) continue;
        if (/^(?:EXP|FAB|MFG|LOT|PPA|LISTE)\b/i.test(line)) continue;
        // Skip generic storage/leaflet sentences
        if (/(hors de port[eé]e|ne pas d[eé]passer|keep out of reach|consultez votre|read the leaflet|لا تتجاوز|يحفظ بعيدا)/i.test(line)) continue;

        // Strip trailing strength + form tokens to get cleaner drug/brand name
        const cleanedName = line
            .replace(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|µg|g|ml|ui|iu|%)(?:\s*\/\s*\d+(?:[.,]\d+)?\s*(?:mg|ml))?\b.*$/i, '')
            .replace(/\b(?:comprim[eé]s?|g[eé]lules?|sirop|solution|capsules?|tablets?|cr[eè]me|pommade|gel|collyre|bo[iî]te)\b.*$/i, '')
            .replace(/[\-\/:]+$/, '')
            .trim();

        const candidate = cleanedName.length >= 3 ? cleanedName : line;
        if (candidate.length < 3 || /^\d+$/.test(candidate)) continue;

        // Prefer earlier lines and lines with mostly letters
        const alphaCount = (candidate.match(/[A-Za-zÀ-ÿ\u0621-\u064A]/g) || []).length;
        if (alphaCount < 3) continue;
        const score = (alphaCount / Math.max(1, candidate.length)) * 10 - i * 0.4 + (/^[A-Z0-9\s\-+]{3,}$/.test(candidate) ? 2 : 0);
        scored.push({ text: candidate.slice(0, 80), rawLine: line, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const seen = new Set();
    const unique = [];
    for (const item of scored) {
        const key = normalizeText(item.text);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        unique.push(item.text);
        if (unique.length >= 6) break;
    }
    return unique;
}

export function extractFromOcrText(rawText) {
    const text = String(rawText || '');
    const nameCandidates = extractNameCandidatesFromText(text);
    const strength = extractStrengthFromText(text);
    const expiry = extractExpiryFromText(text);
    const stock = extractPackStockFromText(text);
    const formGuess = guessMedTypeFromText(text, '');
    const hasExplicitForm = /(comprim|gelule|capsule|tablet|sirop|syrup|buvable|goutte|collyre|drop|creme|cream|pommade|ointment|gel\b|inject|seringue|ampoule|spray|aerosol|inhal|patch|sachet|suppos|قرص|أقراص|كبسول|شراب|قطر|كريم|مرهم|حقن|بخاخ|لصق)/i.test(text);

    return {
        rawText: text,
        nameCandidate: nameCandidates[0] || '',
        nameCandidates,
        strengthCandidate: strength.value,
        strengthConfidence: strength.confidence,
        formCandidate: hasExplicitForm && MED_TYPES[formGuess] ? formGuess : '',
        expiryCandidate: expiry,
        stockCandidate: stock.value,
        stockConfidence: stock.confidence
    };
}

function diceSimilarity(a, b) {
    const na = normalizeText(a).replace(/[^a-z0-9\u0621-\u064A]/g, '');
    const nb = normalizeText(b).replace(/[^a-z0-9\u0621-\u064A]/g, '');
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.length < 2 || nb.length < 2) return na === nb ? 1 : 0;
    if (nb.includes(na) || na.includes(nb)) {
        return Math.min(na.length, nb.length) / Math.max(na.length, nb.length) * 0.92;
    }
    const bigrams = new Map();
    for (let i = 0; i < na.length - 1; i++) {
        const bg = na.slice(i, i + 2);
        bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
    }
    let matches = 0;
    for (let i = 0; i < nb.length - 1; i++) {
        const bg = nb.slice(i, i + 2);
        const c = bigrams.get(bg) || 0;
        if (c > 0) {
            bigrams.set(bg, c - 1);
            matches++;
        }
    }
    return (2 * matches) / (na.length + nb.length - 2);
}

function normStrengthCompact(s) {
    return String(s || '').toLowerCase().replace(/,/g, '.').replace(/\s+/g, '');
}

export function matchScanWithGuide({ barcodes = [], ocr = null, guide = null, lang = 'ar' } = {}) {
    if (!guide || !Array.isArray(guide.drugs) || !guide.dictionaries) return null;

    // 1) Try barcode code / national registration number match
    for (const bc of barcodes) {
        const codeQueries = [bc.nhrn, bc.ean13, bc.gtin, bc.raw].filter((x) => x && String(x).trim().length >= 4);
        for (const cq of codeQueries) {
            const normCode = String(cq).toLowerCase().replace(/\s+/g, '');
            const hits = searchProducts(guide, normCode, 10);
            for (const hit of hits) {
                const reg = String(hit.product[0] || '').toLowerCase().replace(/\s+/g, '');
                if (reg && (reg === normCode || normCode.includes(reg) || reg.includes(normCode))) {
                    return {
                        drug: hit.drug,
                        matchedProduct: hit.product,
                        description: describeDrug(guide, hit.drug, lang),
                        productDescription: describeProduct(guide, hit.product),
                        score: 0.98,
                        confidence: 'high',
                        method: bc.nhrn ? 'reg' : 'gtin'
                    };
                }
            }
        }
    }

    // 2) Fuzzy match using OCR candidate lines / tokens against products and drugs
    const ocrData = ocr || { nameCandidates: [], strengthCandidate: '', formCandidate: '' };
    const queryPool = [];
    for (const line of ocrData.nameCandidates || []) {
        queryPool.push(line);
        const words = line.split(/\s+/).filter((w) => w.length >= 4);
        if (words.length > 1) queryPool.push(words[0]);
    }

    const strengthCompact = normStrengthCompact(ocrData.strengthCandidate);
    let best = null;

    const considerCandidate = (drug, product, label, method) => {
        if (!drug) return;
        let topSim = 0;
        for (const q of ocrData.nameCandidates || []) {
            topSim = Math.max(topSim, diceSimilarity(q, label));
            const firstWord = q.split(/\s+/)[0] || '';
            if (firstWord.length >= 4) {
                topSim = Math.max(topSim, diceSimilarity(firstWord, label));
            }
        }
        if (topSim < 0.42) return;

        let bonus = 0;
        let productDesc = null;
        if (product) {
            productDesc = describeProduct(guide, product);
            if (strengthCompact && normStrengthCompact(productDesc.dosage) === strengthCompact) {
                bonus += 0.14;
            } else if (strengthCompact && normStrengthCompact(productDesc.dosage).includes(strengthCompact)) {
                bonus += 0.08;
            }
            if (ocrData.formCandidate && guessMedTypeFromText(productDesc.form, '') === ocrData.formCandidate) {
                bonus += 0.06;
            }
        } else if (strengthCompact && Array.isArray(drug.forms)) {
            const hasStrength = drug.forms.some((f) => Array.isArray(f.strengths) && f.strengths.some((st) => normStrengthCompact(st) === strengthCompact));
            if (hasStrength) bonus += 0.08;
        }

        const total = Math.min(1, topSim + bonus);
        if (!best || total > best.score) {
            best = {
                drug,
                matchedProduct: product || null,
                description: describeDrug(guide, drug, lang),
                productDescription: productDesc,
                score: total,
                confidence: total >= 0.82 ? 'high' : (total >= 0.62 ? 'medium' : 'low'),
                method
            };
        }
    };

    const testedQueries = new Set();
    for (const rawQ of queryPool) {
        const q = normalizeText(rawQ);
        if (q.length < 3 || testedQueries.has(q)) continue;
        testedQueries.add(q);

        for (const hit of searchProducts(guide, rawQ, 15)) {
            considerCandidate(hit.drug, hit.product, hit.product[1] || hit.drug.inn, 'brand');
        }
        for (const drug of searchDrugs(guide, rawQ, 10)) {
            const labels = [drug.inn, drug.name?.fr, drug.name?.en, drug.name?.ar, ...(drug.brands || [])].filter(Boolean);
            for (const lbl of labels) {
                considerCandidate(drug, null, lbl, 'substance');
            }
        }
    }

    if (!best || best.score < 0.5) return null;
    return best;
}

export function buildScanReviewDraft({ barcodes = [], ocrText = '', guide = null, lang = 'ar', refYear = new Date().getFullYear() } = {}) {
    const parsedBarcodes = (Array.isArray(barcodes) ? barcodes : []).map((b) =>
        (b && typeof b === 'object' && 'isGS1' in b ? b : parseGS1Barcode(b, refYear))
    ).filter((b) => b.raw);

    const ocr = extractFromOcrText(ocrText);
    const guideMatch = matchScanWithGuide({ barcodes: parsedBarcodes, ocr, guide, lang });
    const gs1 = parsedBarcodes.find((b) => b.isGS1) || parsedBarcodes[0] || null;

    // Name field
    let nameField = { value: '', source: 'manual', confidence: 'low' };
    if (guideMatch) {
        const matchedName = guideMatch.productDescription?.brandName || guideMatch.description?.title || guideMatch.drug.inn;
        nameField = {
            value: String(matchedName || ''),
            source: 'guide',
            confidence: guideMatch.confidence
        };
    } else if (ocr.nameCandidate) {
        nameField = {
            value: ocr.nameCandidate,
            source: 'ocr',
            confidence: 'low'
        };
    }

    // Strength field
    let strengthField = { value: '', source: 'manual', confidence: 'low' };
    if (guideMatch?.productDescription?.dosage) {
        strengthField = {
            value: String(guideMatch.productDescription.dosage),
            source: 'guide',
            confidence: guideMatch.confidence
        };
    } else if (ocr.strengthCandidate) {
        strengthField = {
            value: ocr.strengthCandidate,
            source: 'ocr',
            confidence: ocr.strengthConfidence || 'medium'
        };
    } else if (guideMatch?.drug?.forms?.[0]?.strengths?.length === 1) {
        strengthField = {
            value: String(guideMatch.drug.forms[0].strengths[0]),
            source: 'guide',
            confidence: 'medium'
        };
    }

    // Form (type) field
    let typeField = { value: 'pill', source: 'manual', confidence: 'low' };
    if (guideMatch?.productDescription?.form) {
        typeField = {
            value: guessMedTypeFromText(guideMatch.productDescription.form, guideMatch.drug.forms?.[0]?.type || 'pill'),
            source: 'guide',
            confidence: guideMatch.confidence
        };
    } else if (ocr.formCandidate) {
        typeField = {
            value: ocr.formCandidate,
            source: 'ocr',
            confidence: 'medium'
        };
    } else if (guideMatch?.drug?.forms?.[0]?.type && MED_TYPES[guideMatch.drug.forms[0].type]) {
        typeField = {
            value: guideMatch.drug.forms[0].type,
            source: 'guide',
            confidence: 'medium'
        };
    }

    // Expiry Date field (GS1 AI 17 > OCR)
    let expiryField = { value: '', source: 'manual', confidence: 'low' };
    const gs1WithExp = parsedBarcodes.find((b) => b.expiryDate);
    if (gs1WithExp) {
        expiryField = {
            value: gs1WithExp.expiryDate,
            source: 'gs1',
            confidence: 'high'
        };
    } else if (ocr.expiryCandidate?.value) {
        expiryField = {
            value: ocr.expiryCandidate.value,
            source: 'ocr',
            confidence: ocr.expiryCandidate.confidence
        };
    }

    // Optional pack quantity (stock)
    let stockField = { value: '', source: 'manual', confidence: 'low' };
    if (ocr.stockCandidate) {
        stockField = {
            value: ocr.stockCandidate,
            source: 'ocr',
            confidence: ocr.stockConfidence || 'low'
        };
    } else if (guideMatch?.productDescription?.packaging) {
        const packExtracted = extractPackStockFromText(guideMatch.productDescription.packaging);
        if (packExtracted.value) {
            stockField = {
                value: packExtracted.value,
                source: 'guide',
                confidence: 'low'
            };
        }
    }

    const gs1WithLot = parsedBarcodes.find((b) => b.lot);
    const gs1WithGtin = parsedBarcodes.find((b) => b.gtin || b.ean13);

    // IMPORTANT SAFETY GUARANTEE:
    // Never include dose, frequency/repeat, slots, or intake times in the scan draft.
    return {
        fields: {
            name: nameField,
            strength: strengthField,
            type: typeField,
            expiryDate: expiryField,
            stock: stockField
        },
        meta: {
            lot: gs1WithLot ? { value: gs1WithLot.lot, source: 'gs1', confidence: 'high' } : null,
            gtin: gs1WithGtin ? { value: gs1WithGtin.gtin || gs1WithGtin.ean13, source: 'gs1', confidence: 'high' } : null,
            barcodeFormat: gs1 ? gs1.format : null
        },
        guideMatch,
        parsedBarcodes,
        rawText: String(ocrText || '')
    };
}
