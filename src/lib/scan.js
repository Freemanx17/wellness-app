// Public scanner pure-logic facade.
// Modularized in Stage 4 into src/lib/scan/{text,barcode,ocr,crop,draft}.js while keeping all public exports stable.

export {
    bytesToBarcodeString,
    guessMedTypeFromText,
    lastDayOfMonth,
    parseGS1Barcode,
    parseGS1ExpiryYYMMDD,
    SCAN_CONFIDENCE,
    SCAN_SOURCES
} from './scan/barcode.js';

export {
    extractDatesFromText,
    extractExpiryFromText,
    extractFromOcrText,
    extractNameCandidatesFromText,
    extractPackStockFromText,
    extractStrengthFromText,
    hasClinicalUnit,
    isLikelyOcrGibberishLine,
    looksLikeDrugName
} from './scan/ocr.js';

export {
    clampCropRect,
    computeCropRegion,
    DEFAULT_CROP_RECT,
    filterOcrTextByCropRect,
    MAX_CROP_DIMENSION,
    MAX_SESSION_PHOTOS,
    moveCropRect,
    resizeCropRectByCorner,
    scaleToMaxSide
} from './scan/crop.js';

export {
    buildScanReviewDraft,
    matchScanWithGuide,
    mergeMultiPhotoScanDraft
} from './scan/draft.js';
