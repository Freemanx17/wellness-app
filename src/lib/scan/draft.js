import { MED_TYPES } from '../constants.js';
import { describeDrug, describeProduct, searchDrugs, searchProducts } from '../drugGuide.js';
import { findByRegistration } from '../scanReg.js';
import { guessMedTypeFromText, parseGS1Barcode } from './barcode.js';
import { MAX_SESSION_PHOTOS } from './crop.js';
import {
    EXP_KW_RE,
    extractFromOcrText,
    extractPackStockFromText,
    hasClinicalUnit,
    isLikelyOcrGibberishLine
} from './ocr.js';
import {
    diceSimilarity,
    GENERIC_OCR_WORDS,
    normalizeText,
    normStrengthCompact,
    tokenizeNormalized
} from './text.js';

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
        const prodForm = pDesc.form ? guessMedTypeFromText(pDesc.form, '') : '';
        if (ocrData.formCandidate && prodForm && prodForm !== ocrData.formCandidate) {
            continue;
        }
        if (strengthCompact && normStrengthCompact(pDesc.dosage) === strengthCompact) {
            pScore += 0.15;
        }
        if (ocrData.formCandidate && prodForm === ocrData.formCandidate) {
            pScore += 0.08;
        }
        if (pScore > bestProdScore) {
            bestProdScore = pScore;
            bestProd = { product: p, productDescription: pDesc, matchedTokens: matchedDist };
        }
    }
    return bestProd;
}

/**
 * Shared field assembly used by both single-photo and multi-photo draft builders.
 * Safety guarantee: never includes dose, repeat/schedule, slots, or intake times.
 */
function assembleDraftFields({
    guideMatch,
    ocrName,
    ocrStrength,
    ocrForm,
    ocrExpiry,
    ocrStock,
    gs1WithExp,
    includePhotoIndex = false
}) {
    const withPhoto = (obj, photoIndex) => (includePhotoIndex ? { ...obj, photoIndex: photoIndex ?? null } : obj);

    // 1) Name
    let nameField = withPhoto({ value: '', source: 'manual', confidence: 'low' }, null);
    if (guideMatch) {
        let matchedName = '';
        let conf = guideMatch.confidence;
        if (guideMatch.brandUnspecified) {
            matchedName = guideMatch.drug.name?.fr || guideMatch.drug.inn || guideMatch.description?.title;
            conf = 'medium';
        } else {
            matchedName = guideMatch.productDescription?.brandName || guideMatch.description?.title || guideMatch.drug.inn;
        }
        nameField = withPhoto({
            value: String(matchedName || ''),
            source: guideMatch.method === 'registration' ? 'reg' : 'guide',
            confidence: conf
        }, guideMatch.photoIndex || ocrName?.photoIndex || null);
    } else if (ocrName?.value) {
        nameField = withPhoto({
            value: ocrName.value,
            source: 'ocr',
            confidence: 'low'
        }, ocrName.photoIndex);
    }

    // 2) Strength (registration wins; otherwise do not overwrite explicit unitized OCR strength with a conflicting product strength)
    let strengthField = withPhoto({ value: '', source: 'manual', confidence: 'low' }, null);
    const guideDosage = guideMatch?.productDescription?.dosage ? String(guideMatch.productDescription.dosage).trim() : '';
    const guideDosageHasUnit = hasClinicalUnit(guideDosage);
    const ocrStrengthHasUnit = hasClinicalUnit(ocrStrength?.value);
    const isExactRegMatch = guideMatch?.method === 'registration';
    const guideStrengthMatchesOcr = Boolean(
        ocrStrength?.value
        && guideDosage
        && (
            normStrengthCompact(guideDosage) === normStrengthCompact(ocrStrength.value)
            || normStrengthCompact(guideDosage).includes(normStrengthCompact(ocrStrength.value))
        )
    );
    const allowGuideStrength = Boolean(
        guideDosage
        && (
            isExactRegMatch
            || (guideDosageHasUnit && (!ocrStrengthHasUnit || guideStrengthMatchesOcr))
            || (!guideDosageHasUnit && !ocrStrengthHasUnit)
        )
    );

    if (allowGuideStrength) {
        const matchingStrengthPhoto = (ocrStrength?.value && normStrengthCompact(ocrStrength.value) === normStrengthCompact(guideDosage))
            ? ocrStrength.photoIndex
            : (guideMatch.photoIndex || ocrStrength?.photoIndex || null);
        strengthField = withPhoto({
            value: guideDosage,
            source: isExactRegMatch ? 'reg' : 'guide',
            confidence: guideDosageHasUnit ? guideMatch.confidence : 'low'
        }, matchingStrengthPhoto);
    } else if (ocrStrength?.value) {
        strengthField = withPhoto({
            value: ocrStrength.value,
            source: 'ocr',
            confidence: ocrStrength.confidence || 'medium'
        }, ocrStrength.photoIndex);
    } else if (guideMatch?.drug?.forms?.[0]?.strengths?.length === 1) {
        const fallbackStrength = String(guideMatch.drug.forms[0].strengths[0]);
        strengthField = withPhoto({
            value: fallbackStrength,
            source: 'guide',
            confidence: hasClinicalUnit(fallbackStrength) ? 'medium' : 'low'
        }, guideMatch.photoIndex || null);
    }

    // 3) Form (registration wins; otherwise explicit OCR clinical form is never overridden by fuzzy product/guide metadata)
    let typeField = withPhoto({ value: 'pill', source: 'manual', confidence: 'low' }, null);
    if (isExactRegMatch && guideMatch?.productDescription?.form) {
        const guessedGuideForm = guessMedTypeFromText(guideMatch.productDescription.form, guideMatch.drug.forms?.[0]?.type || 'pill');
        typeField = withPhoto({
            value: guessedGuideForm,
            source: 'reg',
            confidence: guideMatch.confidence
        }, (ocrForm && ocrForm.value === guessedGuideForm) ? ocrForm.photoIndex : (guideMatch.photoIndex || null));
    } else if (ocrForm?.value) {
        typeField = withPhoto({
            value: ocrForm.value,
            source: 'ocr',
            confidence: 'medium'
        }, ocrForm.photoIndex);
    } else if (guideMatch?.productDescription?.form) {
        const guessedGuideForm = guessMedTypeFromText(guideMatch.productDescription.form, guideMatch.drug.forms?.[0]?.type || 'pill');
        typeField = withPhoto({
            value: guessedGuideForm,
            source: 'guide',
            confidence: guideMatch.confidence
        }, guideMatch.photoIndex || null);
    } else if (guideMatch?.drug?.forms?.[0]?.type && MED_TYPES[guideMatch.drug.forms[0].type]) {
        typeField = withPhoto({
            value: guideMatch.drug.forms[0].type,
            source: 'guide',
            confidence: 'medium'
        }, guideMatch.photoIndex || null);
    }

    // 4) Expiry Date (GS1 AI 17 > medium/high OCR; NEVER auto-fill low-confidence guesses)
    let expiryField = withPhoto({ value: '', source: 'manual', confidence: 'low' }, null);
    let expiryRawMatch = null;
    if (gs1WithExp) {
        expiryField = withPhoto({
            value: gs1WithExp.expiryDate,
            source: 'gs1',
            confidence: 'high'
        }, gs1WithExp.photoIndex || null);
        expiryRawMatch = `GS1 (17) ${gs1WithExp.expiryRaw || gs1WithExp.expiryDate}`;
    } else if (ocrExpiry?.value && ocrExpiry.confidence !== 'low') {
        expiryField = withPhoto({
            value: ocrExpiry.value,
            source: 'ocr',
            confidence: ocrExpiry.confidence
        }, ocrExpiry.photoIndex);
        expiryRawMatch = ocrExpiry.rawLine || ocrExpiry.rawMatch || ocrExpiry.value;
    }

    // 5) Optional pack stock
    let stockField = withPhoto({ value: '', source: 'manual', confidence: 'low' }, null);
    if (ocrStock?.value) {
        stockField = withPhoto({
            value: ocrStock.value,
            source: 'ocr',
            confidence: ocrStock.confidence || 'low'
        }, ocrStock.photoIndex);
    } else if (guideMatch?.productDescription?.packaging) {
        const packExtracted = extractPackStockFromText(guideMatch.productDescription.packaging);
        if (packExtracted.value) {
            stockField = withPhoto({
                value: packExtracted.value,
                source: 'guide',
                confidence: 'low'
            }, guideMatch.photoIndex || null);
        }
    }

    return {
        fields: {
            name: nameField,
            strength: strengthField,
            type: typeField,
            expiryDate: expiryField,
            stock: stockField
        },
        expiryRawMatch
    };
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

    // 2) Evidence-gated guide match (brand + strength OR substance + strength)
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
            if (!matchedTokens.length) return;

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
            const prodForm = productDesc.form ? guessMedTypeFromText(productDesc.form, '') : '';
            if (ocrData.formCandidate && prodForm && prodForm !== ocrData.formCandidate) {
                return;
            }
            let bonus = 0.3;
            if (primaryCandidate && diceSimilarity(primaryCandidate, label) >= 0.78) bonus += 0.06;
            if (strengthCompact && normStrengthCompact(productDesc.dosage) === strengthCompact) bonus += 0.14;
            else if (strengthCompact && normStrengthCompact(productDesc.dosage).includes(strengthCompact)) bonus += 0.08;
            if (ocrData.formCandidate && prodForm === ocrData.formCandidate) bonus += 0.06;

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
        if (Array.isArray(drug.forms)) {
            const hasStrength = strengthCompact && drug.forms.some((f) => Array.isArray(f.strengths) && f.strengths.some((st) => normStrengthCompact(st) === strengthCompact));
            if (hasStrength) bonus += 0.08;
            if (ocrData.formCandidate && drug.forms.some((f) => f.type === ocrData.formCandidate)) bonus += 0.04;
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

    const { fields, expiryRawMatch } = assembleDraftFields({
        guideMatch,
        ocrName: (ocr.nameCandidate && !ocr.suspectedNonLatin) ? { value: ocr.nameCandidate } : null,
        ocrStrength: ocr.strengthCandidate ? { value: ocr.strengthCandidate, confidence: ocr.strengthConfidence } : null,
        ocrForm: ocr.formCandidate ? { value: ocr.formCandidate } : null,
        ocrExpiry: ocr.expiryCandidate,
        ocrStock: ocr.stockCandidate ? { value: ocr.stockCandidate, confidence: ocr.stockConfidence } : null,
        gs1WithExp: parsedBarcodes.find((b) => b.expiryDate) || null,
        includePhotoIndex: false
    });

    const gs1WithLot = parsedBarcodes.find((b) => b.lot);
    const gs1WithGtin = parsedBarcodes.find((b) => b.gtin || b.ean13);

    return {
        fields,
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
    if (EXP_KW_RE.test(String(exp.rawLine || exp.rawMatch || ''))) s += 5;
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

    let bestExp = null;
    for (const p of normalized) {
        const sc = scoreExpiryCandidate(p.ocr.expiryCandidate);
        if (sc >= 0 && (!bestExp || sc > bestExp.score)) {
            bestExp = { ...p.ocr.expiryCandidate, photoIndex: p.photoIndex, score: sc };
        }
    }

    const photoWithStock = normalized.find((p) => p.ocr.stockCandidate);
    const { fields, expiryRawMatch } = assembleDraftFields({
        guideMatch,
        ocrName: bestOcrName,
        ocrStrength: bestStrength,
        ocrForm: bestForm,
        ocrExpiry: bestExp,
        ocrStock: photoWithStock
            ? { value: photoWithStock.ocr.stockCandidate, confidence: photoWithStock.ocr.stockConfidence, photoIndex: photoWithStock.photoIndex }
            : null,
        gs1WithExp: allBarcodes.find((b) => b.expiryDate) || null,
        includePhotoIndex: true
    });

    const gs1WithLot = allBarcodes.find((b) => b.lot);
    const gs1WithGtin = allBarcodes.find((b) => b.gtin || b.ean13);
    const anyNonLatinWithoutResolved = !guideMatch && !fields.name.value && normalized.some((p) => p.ocr.suspectedNonLatin);

    const rawText = normalized.length <= 1
        ? String(normalized[0]?.ocrText || '')
        : normalized
            .filter((p) => p.ocrText.trim())
            .map((p) => `[#${p.photoIndex}]\n${p.ocrText.trim()}`)
            .join('\n\n');

    return {
        fields,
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
