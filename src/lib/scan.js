import { MED_TYPES } from './constants.js';
import { describeDrug, describeProduct, searchDrugs, searchProducts } from './drugGuide.js';
import { findByRegistration } from './scanReg.js';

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

export function extractExpiryFromText(rawText, opts = {}) {
    const text = String(rawText || '');
    // Reference dates used to reject camera timestamps (the phone stamps date/time on photos outside the box).
    const todayYMD = /^\d{4}-\d{2}-\d{2}$/.test(opts.today || '') ? opts.today : new Date().toISOString().slice(0, 10);
    const stampDays = [todayYMD, /^\d{4}-\d{2}-\d{2}$/.test(opts.captureDate || '') ? opts.captureDate : null].filter(Boolean)
        .map((d) => Date.parse(`${d}T00:00:00Z`));
    const nearStampDate = (ymd) => stampDays.some((t) => Math.abs(Date.parse(`${ymd}T00:00:00Z`) - t) <= 3 * 86400000);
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
        // Camera/EXIF stamps: a clock time on the same line, a bare full date with no expiry keyword,
        // or any keyword-less date within 3 days of today / the capture date are NOT expiry dates.
        if (!hasExpKeyword) {
            if (/\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(line)) return;
            if (isFullDate) return;
            if (nearStampDate(formatYMD(year, month, resolvedDay))) return;
        }

        let score = 0;
        if (hasExpKeyword) score += 3;
        if (isFullDate) score += 2;
        else score += 1;

        const confidence = (hasExpKeyword && isFullDate) ? 'high' : (hasExpKeyword || isFullDate ? 'medium' : 'low');
        const snippet = (hasExpKeyword && line.length <= 42 && EXP_KW_RE.test(line)) ? line : rawMatch;
        candidates.push({
            value: formatYMD(year, month, resolvedDay),
            rawMatch,
            rawLine: snippet,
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
        for (const m of line.matchAll(/(?:^|[^\d\/-])(?<!\d[\/\-.])(0?[1-9]|1[0-2])[\/\-. ](20[2-4]\d)\b/g)) {
            addCandidate(Number(m[2]), Number(m[1]), null, m[0].trim(), line, false, hasExpKw);
        }

        // 4) YYYY/MM or YYYY-MM
        for (const m of line.matchAll(/\b(20[2-4]\d)[\/\-](0?[1-9]|1[0-2])(?![\/\-\d])/g)) {
            addCandidate(Number(m[1]), Number(m[2]), null, m[0], line, false, hasExpKw);
        }

        // 5) Month name + year (e.g. EXP MAI 2027, AUG 26, 15 OCT 2026)
        const monthRe = /(?:^|[^\p{L}])(?:(0?[1-9]|[12]\d|3[01])\s+)?([A-Za-zÀ-ÿ\u0621-\u064A]{3,10})[\s\-\/.]+(20[2-4]\d|[2-4]\d(?!\s*[,.\/-]?\s*\d))\b/gu;
        for (const m of line.matchAll(monthRe)) {
            const normMonth = normalizeText(m[2]);
            const monthNum = MONTH_NAME_MAP[normMonth] || MONTH_NAME_MAP[m[2].toLowerCase()];
            if (!monthNum) continue;
            const rawY = m[3];
            if (rawY.length === 2 && !hasExpKw) continue; // "NOV 25" without an expiry keyword is more likely a day than a year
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
        rawLine: best.rawLine || best.rawMatch,
        confidence: best.confidence
    };
}

export function hasClinicalUnit(s) {
    return /(?:\d\s*(?:mg|mcg|ug|µg|gr|g|ml|ui|iu|mmol|meq)\b|\d\s*%)/i.test(String(s || ''));
}

const KNOWN_MIXED_CASE_TOKENS = /^(?:NaCl|KCl|CaCl2|MgCl2|HCl|ZnO|FeSO4|NaOH|Vit[A-Z0-9]*|pH|mEq|mOsm|mUI|UI|IU)$/i;

export function isLikelyOcrGibberishLine(rawLine) {
    const line = String(rawLine || '').replace(/[®™©]/g, ' ').trim();
    if (!line) return false;
    if (/[¿¡\uFFFD]/.test(line)) return true;
    if (/[A-Za-z];|;[A-Za-z]/.test(line)) return true;

    const tokens = line.split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
        const cleanTok = tok.replace(/^[^A-Za-zÀ-ÿ]+|[^A-Za-zÀ-ÿ0-9]+$/g, '');
        if (!cleanTok) continue;
        if (cleanTok.length >= 4 && !KNOWN_MIXED_CASE_TOKENS.test(cleanTok) && /[a-z][A-Z]/.test(cleanTok)) {
            return true;
        }
        const asciiLetters = cleanTok.replace(/[^A-Za-z]/g, '');
        if (asciiLetters.length >= 5 && !/[aeiouyAEIOUY]/.test(asciiLetters)) {
            return true;
        }
        if (/[bcdfghjklmnpqrstvwxz]{5,}/i.test(asciiLetters)) {
            return true;
        }
    }

    const nonSpace = line.replace(/\s+/g, '');
    const weirdChars = (nonSpace.match(/[^A-Za-zÀ-ÿ\u0621-\u064A0-9.,\/+\-:%()'"]/g) || []).length;
    if (nonSpace.length >= 4 && weirdChars / nonSpace.length > 0.25) {
        return true;
    }

    return false;
}

export function extractStrengthFromText(rawText) {
    const text = String(rawText || '');
    if (!text.trim()) return { value: '', confidence: 'low' };

    // Ignore explicit package size / net weight expressions like "Tube de 45 g", "T/45G", "Flacon de 60 ml"
    const masked = text.replace(
        /\b(?:tube|flacon|pot|bo[iî]te|etui|[eé]tui|sachet|ampoule|t|fl|b)\s*(?:de|\/|:)?\s*\d+(?:[.,]\d+)?\s*(?:g|gr|ml)\b/gi,
        ' '
    );

    // 1) Compound strengths like "250 mg / 5 ml", "875mg/125mg", "0.05 g / 100 g"
    const unitPattern = '(?:mg|mcg|ug|µg|gr|g|ml|ui|iu|%|mmol|meq)';
    const compoundRe = new RegExp(`(\\d+(?:[.,]\\d+)?\\s*${unitPattern}(?:\\s*\\/\\s*\\d+(?:[.,]\\d+)?\\s*${unitPattern})+)`, 'ig');
    const compoundMatches = [...masked.matchAll(compoundRe)];
    if (compoundMatches.length > 0) {
        const clean = compoundMatches[0][1].replace(/\s+/g, ' ').replace(/,/g, '.').trim();
        return { value: clean, confidence: 'medium' };
    }

    // 2) Single strengths, prioritizing percentages & mg/mcg/UI over small g/ml and rejecting >10 g / >10 ml package weights
    const singleCandidates = [];
    const pctRe = /(\d+(?:[.,]\d+)?)\s*(%)/g;
    for (const m of masked.matchAll(pctRe)) {
        const numStr = m[1].replace(/,/g, '.');
        singleCandidates.push({
            value: `${numStr}%`,
            score: 95,
            index: m.index || 0
        });
    }

    const unitRe = /\b(\d+(?:[.,]\d+)?)\s*(mg|mcg|ug|µg|gr|g|ml|ui|iu|mmol|meq)\b/ig;
    for (const m of masked.matchAll(unitRe)) {
        const rawNum = m[1].replace(/,/g, '.');
        const num = parseFloat(rawNum);
        if (!Number.isFinite(num) || num <= 0) continue;
        const rawUnit = m[2];
        const unit = rawUnit.toLowerCase() === 'gr' ? 'g' : rawUnit.toLowerCase();

        // Filter out standalone tube/bottle net weights (e.g. 45 g tube, 60 ml bottle, 150 ml syrup bottle)
        if (unit === 'g' && num > 10) continue;
        if (unit === 'ml' && num > 10) continue;

        let score = 90;
        if (unit === 'g') {
            score = rawNum.includes('.') ? 78 : 75;
        } else if (unit === 'ml') {
            score = 50;
        }
        const displayUnit = unit === 'ui' || unit === 'iu' ? rawUnit.toUpperCase() : unit;
        singleCandidates.push({
            value: `${rawNum} ${displayUnit}`,
            score,
            index: m.index || 0
        });
    }

    if (singleCandidates.length > 0) {
        singleCandidates.sort((a, b) => b.score - a.score || a.index - b.index);
        return { value: singleCandidates[0].value, confidence: 'medium' };
    }
    return { value: '', confidence: 'low' };
}

export function extractPackStockFromText(rawText) {
    const text = String(rawText || '');
    if (!text.trim()) return { value: '', confidence: 'low' };

    const patterns = [
        { re: /(?:bo[iî]te\s*de|etui\s*de|[eé]tui\s*de|flacon\s*de|pack\s*of|box\s*of)\s*(\d{1,3})\b(?!\s*(?:mg|g|gr|ml|%|mcg|µg|ug|ui|iu)\b)/i, conf: 'medium' },
        { re: /\b(\d{1,3})\s*(?:comprim[eé]s?|comp\.?|g[eé]lules?|capsules?|sachets?|suppositoires?|tablets?|tabs?|caps?|ampoules?|قرص|أقراص|كبسولة|كبسولات|أكياس|تحاميل)\b/i, conf: 'medium' },
        { re: /\b[Bb]\s*\/\s*(\d{1,3})\b(?!\s*(?:mg|g|gr|ml|%|mcg|µg|ug|ui|iu)\b)/, conf: 'low' }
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

const OCR_NOISE_LINE_RE = /^(?:exp|per|fab|mfg|prod|dom|lot|batch|ppa|prix|tarif|ref|code|sn|qr|gtin|ean|cip|amm|nhrn|liste|list|voie|usage|oral|conserver|laboratoire|laboratoires|labo|lab|labs|produit|marque|enreg|n°|tel|fax|www\.|http|barcode|\d[\d\s\-\/.:]+)$/i;

const CODE_PREFIX_RE = /^(?:EXP|PER|FAB|MFG|PROD|DOM|LOT|BATCH|PPA|PRIX|REF|CODE|SN|QR|GTIN|EAN|CIP|AMM|NHRN|LISTE|ENREG|N°|TEL|FAX|WWW)\b(?:\s|[:.\-\/#]|$)/i;

const BOILERPLATE_PHRASE_RE = /(hors de port[eé]e|a l['’ ]?abri|abri de la lumi[eè]re|tenir hors|ne pas d[eé]passer|ne pas avaler|voie orale|usage externe|keep out of reach|store below|store away|protect from light|oral use|external use|consultez votre|read the leaflet|date de p[eé]remption|date d['’ ]?expiration|expiry date|batch number|num[eé]ro de lot|num[eé]ro d['’ ]?enregistrement|n°\s*(?:de\s*lot|d['’ ]?enregistrement)|bo[iî]te de|etui de|[eé]tui de|flacon de|tube de|pack of|box of|conserver [aà]|sur ordonnance|prescription only|sans ordonnance|agiter avant|shake well|لا تتجاوز|يحفظ بعيدا)/i;

const GENERIC_OCR_WORDS = new Set([
    'laboratoire', 'laboratoires', 'labo', 'lab', 'labs', 'pharma', 'pharmaceutique', 'pharmaceutiques',
    'pharmaceutical', 'pharmaceuticals', 'algerie', 'algeria', 'france', 'spain', 'medical', 'medicale',
    'institut', 'groupe', 'group', 'societe', 'sante', 'health', 'sarl', 'spa', 'eurl', 'made',
    'fabrique', 'distributed', 'manufactured', 'fabricant', 'titulaire', 'conditionnement',
    'boite', 'etui', 'flacon', 'tube', 'pack', 'box', 'voie', 'orale', 'oral', 'cutanee', 'externe',
    'external', 'usage', 'use', 'pour', 'for', 'sans', 'sucre', 'sugar', 'free', 'avec', 'with',
    'dans', 'par', 'les', 'des', 'une', 'sur', 'aux', 'est', 'and', 'the', 'conserver', 'store',
    'tenir', 'hors', 'portee', 'abri', 'lumiere', 'humidite', 'chaleur', 'light', 'moisture',
    'keep', 'out', 'reach', 'protect', 'from', 'below', 'above', 'away', 'celsius',
    'comprime', 'comprimes', 'comprim', 'pellicule', 'pellicules', 'orodispersible', 'effervescent', 'effervescents',
    'tablet', 'tablets', 'gelule', 'gelules', 'capsule', 'capsules', 'sirop', 'syrup', 'creme', 'cream',
    'pommade', 'ointment', 'solution', 'suspension', 'gouttes', 'drops', 'collyre', 'injectable',
    'poudre', 'powder', 'sachet', 'sachets', 'suppositoire', 'suppositoires', 'suppository',
    'buvable', 'dermique', 'ophtalmique', 'nasal', 'auriculaire', 'ovule', 'ovules',
    'mg', 'ml', 'ui', 'iu', 'mcg', 'gr', 'adulte', 'adultes', 'adult', 'enfant', 'enfants',
    'child', 'children', 'nourrisson', 'infant', 'liste', 'list', 'ppa', 'prix', 'tarif',
    'lot', 'batch', 'exp', 'expiry', 'expire', 'expiration', 'peremption', 'per', 'fab', 'mfg',
    'prod', 'dom', 'ref', 'code', 'sn', 'qr', 'gtin', 'ean', 'cip', 'amm', 'nhrn',
    'enreg', 'enregistrement', 'medicament', 'medicine', 'generique', 'generic',
    'notice', 'leaflet', 'posologie', 'dosage', 'excipient', 'excipients', 'composition',
    'indications', 'prescription', 'ordonnance', 'only', 'read', 'date', 'numero',
    'day', 'days', 'jour', 'jours', 'fois', 'times', 'ne', 'pas', 'depasser',
    'consultez', 'votre', 'avant', 'apres', 'chaque', 'prise'
]);

export function looksLikeDrugName(rawLine) {
    const line = String(rawLine || '')
        .replace(/[®™©|*_~`]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (line.length < 4) return false;
    if (isLikelyOcrGibberishLine(line)) return false;
    if (/^\d+$/.test(line.replace(/[\s\-\/.]/g, ''))) return false;
    if (OCR_NOISE_LINE_RE.test(line)) return false;
    if (CODE_PREFIX_RE.test(line)) return false;
    if (BOILERPLATE_PHRASE_RE.test(line)) return false;

    // Reject long numbers (>= 3 digits) and mixed alphanumeric code tokens (e.g. X1Y2Z3, 24A112)
    if (/\d{3,}/.test(line)) return false;
    if (/[A-Za-zÀ-ÿ]\d[A-Za-zÀ-ÿ]|\d[A-Za-zÀ-ÿ]\d/.test(line)) return false;

    const latinLetters = (line.match(/[A-Za-zÀ-ÿ]/g) || []).length;
    if (latinLetters < 4) return false;

    const nonSpace = line.replace(/\s+/g, '');
    if (!nonSpace.length || (latinLetters / nonSpace.length) < 0.8) return false;

    const words = line
        .split(/\s+/)
        .map((w) => w.replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9]+$/g, ''))
        .filter((w) => (w.match(/[A-Za-zÀ-ÿ]/g) || []).length >= 3);
    if (!words.length) return false;

    const nonGenericWords = words.filter((w) => !GENERIC_OCR_WORDS.has(normalizeText(w).replace(/[^a-z0-9]/g, '')));
    if (!nonGenericWords.length) return false;

    return true;
}

export function extractNameCandidatesFromText(rawText) {
    const lines = String(rawText || '')
        .split(/\r?\n/)
        .map((l) => l.replace(/[®™©|*_~`]+/g, ' ').replace(/\s+/g, ' ').trim())
        .filter((l) => l.length >= 3);

    const scored = [];
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isLikelyOcrGibberishLine(line)) continue;
        if (/^\d+$/.test(line.replace(/[\s\-\/.]/g, ''))) continue;
        if (OCR_NOISE_LINE_RE.test(line)) continue;
        if (CODE_PREFIX_RE.test(line)) continue;
        if (BOILERPLATE_PHRASE_RE.test(line)) continue;

        // Strip trailing strength + form tokens to get cleaner drug/brand name
        const cleanedName = line
            .replace(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|ug|µg|gr|g|ml|ui|iu|%)(?:\s*\/\s*\d+(?:[.,]\d+)?\s*(?:mg|g|ml))?\b.*$/i, '')
            .replace(/\d+(?:[.,]\d+)?\s*%.*$/i, '')
            .replace(/\b(?:comprim[eé]s?|g[eé]lules?|sirop|solution|capsules?|tablets?|cr[eè]me|pommade|gel|collyre|bo[iî]te|etui|[eé]tui|tube|flacon)\b.*$/i, '')
            .replace(/[\-\/:]+$/, '')
            .trim();

        if (!looksLikeDrugName(cleanedName)) continue;

        const alphaCount = (cleanedName.match(/[A-Za-zÀ-ÿ]/g) || []).length;
        const isAllCapsBrand = /^[A-Z0-9\s\-+]{4,}$/.test(cleanedName) && /[A-Z]{4,}/.test(cleanedName);
        const score = (alphaCount / Math.max(1, cleanedName.length)) * 10 - i * 0.4 + (isAllCapsBrand ? 3 : 0);
        scored.push({ text: cleanedName.slice(0, 80), rawLine: line, score });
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

export function extractFromOcrText(rawText, opts = {}) {
    const text = String(rawText || '');
    const norm = normalizeText(text);
    const rawLines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const gibberishCount = rawLines.filter((l) => isLikelyOcrGibberishLine(l)).length;
    const arabicChars = (text.match(/[\u0621-\u064A]/g) || []).length;
    const latinAlphaChars = (text.match(/[A-Za-zÀ-ÿ]/g) || []).length;
    const latinWords = (text.replace(/[®™©]/g, ' ').match(/[A-Za-zÀ-ÿ]{3,}/g) || []).filter(
        (w) => !isLikelyOcrGibberishLine(w) && !GENERIC_OCR_WORDS.has(normalizeText(w))
    );

    let nameCandidates = extractNameCandidatesFromText(text);
    const expiry = extractExpiryFromText(text, opts);
    const hasClinicalKeyword = /(comprim|gelule|capsule|tablet|sirop|syrup|buvable|goutte|collyre|drop|creme|cream|pommade|ointment|gel\b|inject|seringue|ampoule|spray|aerosol|inhal|patch|sachet|suppos|\b(?:exp|per|fab|mfg|lot|mg|mcg|ug|ui|iu|ml)\b|%|قرص|أقراص|كبسول|شراب|قطر|كريم|مرهم|حقن|بخاخ|لصق)/i.test(norm);

    const arabicDominant = arabicChars >= 6 && (latinWords.length === 0 || arabicChars > latinAlphaChars);
    const suspectedNonLatin = text.trim().length > 0 && ((gibberishCount > 0 && nameCandidates.length === 0) || arabicDominant);
    if (suspectedNonLatin) {
        nameCandidates = [];
    }

    const strength = (suspectedNonLatin && !hasClinicalKeyword)
        ? { value: '', confidence: 'low' }
        : extractStrengthFromText(text);
    const stock = (suspectedNonLatin && !hasClinicalKeyword)
        ? { value: '', confidence: 'low' }
        : extractPackStockFromText(text);
    const formGuess = guessMedTypeFromText(text, '');
    const hasExplicitForm = /(comprim|gelule|capsule|tablet|sirop|syrup|buvable|goutte|collyre|drop|creme|cream|pommade|ointment|gel\b|inject|seringue|ampoule|spray|aerosol|inhal|patch|sachet|suppos|قرص|أقراص|كبسول|شراب|قطر|كريم|مرهم|حقن|بخاخ|لصق)/i.test(norm);

    return {
        rawText: text,
        nameCandidate: nameCandidates[0] || '',
        nameCandidates,
        strengthCandidate: strength.value,
        strengthConfidence: strength.confidence,
        formCandidate: hasExplicitForm && MED_TYPES[formGuess] ? formGuess : '',
        expiryCandidate: expiry,
        stockCandidate: stock.value,
        stockConfidence: stock.confidence,
        suspectedNonLatin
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

function tokenizeNormalized(s) {
    return normalizeText(String(s || '').replace(/[®™©]/g, ' '))
        .split(/[^a-z0-9\u0621-\u064A]+/)
        .filter((t) => t.length >= 3 && !/^\d+$/.test(t));
}

function getDistinctiveBrandTokens(guide, drug, product) {
    const innTokens = new Set([
        ...tokenizeNormalized(drug.inn),
        ...tokenizeNormalized(drug.name?.fr),
        ...tokenizeNormalized(drug.name?.en),
        ...tokenizeNormalized(drug.name?.ar)
    ]);
    const brandTokens = tokenizeNormalized(product?.[1] || '');
    const labName = guide?.dictionaries?.refs?.labs?.[product?.[5]] || '';
    const labTokens = tokenizeNormalized(labName);

    const distinctive = new Set();
    for (const tok of [...brandTokens, ...labTokens]) {
        if (innTokens.has(tok) || GENERIC_OCR_WORDS.has(tok)) continue;
        distinctive.add(tok);
    }
    return [...distinctive];
}

function matchDistinctiveTokens(distinctiveTokens, ocrTokens) {
    const matched = [];
    for (const dt of distinctiveTokens) {
        for (const ot of ocrTokens) {
            if (diceSimilarity(ot, dt) >= 0.9) {
                matched.push(dt);
                break;
            }
        }
    }
    return matched;
}

function extractMeaningfulOcrTokens(ocrData) {
    const sources = [ocrData.rawText || '', ...(ocrData.nameCandidates || [])].join(' ');
    return [...new Set(tokenizeNormalized(sources).filter((tok) => !GENERIC_OCR_WORDS.has(tok)))];
}

function buildCandidateBrandsList(guide, drug, strengthCompact = '') {
    const seen = new Set();
    const list = [];
    const products = Array.isArray(drug?.products) ? drug.products : [];
    for (let idx = 0; idx < products.length; idx++) {
        const p = products[idx];
        const dp = describeProduct(guide, p);
        const key = `${dp.brandName}|${dp.dosage}|${dp.laboratory}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const strengthMatches = Boolean(strengthCompact && normStrengthCompact(dp.dosage) === strengthCompact);
        list.push({
            drugId: drug.id,
            productIndex: idx,
            brandName: dp.brandName || '',
            dosage: dp.dosage || '',
            form: dp.form || '',
            laboratory: dp.laboratory || '',
            registrationNumber: dp.registrationNumber || '',
            strengthMatches
        });
    }
    list.sort((a, b) => Number(b.strengthMatches) - Number(a.strengthMatches));
    const capped = list.slice(0, 12);
    return {
        primary: capped.slice(0, 3),
        extra: capped.slice(3)
    };
}

function findMatchingProductInDrug(drug, ocrData, guide, ocrTokens) {
    if (!drug || !Array.isArray(drug.products) || !drug.products.length) return null;
    const normRaw = normalizeText(ocrData.rawText || '');
    const strengthCompact = normStrengthCompact(ocrData.strengthCandidate);
    const combinedCandidates = (ocrData.nameCandidates || []).join(' ');
    let bestProd = null;
    let bestProdScore = 0;

    for (const p of drug.products) {
        const brand = String(p[1] || '').trim();
        if (!brand) continue;
        const distinctiveTokens = getDistinctiveBrandTokens(guide, drug, p);
        const matchedDist = matchDistinctiveTokens(distinctiveTokens, ocrTokens);
        if (!matchedDist.length) continue;

        let brandSim = 0;
        for (const q of [...(ocrData.nameCandidates || []), combinedCandidates].filter(Boolean)) {
            brandSim = Math.max(brandSim, diceSimilarity(q, brand));
        }
        const normBrand = normalizeText(brand);
        if (normBrand.length >= 4 && normRaw.includes(normBrand)) {
            brandSim = Math.max(brandSim, 0.96);
        }
        brandSim = Math.max(brandSim, 0.85);

        let pScore = brandSim + 0.3;
        const pDesc = describeProduct(guide, p);
        if (strengthCompact && normStrengthCompact(pDesc.dosage) === strengthCompact) {
            pScore += 0.15;
        }
        if (ocrData.formCandidate && guessMedTypeFromText(pDesc.form, '') === ocrData.formCandidate) {
            pScore += 0.08;
        }
        if (pScore > bestProdScore) {
            bestProdScore = pScore;
            bestProd = { product: p, productDescription: pDesc, matchedTokens: matchedDist };
        }
    }
    return bestProd;
}

export function matchScanWithGuide({ barcodes = [], ocr = null, guide = null, lang = 'ar', regInput = '' } = {}) {
    if (!guide || !Array.isArray(guide.drugs) || !guide.dictionaries) return null;

    const ocrData = ocr || { nameCandidates: [], strengthCandidate: '', formCandidate: '', rawText: '' };
    const strengthCompact = normStrengthCompact(ocrData.strengthCandidate);

    // 1) Registration-number match FIRST (manual input or OCR text)
    const regQuery = String(regInput || ocrData.rawText || '').trim();
    const regRes = regQuery ? findByRegistration(guide, regQuery) : { candidates: [], hits: [], notFound: [] };
    if (regRes.hits.length > 0) {
        const rankedHits = regRes.hits.map((h) => {
            const pDesc = describeProduct(guide, h.product);
            let tie = h.exact ? 10 : 0;
            if (strengthCompact && normStrengthCompact(pDesc.dosage) === strengthCompact) tie += 4;
            if (ocrData.formCandidate && guessMedTypeFromText(pDesc.form, '') === ocrData.formCandidate) tie += 2;
            return { ...h, productDescription: pDesc, description: describeDrug(guide, h.drug, lang), _tie: tie };
        });
        rankedHits.sort((a, b) => b._tie - a._tie);
        const top = rankedHits[0];

        const regChoices = rankedHits.length > 1
            ? rankedHits.map((h) => ({
                drugId: h.drug.id,
                productIndex: (h.drug.products || []).indexOf(h.product),
                exact: h.exact,
                key: h.key,
                drug: h.drug,
                product: h.product,
                productDescription: h.productDescription,
                description: h.description
            }))
            : [];

        return {
            drug: top.drug,
            matchedProduct: top.product,
            description: top.description,
            productDescription: top.productDescription,
            score: 1,
            confidence: 'high',
            method: 'registration',
            matchReason: top.exact ? 'registration-exact' : 'registration-key',
            matchedRegNumber: top.product[0],
            matchedRegKey: top.key,
            exactReg: top.exact,
            regChoices,
            regNotFound: regRes.notFound || [],
            brandUnspecified: false,
            candidateBrands: []
        };
    }

    // Also allow GS1 NHRN (AI 710-715) if present, but NEVER EAN-13 / GTIN / bc.raw
    for (const bc of barcodes) {
        if (!bc || !bc.nhrn || String(bc.nhrn).trim().length < 4) continue;
        const normCode = String(bc.nhrn).toLowerCase().replace(/\s+/g, '');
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
                    method: 'registration',
                    matchReason: 'gs1-nhrn',
                    matchedRegNumber: hit.product[0],
                    matchedRegKey: hit.product[0],
                    exactReg: true,
                    regChoices: [],
                    regNotFound: regRes.notFound || [],
                    brandUnspecified: false,
                    candidateBrands: []
                };
            }
        }
    }

    // 2) Evidence-gated guide match (brand + strength OR substance + strength); without evidence -> no guide suggestions
    if (ocrData.suspectedNonLatin || !strengthCompact) {
        return null;
    }

    const queryPool = [];
    for (const line of ocrData.nameCandidates || []) {
        if (isLikelyOcrGibberishLine(line)) continue;
        queryPool.push(line);
        const words = line.split(/\s+/).filter((w) => w.length >= 4 && !isLikelyOcrGibberishLine(w) && !GENERIC_OCR_WORDS.has(normalizeText(w)));
        if (words.length > 1) queryPool.push(...words);
    }
    if (!queryPool.length) return null;

    const ocrTokens = extractMeaningfulOcrTokens(ocrData);
    const combinedNameCandidates = (ocrData.nameCandidates || []).join(' ');
    const compareStrings = [...(ocrData.nameCandidates || []), ...(combinedNameCandidates ? [combinedNameCandidates] : [])];
    const primaryCandidate = (ocrData.nameCandidates && ocrData.nameCandidates[0]) || '';
    let best = null;

    const considerCandidate = (drug, product, label, method) => {
        if (!drug || !label) return;

        if (method === 'brand') {
            const distinctive = getDistinctiveBrandTokens(guide, drug, product);
            const matchedTokens = matchDistinctiveTokens(distinctive, ocrTokens);
            if (!matchedTokens.length) return; // Gate: never pick a brand without a distinctive token in OCR text

            let topSim = 0;
            for (const q of compareStrings) {
                topSim = Math.max(topSim, diceSimilarity(q, label));
            }
            for (const ot of ocrTokens) {
                topSim = Math.max(topSim, diceSimilarity(ot, label));
            }
            const effectiveSim = Math.min(1, topSim + 0.3);
            if (effectiveSim < 0.82) return;

            const productDesc = describeProduct(guide, product);
            let bonus = 0.3;
            if (primaryCandidate && diceSimilarity(primaryCandidate, label) >= 0.78) bonus += 0.06;
            if (strengthCompact && normStrengthCompact(productDesc.dosage) === strengthCompact) bonus += 0.14;
            else if (strengthCompact && normStrengthCompact(productDesc.dosage).includes(strengthCompact)) bonus += 0.08;
            if (ocrData.formCandidate && guessMedTypeFromText(productDesc.form, '') === ocrData.formCandidate) bonus += 0.06;

            const rankScore = topSim + bonus;
            const clampedScore = Math.min(1, rankScore);
            if (!best || rankScore > best._rankScore) {
                best = {
                    drug,
                    matchedProduct: product,
                    description: describeDrug(guide, drug, lang),
                    productDescription: productDesc,
                    score: clampedScore,
                    _rankScore: rankScore,
                    confidence: clampedScore >= 0.82 ? 'high' : 'medium',
                    method: 'brand',
                    matchReason: `distinctive-brand:${matchedTokens.join(',')}`,
                    brandUnspecified: false,
                    candidateBrands: [],
                    regChoices: [],
                    regNotFound: regRes.notFound || []
                };
            }
            return;
        }

        // Substance (INN) match
        let topSim = 0;
        for (const q of ocrData.nameCandidates || []) {
            topSim = Math.max(topSim, diceSimilarity(q, label));
            const firstWord = q.split(/\s+/)[0] || '';
            if (firstWord.length >= 4 && !GENERIC_OCR_WORDS.has(normalizeText(firstWord))) {
                topSim = Math.max(topSim, diceSimilarity(firstWord, label));
            }
        }
        if (topSim < 0.75) return;

        let bonus = 0;
        if (strengthCompact && Array.isArray(drug.forms)) {
            const hasStrength = drug.forms.some((f) => Array.isArray(f.strengths) && f.strengths.some((st) => normStrengthCompact(st) === strengthCompact));
            if (hasStrength) bonus += 0.08;
        }

        const rankScore = topSim + bonus;
        const clampedScore = Math.min(1, rankScore);
        if (!best || rankScore > best._rankScore) {
            best = {
                drug,
                matchedProduct: null,
                description: describeDrug(guide, drug, lang),
                productDescription: null,
                score: clampedScore,
                _rankScore: rankScore,
                confidence: 'medium',
                method: 'substance',
                matchReason: 'inn-only',
                brandUnspecified: true,
                candidateBrands: [],
                regChoices: [],
                regNotFound: regRes.notFound || []
            };
        }
    };

    const testedQueries = new Set();
    const seenDrugIds = new Set();
    for (const rawQ of queryPool) {
        const q = normalizeText(rawQ);
        if (q.length < 3 || testedQueries.has(q)) continue;
        testedQueries.add(q);

        for (const hit of searchProducts(guide, rawQ, 20)) {
            considerCandidate(hit.drug, hit.product, hit.product[1] || hit.drug.inn, 'brand');
        }
        for (const drug of searchDrugs(guide, rawQ, 12)) {
            if (!seenDrugIds.has(drug.id)) {
                seenDrugIds.add(drug.id);
                // Also evaluate ALL products of the matched substance so >15 presentations don't hide e.g. SULPIRIDE MERINAL
                for (const p of drug.products || []) {
                    considerCandidate(drug, p, p[1] || drug.inn, 'brand');
                }
            }
            const labels = [drug.inn, drug.name?.fr, drug.name?.en, drug.name?.ar].filter(Boolean);
            for (const lbl of labels) {
                considerCandidate(drug, null, lbl, 'substance');
            }
        }
    }

    if (!best) return null;

    if (best.method === 'substance') {
        const promoted = findMatchingProductInDrug(best.drug, ocrData, guide, ocrTokens);
        if (promoted) {
            best.matchedProduct = promoted.product;
            best.productDescription = promoted.productDescription;
            best.method = 'brand';
            best.brandUnspecified = false;
            best.matchReason = `distinctive-brand:${promoted.matchedTokens.join(',')}`;
            best.confidence = 'high';
        } else {
            best.brandUnspecified = true;
            best.confidence = 'medium';
            const brandsList = buildCandidateBrandsList(guide, best.drug, strengthCompact);
            best.candidateBrands = brandsList.primary;
            best.extraCandidateBrands = brandsList.extra;
        }
    }

    delete best._rankScore;
    return best;
}

export function buildScanReviewDraft({ barcodes = [], ocrText = '', guide = null, lang = 'ar', refYear = new Date().getFullYear(), today = undefined, captureDate = undefined, regInput = '' } = {}) {
    const parsedBarcodes = (Array.isArray(barcodes) ? barcodes : []).map((b) =>
        (b && typeof b === 'object' && 'isGS1' in b ? b : parseGS1Barcode(b, refYear))
    ).filter((b) => b.raw);

    const ocr = extractFromOcrText(ocrText, { today, captureDate });
    const guideMatch = matchScanWithGuide({ barcodes: parsedBarcodes, ocr, guide, lang, regInput });
    const gs1 = parsedBarcodes.find((b) => b.isGS1) || parsedBarcodes[0] || null;

    const regLookup = guide && (regInput || ocrText)
        ? findByRegistration(guide, regInput || ocrText)
        : { candidates: [], hits: [], notFound: [] };
    const regNotFound = guideMatch?.regNotFound?.length ? guideMatch.regNotFound : regLookup.notFound;

    // Name field (brand if distinctively matched or registered; French INN with medium confidence if brand unspecified; OCR candidate if non-gibberish)
    let nameField = { value: '', source: 'manual', confidence: 'low' };
    if (guideMatch) {
        let matchedName = '';
        let conf = guideMatch.confidence;
        if (guideMatch.brandUnspecified) {
            matchedName = guideMatch.drug.name?.fr || guideMatch.drug.inn || guideMatch.description?.title;
            conf = 'medium';
        } else {
            matchedName = guideMatch.productDescription?.brandName || guideMatch.description?.title || guideMatch.drug.inn;
        }
        nameField = {
            value: String(matchedName || ''),
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
            confidence: conf
        };
    } else if (ocr.nameCandidate && !ocr.suspectedNonLatin) {
        nameField = {
            value: ocr.nameCandidate,
            source: 'ocr',
            confidence: 'low'
        };
    }

    // Strength field: prefer unitized OCR strength over unitless decimal guide strings like "0,0005"
    let strengthField = { value: '', source: 'manual', confidence: 'low' };
    const guideDosage = guideMatch?.productDescription?.dosage ? String(guideMatch.productDescription.dosage).trim() : '';
    const guideDosageHasUnit = hasClinicalUnit(guideDosage);
    const ocrStrengthHasUnit = hasClinicalUnit(ocr.strengthCandidate);

    if (guideDosage && (guideDosageHasUnit || !ocrStrengthHasUnit)) {
        strengthField = {
            value: guideDosage,
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
            confidence: guideDosageHasUnit ? guideMatch.confidence : 'low'
        };
    } else if (ocr.strengthCandidate) {
        strengthField = {
            value: ocr.strengthCandidate,
            source: 'ocr',
            confidence: ocr.strengthConfidence || 'medium'
        };
    } else if (guideMatch?.drug?.forms?.[0]?.strengths?.length === 1) {
        const fallbackStrength = String(guideMatch.drug.forms[0].strengths[0]);
        strengthField = {
            value: fallbackStrength,
            source: 'guide',
            confidence: hasClinicalUnit(fallbackStrength) ? 'medium' : 'low'
        };
    }

    // Form (type) field
    let typeField = { value: 'pill', source: 'manual', confidence: 'low' };
    if (guideMatch?.productDescription?.form) {
        typeField = {
            value: guessMedTypeFromText(guideMatch.productDescription.form, guideMatch.drug.forms?.[0]?.type || 'pill'),
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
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

    // Expiry Date field (GS1 AI 17 > OCR with medium/high confidence; NEVER auto-fill low-confidence guesses)
    let expiryField = { value: '', source: 'manual', confidence: 'low' };
    let expiryRawMatch = null;
    const gs1WithExp = parsedBarcodes.find((b) => b.expiryDate);
    if (gs1WithExp) {
        expiryField = {
            value: gs1WithExp.expiryDate,
            source: 'gs1',
            confidence: 'high'
        };
        expiryRawMatch = `GS1 (17) ${gs1WithExp.expiryRaw || gs1WithExp.expiryDate}`;
    } else if (ocr.expiryCandidate?.value && ocr.expiryCandidate.confidence !== 'low') {
        expiryField = {
            value: ocr.expiryCandidate.value,
            source: 'ocr',
            confidence: ocr.expiryCandidate.confidence
        };
        expiryRawMatch = ocr.expiryCandidate.rawLine || ocr.expiryCandidate.rawMatch || ocr.expiryCandidate.value;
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
            barcodeFormat: gs1 ? gs1.format : null,
            expiryRawMatch,
            regInput: regInput ? String(regInput).trim() : null
        },
        ocrWarning: (ocr.suspectedNonLatin && !guideMatch) ? 'non-latin' : null,
        regNotFound,
        regChoices: guideMatch?.regChoices || [],
        brandUnspecified: Boolean(guideMatch?.brandUnspecified),
        candidateBrands: guideMatch?.candidateBrands || [],
        extraCandidateBrands: guideMatch?.extraCandidateBrands || [],
        showAllCandidateBrands: false,
        diag: {
            method: guideMatch?.method || 'none',
            score: guideMatch?.score ?? 0,
            reason: guideMatch?.matchReason || (ocr.suspectedNonLatin ? 'non-latin-rejected' : 'no-match'),
            matchedRegNumber: guideMatch?.matchedRegNumber || null
        },
        guideMatch,
        parsedBarcodes,
        rawText: String(ocrText || '')
    };
}

export const MAX_CROP_DIMENSION = 2048;
export const MAX_SESSION_PHOTOS = 3;
export const DEFAULT_CROP_RECT = Object.freeze({ x: 0.1, y: 0.1, w: 0.8, h: 0.8 });

export function clampCropRect(rect, minSize = 0.12) {
    const min = Math.max(0.02, Math.min(0.5, Number(minSize) || 0.12));
    const rawW = Number(rect?.w);
    const rawH = Number(rect?.h);
    const w = Number.isFinite(rawW) ? Math.max(min, Math.min(1, rawW)) : DEFAULT_CROP_RECT.w;
    const h = Number.isFinite(rawH) ? Math.max(min, Math.min(1, rawH)) : DEFAULT_CROP_RECT.h;
    const rawX = Number(rect?.x);
    const rawY = Number(rect?.y);
    const x = Number.isFinite(rawX) ? Math.max(0, Math.min(1 - w, rawX)) : Math.max(0, (1 - w) / 2);
    const y = Number.isFinite(rawY) ? Math.max(0, Math.min(1 - h, rawY)) : Math.max(0, (1 - h) / 2);
    return { x, y, w, h };
}

export function moveCropRect(rect, dxNorm = 0, dyNorm = 0, minSize = 0.12) {
    const base = clampCropRect(rect, minSize);
    const dx = Number.isFinite(Number(dxNorm)) ? Number(dxNorm) : 0;
    const dy = Number.isFinite(Number(dyNorm)) ? Number(dyNorm) : 0;
    return {
        x: Math.max(0, Math.min(1 - base.w, base.x + dx)),
        y: Math.max(0, Math.min(1 - base.h, base.y + dy)),
        w: base.w,
        h: base.h
    };
}

export function resizeCropRectByCorner(startRect, corner, dxNorm = 0, dyNorm = 0, minSize = 0.12) {
    const min = Math.max(0.05, Math.min(0.5, Number(minSize) || 0.12));
    const base = clampCropRect(startRect, min);
    const dx = Number.isFinite(Number(dxNorm)) ? Number(dxNorm) : 0;
    const dy = Number.isFinite(Number(dyNorm)) ? Number(dyNorm) : 0;

    let left = base.x;
    let top = base.y;
    let right = base.x + base.w;
    let bottom = base.y + base.h;

    if (corner === 'nw') {
        left = Math.max(0, Math.min(right - min, base.x + dx));
        top = Math.max(0, Math.min(bottom - min, base.y + dy));
    } else if (corner === 'ne') {
        right = Math.min(1, Math.max(left + min, base.x + base.w + dx));
        top = Math.max(0, Math.min(bottom - min, base.y + dy));
    } else if (corner === 'sw') {
        left = Math.max(0, Math.min(right - min, base.x + dx));
        bottom = Math.min(1, Math.max(top + min, base.y + base.h + dy));
    } else if (corner === 'se') {
        right = Math.min(1, Math.max(left + min, base.x + base.w + dx));
        bottom = Math.min(1, Math.max(top + min, base.y + base.h + dy));
    }

    return {
        x: left,
        y: top,
        w: right - left,
        h: bottom - top
    };
}

export function scaleToMaxSide(width, height, maxSide = MAX_CROP_DIMENSION) {
    const w = Math.max(1, Math.round(Number(width) || 1));
    const h = Math.max(1, Math.round(Number(height) || 1));
    const cap = Math.max(64, Math.round(Number(maxSide) || MAX_CROP_DIMENSION));
    const longest = Math.max(w, h);
    if (longest <= cap) {
        return { width: w, height: h, outWidth: w, outHeight: h, scale: 1, scaled: false };
    }
    const scale = cap / longest;
    return {
        width: w,
        height: h,
        outWidth: Math.max(1, Math.round(w * scale)),
        outHeight: Math.max(1, Math.round(h * scale)),
        scale,
        scaled: true
    };
}

export function computeCropRegion({
    naturalWidth,
    naturalHeight,
    displayWidth = 0,
    displayHeight = 0,
    displayRect = null,
    normRect = null,
    maxSide = MAX_CROP_DIMENSION,
    minSize = 0.05
} = {}) {
    const natW = Math.max(1, Math.round(Number(naturalWidth) || 0));
    const natH = Math.max(1, Math.round(Number(naturalHeight) || 0));
    if (!Number.isFinite(natW) || !Number.isFinite(natH) || natW <= 0 || natH <= 0) {
        return null;
    }

    let resolvedNorm = normRect || DEFAULT_CROP_RECT;
    if (displayRect && Number(displayWidth) > 0 && Number(displayHeight) > 0) {
        const dw = Number(displayWidth);
        const dh = Number(displayHeight);
        resolvedNorm = {
            x: Number(displayRect.left ?? displayRect.x ?? 0) / dw,
            y: Number(displayRect.top ?? displayRect.y ?? 0) / dh,
            w: Number(displayRect.width ?? displayRect.w ?? 0) / dw,
            h: Number(displayRect.height ?? displayRect.h ?? 0) / dh
        };
    }

    const clamped = clampCropRect(resolvedNorm, minSize);
    const sx = Math.max(0, Math.min(natW - 1, Math.round(clamped.x * natW)));
    const sy = Math.max(0, Math.min(natH - 1, Math.round(clamped.y * natH)));
    const sw = Math.max(1, Math.min(natW - sx, Math.round(clamped.w * natW)));
    const sh = Math.max(1, Math.min(natH - sy, Math.round(clamped.h * natH)));

    const scaled = scaleToMaxSide(sw, sh, maxSide);
    return {
        normRect: clamped,
        naturalWidth: natW,
        naturalHeight: natH,
        sx,
        sy,
        sw,
        sh,
        outWidth: scaled.outWidth,
        outHeight: scaled.outHeight,
        scale: scaled.scale,
        scaled: scaled.scaled
    };
}

function extractBoundingBox(node) {
    if (!node || typeof node !== 'object') return null;
    const bb = node.boundingBox;
    if (bb && typeof bb === 'object') {
        if (Number.isFinite(bb.left) && Number.isFinite(bb.top) && Number.isFinite(bb.right) && Number.isFinite(bb.bottom)) {
            return { left: bb.left, top: bb.top, right: bb.right, bottom: bb.bottom };
        }
        if (Number.isFinite(bb.x) && Number.isFinite(bb.y) && Number.isFinite(bb.width) && Number.isFinite(bb.height)) {
            return { left: bb.x, top: bb.y, right: bb.x + bb.width, bottom: bb.y + bb.height };
        }
    }
    if (Array.isArray(node.cornerPoints) && node.cornerPoints.length >= 2) {
        const xs = node.cornerPoints.map((p) => Number(p?.x)).filter(Number.isFinite);
        const ys = node.cornerPoints.map((p) => Number(p?.y)).filter(Number.isFinite);
        if (xs.length && ys.length) {
            return {
                left: Math.min(...xs),
                top: Math.min(...ys),
                right: Math.max(...xs),
                bottom: Math.max(...ys)
            };
        }
    }
    return null;
}

function boxOverlapsCrop(box, rx1, ry1, rx2, ry2) {
    if (!box) return true;
    const bw = Math.max(0, box.right - box.left);
    const bh = Math.max(0, box.bottom - box.top);
    const cx = (box.left + box.right) / 2;
    const cy = (box.top + box.bottom) / 2;
    if (cx >= rx1 && cx <= rx2 && cy >= ry1 && cy <= ry2) return true;
    const ix = Math.max(0, Math.min(box.right, rx2) - Math.max(box.left, rx1));
    const iy = Math.max(0, Math.min(box.bottom, ry2) - Math.max(box.top, ry1));
    const interArea = ix * iy;
    const area = bw * bh;
    return area > 0 && (interArea / area) >= 0.5;
}

export function filterOcrTextByCropRect(ocrRes, normRect, imageSize) {
    const rawText = String(ocrRes?.text || '');
    const blocks = Array.isArray(ocrRes?.blocks) ? ocrRes.blocks : [];
    const imgW = Number(imageSize?.width || 0);
    const imgH = Number(imageSize?.height || 0);
    if (!blocks.length || imgW <= 0 || imgH <= 0 || !normRect) {
        return rawText;
    }

    const clamped = clampCropRect(normRect, 0.02);
    const rx1 = clamped.x * imgW;
    const ry1 = clamped.y * imgH;
    const rx2 = (clamped.x + clamped.w) * imgW;
    const ry2 = (clamped.y + clamped.h) * imgH;

    const keptLines = [];
    let sawBox = false;

    for (const block of blocks) {
        const lines = Array.isArray(block?.lines) ? block.lines : [];
        const linesWithBoxes = lines.filter((l) => extractBoundingBox(l));
        if (linesWithBoxes.length > 0) {
            sawBox = true;
            for (const line of lines) {
                const lb = extractBoundingBox(line) || extractBoundingBox(block);
                if (boxOverlapsCrop(lb, rx1, ry1, rx2, ry2)) {
                    const txt = String(line?.text || '').trim();
                    if (txt) keptLines.push(txt);
                }
            }
        } else {
            const bb = extractBoundingBox(block);
            if (bb) sawBox = true;
            if (boxOverlapsCrop(bb, rx1, ry1, rx2, ry2)) {
                const txt = String(block?.text || '').trim();
                if (txt) keptLines.push(txt);
            }
        }
    }

    return sawBox ? keptLines.join('\n') : rawText;
}

function scoreStrengthCandidate(strVal) {
    const s = String(strVal || '').trim();
    if (!s) return -1;
    if (/\//.test(s) && hasClinicalUnit(s)) return 100;
    if (/%/.test(s)) return 95;
    if (/\b(?:mg|mcg|ug|µg|ui|iu|mmol|meq)\b/i.test(s)) return 90;
    if (/\bgr?\b/i.test(s)) return s.includes('.') ? 78 : 75;
    if (/\bml\b/i.test(s)) return 50;
    return 10;
}

function scoreExpiryCandidate(exp) {
    if (!exp || !exp.value || exp.confidence === 'low') return -1;
    let s = exp.confidence === 'high' ? 20 : 10;
    const EXP_ANCHOR_RE = /\b(?:EXP(?:IRY|IRE|IRES|IRATION)?|P[EÉ]R(?:EMP(?:TION)?)?|VAL(?:ID(?:E|ITE)?)?)\b/i;
    if (EXP_ANCHOR_RE.test(String(exp.rawLine || exp.rawMatch || ''))) s += 5;
    return s;
}

export function mergeMultiPhotoScanDraft({
    photos = [],
    guide = null,
    lang = 'ar',
    refYear = new Date().getFullYear(),
    today = undefined,
    captureDate = undefined,
    regInput = ''
} = {}) {
    const rawList = (Array.isArray(photos) ? photos : []).slice(0, MAX_SESSION_PHOTOS);
    const normalized = [];

    for (let i = 0; i < rawList.length; i++) {
        const p = rawList[i];
        if (!p || typeof p !== 'object') continue;
        const slotIndex = Number.isInteger(p.slotIndex) && p.slotIndex >= 0 && p.slotIndex < MAX_SESSION_PHOTOS
            ? p.slotIndex
            : i;
        const photoIndex = slotIndex + 1;
        const ocrText = String(p.ocrText || '');
        const barcodes = (Array.isArray(p.barcodes) ? p.barcodes : []).map((b) => {
            const parsed = (b && typeof b === 'object' && 'isGS1' in b) ? { ...b } : parseGS1Barcode(b, refYear);
            return parsed.raw ? { ...parsed, photoIndex } : null;
        }).filter(Boolean);
        const ocr = extractFromOcrText(ocrText, { today, captureDate: p.captureDate || captureDate });
        const regRes = guide && ocrText.trim()
            ? findByRegistration(guide, ocrText)
            : { candidates: [], hits: [], notFound: [] };

        normalized.push({
            slotIndex,
            photoIndex,
            slotRole: p.slotRole || (slotIndex === 0 ? 'name' : slotIndex === 1 ? 'reg' : 'other'),
            cropped: Boolean(p.cropped),
            ocrText,
            barcodes,
            ocr,
            regRes
        });
    }

    const allBarcodes = normalized.flatMap((p) => p.barcodes);
    const gs1 = allBarcodes.find((b) => b.isGS1) || allBarcodes[0] || null;

    // Best OCR candidates across ALL photos (tracking source photoIndex)
    let bestStrength = null;
    for (const p of normalized) {
        if (!p.ocr.strengthCandidate) continue;
        const sc = scoreStrengthCandidate(p.ocr.strengthCandidate);
        if (!bestStrength || sc > bestStrength.score) {
            bestStrength = {
                value: p.ocr.strengthCandidate,
                confidence: p.ocr.strengthConfidence || 'medium',
                photoIndex: p.photoIndex,
                score: sc
            };
        }
    }

    let bestForm = null;
    for (const p of normalized) {
        if (p.ocr.formCandidate) {
            bestForm = { value: p.ocr.formCandidate, photoIndex: p.photoIndex };
            break;
        }
    }

    let bestOcrName = null;
    const mergedNameCandidates = [];
    const candidatePhotoIndex = new Map();
    const seenCandKeys = new Set();
    for (const p of normalized) {
        if (p.ocr.suspectedNonLatin) continue;
        p.ocr.nameCandidates.forEach((cand, idx) => {
            const k = normalizeText(cand);
            if (k && !candidatePhotoIndex.has(k)) candidatePhotoIndex.set(k, p.photoIndex);
            if (!bestOcrName) {
                bestOcrName = { value: cand, photoIndex: p.photoIndex };
            } else if (idx === 0 && p.slotIndex === 0 && bestOcrName.photoIndex > 1) {
                bestOcrName = { value: cand, photoIndex: p.photoIndex };
            }
            if (k && !seenCandKeys.has(k)) {
                seenCandKeys.add(k);
                mergedNameCandidates.push(cand);
            }
        });
    }

    const strengthCompact = normStrengthCompact(bestStrength?.value || '');
    const formCandidate = bestForm?.value || '';

    // 1) Registration resolution across ALL photos (or manual regInput)
    let guideMatch = null;
    let regConflict = false;
    const matchedKeysSet = new Set();
    const regNotFoundCandidates = [];

    const collectHits = () => {
        const collected = [];
        if (guide && String(regInput || '').trim()) {
            const manualReg = findByRegistration(guide, String(regInput).trim());
            for (const h of manualReg.hits) {
                collected.push({ ...h, photoIndex: null });
            }
            for (const nf of manualReg.notFound || []) regNotFoundCandidates.push(nf);
            return collected;
        }

        for (const p of normalized) {
            for (const h of p.regRes.hits || []) {
                collected.push({ ...h, photoIndex: p.photoIndex });
            }
            for (const nf of p.regRes.notFound || []) regNotFoundCandidates.push(nf);
        }

        if (guide && collected.length === 0) {
            for (const bc of allBarcodes) {
                if (!bc || !bc.nhrn || String(bc.nhrn).trim().length < 4) continue;
                const normCode = String(bc.nhrn).toLowerCase().replace(/\s+/g, '');
                for (const hit of searchProducts(guide, normCode, 10)) {
                    const reg = String(hit.product[0] || '').toLowerCase().replace(/\s+/g, '');
                    if (reg && (reg === normCode || normCode.includes(reg) || reg.includes(normCode))) {
                        collected.push({
                            drug: hit.drug,
                            product: hit.product,
                            key: hit.product[0],
                            exact: true,
                            nhrn: true,
                            photoIndex: bc.photoIndex || null
                        });
                    }
                }
            }
        }
        return collected;
    };

    const rawRegHits = guide ? collectHits() : [];
    if (rawRegHits.length > 0) {
        const distinctRegNumbers = new Set();
        const dedupMap = new Map();

        for (const h of rawRegHits) {
            const prodReg = String(h.product?.[0] || '').trim();
            if (prodReg) distinctRegNumbers.add(prodReg);
            if (h.key) matchedKeysSet.add(String(h.key));

            const dedupKey = `${h.drug.id}|${prodReg || (h.drug.products || []).indexOf(h.product)}`;
            const existing = dedupMap.get(dedupKey);
            if (!existing || (h.exact && !existing.exact)) {
                dedupMap.set(dedupKey, h);
            }
        }

        const uniqueHits = [...dedupMap.values()].map((h) => {
            const pDesc = describeProduct(guide, h.product);
            let tie = h.exact ? 10 : 0;
            if (strengthCompact && normStrengthCompact(pDesc.dosage) === strengthCompact) tie += 4;
            if (formCandidate && guessMedTypeFromText(pDesc.form, '') === formCandidate) tie += 2;
            return { ...h, productDescription: pDesc, description: describeDrug(guide, h.drug, lang), _tie: tie };
        });

        uniqueHits.sort((a, b) => b._tie - a._tie);
        const top = uniqueHits[0];
        regConflict = distinctRegNumbers.size > 1;

        const regChoices = uniqueHits.length > 1
            ? uniqueHits.map((h) => ({
                drugId: h.drug.id,
                productIndex: (h.drug.products || []).indexOf(h.product),
                exact: h.exact,
                key: h.key,
                drug: h.drug,
                product: h.product,
                productDescription: h.productDescription,
                description: h.description,
                photoIndex: h.photoIndex || null
            }))
            : [];

        guideMatch = {
            drug: top.drug,
            matchedProduct: top.product,
            description: top.description,
            productDescription: top.productDescription,
            score: top.nhrn ? 0.98 : 1,
            confidence: regConflict ? 'medium' : 'high',
            method: 'registration',
            matchReason: top.nhrn
                ? 'gs1-nhrn'
                : regConflict
                    ? 'registration-conflict'
                    : (top.exact ? 'registration-exact' : 'registration-key'),
            matchedRegNumber: top.product[0],
            matchedRegKey: top.key,
            exactReg: Boolean(top.exact),
            regChoices,
            regNotFound: [...new Set(regNotFoundCandidates.filter((k) => !matchedKeysSet.has(k)))],
            brandUnspecified: false,
            candidateBrands: [],
            photoIndex: top.photoIndex || null,
            regConflict
        };
    }

    // 2) Cross-photo evidence-gated guide match (e.g. Photo 1 brand + Photo 2 strength or Photo 2 Latin name)
    if (!guideMatch && guide) {
        const usableTexts = normalized.filter((p) => !p.ocr.suspectedNonLatin && p.ocrText.trim()).map((p) => p.ocrText);
        const combinedOcr = {
            rawText: usableTexts.join('\n'),
            nameCandidate: mergedNameCandidates[0] || '',
            nameCandidates: mergedNameCandidates,
            strengthCandidate: bestStrength?.value || '',
            strengthConfidence: bestStrength?.confidence || 'low',
            formCandidate,
            suspectedNonLatin: mergedNameCandidates.length === 0 && normalized.some((p) => p.ocr.suspectedNonLatin)
        };
        const crossMatch = matchScanWithGuide({
            barcodes: allBarcodes,
            ocr: combinedOcr,
            guide,
            lang,
            regInput
        });
        if (crossMatch) {
            let matchPhotoIndex = null;
            if (crossMatch.matchedProduct) {
                const brandNorm = normalizeText(crossMatch.productDescription?.brandName || crossMatch.matchedProduct[1] || '');
                for (const p of normalized) {
                    if (p.ocr.suspectedNonLatin) continue;
                    const pNorm = normalizeText(p.ocrText);
                    if (brandNorm && pNorm.includes(brandNorm)) {
                        matchPhotoIndex = p.photoIndex;
                        break;
                    }
                    for (const nc of p.ocr.nameCandidates) {
                        if (diceSimilarity(nc, brandNorm) >= 0.78) {
                            matchPhotoIndex = p.photoIndex;
                            break;
                        }
                    }
                    if (matchPhotoIndex) break;
                }
            }
            if (!matchPhotoIndex && mergedNameCandidates[0]) {
                matchPhotoIndex = candidatePhotoIndex.get(normalizeText(mergedNameCandidates[0])) || null;
            }
            guideMatch = {
                ...crossMatch,
                photoIndex: matchPhotoIndex,
                regConflict: false
            };
        }
    }

    const regNotFound = guideMatch?.regNotFound?.length
        ? guideMatch.regNotFound
        : [...new Set(regNotFoundCandidates.filter((k) => !matchedKeysSet.has(k)))];

    // Name field
    let nameField = { value: '', source: 'manual', confidence: 'low', photoIndex: null };
    if (guideMatch) {
        let matchedName = '';
        let conf = guideMatch.confidence;
        if (guideMatch.brandUnspecified) {
            matchedName = guideMatch.drug.name?.fr || guideMatch.drug.inn || guideMatch.description?.title;
            conf = 'medium';
        } else {
            matchedName = guideMatch.productDescription?.brandName || guideMatch.description?.title || guideMatch.drug.inn;
        }
        nameField = {
            value: String(matchedName || ''),
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
            confidence: conf,
            photoIndex: guideMatch.photoIndex || bestOcrName?.photoIndex || null
        };
    } else if (bestOcrName) {
        nameField = {
            value: bestOcrName.value,
            source: 'ocr',
            confidence: 'low',
            photoIndex: bestOcrName.photoIndex
        };
    }

    // Strength field
    let strengthField = { value: '', source: 'manual', confidence: 'low', photoIndex: null };
    const guideDosage = guideMatch?.productDescription?.dosage ? String(guideMatch.productDescription.dosage).trim() : '';
    const guideDosageHasUnit = hasClinicalUnit(guideDosage);
    const ocrStrengthHasUnit = hasClinicalUnit(bestStrength?.value);

    if (guideDosage && (guideDosageHasUnit || !ocrStrengthHasUnit)) {
        const matchingStrengthPhoto = (bestStrength && normStrengthCompact(bestStrength.value) === normStrengthCompact(guideDosage))
            ? bestStrength.photoIndex
            : (guideMatch.photoIndex || bestStrength?.photoIndex || null);
        strengthField = {
            value: guideDosage,
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
            confidence: guideDosageHasUnit ? guideMatch.confidence : 'low',
            photoIndex: matchingStrengthPhoto
        };
    } else if (bestStrength?.value) {
        strengthField = {
            value: bestStrength.value,
            source: 'ocr',
            confidence: bestStrength.confidence || 'medium',
            photoIndex: bestStrength.photoIndex
        };
    } else if (guideMatch?.drug?.forms?.[0]?.strengths?.length === 1) {
        const fallbackStrength = String(guideMatch.drug.forms[0].strengths[0]);
        strengthField = {
            value: fallbackStrength,
            source: 'guide',
            confidence: hasClinicalUnit(fallbackStrength) ? 'medium' : 'low',
            photoIndex: guideMatch.photoIndex || null
        };
    }

    // Form (type) field
    let typeField = { value: 'pill', source: 'manual', confidence: 'low', photoIndex: null };
    if (guideMatch?.productDescription?.form) {
        const guessedGuideForm = guessMedTypeFromText(guideMatch.productDescription.form, guideMatch.drug.forms?.[0]?.type || 'pill');
        typeField = {
            value: guessedGuideForm,
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
            confidence: guideMatch.confidence,
            photoIndex: (bestForm && bestForm.value === guessedGuideForm) ? bestForm.photoIndex : (guideMatch.photoIndex || null)
        };
    } else if (bestForm?.value) {
        typeField = {
            value: bestForm.value,
            source: 'ocr',
            confidence: 'medium',
            photoIndex: bestForm.photoIndex
        };
    } else if (guideMatch?.drug?.forms?.[0]?.type && MED_TYPES[guideMatch.drug.forms[0].type]) {
        typeField = {
            value: guideMatch.drug.forms[0].type,
            source: 'guide',
            confidence: 'medium',
            photoIndex: guideMatch.photoIndex || null
        };
    }

    // Expiry Date field across ANY photo (GS1 AI 17 > strongest anchored OCR EXP/PER)
    let expiryField = { value: '', source: 'manual', confidence: 'low', photoIndex: null };
    let expiryRawMatch = null;
    const gs1WithExp = allBarcodes.find((b) => b.expiryDate);
    if (gs1WithExp) {
        expiryField = {
            value: gs1WithExp.expiryDate,
            source: 'gs1',
            confidence: 'high',
            photoIndex: gs1WithExp.photoIndex || null
        };
        expiryRawMatch = `GS1 (17) ${gs1WithExp.expiryRaw || gs1WithExp.expiryDate}`;
    } else {
        let bestExp = null;
        for (const p of normalized) {
            const sc = scoreExpiryCandidate(p.ocr.expiryCandidate);
            if (sc >= 0 && (!bestExp || sc > bestExp.score)) {
                bestExp = { exp: p.ocr.expiryCandidate, photoIndex: p.photoIndex, score: sc };
            }
        }
        if (bestExp) {
            expiryField = {
                value: bestExp.exp.value,
                source: 'ocr',
                confidence: bestExp.exp.confidence,
                photoIndex: bestExp.photoIndex
            };
            expiryRawMatch = bestExp.exp.rawLine || bestExp.exp.rawMatch || bestExp.exp.value;
        }
    }

    // Optional pack stock across ANY photo
    let stockField = { value: '', source: 'manual', confidence: 'low', photoIndex: null };
    const photoWithStock = normalized.find((p) => p.ocr.stockCandidate);
    if (photoWithStock) {
        stockField = {
            value: photoWithStock.ocr.stockCandidate,
            source: 'ocr',
            confidence: photoWithStock.ocr.stockConfidence || 'low',
            photoIndex: photoWithStock.photoIndex
        };
    } else if (guideMatch?.productDescription?.packaging) {
        const packExtracted = extractPackStockFromText(guideMatch.productDescription.packaging);
        if (packExtracted.value) {
            stockField = {
                value: packExtracted.value,
                source: 'guide',
                confidence: 'low',
                photoIndex: guideMatch.photoIndex || null
            };
        }
    }

    const gs1WithLot = allBarcodes.find((b) => b.lot);
    const gs1WithGtin = allBarcodes.find((b) => b.gtin || b.ean13);
    const anyNonLatinWithoutResolved = !guideMatch && !nameField.value && normalized.some((p) => p.ocr.suspectedNonLatin);

    const rawText = normalized.length <= 1
        ? String(normalized[0]?.ocrText || '')
        : normalized
            .filter((p) => p.ocrText.trim())
            .map((p) => `[#${p.photoIndex}]\n${p.ocrText.trim()}`)
            .join('\n\n');

    return {
        fields: {
            name: nameField,
            strength: strengthField,
            type: typeField,
            expiryDate: expiryField,
            stock: stockField
        },
        meta: {
            lot: gs1WithLot ? { value: gs1WithLot.lot, source: 'gs1', confidence: 'high', photoIndex: gs1WithLot.photoIndex || null } : null,
            gtin: gs1WithGtin ? { value: gs1WithGtin.gtin || gs1WithGtin.ean13, source: 'gs1', confidence: 'high', photoIndex: gs1WithGtin.photoIndex || null } : null,
            barcodeFormat: gs1 ? gs1.format : null,
            expiryRawMatch,
            regInput: regInput ? String(regInput).trim() : null
        },
        ocrWarning: anyNonLatinWithoutResolved ? 'non-latin' : null,
        regConflict,
        regNotFound,
        regChoices: guideMatch?.regChoices || [],
        brandUnspecified: Boolean(guideMatch?.brandUnspecified),
        candidateBrands: guideMatch?.candidateBrands || [],
        extraCandidateBrands: guideMatch?.extraCandidateBrands || [],
        showAllCandidateBrands: false,
        photosMeta: normalized.map((p) => ({
            slotIndex: p.slotIndex,
            photoIndex: p.photoIndex,
            slotRole: p.slotRole,
            cropped: p.cropped,
            hasOcr: Boolean(p.ocrText.trim()),
            barcodeCount: p.barcodes.length
        })),
        diag: {
            method: guideMatch?.method || 'none',
            score: guideMatch?.score ?? 0,
            reason: guideMatch?.matchReason || (anyNonLatinWithoutResolved ? 'non-latin-rejected' : 'no-match'),
            matchedRegNumber: guideMatch?.matchedRegNumber || null
        },
        guideMatch,
        parsedBarcodes: allBarcodes,
        rawText
    };
}

