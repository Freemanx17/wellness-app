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
