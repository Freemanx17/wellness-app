import { MED_TYPES } from '../lib/constants.js';
import { describeDrug, describeProduct, loadDrugGuide, searchDrugs, searchProducts } from '../lib/drugGuide.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import { MAX_MEDIA_DIM, MAX_MEDIA_PER_ITEM, resizeImageToMediaPayloads } from '../lib/media.js';
import { isModuleEnabled } from '../lib/modules.js';
import {
    buildScanReviewDraft,
    computeCropRegion,
    DEFAULT_CROP_RECT,
    extractDatesFromText,
    extractPackStockFromText,
    filterOcrTextByCropRect,
    guessMedTypeFromText,
    hasClinicalUnit,
    MAX_CROP_DIMENSION,
    MAX_SESSION_PHOTOS,
    mergeMultiPhotoScanDraft,
    moveCropRect,
    resizeCropRectByCorner,
    parseGS1Barcode
} from '../lib/scan.js';
import { closeModal, openModal } from '../lib/scrollLock.js';
import { esc, isValidYMD, safeGet, safeSet } from '../lib/storage.js';
import { dgState } from './drugGuide.js';
import { openAddFromScan, openAddModal, showCustomConfirm } from './modals.js';
import { showToast } from './shared.js';

const CAM_EXPLAINED_KEY = 'wellness_scanner_cam_explained';

function toLocalYMD(dateObj = new Date()) {
    if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return undefined;
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function extractExifCaptureDate(photo) {
    const raw = String(photo?.exif?.DateTimeOriginal || photo?.exif?.DateTime || photo?.exif?.DateTimeDigitized || '').trim();
    const m = raw.match(/^(\d{4})[:\-](\d{2})[:\-](\d{2})/);
    if (!m) return undefined;
    const candidate = `${m[1]}-${m[2]}-${m[3]}`;
    return isValidYMD(candidate) ? candidate : undefined;
}

export const scanState = {
    busy: false,
    draft: null,
    lastError: null,
    sessionPhotos: [null, null, null],
    sessionPhotoAssets: [null, null, null],
    activeSlotIndex: 0,
    pendingCrop: null
};

export function resetScanSession() {
    scanState.sessionPhotos = [null, null, null];
    scanState.sessionPhotoAssets = [null, null, null];
    scanState.activeSlotIndex = 0;
    scanState.draft = null;
}

export function resetScanState() {
    const prevCrop = scanState.pendingCrop;
    scanState.busy = false;
    scanState.draft = null;
    scanState.lastError = null;
    scanState.sessionPhotos = [null, null, null];
    scanState.sessionPhotoAssets = [null, null, null];
    scanState.activeSlotIndex = 0;
    scanState.pendingCrop = null;
    if (prevCrop) void cleanupPendingCrop(prevCrop);
}

async function prepareSessionPhotoAsset(source, opts = {}) {
    if (opts.boxPhotoAsset && opts.boxPhotoAsset.fullDataUrl) {
        return opts.boxPhotoAsset;
    }
    if (!source) return null;
    try {
        const res = await (opts.resizeBoxPhoto || resizeImageToMediaPayloads)(source);
        return res && res.fullDataUrl ? res : null;
    } catch {
        return null;
    }
}

function getFilledSessionPhotos() {
    return (Array.isArray(scanState.sessionPhotos) ? scanState.sessionPhotos : [])
        .filter(Boolean)
        .sort((a, b) => a.slotIndex - b.slotIndex);
}

function slotLabelKey(slotIndex) {
    if (slotIndex === 0) return 'scanSlot1Label';
    if (slotIndex === 1) return 'scanSlot2Label';
    return 'scanSlot3Label';
}

function slotRoleFor(slotIndex) {
    if (slotIndex === 0) return 'name';
    if (slotIndex === 1) return 'reg';
    return 'other';
}

function nextEmptySlotIndex(preferredAfter = -1) {
    for (let i = Math.max(0, preferredAfter + 1); i < MAX_SESSION_PHOTOS; i++) {
        if (!scanState.sessionPhotos[i]) return i;
    }
    for (let i = 0; i < MAX_SESSION_PHOTOS; i++) {
        if (!scanState.sessionPhotos[i]) return i;
    }
    return -1;
}

function renderSessionSlotChipsHtml(lang = getLang(), { interactive = true } = {}) {
    const slots = [0, 1, 2];
    const items = slots.map((idx) => {
        const filled = Boolean(scanState.sessionPhotos[idx]);
        const active = scanState.activeSlotIndex === idx;
        const cls = `scan-slot-chip${filled ? ' is-filled' : ''}${active ? ' is-active' : ''}`;
        const label = `${filled ? '✓ ' : ''}${t(slotLabelKey(idx), {}, lang)}`;
        const removeBtn = (interactive && filled)
            ? `<button type="button" data-action="scan-remove-slot" data-slot-index="${idx}" aria-label="${esc(t('scanSlotRemoveAria', { n: idx + 1 }, lang))}" class="icon-btn !min-w-[44px] !min-h-[44px] !rounded-xl shrink-0 border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">${ICONS.close}</button>`
            : '';
        return `<div class="flex items-center gap-1 min-w-0">
            <button type="button" data-action="scan-select-slot" data-slot-index="${idx}" aria-pressed="${String(active)}" class="${cls} min-w-0">${esc(label)}</button>
            ${removeBtn}
        </div>`;
    }).join('');
    return `<div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">${items}</div>`;
}

function syncCaptureSessionUI(lang = getLang()) {
    if (typeof document === 'undefined') return;
    const slotsEl = document.getElementById('scan-capture-slots');
    if (slotsEl) {
        slotsEl.innerHTML = renderSessionSlotChipsHtml(lang);
    }
    const reviewWrap = document.getElementById('scan-session-review-wrap');
    const reviewBtn = document.getElementById('scan-session-review-btn');
    const count = getFilledSessionPhotos().length;
    if (reviewWrap && reviewBtn) {
        reviewWrap.classList.toggle('hidden', count === 0);
        if (count > 0) {
            reviewBtn.innerText = t('scanReviewSessionBtn', { count }, lang);
        }
    }
}

export function getCapacitorScannerPlugins() {
    const plugins = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins;
    return plugins || {};
}

export function updateMedsScannerVisibility(customStore) {
    const entry = typeof document !== 'undefined' ? document.getElementById('meds-scanner-entry') : null;
    if (!entry) return;
    entry.classList.toggle('hidden', !isModuleEnabled('scanner', customStore));
    const row = document.getElementById('meds-tools-row');
    if (row) {
        const guideEntry = document.getElementById('meds-drug-guide-entry');
        const guideHidden = !guideEntry || guideEntry.classList.contains('hidden');
        const scanHidden = entry.classList.contains('hidden');
        row.classList.toggle('hidden', guideHidden && scanHidden);
    }
}

export async function cleanupTempPhoto(filePath, plugins = getCapacitorScannerPlugins(), { cacheOnly = false } = {}) {
    if (!filePath) return;
    try {
        if (typeof filePath === 'string' && filePath.startsWith('blob:') && typeof URL !== 'undefined' && URL.revokeObjectURL) {
            URL.revokeObjectURL(filePath);
            return;
        }
        if (cacheOnly && (typeof filePath !== 'string' || !/\/cache\//i.test(filePath))) {
            return;
        }
        const FS = plugins && plugins.Filesystem;
        if (FS && typeof FS.deleteFile === 'function') {
            await FS.deleteFile({ path: filePath });
        }
    } catch {
        // Best-effort cleanup of transient capture file
    }
}

async function resolveLocalGuide(opts = {}) {
    if (opts.guide) return opts.guide;
    if (dgState.guide) return dgState.guide;
    try {
        const g = await (opts.guideLoader || loadDrugGuide)();
        if (g && Array.isArray(g.drugs)) {
            dgState.guide = g;
            return g;
        }
    } catch {
        // Scanner continues to work with GS1 + OCR + manual entry even if guide is unavailable
    }
    return null;
}

function askCameraRationale(lang) {
    return new Promise((resolve) => {
        if (typeof document === 'undefined' || !document.getElementById('custom-confirm-modal')) {
            resolve(true);
            return;
        }
        const modal = document.getElementById('custom-confirm-modal');
        const cancelBtn = modal.querySelector('[data-action="cancel-confirm"]');
        let settled = false;
        const finish = (val) => {
            if (settled) return;
            settled = true;
            if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
            resolve(val);
        };
        const onCancel = () => finish(false);
        if (cancelBtn) cancelBtn.addEventListener('click', onCancel, { once: true });

        showCustomConfirm(
            t('scannerCamRationaleTitle', {}, lang),
            t('scannerCamRationaleBody', {}, lang),
            () => finish(true),
            t('scannerAllowCameraBtn', {}, lang),
            false
        );
    });
}

export async function ensureCameraPermission(opts = {}) {
    const lang = opts.lang || getLang();
    const plugins = opts.plugins || getCapacitorScannerPlugins();
    const cam = plugins.Camera || plugins.BarcodeScanner;
    if (!cam || typeof cam.checkPermissions !== 'function') {
        return { granted: true, fallbackWeb: true };
    }

    try {
        const current = await cam.checkPermissions();
        if (current && (current.camera === 'granted' || current.camera === 'limited')) {
            safeSet(CAM_EXPLAINED_KEY, '1', { store: opts.store });
            return { granted: true };
        }
    } catch {
        // Proceed to rationale & request
    }

    if (safeGet(CAM_EXPLAINED_KEY, null, opts.store) !== '1') {
        const accepted = await (opts.confirmFn ? opts.confirmFn() : askCameraRationale(lang));
        if (!accepted) {
            return { granted: false, cancelled: true };
        }
        safeSet(CAM_EXPLAINED_KEY, '1', { store: opts.store });
    }

    try {
        const req = typeof cam.requestPermissions === 'function'
            ? (cam === plugins.Camera ? await cam.requestPermissions({ permissions: ['camera'] }) : await cam.requestPermissions())
            : { camera: 'granted' };
        if (req && (req.camera === 'granted' || req.camera === 'limited')) {
            return { granted: true };
        }
        showToast(t('scannerPermDenied', {}, lang), '📷');
        return { granted: false, denied: true };
    } catch {
        showToast(t('scannerPermDenied', {}, lang), '📷');
        return { granted: false, denied: true };
    }
}

export function toggleScannerPrivacy() {
    if (typeof document === 'undefined') return false;
    const box = document.getElementById('scanner-privacy-box');
    const btn = document.getElementById('scanner-privacy-toggle');
    if (!box) return false;
    const hidden = box.classList.toggle('hidden');
    if (btn) btn.setAttribute('aria-expanded', String(!hidden));
    return !hidden;
}

export function openScannerCapture(opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('scanner', opts.store)) {
        showToast(t('scannerRequiresDrugGuide', {}, lang), 'ℹ️');
        return false;
    }
    if (typeof opts.slotIndex === 'number' && opts.slotIndex >= 0 && opts.slotIndex < MAX_SESSION_PHOTOS) {
        scanState.activeSlotIndex = opts.slotIndex;
    }
    if (typeof document !== 'undefined') {
        const box = document.getElementById('scanner-privacy-box');
        const btn = document.getElementById('scanner-privacy-toggle');
        const statusEl = document.getElementById('scanner-capture-status');
        if (box) box.classList.add('hidden');
        if (btn) btn.setAttribute('aria-expanded', 'false');
        if (statusEl) {
            statusEl.innerText = '';
            statusEl.classList.add('hidden');
        }
        syncCaptureSessionUI(lang);
        openModal('scanner-capture-modal');
    }
    return true;
}

export function closeScannerCapture() {
    if (typeof document !== 'undefined') closeModal('scanner-capture-modal');
}

function setCaptureBusyUI(busy, lang = getLang()) {
    scanState.busy = busy;
    const statusEl = typeof document !== 'undefined' ? document.getElementById('scanner-capture-status') : null;
    if (statusEl) {
        statusEl.innerText = busy ? t('scannerProcessing', {}, lang) : '';
        statusEl.classList.toggle('hidden', !busy);
    }
}

function isUserCancelledError(err) {
    const msg = String(err?.message || err || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();
    return msg.includes('cancel') || code.includes('camr-0006') || code.includes('camr-0020');
}

function isPermDeniedError(err) {
    const msg = String(err?.message || err || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();
    return msg.includes('denied') || msg.includes('permission') || code.includes('camr-0003');
}

export function hasInteractiveCropSupport(opts = {}) {
    if (opts.skipCrop) return false;
    if (opts.forceCrop) return true;
    if (typeof document === 'undefined') return false;
    const modal = document.getElementById('scan-crop-modal');
    const canvas = document.getElementById('scan-crop-canvas');
    if (!modal || !canvas || typeof canvas.getContext !== 'function') return false;
    return typeof Image !== 'undefined' || typeof opts.loadImage === 'function';
}

function resolvePreviewUrl({ file = null, photo = null, tempPath = '' }) {
    if (file && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objUrl = URL.createObjectURL(file);
        return { previewUrl: objUrl, objectUrl: objUrl };
    }
    if (photo?.webPath) {
        return { previewUrl: photo.webPath, objectUrl: '' };
    }
    const conv = typeof window !== 'undefined' && window.Capacitor && typeof window.Capacitor.convertFileSrc === 'function'
        ? window.Capacitor.convertFileSrc
        : null;
    const previewUrl = conv && tempPath ? conv(tempPath) : String(tempPath || '');
    return { previewUrl, objectUrl: '' };
}

function updateCropBoxDom() {
    if (typeof document === 'undefined') return;
    const box = document.getElementById('scan-crop-box');
    if (!box || !scanState.pendingCrop) return;
    const r = scanState.pendingCrop.normRect || DEFAULT_CROP_RECT;
    box.style.left = `${(r.x * 100).toFixed(2)}%`;
    box.style.top = `${(r.y * 100).toFixed(2)}%`;
    box.style.width = `${(r.w * 100).toFixed(2)}%`;
    box.style.height = `${(r.h * 100).toFixed(2)}%`;
}

function bindCropInteractions() {
    if (typeof document === 'undefined') return;
    const stage = document.getElementById('scan-crop-stage');
    if (!stage || stage._cropBound) return;
    stage._cropBound = true;

    let dragState = null;

    stage.addEventListener('pointerdown', (e) => {
        if (!scanState.pendingCrop) return;
        const cornerEl = e.target?.closest?.('[data-crop-corner]');
        const boxEl = e.target?.closest?.('#scan-crop-box');
        if (!cornerEl && !boxEl) return;
        const rect = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
        if (!rect || rect.width <= 0 || rect.height <= 0) return;

        dragState = {
            pointerId: e.pointerId,
            mode: cornerEl ? 'corner' : 'move',
            corner: cornerEl ? cornerEl.dataset.cropCorner : null,
            startX: e.clientX,
            startY: e.clientY,
            stageW: rect.width,
            stageH: rect.height,
            startRect: { ...scanState.pendingCrop.normRect }
        };
        try {
            stage.setPointerCapture?.(e.pointerId);
        } catch {
            // Optional in synthetic DOMs
        }
        e.preventDefault();
    });

    stage.addEventListener('pointermove', (e) => {
        if (!dragState || !scanState.pendingCrop) return;
        if (dragState.pointerId !== undefined && e.pointerId !== undefined && e.pointerId !== dragState.pointerId) return;
        const dxNorm = (e.clientX - dragState.startX) / dragState.stageW;
        const dyNorm = (e.clientY - dragState.startY) / dragState.stageH;

        scanState.pendingCrop.normRect = dragState.mode === 'corner'
            ? resizeCropRectByCorner(dragState.startRect, dragState.corner, dxNorm, dyNorm)
            : moveCropRect(dragState.startRect, dxNorm, dyNorm);

        updateCropBoxDom();
        e.preventDefault();
    });

    const endDrag = () => {
        dragState = null;
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
}

async function cleanupPendingCrop(pending) {
    if (!pending) return;
    if (typeof document !== 'undefined') {
        const img = document.getElementById('scan-crop-img');
        if (img) img.removeAttribute('src');
        const canvas = document.getElementById('scan-crop-canvas');
        if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
        }
    }
    if (pending.objectUrl) {
        await cleanupTempPhoto(pending.objectUrl, pending.plugins);
    }
    if (pending.tempPath) {
        await cleanupTempPhoto(pending.tempPath, pending.plugins, { cacheOnly: Boolean(pending.cleanupCacheOnly) });
    }
}

export function openScanCropModal({
    tempPath = '',
    previewUrl = '',
    objectUrl = '',
    file = null,
    source = 'CAMERA',
    cleanupCacheOnly = false,
    captureDate = undefined,
    slotIndex = scanState.activeSlotIndex,
    plugins = getCapacitorScannerPlugins(),
    lang = getLang(),
    opts = {},
    mode = 'scan',
    instructionsKey = '',
    onComplete = null
} = {}) {
    const prevCrop = scanState.pendingCrop;
    const resolvedSlot = Number.isInteger(slotIndex) && slotIndex >= 0 && slotIndex < MAX_SESSION_PHOTOS
        ? slotIndex
        : 0;
    const { previewUrl: derivedUrl, objectUrl: derivedObjUrl } = (!previewUrl && (file || tempPath))
        ? resolvePreviewUrl({ file, tempPath })
        : { previewUrl, objectUrl };
    const resolvedInstructionsKey = instructionsKey || (mode === 'media' ? 'medPhotoCropInstructions' : 'scanCropInstructions');

    scanState.pendingCrop = {
        tempPath,
        previewUrl: derivedUrl || tempPath || '',
        objectUrl: derivedObjUrl || objectUrl || '',
        file,
        source,
        cleanupCacheOnly,
        captureDate,
        slotIndex: resolvedSlot,
        plugins,
        lang,
        opts,
        mode,
        instructionsKey: resolvedInstructionsKey,
        onComplete,
        normRect: { ...DEFAULT_CROP_RECT }
    };
    if (prevCrop) void cleanupPendingCrop(prevCrop);

    if (typeof document !== 'undefined') {
        const instEl = document.getElementById('scan-crop-instructions');
        if (instEl) {
            instEl.innerText = t(resolvedInstructionsKey, {}, lang);
        }
        const img = document.getElementById('scan-crop-img');
        if (img) img.src = scanState.pendingCrop.previewUrl;
        bindCropInteractions();
        updateCropBoxDom();
        openModal('scan-crop-modal');
    }
    return scanState.pendingCrop;
}

export function openMediaCropModal({
    file = null,
    previewUrl = '',
    objectUrl = '',
    source = 'PHOTOS',
    lang = getLang(),
    opts = {},
    onComplete = null
} = {}) {
    return openScanCropModal({
        file,
        previewUrl,
        objectUrl,
        source,
        cleanupCacheOnly: false,
        lang,
        opts,
        mode: 'media',
        instructionsKey: 'medPhotoCropInstructions',
        onComplete
    });
}

export function resetScanCrop() {
    if (!scanState.pendingCrop) return null;
    scanState.pendingCrop.normRect = { ...DEFAULT_CROP_RECT };
    updateCropBoxDom();
    return scanState.pendingCrop.normRect;
}

export async function cancelScanCrop() {
    const pending = scanState.pendingCrop;
    scanState.pendingCrop = null;
    if (typeof document !== 'undefined') {
        closeModal('scan-crop-modal');
    }
    await cleanupPendingCrop(pending);
    return true;
}

function loadCropSourceImage(src, opts = {}) {
    if (typeof opts.loadImage === 'function') {
        return opts.loadImage(src);
    }
    return new Promise((resolve, reject) => {
        if (typeof Image === 'undefined') {
            reject(new Error('Image API unavailable'));
            return;
        }
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err || new Error('Failed to load image'));
        img.src = src;
    });
}

function canvasToBlobAndBase64(canvas, quality = 0.92) {
    return new Promise((resolve) => {
        let base64 = '';
        try {
            if (typeof canvas.toDataURL === 'function') {
                const dataUrl = canvas.toDataURL('image/jpeg', quality);
                const comma = dataUrl.indexOf(',');
                base64 = comma >= 0 ? dataUrl.slice(comma + 1) : '';
            }
        } catch {
            base64 = '';
        }
        if (typeof canvas.toBlob === 'function') {
            try {
                canvas.toBlob((blob) => resolve({ blob: blob || null, base64 }), 'image/jpeg', quality);
                return;
            } catch {
                // Fall back to base64 only
            }
        }
        resolve({ blob: null, base64 });
    });
}

function formatDetectionErrorReason(err) {
    return String(err?.message || err?.code || err || 'unknown').trim().slice(0, 140);
}

function pickDetectionErrorKey(errors = []) {
    if (!Array.isArray(errors) || !errors.length) return null;
    const hasOcr = errors.some((e) => e && e.engine === 'ocr');
    const hasBarcode = errors.some((e) => e && e.engine === 'barcode');
    if (hasOcr && hasBarcode) return 'scannerDetectionFailed';
    if (hasOcr) return 'scannerOcrFailed';
    if (hasBarcode) return 'scannerBarcodeFailed';
    return 'scannerDetectionFailed';
}

export async function runDetectionOnSource({ tempPath = '', blob = null, plugins = {}, normRect = null, naturalSize = null } = {}) {
    const BarcodeScanner = plugins.BarcodeScanner;
    const TextRecognition = plugins.TextRecognition;
    let barcodes = [];
    let ocrText = '';
    const errors = [];

    if (BarcodeScanner && typeof BarcodeScanner.readBarcodesFromImage === 'function') {
        try {
            const payload = tempPath ? { path: tempPath } : (blob ? { blob } : null);
            if (payload) {
                const bcRes = await BarcodeScanner.readBarcodesFromImage(payload);
                if (Array.isArray(bcRes?.barcodes)) {
                    barcodes = bcRes.barcodes.map((b) => parseGS1Barcode(b));
                }
            }
        } catch (err) {
            errors.push({ engine: 'barcode', message: formatDetectionErrorReason(err) });
        }
    }

    if (TextRecognition && typeof TextRecognition.processImage === 'function' && tempPath) {
        try {
            const ocrRes = await TextRecognition.processImage({ path: tempPath });
            if (normRect && naturalSize && Array.isArray(ocrRes?.blocks) && ocrRes.blocks.length) {
                ocrText = filterOcrTextByCropRect(ocrRes, normRect, naturalSize);
            } else {
                ocrText = String(ocrRes?.text || '');
            }
        } catch (err) {
            errors.push({ engine: 'ocr', message: formatDetectionErrorReason(err) });
        }
    }

    return { barcodes, ocrText, errors };
}

const SLOT3_MIN_LONG_SIDE = 1400;
const SLOT3_MAX_LONG_SIDE = 2400;
const SLOT3_CONF_RANK = { high: 3, medium: 2, low: 1 };
const SLOT3_RANGE_LUT = (() => {
    const lut = new Float32Array(256);
    const invTwoSig2 = 1 / (2 * 22 * 22);
    for (let d = 0; d < 256; d++) {
        lut[d] = Math.exp(-(d * d) * invTwoSig2);
    }
    return lut;
})();

export function enhanceSlot3GrayPixels(rgbaData, width, height) {
    const w = Math.max(1, Math.round(Number(width) || 0));
    const h = Math.max(1, Math.round(Number(height) || 0));
    const n = w * h;
    if (!rgbaData || rgbaData.length < n * 4 || w < 2 || h < 2) return rgbaData;

    // 1. Grayscale
    const gray = new Uint8Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4) {
        gray[i] = Math.round(0.299 * rgbaData[p] + 0.587 * rgbaData[p + 1] + 0.114 * rgbaData[p + 2]);
    }

    // 3. Light 3x3 bilateral-like edge-preserving denoise
    const denoised = new Uint8Array(n);
    denoised.set(gray);
    for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
            const idx = row + x;
            const c = gray[idx];
            let sum = 2 * c;
            let wSum = 2;

            const n0 = gray[idx - w - 1]; const w0 = 0.5 * SLOT3_RANGE_LUT[Math.abs(n0 - c)]; sum += n0 * w0; wSum += w0;
            const n1 = gray[idx - w];     const w1 = SLOT3_RANGE_LUT[Math.abs(n1 - c)];       sum += n1 * w1; wSum += w1;
            const n2 = gray[idx - w + 1]; const w2 = 0.5 * SLOT3_RANGE_LUT[Math.abs(n2 - c)]; sum += n2 * w2; wSum += w2;
            const n3 = gray[idx - 1];     const w3 = SLOT3_RANGE_LUT[Math.abs(n3 - c)];       sum += n3 * w3; wSum += w3;
            const n4 = gray[idx + 1];     const w4 = SLOT3_RANGE_LUT[Math.abs(n4 - c)];       sum += n4 * w4; wSum += w4;
            const n5 = gray[idx + w - 1]; const w5 = 0.5 * SLOT3_RANGE_LUT[Math.abs(n5 - c)]; sum += n5 * w5; wSum += w5;
            const n6 = gray[idx + w];     const w6 = SLOT3_RANGE_LUT[Math.abs(n6 - c)];       sum += n6 * w6; wSum += w6;
            const n7 = gray[idx + w + 1]; const w7 = 0.5 * SLOT3_RANGE_LUT[Math.abs(n7 - c)]; sum += n7 * w7; wSum += w7;

            denoised[idx] = Math.round(sum / wSum);
        }
    }

    // 4. Flat-field divide by heavily blurred copy (sigma ~ 2% of long side via downscale-blur-upscale)
    const longSide = Math.max(w, h);
    const sigma = Math.max(4, 0.02 * longSide);
    const downFactor = Math.max(4, Math.round(sigma / 2));
    const bw = Math.max(4, Math.min(w, Math.round(w / downFactor)));
    const bh = Math.max(4, Math.min(h, Math.round(h / downFactor)));
    let small = new Float32Array(bw * bh);
    const smallCounts = new Float32Array(bw * bh);

    for (let y = 0; y < h; y++) {
        const by = Math.min(bh - 1, Math.floor((y * bh) / h));
        const row = y * w;
        const brow = by * bw;
        for (let x = 0; x < w; x++) {
            const bx = Math.min(bw - 1, Math.floor((x * bw) / w));
            small[brow + bx] += denoised[row + x];
            smallCounts[brow + bx] += 1;
        }
    }
    for (let i = 0; i < small.length; i++) {
        small[i] = smallCounts[i] > 0 ? small[i] / smallCounts[i] : 128;
    }
    for (let pass = 0; pass < 2; pass++) {
        const next = new Float32Array(bw * bh);
        for (let by = 0; by < bh; by++) {
            for (let bx = 0; bx < bw; bx++) {
                let acc = 0;
                let cnt = 0;
                for (let dy = -1; dy <= 1; dy++) {
                    const yy = Math.max(0, Math.min(bh - 1, by + dy));
                    for (let dx = -1; dx <= 1; dx++) {
                        const xx = Math.max(0, Math.min(bw - 1, bx + dx));
                        acc += small[yy * bw + xx];
                        cnt += 1;
                    }
                }
                next[by * bw + bx] = acc / cnt;
            }
        }
        small = next;
    }

    const divided = new Uint8Array(n);
    const hist = new Uint32Array(256);
    for (let y = 0; y < h; y++) {
        const fy = ((y + 0.5) * bh) / h - 0.5;
        const y0 = Math.max(0, Math.min(bh - 1, Math.floor(fy)));
        const y1 = Math.max(0, Math.min(bh - 1, y0 + 1));
        const ty = Math.max(0, Math.min(1, fy - y0));
        const row = y * w;
        for (let x = 0; x < w; x++) {
            const fx = ((x + 0.5) * bw) / w - 0.5;
            const x0 = Math.max(0, Math.min(bw - 1, Math.floor(fx)));
            const x1 = Math.max(0, Math.min(bw - 1, x0 + 1));
            const tx = Math.max(0, Math.min(1, fx - x0));

            const b00 = small[y0 * bw + x0];
            const b10 = small[y0 * bw + x1];
            const b01 = small[y1 * bw + x0];
            const b11 = small[y1 * bw + x1];
            const bg = (b00 * (1 - tx) + b10 * tx) * (1 - ty) + (b01 * (1 - tx) + b11 * tx) * ty;

            const val = Math.max(0, Math.min(255, Math.round((denoised[row + x] / Math.max(12, bg)) * 128)));
            divided[row + x] = val;
            hist[val] += 1;
        }
    }

    // 5. Linear contrast stretch [1st percentile, 99th percentile]
    const lowTarget = n * 0.01;
    const highTarget = n * 0.99;
    let cum = 0;
    let p1 = 0;
    let p99 = 255;
    let foundP1 = false;
    for (let b = 0; b < 256; b++) {
        cum += hist[b];
        if (!foundP1 && cum >= lowTarget) {
            p1 = b;
            foundP1 = true;
        }
        if (cum >= highTarget) {
            p99 = b;
            break;
        }
    }

    const stretchLut = new Uint8Array(256);
    if (p99 > p1) {
        const span = p99 - p1;
        for (let b = 0; b < 256; b++) {
            stretchLut[b] = Math.max(0, Math.min(255, Math.round(((b - p1) * 255) / span)));
        }
    } else {
        for (let b = 0; b < 256; b++) stretchLut[b] = b;
    }

    for (let i = 0, p = 0; i < n; i++, p += 4) {
        const out = stretchLut[divided[i]];
        rgbaData[p] = out;
        rgbaData[p + 1] = out;
        rgbaData[p + 2] = out;
        rgbaData[p + 3] = 255;
    }
    return rgbaData;
}

export function mergeSlot3DatePasses(origDates, enhDates) {
    const a = origDates || { mfg: null, exp: null, warnings: [] };
    const b = enhDates || { mfg: null, exp: null, warnings: [] };

    const pickField = (origField, enhField) => {
        const origR = origField?.value ? (SLOT3_CONF_RANK[origField.confidence] || 1) : 0;
        const enhR = enhField?.value ? (SLOT3_CONF_RANK[enhField.confidence] || 1) : 0;
        return enhR > origR ? enhField : (origField || null);
    };

    const mfg = pickField(a.mfg, b.mfg);
    let exp = pickField(a.exp, b.exp);
    const warnings = [];

    if (mfg && exp && exp.value < mfg.value) {
        exp = null;
        warnings.push('exp-before-mfg');
    } else {
        if (!exp && Array.isArray(a.warnings) && !b.exp) {
            for (const w of a.warnings) if (!warnings.includes(w)) warnings.push(w);
        }
        if (!exp && Array.isArray(b.warnings) && !a.exp) {
            for (const w of b.warnings) if (!warnings.includes(w)) warnings.push(w);
        }
        if (exp) {
            const chosenFromB = exp === b.exp && exp !== a.exp;
            const srcWarnings = chosenFromB ? b.warnings : a.warnings;
            for (const w of (srcWarnings || [])) {
                if (w === 'long-shelf-life' && !warnings.includes(w)) warnings.push(w);
            }
        }
    }

    return {
        mfg: mfg ? { value: mfg.value, rawMatch: mfg.rawMatch, confidence: mfg.confidence } : null,
        exp: exp ? { value: exp.value, rawMatch: exp.rawMatch, confidence: exp.confidence } : null,
        warnings
    };
}

function buildSlot3EnhancedCanvas(img, region = null) {
    if (typeof document === 'undefined' || !img) return null;
    const natW = Math.max(1, Number(img.naturalWidth || img.width || 0));
    const natH = Math.max(1, Number(img.naturalHeight || img.height || 0));
    const sx = region ? Math.max(0, region.sx) : 0;
    const sy = region ? Math.max(0, region.sy) : 0;
    const sw = region ? Math.max(1, region.sw) : natW;
    const sh = region ? Math.max(1, region.sh) : natH;

    // 2. Scale long side to [1400, 2400] px
    const longSide = Math.max(sw, sh);
    const targetLong = Math.max(SLOT3_MIN_LONG_SIDE, Math.min(SLOT3_MAX_LONG_SIDE, longSide));
    const scale = longSide > 0 ? targetLong / longSide : 1;
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;
    canvas.width = outW;
    canvas.height = outH;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

    if (typeof ctx.getImageData === 'function' && typeof ctx.putImageData === 'function') {
        const imgData = ctx.getImageData(0, 0, outW, outH);
        enhanceSlot3GrayPixels(imgData.data, outW, outH);
        ctx.putImageData(imgData, 0, 0);
    }
    return { canvas, srcW: sw, srcH: sh, outW, outH };
}

function rotateCanvas90(srcCanvas, deg) {
    if (typeof document === 'undefined' || !srcCanvas) return null;
    const w = srcCanvas.width;
    const h = srcCanvas.height;
    const rotCanvas = document.createElement('canvas');
    const ctx = rotCanvas.getContext && rotCanvas.getContext('2d');
    if (!ctx) return null;
    rotCanvas.width = h;
    rotCanvas.height = w;
    ctx.translate(h / 2, w / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(srcCanvas, -w / 2, -h / 2);
    return rotCanvas;
}

async function runOcrOnBase64Temp(base64, { FS, TextRecognition, plugins, prefix = 'wellness_slot3_' }) {
    if (!base64 || !FS || typeof FS.writeFile !== 'function' || !TextRecognition || typeof TextRecognition.processImage !== 'function') {
        return '';
    }
    let tmpPath = '';
    try {
        const fileName = `${prefix}${Date.now()}_${Math.floor(Math.random() * 1e6)}.jpg`;
        const writeRes = await FS.writeFile({
            path: fileName,
            data: base64,
            directory: 'CACHE'
        });
        tmpPath = writeRes?.uri || '';
        if (!tmpPath && typeof FS.getUri === 'function') {
            const uriRes = await FS.getUri({ path: fileName, directory: 'CACHE' });
            tmpPath = uriRes?.uri || '';
        }
        const targetPath = tmpPath || fileName;
        const res = await TextRecognition.processImage({ path: targetPath });
        return String(res?.text || '');
    } finally {
        if (tmpPath) {
            await cleanupTempPhoto(tmpPath, plugins);
        }
    }
}

async function runSlot3EnhancedDateOcr({
    tempPath = '',
    origOcrText = '',
    img = null,
    region = null,
    plugins = {},
    opts = {},
    captureDate = undefined
} = {}) {
    const parseOpts = { today: opts.today, captureDate };
    const origDates = extractDatesFromText(origOcrText, parseOpts);
    const TextRecognition = plugins.TextRecognition;
    const FS = plugins.Filesystem;

    let enhDates = null;
    let enhCanvas = null;
    let srcW = Number(opts.slot3ImageSize?.width || region?.sw || img?.naturalWidth || img?.width || 0);
    let srcH = Number(opts.slot3ImageSize?.height || region?.sh || img?.naturalHeight || img?.height || 0);

    try {
        if (typeof opts.enhanceSlot3Ocr === 'function') {
            const enhText = await opts.enhanceSlot3Ocr({ tempPath, img, region, origOcrText, plugins });
            if (typeof enhText === 'string' && enhText.trim()) {
                enhDates = extractDatesFromText(enhText, parseOpts);
            }
        } else if (TextRecognition && typeof TextRecognition.processImage === 'function' && FS && typeof FS.writeFile === 'function') {
            let loadedImg = img;
            if (!loadedImg && tempPath && (typeof Image !== 'undefined' || typeof opts.loadImage === 'function')) {
                loadedImg = await loadCropSourceImage(resolvePreviewUrl({ tempPath }).previewUrl || tempPath, opts);
                if (loadedImg) {
                    srcW = Math.max(srcW, Number(loadedImg.naturalWidth || loadedImg.width || 0));
                    srcH = Math.max(srcH, Number(loadedImg.naturalHeight || loadedImg.height || 0));
                }
            }
            const built = buildSlot3EnhancedCanvas(loadedImg, region);
            if (built && built.canvas) {
                enhCanvas = built.canvas;
                srcW = built.srcW;
                srcH = built.srcH;
                const { base64 } = await canvasToBlobAndBase64(enhCanvas, 0.92);
                const enhText = await runOcrOnBase64Temp(base64, { FS, TextRecognition, plugins, prefix: 'wellness_slot3_enh_' });
                if (enhText.trim()) {
                    enhDates = extractDatesFromText(enhText, parseOpts);
                }
            }
        }
    } catch {
        // Silent fallback to original OCR on any enhancement error
    }

    let best = mergeSlot3DatePasses(origDates, enhDates);

    // Portrait orientation retry: 90° CCW, then 90° CW if neither pass found a date
    if (srcW > 0 && srcH > 1.8 * srcW && !best.exp && !best.mfg) {
        try {
            for (const deg of [-90, 90]) {
                let rotText = '';
                if (typeof opts.rotateSlot3Ocr === 'function') {
                    rotText = await opts.rotateSlot3Ocr(deg, { tempPath, img, region, plugins });
                } else if (enhCanvas && FS && TextRecognition && typeof TextRecognition.processImage === 'function') {
                    const rotCanvas = rotateCanvas90(enhCanvas, deg);
                    if (rotCanvas) {
                        try {
                            const { base64 } = await canvasToBlobAndBase64(rotCanvas, 0.92);
                            rotText = await runOcrOnBase64Temp(base64, { FS, TextRecognition, plugins, prefix: `wellness_slot3_r${deg}_` });
                        } finally {
                            rotCanvas.width = 0;
                            rotCanvas.height = 0;
                        }
                    }
                }
                if (typeof rotText === 'string' && rotText.trim()) {
                    const rotDates = extractDatesFromText(rotText, parseOpts);
                    if (rotDates.exp || rotDates.mfg) {
                        best = rotDates;
                        break;
                    }
                }
            }
        } catch {
            // Silent fallback to original OCR
        }
    }

    if (enhCanvas) {
        enhCanvas.width = 0;
        enhCanvas.height = 0;
    }

    return best;
}

export function applySlot3DatesToDraft(draft, filledPhotos = []) {
    if (!draft || typeof draft !== 'object') return draft;
    draft.meta = draft.meta || {};
    draft.diag = draft.diag || { method: 'none', score: 0, reason: 'no-match', matchedRegNumber: null };

    const p3 = (Array.isArray(filledPhotos) ? filledPhotos : []).find((p) => p && p.slotIndex === 2);
    const slot3Dates = p3?.slot3Dates || null;
    if (!slot3Dates) {
        draft.meta.mfgDate = null;
        draft.meta.slot3Warnings = [];
        draft.diag.slot3Dates = null;
        return draft;
    }

    const { mfg = null, exp = null, warnings = [] } = slot3Dates;
    draft.meta.mfgDate = mfg ? { value: mfg.value, rawMatch: mfg.rawMatch, confidence: mfg.confidence, photoIndex: 3 } : null;
    draft.meta.slot3Warnings = Array.isArray(warnings) ? [...warnings] : [];
    draft.diag.slot3Dates = {
        mfg: mfg ? { ...mfg } : null,
        exp: exp ? { ...exp } : null,
        warnings: [...draft.meta.slot3Warnings]
    };

    const unsafeExp = draft.meta.slot3Warnings.includes('unlabeled-two-dates') || draft.meta.slot3Warnings.includes('exp-before-mfg');
    const curExp = draft.fields?.expiryDate;
    const curRank = curExp?.value ? (SLOT3_CONF_RANK[curExp.confidence] || 1) : 0;
    const s3Rank = exp?.value ? (SLOT3_CONF_RANK[exp.confidence] || 1) : 0;

    if (unsafeExp) {
        if (curExp && curExp.photoIndex === 3 && curExp.source !== 'gs1') {
            draft.fields.expiryDate = { value: '', source: 'manual', confidence: 'low', photoIndex: null };
            draft.meta.expiryRawMatch = null;
        }
    } else if (exp && exp.value) {
        const canOverride = curRank === 0
            || (curExp.confidence !== 'high' && (s3Rank > curRank || curExp.photoIndex === 3));
        if (canOverride && draft.fields) {
            draft.fields.expiryDate = {
                value: exp.value,
                source: 'ocr',
                confidence: exp.confidence,
                photoIndex: 3
            };
            draft.meta.expiryRawMatch = exp.rawMatch || exp.value;
        }
    }

    return draft;
}

async function finalizePhotoDetection({ slotIndex, ocrText, barcodes, detectionErrors = [], captureDate, cropped, photoAsset = null, slot3Dates = null, opts = {}, lang = getLang() }) {
    const normalizedErrors = Array.isArray(detectionErrors) ? detectionErrors.filter(Boolean) : [];
    scanState.sessionPhotos[slotIndex] = {
        slotIndex,
        photoIndex: slotIndex + 1,
        slotRole: slotRoleFor(slotIndex),
        cropped: Boolean(cropped),
        ocrText: String(ocrText || ''),
        barcodes: Array.isArray(barcodes) ? barcodes : [],
        detectionErrors: normalizedErrors,
        captureDate,
        ...(slotIndex === 2 && slot3Dates ? { slot3Dates } : {})
    };
    const resolvedAsset = (photoAsset && photoAsset.fullDataUrl)
        ? photoAsset
        : (opts.boxPhotoAsset && opts.boxPhotoAsset.fullDataUrl ? opts.boxPhotoAsset : null);
    scanState.sessionPhotoAssets[slotIndex] = resolvedAsset;

    const guide = await resolveLocalGuide(opts);
    const filled = getFilledSessionPhotos();
    const draft = filled.length <= 1 && !filled[0]?.cropped && filled[0]?.slotIndex === 0
        ? {
            ...buildScanReviewDraft({
                barcodes: filled[0].barcodes,
                ocrText: filled[0].ocrText,
                guide,
                lang,
                captureDate: filled[0].captureDate
            }),
            photosMeta: [{ slotIndex: 0, photoIndex: 1, slotRole: 'name', cropped: false, hasOcr: Boolean(filled[0].ocrText.trim()), barcodeCount: filled[0].barcodes.length }],
            regConflict: false
        }
        : mergeMultiPhotoScanDraft({
            photos: filled,
            guide,
            lang,
            captureDate
        });

    applySlot3DatesToDraft(draft, filled);

    const allDetectionErrors = filled.flatMap((p) => (Array.isArray(p.detectionErrors) ? p.detectionErrors : []));
    draft.diag = draft.diag || { method: 'none', score: 0, reason: 'no-match', matchedRegNumber: null };
    if (allDetectionErrors.length > 0) {
        draft.diag.detectionErrors = allDetectionErrors;
        const summary = allDetectionErrors.map((e) => `${e.engine}-error: ${e.message}`).join(' ; ');
        scanState.lastError = summary;
        if (!draft.guideMatch && (!draft.diag.reason || draft.diag.reason === 'no-match')) {
            draft.diag.reason = summary;
        }
    }

    if (draft.fields) {
        for (const k of Object.keys(draft.fields)) {
            if (draft.fields[k] && draft.fields[k].source !== 'manual' && !draft.fields[k].photoIndex) {
                draft.fields[k].photoIndex = slotIndex + 1;
            }
        }
    }

    closeScannerCapture();
    const errKey = pickDetectionErrorKey(allDetectionErrors);
    if (draft.ocrWarning === 'non-latin') {
        showToast(t('scannerArabicOcrWarn', {}, lang), '⚠️');
    } else if (errKey) {
        showToast(t(errKey, {}, lang), '⚠️');
    } else if (!filled.some((p) => p.barcodes.length || p.ocrText.trim() || p.slot3Dates?.exp || p.slot3Dates?.mfg)) {
        showToast(t('scannerNoDataFound', {}, lang), 'ℹ️');
    }
    openScanReviewModal(draft, opts);
    return { ok: true, draft };
}

async function executeCropAndScan({ useFullImage = false } = {}, overrideOpts = {}) {
    const pending = scanState.pendingCrop;
    if (!pending) return null;
    scanState.pendingCrop = null;

    const opts = { ...pending.opts, ...overrideOpts };
    const lang = opts.lang || pending.lang || getLang();
    const plugins = opts.plugins || pending.plugins || getCapacitorScannerPlugins();
    const FS = plugins.Filesystem;
    const isMediaMode = pending.mode === 'media' || typeof pending.onComplete === 'function';

    if (typeof document !== 'undefined') {
        closeModal('scan-crop-modal');
    }

    if (!isMediaMode) setCaptureBusyUI(true, lang);
    let croppedTempPath = '';
    try {
        const imgSrc = pending.previewUrl || pending.tempPath;
        const img = await loadCropSourceImage(imgSrc, opts);
        const natW = Math.max(1, Number(img?.naturalWidth || img?.width || 1000));
        const natH = Math.max(1, Number(img?.naturalHeight || img?.height || 1000));

        const activeNorm = useFullImage ? { x: 0, y: 0, w: 1, h: 1 } : (pending.normRect || DEFAULT_CROP_RECT);
        const region = computeCropRegion({
            naturalWidth: natW,
            naturalHeight: natH,
            normRect: activeNorm,
            maxSide: isMediaMode ? MAX_MEDIA_DIM : MAX_CROP_DIMENSION
        });

        let croppedBlob = pending.file || null;
        let croppedBase64 = '';
        if (typeof opts.cropCanvas === 'function') {
            const custom = await opts.cropCanvas(img, region, pending);
            croppedBlob = custom?.blob || croppedBlob;
            croppedBase64 = custom?.base64 || '';
        } else if (typeof document !== 'undefined') {
            const canvas = document.getElementById('scan-crop-canvas') || document.createElement('canvas');
            const ctx = canvas.getContext && canvas.getContext('2d');
            if (ctx) {
                canvas.width = region.outWidth;
                canvas.height = region.outHeight;
                ctx.clearRect(0, 0, region.outWidth, region.outHeight);
                ctx.drawImage(img, region.sx, region.sy, region.sw, region.sh, 0, 0, region.outWidth, region.outHeight);
                const encoded = await canvasToBlobAndBase64(canvas);
                croppedBlob = encoded.blob || croppedBlob;
                croppedBase64 = encoded.base64 || '';
                canvas.width = 0;
                canvas.height = 0;
            }
        }

        if (isMediaMode) {
            const assetSource = croppedBase64
                ? `data:image/jpeg;base64,${croppedBase64}`
                : (croppedBlob || pending.file || imgSrc);
            const payload = await (opts.resizeFn || resizeImageToMediaPayloads)(assetSource);
            if (typeof pending.onComplete === 'function') {
                await pending.onComplete(payload, region);
            }
            return { ok: Boolean(payload), payload, cropped: !useFullImage, region };
        }

        let detectPath = '';
        let ranOnUneditedTemp = false;
        if (croppedBase64 && FS && typeof FS.writeFile === 'function') {
            try {
                const fileName = `wellness_crop_${Date.now()}.jpg`;
                const writeRes = await FS.writeFile({
                    path: fileName,
                    data: croppedBase64,
                    directory: 'CACHE'
                });
                croppedTempPath = writeRes?.uri || '';
                if (!croppedTempPath && typeof FS.getUri === 'function') {
                    const uriRes = await FS.getUri({ path: fileName, directory: 'CACHE' });
                    croppedTempPath = uriRes?.uri || '';
                }
                detectPath = croppedTempPath || fileName;
            } catch {
                croppedTempPath = '';
            }
        }

        if (!detectPath && !croppedBlob && pending.tempPath) {
            detectPath = pending.tempPath;
            ranOnUneditedTemp = true;
        }

        const { barcodes, ocrText, errors } = await runDetectionOnSource({
            tempPath: detectPath,
            blob: croppedBlob,
            plugins,
            normRect: ranOnUneditedTemp && !useFullImage ? region.normRect : null,
            naturalSize: ranOnUneditedTemp ? { width: natW, height: natH } : null
        });

        const slot3Dates = pending.slotIndex === 2
            ? await runSlot3EnhancedDateOcr({
                tempPath: detectPath,
                origOcrText: ocrText,
                img,
                region,
                plugins,
                opts,
                captureDate: pending.captureDate
            })
            : null;

        const assetSource = croppedBase64
            ? `data:image/jpeg;base64,${croppedBase64}`
            : (croppedBlob || pending.file || imgSrc);
        const photoAsset = await prepareSessionPhotoAsset(assetSource, opts);

        return await finalizePhotoDetection({
            slotIndex: pending.slotIndex,
            ocrText,
            barcodes,
            detectionErrors: errors,
            captureDate: pending.captureDate,
            cropped: !useFullImage,
            photoAsset,
            slot3Dates,
            opts,
            lang
        });
    } catch {
        showToast(t(isMediaMode ? 'photoLoadFailedToast' : 'scannerNoDataFound', {}, lang), '⚠️');
        return { ok: false, reason: 'error' };
    } finally {
        if (croppedTempPath) {
            await cleanupTempPhoto(croppedTempPath, plugins);
        }
        await cleanupPendingCrop(pending);
        if (!isMediaMode) setCaptureBusyUI(false, lang);
    }
}

export async function confirmScanCrop(opts = {}) {
    return executeCropAndScan({ useFullImage: false }, opts);
}

export async function useFullScanImage(opts = {}) {
    return executeCropAndScan({ useFullImage: true }, opts);
}

async function processCapturedPhoto({
    acquirePhoto,
    source,
    cleanupCacheOnly,
    fallbackTodayDate = false,
    permDeniedIcon = '📷',
    plugins,
    lang,
    opts
}) {
    setCaptureBusyUI(true, lang);
    let tempPath = '';
    let deferredToCrop = false;
    try {
        const photo = await acquirePhoto();
        tempPath = photo?.path || photo?.uri || photo?.webPath || '';
        if (!tempPath) {
            return { ok: false, reason: 'cancelled' };
        }

        const captureDate = extractExifCaptureDate(photo) || (fallbackTodayDate ? toLocalYMD(new Date()) : undefined);
        const slotIndex = Number.isInteger(opts.slotIndex) ? opts.slotIndex : scanState.activeSlotIndex;

        if (hasInteractiveCropSupport(opts)) {
            const { previewUrl, objectUrl } = resolvePreviewUrl({ photo, tempPath });
            openScanCropModal({
                tempPath,
                previewUrl,
                objectUrl,
                source,
                cleanupCacheOnly,
                captureDate,
                slotIndex,
                plugins,
                lang,
                opts
            });
            deferredToCrop = true;
            return { ok: true, pendingCrop: true, slotIndex };
        }

        const { barcodes, ocrText, errors } = await runDetectionOnSource({ tempPath, plugins });
        const slot3Dates = slotIndex === 2
            ? await runSlot3EnhancedDateOcr({
                tempPath,
                origOcrText: ocrText,
                plugins,
                opts,
                captureDate
            })
            : null;
        const photoAsset = await prepareSessionPhotoAsset(photo?.dataUrl || photo?.webPath || tempPath, opts);
        return await finalizePhotoDetection({
            slotIndex,
            ocrText,
            barcodes,
            detectionErrors: errors,
            captureDate,
            cropped: false,
            photoAsset,
            slot3Dates,
            opts,
            lang
        });
    } catch (err) {
        if (isPermDeniedError(err)) {
            showToast(t('scannerPermDenied', {}, lang), permDeniedIcon);
            return { ok: false, reason: 'permission-denied' };
        }
        if (isUserCancelledError(err)) {
            return { ok: false, reason: 'cancelled' };
        }
        showToast(t('scannerNoDataFound', {}, lang), '⚠️');
        return { ok: false, reason: 'error' };
    } finally {
        if (!deferredToCrop) {
            await cleanupTempPhoto(tempPath, plugins, cleanupCacheOnly ? { cacheOnly: true } : undefined);
        }
        setCaptureBusyUI(false, lang);
    }
}

export async function runPhotoScan(opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('scanner', opts.store)) return null;
    if (scanState.busy) return null;

    const plugins = opts.plugins || getCapacitorScannerPlugins();
    const Camera = plugins.Camera;

    const perm = await ensureCameraPermission({ ...opts, plugins, lang });
    if (!perm.granted) {
        if (perm.denied && typeof document !== 'undefined') {
            closeScannerCapture();
        }
        return { ok: false, reason: perm.cancelled ? 'cancelled' : 'permission-denied' };
    }

    if (!Camera || (typeof Camera.getPhoto !== 'function' && typeof Camera.takePhoto !== 'function')) {
        if (typeof document !== 'undefined') {
            const fileInp = document.getElementById('scan-image-file');
            if (fileInp) {
                fileInp.value = '';
                fileInp.click();
                return { ok: false, reason: 'web-file-picker' };
            }
        }
        return { ok: false, reason: 'no-camera' };
    }

    return processCapturedPhoto({
        acquirePhoto: () => (typeof Camera.getPhoto === 'function'
            ? Camera.getPhoto({
                quality: 90,
                allowEditing: false,
                resultType: 'uri',
                source: 'CAMERA',
                saveToGallery: false,
                correctOrientation: true
            })
            : Camera.takePhoto({
                quality: 90,
                saveToGallery: false,
                editable: 'no',
                correctOrientation: true
            })),
        source: 'CAMERA',
        cleanupCacheOnly: false,
        fallbackTodayDate: true,
        permDeniedIcon: '📷',
        plugins,
        lang,
        opts
    });
}

export async function checkGoogleBarcodeModuleAvailability(plugins = getCapacitorScannerPlugins()) {
    const BarcodeScanner = plugins && plugins.BarcodeScanner;
    if (!BarcodeScanner || typeof BarcodeScanner.scan !== 'function') {
        return { available: false, reason: 'unsupported' };
    }
    if (typeof BarcodeScanner.isSupported === 'function') {
        try {
            const sup = await BarcodeScanner.isSupported();
            if (sup && sup.supported === false) {
                return { available: false, reason: 'unsupported' };
            }
        } catch (err) {
            return { available: false, reason: 'unsupported', error: formatDetectionErrorReason(err) };
        }
    }
    if (typeof BarcodeScanner.isGoogleBarcodeScannerModuleAvailable === 'function') {
        try {
            const mod = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
            if (mod && mod.available === false) {
                return { available: false, reason: 'google-module-unavailable', canInstall: typeof BarcodeScanner.installGoogleBarcodeScannerModule === 'function' };
            }
        } catch (err) {
            return { available: false, reason: 'google-module-unavailable', error: formatDetectionErrorReason(err) };
        }
    }
    return { available: true, reason: 'ready' };
}

export async function runBarcodeScan(opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('scanner', opts.store)) return null;
    if (scanState.busy) return null;

    const plugins = opts.plugins || getCapacitorScannerPlugins();
    const BarcodeScanner = plugins.BarcodeScanner;
    if (!BarcodeScanner || typeof BarcodeScanner.scan !== 'function') {
        showToast(t('scannerModuleUnavailable', {}, lang), 'ℹ️');
        return { ok: false, reason: 'unsupported' };
    }

    setCaptureBusyUI(true, lang);
    try {
        const availability = await checkGoogleBarcodeModuleAvailability(plugins);
        if (!availability.available) {
            if (availability.reason === 'google-module-unavailable' && availability.canInstall) {
                try {
                    await BarcodeScanner.installGoogleBarcodeScannerModule();
                    const recheck = await BarcodeScanner.isGoogleBarcodeScannerModuleAvailable();
                    if (recheck && recheck.available === false) {
                        scanState.lastError = 'google-barcode-module-unavailable';
                        showToast(t('scannerModuleUnavailable', {}, lang), 'ℹ️');
                        return { ok: false, reason: 'google-module-unavailable' };
                    }
                } catch (installErr) {
                    scanState.lastError = formatDetectionErrorReason(installErr);
                    showToast(t('scannerModuleUnavailable', {}, lang), 'ℹ️');
                    return { ok: false, reason: 'google-module-unavailable' };
                }
            } else {
                if (availability.error) scanState.lastError = availability.error;
                showToast(t('scannerModuleUnavailable', {}, lang), 'ℹ️');
                return { ok: false, reason: availability.reason || 'unsupported' };
            }
        }

        const res = await BarcodeScanner.scan();
        const barcodes = Array.isArray(res?.barcodes) ? res.barcodes.map((b) => parseGS1Barcode(b)) : [];
        if (!barcodes.length) {
            showToast(t('scannerNoDataFound', {}, lang), 'ℹ️');
            return { ok: false, reason: 'empty' };
        }

        const guide = await resolveLocalGuide(opts);
        const draft = buildScanReviewDraft({ barcodes, ocrText: '', guide, lang });
        closeScannerCapture();
        openScanReviewModal(draft, opts);
        return { ok: true, draft };
    } catch (err) {
        if (isPermDeniedError(err)) {
            showToast(t('scannerPermDenied', {}, lang), '📷');
            return { ok: false, reason: 'permission-denied' };
        }
        if (isUserCancelledError(err)) {
            return { ok: false, reason: 'cancelled' };
        }
        scanState.lastError = formatDetectionErrorReason(err);
        showToast(t('scannerModuleUnavailable', {}, lang), '⚠️');
        return { ok: false, reason: 'error' };
    } finally {
        setCaptureBusyUI(false, lang);
    }
}

export async function runPickImageScan(opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('scanner', opts.store)) return null;
    if (scanState.busy) return null;

    const plugins = opts.plugins || getCapacitorScannerPlugins();
    const Camera = plugins.Camera;

    if (!Camera || typeof Camera.getPhoto !== 'function') {
        if (typeof document !== 'undefined') {
            const fileInp = document.getElementById('scan-image-file');
            if (fileInp) {
                fileInp.value = '';
                fileInp.click();
                return { ok: false, reason: 'web-file-picker' };
            }
        }
        return { ok: false, reason: 'no-gallery' };
    }

    return processCapturedPhoto({
        acquirePhoto: () => Camera.getPhoto({
            quality: 90,
            allowEditing: false,
            resultType: 'uri',
            source: 'PHOTOS',
            saveToGallery: false,
            correctOrientation: true
        }),
        source: 'PHOTOS',
        cleanupCacheOnly: true,
        fallbackTodayDate: false,
        permDeniedIcon: '🖼️',
        plugins,
        lang,
        opts
    });
}

export async function runImageFileScan(inputEl, opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('scanner', opts.store)) return null;
    if (scanState.busy) return null;
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return null;

    const plugins = opts.plugins || getCapacitorScannerPlugins();
    const captureDate = Number.isFinite(file.lastModified) ? toLocalYMD(new Date(file.lastModified)) : undefined;
    const slotIndex = Number.isInteger(opts.slotIndex) ? opts.slotIndex : scanState.activeSlotIndex;

    if (hasInteractiveCropSupport(opts)) {
        const { previewUrl, objectUrl } = resolvePreviewUrl({ file });
        if (inputEl) inputEl.value = '';
        openScanCropModal({
            file,
            previewUrl,
            objectUrl,
            source: 'FILE',
            cleanupCacheOnly: false,
            captureDate,
            slotIndex,
            plugins,
            lang,
            opts
        });
        return { ok: true, pendingCrop: true, slotIndex };
    }

    setCaptureBusyUI(true, lang);
    try {
        const { barcodes, errors } = await runDetectionOnSource({ blob: file, plugins });
        const photoAsset = await prepareSessionPhotoAsset(file, opts);
        return await finalizePhotoDetection({
            slotIndex,
            ocrText: '',
            barcodes,
            detectionErrors: errors,
            captureDate,
            cropped: false,
            photoAsset,
            opts,
            lang
        });
    } catch {
        showToast(t('scannerNoDataFound', {}, lang), '⚠️');
        return { ok: false, reason: 'error' };
    } finally {
        if (inputEl) inputEl.value = '';
        setCaptureBusyUI(false, lang);
    }
}

export function selectScanSlot(slotIndex, opts = {}) {
    const idx = Math.max(0, Math.min(MAX_SESSION_PHOTOS - 1, Number(slotIndex) || 0));
    scanState.activeSlotIndex = idx;
    const lang = opts.lang || getLang();

    const reviewOpen = typeof document !== 'undefined'
        && !document.getElementById('scan-review-modal')?.classList?.contains('hidden');
    if (reviewOpen) {
        closeScanReviewModal();
        openScannerCapture({ ...opts, lang, slotIndex: idx });
        return idx;
    }

    syncCaptureSessionUI(lang);
    return idx;
}

export function removeSessionPhotoSlot(slotIndex, opts = {}) {
    const idx = Number(slotIndex);
    if (!Number.isInteger(idx) || idx < 0 || idx >= MAX_SESSION_PHOTOS) return null;
    scanState.sessionPhotos[idx] = null;
    scanState.sessionPhotoAssets[idx] = null;
    const lang = opts.lang || getLang();
    const remaining = getFilledSessionPhotos();

    const reviewOpen = typeof document !== 'undefined'
        && !document.getElementById('scan-review-modal')?.classList?.contains('hidden');
    if (reviewOpen) {
        if (!remaining.length) {
            scanState.draft = null;
            scanState.activeSlotIndex = 0;
            closeScanReviewModal();
            openScannerCapture({ ...opts, lang, slotIndex: 0 });
            return null;
        }
        const draft = mergeMultiPhotoScanDraft({
            photos: remaining,
            guide: opts.guide || dgState.guide,
            lang
        });
        applySlot3DatesToDraft(draft, remaining);
        scanState.draft = draft;
        renderScanReviewModal({ ...opts, draft, lang });
        return draft;
    }

    syncCaptureSessionUI(lang);
    return remaining;
}

export function addAnotherPhotoToSession(opts = {}) {
    const lang = opts.lang || getLang();
    const nextIdx = nextEmptySlotIndex(scanState.activeSlotIndex);
    if (nextIdx < 0) {
        showToast(t('scanMultiSlotsFullToast', {}, lang), 'ℹ️');
        scanState.activeSlotIndex = MAX_SESSION_PHOTOS - 1;
    } else {
        scanState.activeSlotIndex = nextIdx;
    }
    closeScanReviewModal();
    openScannerCapture({ ...opts, lang, slotIndex: scanState.activeSlotIndex });
    return scanState.activeSlotIndex;
}

export async function openSessionReviewFromCapture(opts = {}) {
    const lang = opts.lang || getLang();
    const filled = getFilledSessionPhotos();
    if (!filled.length) return null;
    const guide = await resolveLocalGuide(opts);
    const draft = mergeMultiPhotoScanDraft({
        photos: filled,
        guide,
        lang
    });
    applySlot3DatesToDraft(draft, filled);
    closeScannerCapture();
    openScanReviewModal(draft, opts);
    return draft;
}

function sourceLabelKey(src) {
    if (src === 'gs1') return 'scanSourceGs1';
    if (src === 'reg') return 'scanSourceReg';
    if (src === 'guide') return 'scanSourceGuide';
    if (src === 'ocr') return 'scanSourceOcr';
    return 'scanSourceManual';
}

function confidenceLabelKey(conf) {
    if (conf === 'high') return 'scanConfHigh';
    if (conf === 'medium') return 'scanConfMedium';
    return 'scanConfLow';
}

function fieldBoxClass(conf) {
    if (conf === 'low') {
        return 'p-3.5 rounded-2xl border-2 border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] space-y-1.5';
    }
    return 'p-3.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] space-y-1.5';
}

function renderFieldMetaRow(fieldKey, field, lang) {
    const baseSrc = t(sourceLabelKey(field.source), {}, lang);
    const srcText = (field.photoIndex && field.source !== 'manual')
        ? `${baseSrc} · ${t('scanPhotoShort', { n: field.photoIndex }, lang)}`
        : baseSrc;
    const confText = t(confidenceLabelKey(field.confidence), {}, lang);
    const confTone = field.confidence === 'high'
        ? 'text-[var(--color-success)]'
        : field.confidence === 'medium'
            ? 'text-[var(--text-main)]'
            : 'text-[var(--color-warning)] font-black';
    const lowHint = field.confidence === 'low'
        ? `<p id="scan-low-hint-${fieldKey}" class="t-caption font-bold text-[var(--color-warning)] leading-snug">${esc(t('scanLowConfHint', {}, lang))}</p>`
        : `<p id="scan-low-hint-${fieldKey}" class="hidden"></p>`;
    return {
        metaHtml: `<div id="scan-meta-${fieldKey}" class="flex items-center justify-between gap-2 t-caption flex-wrap"><span class="text-[var(--text-muted)] font-semibold">${esc(srcText)}</span><span class="${confTone} font-bold">${esc(confText)}</span></div>`,
        lowHint
    };
}

export function formatRegHelperHtml(lang = getLang()) {
    const raw = t('scanRegInputHelper', {}, lang);
    return esc(raw)
        .replace('003/12 E 020/97/25', '<bdi dir="ltr">003/12 E 020/97/25</bdi>')
        .replace('020/003 … 12 E', '<bdi dir="ltr">020/003 … 12 E</bdi>')
        .replace('020/003  …  12 E', '<bdi dir="ltr">020/003 … 12 E</bdi>');
}

export function renderScanReviewModal(opts = {}) {
    const body = typeof document !== 'undefined' ? document.getElementById('scan-review-body') : null;
    const draft = opts.draft || scanState.draft;
    if (!body || !draft) return null;

    const lang = opts.lang || getLang();
    const dict = getDict(lang);
    const f = draft.fields;

    const hasSessionSlots = getFilledSessionPhotos().length > 0 || (Array.isArray(draft.photosMeta) && draft.photosMeta.length > 0);
    const sessionSlotsHtml = hasSessionSlots
        ? `<div id="scan-session-slots" class="p-2.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)]">${renderSessionSlotChipsHtml(lang)}</div>`
        : '';

    const buildFieldCard = (fieldKey, labelKey, inputHtml) => {
        const field = f[fieldKey] || { value: '', source: 'manual', confidence: 'low' };
        const { metaHtml, lowHint } = renderFieldMetaRow(fieldKey, field, lang);
        return `
            <div id="scan-card-${fieldKey}" class="${fieldBoxClass(field.confidence)}">
                <div class="flex items-center justify-between gap-2">
                    <label for="scan-rev-${fieldKey}" class="t-caption font-extrabold text-[var(--text-main)]">${esc(t(labelKey, {}, lang))}</label>
                </div>
                ${metaHtml}
                ${inputHtml}
                ${lowHint}
            </div>`;
    };

    const typeOptions = Object.entries(MED_TYPES).map(([k, v]) =>
        `<option value="${k}" ${f.type?.value === k ? 'selected' : ''}>${v[0]} ${esc((dict.medTypes && dict.medTypes[k]) || v[1])}</option>`
    ).join('');

    const nameCard = buildFieldCard(
        'name',
        'scanReviewNameLabel',
        `<div class="flex gap-2 items-center">
            <input type="text" id="scan-rev-name" data-scan-field="name" value="${esc(f.name?.value || '')}" placeholder="${esc(t('medNamePlaceholder', {}, lang))}" class="field flex-1 min-w-0">
            <button type="button" id="scan-guide-lookup-btn" data-action="scan-guide-lookup" class="btn-secondary shrink-0 px-3 t-caption">${esc(t('scanGuideLookupBtn', {}, lang))}</button>
        </div>
        <div id="scan-guide-quick-results" class="hidden space-y-1.5 pt-1"></div>`
    );

    const strengthCard = buildFieldCard(
        'strength',
        'scanReviewStrengthLabel',
        `<input type="text" id="scan-rev-strength" data-scan-field="strength" value="${esc(f.strength?.value || '')}" placeholder="${esc(t('medStrengthPlaceholder', {}, lang))}" class="field">`
    );

    const typeCard = buildFieldCard(
        'type',
        'scanReviewFormLabel',
        `<select id="scan-rev-type" data-scan-field="type" class="field">${typeOptions}</select>`
    );

    const expiryRawHint = draft.meta?.expiryRawMatch
        ? `<p id="scan-expiry-raw-hint" class="t-caption text-[var(--text-muted)] font-medium">${esc(t('scanExpiryReadFrom', { raw: draft.meta.expiryRawMatch }, lang))}</p>`
        : (!f.expiryDate?.value
            ? `<p id="scan-expiry-raw-hint" class="t-caption text-[var(--text-muted)] font-medium">${esc(t('scanExpiryNotFoundHint', {}, lang))}</p>`
            : '');

    const mfgHint = draft.meta?.mfgDate?.value
        ? `<p id="scan-mfg-raw-hint" class="t-caption text-[var(--text-muted)] font-medium">${esc(t('scanMfgDetected', { date: draft.meta.mfgDate.value }, lang))}</p>`
        : '';

    const expiryCard = buildFieldCard(
        'expiryDate',
        'scanReviewExpiryLabel',
        `<input type="date" id="scan-rev-expiryDate" data-scan-field="expiryDate" value="${esc(f.expiryDate?.value || '')}" class="field">${expiryRawHint}${mfgHint}`
    );

    const stockCard = buildFieldCard(
        'stock',
        'scanReviewStockLabel',
        `<input type="number" id="scan-rev-stock" data-scan-field="stock" min="0" max="9999" value="${esc(f.stock?.value || '')}" placeholder="${esc(t('stockPlaceholder', {}, lang))}" class="field">`
    );

    let metaBoxHtml = '';
    if (draft.meta?.lot || draft.meta?.gtin) {
        metaBoxHtml = `
            <div class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] t-caption space-y-1 text-[var(--text-muted)]">
                ${draft.meta.gtin ? `<div class="flex justify-between gap-2"><span>${esc(t('scanReviewGtinLabel', {}, lang))}</span><span class="font-mono font-bold text-[var(--text-main)]" dir="ltr">${esc(draft.meta.gtin.value)}</span></div>` : ''}
                ${draft.meta.lot ? `<div class="flex justify-between gap-2"><span>${esc(t('scanReviewLotLabel', {}, lang))}</span><span class="font-mono font-bold text-[var(--text-main)]" dir="ltr">${esc(draft.meta.lot.value)}</span></div>` : ''}
            </div>`;
    }

    const regMatchedHtml = (draft.guideMatch?.method === 'registration' && draft.guideMatch?.matchedRegNumber && !draft.regConflict)
        ? `<div id="scan-reg-matched-badge" class="p-3 rounded-2xl bg-[var(--color-success-bg)] border border-[var(--color-success-border)] t-caption font-bold text-[var(--color-success)]">✅ ${esc(t('scanRegMatchBadge', {}, lang))}: <bdi dir="ltr">${esc(draft.guideMatch.matchedRegNumber)}</bdi></div>`
        : '';

    const regChoicesHeading = draft.regConflict ? t('scanRegConflictTitle', {}, lang) : t('scanRegMultipleTitle', {}, lang);
    const regChoicesHtml = (Array.isArray(draft.regChoices) && draft.regChoices.length > 1)
        ? `<div id="scan-reg-choices" class="p-3 rounded-2xl bg-[var(--color-primary-soft)] border border-[var(--border-subtle)] space-y-2">
            <div class="t-caption font-extrabold text-[var(--color-primary-text)]">${esc(regChoicesHeading)}</div>
            <div class="space-y-1.5 max-h-44 overflow-y-auto">
                ${draft.regChoices.map((c, idx) => `
                    <button type="button" data-action="scan-pick-reg-choice" data-choice-index="${idx}" class="w-full text-start p-2.5 rounded-xl bg-[var(--bg-surface)] border ${c.product?.[0] === draft.guideMatch?.matchedRegNumber ? 'border-[var(--color-primary)] ring-1 ring-[var(--color-primary)]' : 'border-[var(--border-subtle)]'}">
                        <div class="t-caption font-extrabold text-[var(--text-main)]">${esc(c.productDescription?.brandName || c.description?.title || '')}</div>
                        <div class="t-caption text-[var(--text-muted)]">${esc(c.productDescription?.dosage || '')}${c.productDescription?.form ? ` · ${esc(c.productDescription.form)}` : ''} · <bdi dir="ltr">${esc(c.product?.[0] || '')}</bdi>${c.photoIndex ? ` · ${esc(t('scanPhotoShort', { n: c.photoIndex }, lang))}` : ''}</div>
                    </button>`).join('')}
            </div>
        </div>`
        : '';

    const regNotFoundList = Array.isArray(draft.regNotFound) ? draft.regNotFound.filter(Boolean) : [];
    const regNotFoundMsg = regNotFoundList.length
        ? esc(t('scanRegNotFoundWarn', { key: '__REG_KEYS__' }, lang)).replace('__REG_KEYS__', `<bdi dir="ltr">${esc(regNotFoundList.join(', '))}</bdi>`)
        : '';
    const regNotFoundHtml = regNotFoundMsg
        ? `<div id="scan-reg-notfound" role="alert" class="p-3 rounded-2xl bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] t-caption font-bold text-[var(--color-warning)] leading-relaxed">${regNotFoundMsg}</div>`
        : '';

    const extraBrands = Array.isArray(draft.extraCandidateBrands) ? draft.extraCandidateBrands : [];
    const visibleBrands = (draft.showAllCandidateBrands && extraBrands.length)
        ? [...(draft.candidateBrands || []), ...extraBrands]
        : (draft.candidateBrands || []);
    const hasMoreBrands = !draft.showAllCandidateBrands && extraBrands.length > 0;

    const brandUnspecifiedHtml = (draft.brandUnspecified && Array.isArray(draft.candidateBrands) && draft.candidateBrands.length > 0)
        ? `<div id="scan-candidate-brands" class="p-3 rounded-2xl bg-[var(--color-primary-soft)] border border-[var(--border-subtle)] space-y-2">
            <div class="t-caption font-bold text-[var(--color-primary-text)]">${esc(t('scanBrandUnspecified', {}, lang))}</div>
            <div class="space-y-1.5 max-h-44 overflow-y-auto">
                ${visibleBrands.map((b) => `
                    <button type="button" data-action="scan-pick-brand-candidate" data-product-index="${b.productIndex}" class="w-full text-start p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--color-primary)] transition-colors">
                        <div class="t-caption font-extrabold text-[var(--text-main)]">${esc(b.brandName)}</div>
                        <div class="t-caption text-[var(--text-muted)]">${esc(b.dosage || '')}${b.laboratory ? ` · ${esc(b.laboratory)}` : ''}${b.registrationNumber ? ` · <bdi dir="ltr">${esc(b.registrationNumber)}</bdi>` : ''}</div>
                    </button>`).join('')}
            </div>
            ${hasMoreBrands ? `<button type="button" id="scan-show-more-brands-btn" data-action="scan-show-more-brands" class="w-full btn-secondary t-caption">${esc(t('scanShowMoreBrandsBtn', { count: extraBrands.length }, lang))}</button>` : ''}
        </div>`
        : '';

    let guideHtml = '';
    if (draft.guideMatch && draft.guideMatch.description) {
        const d = draft.guideMatch.description;
        const drugObj = draft.guideMatch.drug;
        const notes = (d.notes || []).filter(Boolean);
        const prodReg = draft.guideMatch.productDescription?.registrationNumber || draft.guideMatch.matchedRegNumber || '';
        const isIdentityOnly = drugObj && drugObj.descriptionSource === null;
        const bodyDetailHtml = isIdentityOnly
            ? `<div class="text-[var(--text-main)] leading-relaxed">${esc(t('drugGuideIdentityOnlyNotice', {}, lang))}</div>`
            : `${(d.classLabel && drugObj?.class && drugObj.class !== 'unclassified') ? `<div class="text-[var(--text-main)]">${esc(t('drugGuideClassLabel', {}, lang))} ${esc(d.classLabel)}</div>` : ''}
               ${d.usesText ? `<div class="text-[var(--text-main)]">${esc(t('drugGuideUsesLabel', {}, lang))} ${esc(d.usesText)}</div>` : ''}
               ${notes.length ? `<div class="text-[var(--color-warning)]">${notes.map((n) => `• ${esc(n)}`).join('<br>')}</div>` : ''}
               <p class="t-caption text-[var(--text-muted)]">${esc(t('scanGuideMatchSub', {}, lang))}</p>`;

        guideHtml = `
            <div class="p-3.5 rounded-2xl bg-[var(--color-primary-soft)] border border-[var(--border-subtle)] space-y-1.5 t-caption">
                <div class="font-extrabold text-[var(--color-primary-text)]">${esc(t('scanGuideMatchTitle', {}, lang))}</div>
                <div class="font-bold text-[var(--text-main)]">${esc(d.title)}${(d.inn && String(d.inn).trim().toLowerCase() !== String(d.title || '').trim().toLowerCase()) ? ` <span class="text-[var(--text-muted)] font-normal">(${esc(d.inn)})</span>` : ''}</div>
                ${prodReg ? `<div class="t-caption font-bold text-[var(--color-primary-text)]">${esc(t('drugGuideRegLabel', {}, lang))}: <bdi dir="ltr">${esc(prodReg)}</bdi></div>` : ''}
                ${bodyDetailHtml}
            </div>`;
    }

    const nonLatinWarnHtml = draft.ocrWarning === 'non-latin'
        ? `<div id="scan-nonlatin-warn" class="p-3 rounded-2xl bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] t-caption font-bold text-[var(--color-warning)] leading-relaxed space-y-2" role="alert">
            <div>${esc(t('scannerArabicOcrWarn', {}, lang))}</div>
            <button type="button" data-action="scan-again" data-keep-session="true" class="btn-secondary !px-3 t-caption">${esc(t('scanRetakeBtn', {}, lang))}</button>
        </div>`
        : '';

    const unrecognizedHtml = (!draft.guideMatch && draft.ocrWarning !== 'non-latin')
        ? `<div id="scan-unrecognized-box" class="p-3.5 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2.5" role="status">
            <div class="t-caption font-extrabold text-[var(--text-main)] leading-relaxed">${esc(t('scanUnrecognizedTitle', {}, lang))}</div>
            <div class="grid grid-cols-2 gap-2">
                <button type="button" data-action="scan-crop-box" class="btn-secondary t-caption !px-2">${esc(t('scanCropBoxBtn', {}, lang))}</button>
                <button type="button" data-action="scan-again" data-keep-session="true" class="btn-secondary t-caption !px-2">${esc(t('scanSecondPhotoBtn', {}, lang))}</button>
                <button type="button" data-action="scan-focus-name" class="btn-secondary t-caption !px-2">${esc(t('scanSearchByNameBtn', {}, lang))}</button>
                <button type="button" data-action="scan-manual-entry" class="btn-secondary t-caption !px-2">${esc(t('scanManualBtn', {}, lang))}</button>
            </div>
        </div>`
        : '';

    const hasAnyOtherData = Boolean(f.name?.value || regNotFoundList.length || String(draft.rawText || '').trim());
    const eanOnlyHintHtml = (!nonLatinWarnHtml && draft.parsedBarcodes?.length > 0 && !hasAnyOtherData)
        ? `<div id="scan-ean-hint" class="p-3 rounded-2xl bg-[var(--color-primary-soft)] border border-[var(--border-subtle)] t-caption text-[var(--color-primary-text)] leading-relaxed">${esc(t('scanEanOnlyHint', {}, lang))}</div>`
        : '';

    const detectionErrors = Array.isArray(draft.diag?.detectionErrors) ? draft.diag.detectionErrors : [];
    const detectionErrKey = pickDetectionErrorKey(detectionErrors);
    const detectionErrHtml = detectionErrKey
        ? `<div id="scan-detection-error-warn" role="alert" class="p-3 rounded-2xl bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] t-caption font-bold text-[var(--color-warning)] leading-relaxed">${esc(t(detectionErrKey, {}, lang))}</div>`
        : '';

    const diagErrorsRowHtml = detectionErrors.length
        ? `<div><span class="font-bold">${esc(t('scanDiagErrorsLabel', {}, lang))}</span> <span dir="ltr">${esc(detectionErrors.map((e) => `${e.engine}: ${e.message}`).join(' ; '))}</span></div>`
        : '';

    const diagPanelHtml = `
        <details id="scan-diag-panel" class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] t-caption text-[var(--text-main)]">
            <summary class="cursor-pointer font-bold text-[var(--text-main)] select-none">${esc(t('scanDiagTitle', {}, lang))}</summary>
            <div class="mt-2 space-y-2 t-caption">
                <div><span class="font-bold">${esc(t('scanDiagMethodLabel', {}, lang))}</span> <span dir="ltr">${esc(draft.diag?.method || 'none')}</span></div>
                <div><span class="font-bold">${esc(t('scanDiagScoreLabel', {}, lang))}</span> <span dir="ltr">${esc(String(Number(draft.diag?.score ?? 0).toFixed(2)))}</span></div>
                <div><span class="font-bold">${esc(t('scanDiagReasonLabel', {}, lang))}</span> <span dir="ltr">${esc(draft.diag?.reason || '—')}</span></div>
                ${diagErrorsRowHtml}
                <div><span class="font-bold">${esc(t('scanDiagOcrLabel', {}, lang))}</span></div>
                <pre dir="ltr" class="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] whitespace-pre-wrap break-words max-h-36 overflow-y-auto font-mono t-caption">${esc(draft.rawText || '—')}</pre>
            </div>
        </details>`;

    const boxPhotoAssets = (Array.isArray(scanState.sessionPhotoAssets) ? scanState.sessionPhotoAssets : []).filter(p => p && p.fullDataUrl);
    const saveBoxPhotoHtml = boxPhotoAssets.length > 0
        ? `<div id="scan-save-photo-wrap" class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-1.5">
            <label class="flex items-center gap-3 t-caption font-bold text-[var(--text-main)] min-h-[44px] cursor-pointer">
                <input type="checkbox" id="scan-save-photo-check" class="w-5 h-5 accent-[var(--color-primary)] shrink-0">
                <span data-i18n="scanSaveBoxPhotoCheck">${esc(t('scanSaveBoxPhotoCheck', {}, lang))}</span>
            </label>
            <p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(t('mediaPrivacyNotice', {}, lang))}</p>
        </div>`
        : '';

    const prescriptionNoticeHtml = `
        <div class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] t-caption text-[var(--text-main)] leading-relaxed">
            ${esc(t('scanPrescriptionNotice', {}, lang))}
        </div>`;

    body.innerHTML = sessionSlotsHtml + detectionErrHtml + nonLatinWarnHtml + unrecognizedHtml + eanOnlyHintHtml + regNotFoundHtml + regMatchedHtml + regChoicesHtml + brandUnspecifiedHtml + nameCard + strengthCard + typeCard + expiryCard + stockCard + metaBoxHtml + guideHtml + saveBoxPhotoHtml + prescriptionNoticeHtml + diagPanelHtml;
    return draft;
}

export function openScanReviewModal(draft, opts = {}) {
    scanState.draft = draft;
    renderScanReviewModal({ ...opts, draft });
    if (typeof document !== 'undefined') openModal('scan-review-modal');
}

export function closeScanReviewModal() {
    if (typeof document !== 'undefined') closeModal('scan-review-modal');
}

export function updateScanField(fieldKey, value, opts = {}) {
    if (!scanState.draft || !scanState.draft.fields) return null;
    const f = scanState.draft.fields[fieldKey];
    if (!f) return null;
    f.value = String(value ?? '');
    f.source = 'manual';
    f.confidence = 'high';
    f.photoIndex = null;

    if (typeof document !== 'undefined') {
        const lang = opts.lang || getLang();
        const card = document.getElementById(`scan-card-${fieldKey}`);
        if (card) card.className = fieldBoxClass('high');
        const metaEl = document.getElementById(`scan-meta-${fieldKey}`);
        const { metaHtml } = renderFieldMetaRow(fieldKey, f, lang);
        if (metaEl) metaEl.outerHTML = metaHtml;
        const hintEl = document.getElementById(`scan-low-hint-${fieldKey}`);
        if (hintEl) {
            hintEl.className = 'hidden';
            hintEl.innerText = '';
        }
    }
    return f;
}

export function confirmScannedMed({ explicitConfirm = false } = {}, opts = {}) {
    const lang = opts.lang || getLang();
    if (!explicitConfirm || !scanState.draft || !scanState.draft.fields) {
        return null;
    }

    const f = scanState.draft.fields;
    const readDomOrDraft = (key, fallback) => {
        if (typeof document !== 'undefined') {
            const el = document.getElementById(`scan-rev-${key}`);
            if (el) return String(el.value || '');
        }
        return String(fallback || '');
    };

    const name = readDomOrDraft('name', f.name?.value).trim();
    if (!name) {
        showToast(t('scanEnterNameWarn', {}, lang), '⚠️');
        if (typeof document !== 'undefined') document.getElementById('scan-rev-name')?.focus();
        return null;
    }

    const strength = readDomOrDraft('strength', f.strength?.value).trim();
    const rawType = readDomOrDraft('type', f.type?.value).trim();
    const type = MED_TYPES[rawType] ? rawType : 'pill';
    const rawExpiry = readDomOrDraft('expiryDate', f.expiryDate?.value).trim();
    const expiryDate = isValidYMD(rawExpiry) ? rawExpiry : '';
    const rawStock = readDomOrDraft('stock', f.stock?.value).trim();
    const stock = rawStock !== '' && Number.isFinite(Number(rawStock))
        ? String(Math.max(0, Math.round(Number(rawStock))))
        : '';

    const savePhotoChk = typeof document !== 'undefined' ? document.getElementById('scan-save-photo-check') : null;
    const saveBoxPhoto = opts.saveBoxPhoto !== undefined ? Boolean(opts.saveBoxPhoto) : Boolean(savePhotoChk && savePhotoChk.checked);
    const availableAssets = (Array.isArray(scanState.sessionPhotoAssets) ? scanState.sessionPhotoAssets : [])
        .filter(p => p && p.fullDataUrl)
        .slice(0, MAX_MEDIA_PER_ITEM);
    const boxPhotos = saveBoxPhoto ? availableAssets : [];

    const payload = {
        name,
        strength,
        type,
        expiryDate,
        stock,
        ...(saveBoxPhoto && boxPhotos.length > 0 ? { saveBoxPhoto: true, boxPhotos } : {})
    };
    closeScanReviewModal();
    scanState.sessionPhotos = [null, null, null];
    scanState.sessionPhotoAssets = [null, null, null];
    scanState.activeSlotIndex = 0;

    const addFn = opts.onConfirmAdd || openAddFromScan;
    addFn(payload);
    return payload;
}

export function scanAnotherBox(opts = {}) {
    if (opts.keepSession) {
        return addAnotherPhotoToSession(opts);
    }
    resetScanSession();
    closeScanReviewModal();
    openScannerCapture(opts);
    return 0;
}

export function openManualEntryFromScanner(opts = {}) {
    closeScannerCapture();
    closeScanReviewModal();
    const openFn = opts.onManualAdd || openAddModal;
    openFn();
}

export function buildScanGuideSuggestions(guide, query, lang = getLang()) {
    const q = String(query || '').trim();
    if (!guide || q.length < 2) return [];
    const results = [];
    const seen = new Set();

    for (const hit of searchProducts(guide, q, 6)) {
        const pIdx = (hit.drug.products || []).indexOf(hit.product);
        const pd = describeProduct(guide, hit.product);
        const desc = describeDrug(guide, hit.drug, lang);
        const key = `${hit.drug.id}|${pd.brandName}|${pd.dosage}|${pd.form}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
            drugId: hit.drug.id,
            productIndex: pIdx,
            title: pd.brandName || desc.title,
            sub: `${desc.title}${pd.dosage ? ` · ${pd.dosage}` : ''}${pd.form ? ` · ${pd.form}` : ''}`
        });
        if (results.length >= 6) return results;
    }

    for (const drug of searchDrugs(guide, q, 6)) {
        const desc = describeDrug(guide, drug, lang);
        const key = `${drug.id}|substance`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
            drugId: drug.id,
            productIndex: -1,
            title: desc.title,
            sub: `${desc.inn || ''}${drug.brands?.[0] ? ` · ${drug.brands.slice(0, 2).join(', ')}` : ''}`.replace(/^\s*·\s*/, '')
        });
        if (results.length >= 6) break;
    }
    return results;
}

export function renderScanGuideSuggestions(query, { guide = dgState.guide, lang = getLang(), showEmpty = false } = {}) {
    const box = typeof document !== 'undefined' ? document.getElementById('scan-guide-quick-results') : null;
    if (!box) return [];
    const q = String(query || '').trim();
    if (!guide || q.length < 2) {
        box.innerHTML = '';
        box.classList.add('hidden');
        return [];
    }
    const items = buildScanGuideSuggestions(guide, q, lang);
    if (!items.length) {
        if (!showEmpty) {
            box.innerHTML = '';
            box.classList.add('hidden');
            return [];
        }
        box.innerHTML = `<p class="t-caption text-[var(--text-muted)] px-1">${esc(t('scanGuideQuickPickEmpty', {}, lang))}</p>`;
        box.classList.remove('hidden');
        return [];
    }
    box.innerHTML = `
        <div class="t-caption font-bold text-[var(--color-primary-text)] px-1">${esc(t('scanGuideQuickPickTitle', {}, lang))}</div>
        <div class="space-y-1 max-h-44 overflow-y-auto">
            ${items.map((it) => `
                <button type="button" data-action="scan-pick-guide-item" data-drug-id="${esc(it.drugId)}" data-product-index="${it.productIndex}" class="w-full text-start p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--color-primary)] transition-colors">
                    <div class="t-caption font-extrabold text-[var(--text-main)]">${esc(it.title)}</div>
                    ${it.sub ? `<div class="t-caption text-[var(--text-muted)]">${esc(it.sub)}</div>` : ''}
                </button>`).join('')}
        </div>`;
    box.classList.remove('hidden');
    return items;
}

export async function lookupScanGuideFromInput(opts = {}) {
    const lang = opts.lang || getLang();
    const input = typeof document !== 'undefined' ? document.getElementById('scan-rev-name') : null;
    const query = String(input?.value || scanState.draft?.fields?.name?.value || '').trim();
    const guide = await resolveLocalGuide(opts);
    return renderScanGuideSuggestions(query, { guide, lang, showEmpty: true });
}

function applySelectedProductToDraft(draft, {
    drug,
    description,
    productDescription,
    fieldSource,
    photoIndex = null,
    clearRegChoices = false
}) {
    draft.brandUnspecified = false;
    draft.candidateBrands = [];
    draft.extraCandidateBrands = [];
    draft.showAllCandidateBrands = false;
    draft.regConflict = false;
    draft.regNotFound = [];
    if (clearRegChoices) draft.regChoices = [];

    const chosenName = productDescription?.brandName || description?.title || drug?.inn || '';
    draft.fields.name = {
        value: String(chosenName),
        source: fieldSource,
        confidence: 'high',
        photoIndex
    };

    const guideDosage = productDescription?.dosage ? String(productDescription.dosage).trim() : '';
    const existingStrength = String(draft.fields.strength?.value || '').trim();
    if (guideDosage && (hasClinicalUnit(guideDosage) || !hasClinicalUnit(existingStrength))) {
        draft.fields.strength = {
            value: guideDosage,
            source: fieldSource,
            confidence: hasClinicalUnit(guideDosage) ? 'high' : 'low',
            photoIndex
        };
    }

    const guessedType = guessMedTypeFromText(productDescription?.form || '', drug?.forms?.[0]?.type || draft.fields.type?.value || 'pill');
    draft.fields.type = {
        value: MED_TYPES[guessedType] ? guessedType : 'pill',
        source: fieldSource,
        confidence: 'high',
        photoIndex
    };

    if (!String(draft.fields.stock?.value || '').trim() && productDescription?.packaging) {
        const packExtracted = extractPackStockFromText(productDescription.packaging);
        if (packExtracted.value) {
            draft.fields.stock = {
                value: packExtracted.value,
                source: 'guide',
                confidence: 'low',
                photoIndex
            };
        }
    }
}

export function applyScanGuideSuggestion(drugId, productIndex = -1, opts = {}) {
    const draft = scanState.draft;
    const guide = opts.guide || dgState.guide;
    const lang = opts.lang || getLang();
    if (!draft || !draft.fields || !guide || !Array.isArray(guide.drugs)) return null;

    const drug = guide.drugs.find((d) => d.id === drugId);
    if (!drug) return null;

    const pIdx = Number(productIndex);
    const product = Number.isInteger(pIdx) && pIdx >= 0 && Array.isArray(drug.products) ? drug.products[pIdx] || null : null;
    const description = describeDrug(guide, drug, lang);
    const productDescription = product ? describeProduct(guide, product) : null;

    draft.guideMatch = {
        drug,
        matchedProduct: product,
        description,
        productDescription,
        score: 0.95,
        confidence: 'high',
        method: product ? 'brand' : 'substance'
    };
    draft.diag = {
        method: product ? 'brand' : 'substance',
        score: 0.95,
        reason: 'user-picked-guide',
        matchedRegNumber: productDescription?.registrationNumber || null
    };

    applySelectedProductToDraft(draft, {
        drug,
        description,
        productDescription,
        fieldSource: 'guide',
        photoIndex: null,
        clearRegChoices: true
    });

    renderScanReviewModal({ ...opts, draft, lang });
    return draft;
}

export function selectRegChoice(choiceIndex, opts = {}) {
    const draft = scanState.draft;
    const lang = opts.lang || getLang();
    if (!draft || !Array.isArray(draft.regChoices)) return null;
    const choice = draft.regChoices[Number(choiceIndex)];
    if (!choice) return null;

    const guide = opts.guide || dgState.guide;
    const product = choice.product;
    const productDescription = choice.productDescription || (guide && product ? describeProduct(guide, product) : null);
    const description = choice.description || (guide && choice.drug ? describeDrug(guide, choice.drug, lang) : null);

    draft.guideMatch = {
        drug: choice.drug,
        matchedProduct: product,
        description,
        productDescription,
        score: 1,
        confidence: 'high',
        method: 'registration',
        matchReason: choice.exact ? 'registration-exact' : 'registration-key',
        matchedRegNumber: product?.[0] || choice.key,
        matchedRegKey: choice.key,
        exactReg: choice.exact,
        regChoices: draft.regChoices,
        regNotFound: [],
        photoIndex: choice.photoIndex || null
    };
    draft.diag = {
        method: 'registration',
        score: 1,
        reason: choice.exact ? 'registration-exact' : 'registration-key',
        matchedRegNumber: product?.[0] || choice.key
    };

    applySelectedProductToDraft(draft, {
        drug: choice.drug,
        description,
        productDescription,
        fieldSource: 'reg',
        photoIndex: choice.photoIndex || null,
        clearRegChoices: false
    });

    renderScanReviewModal({ ...opts, draft, lang });
    return draft;
}

export function refreshOpenScannerModals(lang = getLang(), opts = {}) {
    if (typeof document === 'undefined') return;
    const captureModal = document.getElementById('scanner-capture-modal');
    if (captureModal && !captureModal.classList.contains('hidden')) {
        syncCaptureSessionUI(lang);
        if (scanState.busy) setCaptureBusyUI(true, lang);
    }
    const cropModal = document.getElementById('scan-crop-modal');
    if (cropModal && !cropModal.classList.contains('hidden') && scanState.pendingCrop) {
        const instEl = document.getElementById('scan-crop-instructions');
        if (instEl) {
            const key = scanState.pendingCrop.instructionsKey || (scanState.pendingCrop.mode === 'media' ? 'medPhotoCropInstructions' : 'scanCropInstructions');
            instEl.innerText = t(key, {}, lang);
        }
    }
    const reviewModal = document.getElementById('scan-review-modal');
    if (reviewModal && !reviewModal.classList.contains('hidden') && scanState.draft) {
        const guide = opts.guide || dgState.guide;
        if (guide && scanState.draft.guideMatch?.drug) {
            scanState.draft.guideMatch.description = describeDrug(guide, scanState.draft.guideMatch.drug, lang);
        }
        renderScanReviewModal({ ...opts, draft: scanState.draft, lang });
    }
}

export function selectCandidateBrand(productIndex, opts = {}) {
    const draft = scanState.draft;
    if (!draft || !draft.guideMatch || !draft.guideMatch.drug) return null;
    return applyScanGuideSuggestion(draft.guideMatch.drug.id, Number(productIndex), opts);
}

export function showMoreCandidateBrands(opts = {}) {
    const draft = scanState.draft;
    if (!draft || !Array.isArray(draft.extraCandidateBrands) || !draft.extraCandidateBrands.length) return null;
    draft.showAllCandidateBrands = true;
    renderScanReviewModal({ ...opts, draft });
    return draft;
}

export function cropBoxFromReview(opts = {}) {
    const lang = opts.lang || getLang();
    closeScanReviewModal();
    openScannerCapture(opts);
    showToast(t('scanCropHintToast', {}, lang), '📷');
}

export function focusNameLookupFromReview(opts = {}) {
    if (typeof document === 'undefined') return null;
    const input = document.getElementById('scan-rev-name');
    if (input && typeof input.focus === 'function') {
        input.focus();
        input.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }
    if (input && String(input.value || '').trim().length >= 2) {
        return lookupScanGuideFromInput(opts);
    }
    return null;
}
