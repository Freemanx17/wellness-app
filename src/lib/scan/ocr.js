import { MED_TYPES } from '../constants.js';
import { formatYMD, guessMedTypeFromText, isValidCalendarYMD, lastDayOfMonth } from './barcode.js';
import { GENERIC_OCR_WORDS, normalizeText } from './text.js';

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

const KNOWN_MIXED_CASE_TOKENS = /^(?:NaCl|KCl|CaCl2|MgCl2|HCl|ZnO|FeSO4|NaOH|Vit[A-Z0-9]*|pH|mEq|mOsm|mUI|UI|IU)$/i;

const OCR_NOISE_LINE_RE = /^(?:exp|per|fab|mfg|prod|dom|lot|batch|ppa|prix|tarif|ref|code|sn|qr|gtin|ean|cip|amm|nhrn|liste|list|voie|usage|oral|conserver|laboratoire|laboratoires|labo|lab|labs|produit|marque|enreg|n°|tel|fax|www\.|http|barcode|\d[\d\s\-\/.:]+)$/i;

const CODE_PREFIX_RE = /^(?:EXP|PER|FAB|MFG|PROD|DOM|LOT|BATCH|PPA|PRIX|REF|CODE|SN|QR|GTIN|EAN|CIP|AMM|NHRN|LISTE|ENREG|N°|TEL|FAX|WWW)\b(?:\s|[:.\-\/#]|$)/i;

const BOILERPLATE_PHRASE_RE = /(hors de port[eé]e|a l['’ ]?abri|abri de la lumi[eè]re|tenir hors|ne pas d[eé]passer|ne pas avaler|voie orale|usage externe|keep out of reach|store below|store away|protect from light|oral use|external use|consultez votre|read the leaflet|date de p[eé]remption|date d['’ ]?expiration|date de fab|expiry date|batch number|num[eé]ro de lot|num[eé]ro d['’ ]?enregistrement|n°\s*(?:de\s*lot|d['’ ]?enregistrement)|[aà]\s*utilis[eé]r?\s*avant|utilis[eé]r?\s*avant|bo[iî]te de|etui de|[eé]tui de|flacon de|tube de|pack of|box of|conserver [aà]|sur ordonnance|prescription only|sans ordonnance|agiter avant|shake well|لا تتجاوز|يحفظ بعيدا)/i;

export const EXP_KW_RE = /\b(?:EXP(?:IRY|IRE|IRES|IRATION)?|P[EÉ]R(?:EMP(?:TION)?)?|VAL(?:ID(?:E|ITE)?)?|USE\s*BY|BB|D\.?P\.?|D\.?L\.?U\.?O?|[AÀ]\s*UTILIS[EÉ]R?(?:\s+AVANT)?|UTILIS[EÉ]R?\s+AVANT)\b|تاريخ\s*الانتهاء|انتهاء|صلاحية|صالحية|ينتهي|يستعمل\s*قبل|تستعمل\s*قبل|صالح\s*(?:قبل|إلى|الى|لغاية)|تاريخ\s*الصلاحية/i;
export const MFG_KW_RE = /\b(?:MFG|FAB(?:R)?|PROD(?:UCTION)?|DOM)\b|تاريخ\s*(?:الصنع|الانتاج|الإنتاج)|صنع\s*(?:في|بـ?)/i;

export function extractExpiryFromText(rawText, opts = {}) {
    const text = String(rawText || '');
    const todayYMD = /^\d{4}-\d{2}-\d{2}$/.test(opts.today || '') ? opts.today : new Date().toISOString().slice(0, 10);
    const stampDays = [todayYMD, /^\d{4}-\d{2}-\d{2}$/.test(opts.captureDate || '') ? opts.captureDate : null].filter(Boolean)
        .map((d) => Date.parse(`${d}T00:00:00Z`));
    const nearStampDate = (ymd) => stampDays.some((t) => Math.abs(Date.parse(`${ymd}T00:00:00Z`) - t) <= 3 * 86400000);
    if (!text.trim()) return { value: null, rawMatch: null, confidence: 'low' };

    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsedDates = [];
    const lineHasDate = new Array(lines.length).fill(false);

    const recordDate = (lineIdx, year, month, day, rawMatch, isFullDate) => {
        if (year < 2020 || year > 2045) return;
        const resolvedDay = day || lastDayOfMonth(year, month);
        if (!isValidCalendarYMD(year, month, resolvedDay)) return;
        const line = lines[lineIdx];
        const ymd = formatYMD(year, month, resolvedDay);
        lineHasDate[lineIdx] = true;
        parsedDates.push({
            lineIdx,
            line,
            ymd,
            rawMatch,
            isFullDate,
            sameLineExp: EXP_KW_RE.test(line),
            sameLineMfg: MFG_KW_RE.test(line) && !EXP_KW_RE.test(line),
            hasTime: /\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(line),
            nearStamp: nearStampDate(ymd)
        });
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const prevLine = i > 0 ? lines[i - 1] : '';
        const hasExpKw = EXP_KW_RE.test(line) || (EXP_KW_RE.test(prevLine) && !/\d{4}/.test(prevLine));

        // 1) YYYY-MM-DD or YYYY/MM/DD
        for (const m of line.matchAll(/\b(20[2-4]\d)[\/\-.](0?[1-9]|1[0-2])[\/\-.](0?[1-9]|[12]\d|3[01])\b/g)) {
            recordDate(i, Number(m[1]), Number(m[2]), Number(m[3]), m[0], true);
        }

        // 2) DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
        for (const m of line.matchAll(/\b(0?[1-9]|[12]\d|3[01])[\/\-.](0?[1-9]|1[0-2])[\/\-.](20[2-4]\d)\b/g)) {
            recordDate(i, Number(m[3]), Number(m[2]), Number(m[1]), m[0], true);
        }

        // 3) MM/YYYY, MM-YYYY, MM.YYYY, MM YYYY
        for (const m of line.matchAll(/(?:^|[^\d\/-])(?<!\d[\/\-.])(0?[1-9]|1[0-2])[\/\-. ](20[2-4]\d)\b/g)) {
            recordDate(i, Number(m[2]), Number(m[1]), null, m[0].trim(), false);
        }

        // 4) YYYY/MM or YYYY-MM
        for (const m of line.matchAll(/\b(20[2-4]\d)[\/\-](0?[1-9]|1[0-2])(?![\/\-\d])/g)) {
            recordDate(i, Number(m[1]), Number(m[2]), null, m[0], false);
        }

        // 5) Month name + year (e.g. EXP MAI 2027, AUG 26, 15 OCT 2026)
        const monthRe = /(?:^|[^\p{L}])(?:(0?[1-9]|[12]\d|3[01])\s+)?([A-Za-zÀ-ÿ\u0621-\u064A]{3,10})[\s\-\/.]+(20[2-4]\d|[2-4]\d(?!\s*[,.\/-]?\s*\d))\b/gu;
        for (const m of line.matchAll(monthRe)) {
            const normMonth = normalizeText(m[2]);
            const monthNum = MONTH_NAME_MAP[normMonth] || MONTH_NAME_MAP[m[2].toLowerCase()];
            if (!monthNum) continue;
            const rawY = m[3];
            if (rawY.length === 2 && !hasExpKw) continue;
            const year = rawY.length === 2 ? 2000 + Number(rawY) : Number(rawY);
            const day = m[1] ? Number(m[1]) : null;
            recordDate(i, year, monthNum, day, m[0].trim(), !!day);
        }

        // 6) MM/YY (only when anchored by EXP/PER/VAL keyword)
        if (hasExpKw) {
            for (const m of line.matchAll(/(?:^|[^\d\/-])(0?[1-9]|1[0-2])[\/\-]([2-4]\d)(?!\d)/g)) {
                recordDate(i, 2000 + Number(m[2]), Number(m[1]), null, m[0].trim(), false);
            }
        }
    }

    const orphanedHeaders = lines.map((line, idx) => {
        if (lineHasDate[idx] || /\d{4}/.test(line)) return null;
        if (EXP_KW_RE.test(line)) return 'exp';
        if (MFG_KW_RE.test(line)) return 'mfg';
        return null;
    });

    const candidates = [];
    const pushCandidate = (entry, hasExpKeyword, anchorLine = null) => {
        if (entry.sameLineMfg) return;
        if (!hasExpKeyword) {
            if (entry.hasTime || entry.isFullDate || entry.nearStamp) return;
        }
        let score = hasExpKeyword ? 3 : 0;
        score += entry.isFullDate ? 2 : 1;
        const confidence = (hasExpKeyword && entry.isFullDate) ? 'high' : (hasExpKeyword || entry.isFullDate ? 'medium' : 'low');
        let rawLine = entry.rawMatch;
        if (hasExpKeyword) {
            if (EXP_KW_RE.test(entry.line) && entry.line.length <= 42) rawLine = entry.line;
            else if (anchorLine && anchorLine.length <= 30) rawLine = `${anchorLine} ${entry.rawMatch}`;
        }
        candidates.push({
            value: entry.ymd,
            rawMatch: entry.rawMatch,
            rawLine,
            score,
            confidence
        });
    };

    const columnarConsumed = new Set();
    for (let i = 0; i < lines.length; i++) {
        if (orphanedHeaders[i] !== 'exp') continue;
        // Skip duplicate adjacent bilingual EXP headers (handle once at the end of the contiguous EXP header run)
        if (i + 1 < lines.length && orphanedHeaders[i + 1] === 'exp') continue;

        let hasNearbyMfg = false;
        for (let k = Math.max(0, i - 6); k < i; k++) {
            if (orphanedHeaders[k] === 'mfg') {
                hasNearbyMfg = true;
                break;
            }
        }

        const blockDates = parsedDates.filter((d) =>
            d.lineIdx > i
            && d.lineIdx <= i + 8
            && !d.sameLineMfg
            && !d.sameLineExp
            && !d.hasTime
            && !d.nearStamp
        );
        if (!blockDates.length) continue;

        if (hasNearbyMfg) {
            const distinctDates = [...new Set(blockDates.map((d) => d.ymd))].sort();
            if (distinctDates.length >= 2) {
                const maxYmd = distinctDates[distinctDates.length - 1];
                for (const d of blockDates) {
                    columnarConsumed.add(d);
                    if (d.ymd === maxYmd) {
                        pushCandidate(d, true, lines[i]);
                    }
                }
            }
        } else if (blockDates.some((d) => d.lineIdx > i + 1)) {
            // Multi-line label followed by lot/spacer line then expiry date (e.g. EXP -> LOT -> 02/2029)
            for (const d of blockDates) {
                columnarConsumed.add(d);
                pushCandidate(d, true, lines[i]);
            }
        }
    }

    for (const d of parsedDates) {
        if (columnarConsumed.has(d)) continue;
        const prevExpHeader = d.lineIdx > 0 && orphanedHeaders[d.lineIdx - 1] === 'exp';
        const prevMfgHeader = d.lineIdx > 0 && orphanedHeaders[d.lineIdx - 1] === 'mfg';
        if (prevMfgHeader && !d.sameLineExp) continue;
        const hasExpKeyword = d.sameLineExp || prevExpHeader;
        pushCandidate(d, hasExpKeyword, prevExpHeader ? lines[d.lineIdx - 1] : null);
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

    const masked = text.replace(
        /\b(?:tube|flacon|pot|bo[iî]te|etui|[eé]tui|sachet|ampoule|t|fl|b)\s*(?:de|\/|:)?\s*\d+(?:[.,]\d+)?\s*(?:g|gr|ml)\b/gi,
        ' '
    );

    const unitPattern = '(?:mg|mcg|ug|µg|gr|g|ml|ui|iu|%|mmol|meq)';
    const compoundRe = new RegExp(`(\\d+(?:[.,]\\d+)?\\s*${unitPattern}(?:\\s*\\/\\s*\\d+(?:[.,]\\d+)?\\s*${unitPattern})+)`, 'ig');
    const compoundMatches = [...masked.matchAll(compoundRe)];
    if (compoundMatches.length > 0) {
        const clean = compoundMatches[0][1].replace(/\s+/g, ' ').replace(/,/g, '.').trim();
        return { value: clean, confidence: 'medium' };
    }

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
