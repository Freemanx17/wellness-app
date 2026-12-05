import { MED_TYPES } from '../constants.js';
import { normalizeText } from './text.js';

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

export function guessMedTypeFromText(rawText, fallback = 'pill') {
    const s = normalizeText(rawText).toUpperCase();
    if (!s) return MED_TYPES[fallback] ? fallback : 'pill';
    // Capsules first: "GELULE"/"GELLULE" contain "GEL" and used to be misread as a gel/ointment.
    // Inhalation-powder capsules stay 'spray' (checked before the generic capsule rule below).
    const isCapsule = /(GEL{1,2}ULES?|CAPSULE|GELLULE)/.test(s);
    if (isCapsule && !/(SACHET|SUPPOSITOIRE|OVULE|GOUTTE|COLLYRE|INJECT|BUVABLE|SIROP|INHAL|CREME|POMMADE)/.test(s)) return 'pill';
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

export function isValidCalendarYMD(year, month, day) {
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function lastDayOfMonth(year, month) {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatYMD(year, month, day) {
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

    const clean = base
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
