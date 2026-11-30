export const MEDIA_DB_NAME = 'wellness_media';
export const MEDIA_DB_VERSION = 1;
export const MEDIA_STORE_NAME = 'media';
export const MAX_MEDIA_PER_ITEM = 3;
export const MAX_MEDIA_DIM = 1024;
export const THUMB_DIM = 256;
export const MEDIA_QUALITY = 0.7;
export const MAX_MEDIA_JSON_BYTES = 35000000;
export const VALID_MEDIA_OWNER_TYPES = ['med', 'note'];

const UNSAFE_KEYS = ['__proto__', 'constructor', 'prototype'];

function isPlainObj(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
    for (const uk of UNSAFE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(x, uk)) return false;
    }
    return true;
}

export function ownerCompositeKey(ownerType, ownerId) {
    return `${String(ownerType || '')}:${String(ownerId || '')}`;
}

export function computeScaledDimensions(width, height, maxDim = MAX_MEDIA_DIM) {
    const w = Number(width);
    const h = Number(height);
    const limit = Number(maxDim);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || !Number.isFinite(limit) || limit <= 0) {
        return { width: 0, height: 0 };
    }
    if (w <= limit && h <= limit) {
        return { width: Math.round(w), height: Math.round(h) };
    }
    const scale = Math.min(limit / w, limit / h);
    return {
        width: Math.max(1, Math.round(w * scale)),
        height: Math.max(1, Math.round(h * scale))
    };
}

export function estimateDataUrlBytes(dataUrl) {
    const str = String(dataUrl || '');
    if (!str) return 0;
    const comma = str.indexOf(',');
    if (comma < 0) return str.length;
    const payload = str.slice(comma + 1);
    const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function formatMediaSize(bytes, lang = 'ar') {
    const n = Math.max(0, Number(bytes) || 0);
    if (n === 0) {
        return lang === 'fr' ? '0 Ko' : lang === 'en' ? '0 KB' : '0 ك.ب';
    }
    if (n < 1024) {
        return lang === 'fr' ? `${n} o` : lang === 'en' ? `${n} B` : `${n} بايت`;
    }
    if (n < 1024 * 1024) {
        const kb = Math.max(1, Math.round(n / 1024));
        return lang === 'fr' ? `${kb} Ko` : lang === 'en' ? `${kb} KB` : `${kb} ك.ب`;
    }
    const mb = (n / (1024 * 1024)).toFixed(1);
    return lang === 'fr' ? `${mb} Mo` : lang === 'en' ? `${mb} MB` : `${mb} م.ب`;
}

export function isValidImageDataUrl(val) {
    if (typeof val !== 'string') return false;
    if (val.length < 24 || val.length > 3000000) return false;
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(val);
}

function normalizeMediaRecord(input) {
    if (!isPlainObj(input)) return null;
    const ownerType = String(input.ownerType || '').trim();
    const ownerId = String(input.ownerId || '').trim();
    if (!VALID_MEDIA_OWNER_TYPES.includes(ownerType) || !ownerId || ownerId.length > 120) return null;
    if (!isValidImageDataUrl(input.fullDataUrl)) return null;
    const thumbDataUrl = isValidImageDataUrl(input.thumbDataUrl) ? input.thumbDataUrl : input.fullDataUrl;
    const id = typeof input.id === 'string' && input.id.trim() && input.id.length <= 140
        ? input.id.trim()
        : `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const width = Number.isFinite(Number(input.width)) && Number(input.width) > 0 ? Math.round(Number(input.width)) : undefined;
    const height = Number.isFinite(Number(input.height)) && Number(input.height) > 0 ? Math.round(Number(input.height)) : undefined;
    const computedBytes = estimateDataUrlBytes(input.fullDataUrl) + (thumbDataUrl === input.fullDataUrl ? 0 : estimateDataUrlBytes(thumbDataUrl));
    const bytes = Number.isFinite(Number(input.bytes)) && Number(input.bytes) > 0 ? Math.round(Number(input.bytes)) : computedBytes;
    const createdAt = Number.isFinite(Number(input.createdAt)) && Number(input.createdAt) > 0 ? Math.round(Number(input.createdAt)) : Date.now();
    return {
        id,
        ownerType,
        ownerId,
        ownerKey: ownerCompositeKey(ownerType, ownerId),
        fullDataUrl: input.fullDataUrl,
        thumbDataUrl,
        mime: typeof input.mime === 'string' && input.mime.startsWith('image/') ? input.mime : 'image/jpeg',
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        bytes,
        createdAt
    };
}

export function validateBackupMediaItems(items) {
    if (!Array.isArray(items) || items.length > 500) return null;
    const clean = [];
    const perOwnerCount = new Map();
    for (const raw of items) {
        const norm = normalizeMediaRecord(raw);
        if (!norm) return null;
        const nextCount = (perOwnerCount.get(norm.ownerKey) || 0) + 1;
        if (nextCount > MAX_MEDIA_PER_ITEM) return null;
        perOwnerCount.set(norm.ownerKey, nextCount);
        clean.push(norm);
    }
    return clean;
}

export function createMemoryMediaAdapter(initial = []) {
    const records = new Map();
    if (Array.isArray(initial)) {
        for (const item of initial) {
            const norm = normalizeMediaRecord(item);
            if (norm) records.set(norm.id, norm);
        }
    }
    return {
        async getAll() {
            return Array.from(records.values())
                .map(x => ({ ...x }))
                .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        },
        async getByOwner(ownerType, ownerId) {
            const ok = ownerCompositeKey(ownerType, ownerId);
            return Array.from(records.values())
                .filter(x => x.ownerKey === ok)
                .map(x => ({ ...x }))
                .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        },
        async put(item) {
            const norm = normalizeMediaRecord(item);
            if (!norm) throw new Error('Invalid media item');
            records.set(norm.id, norm);
            return { ...norm };
        },
        async deleteById(id) {
            return records.delete(String(id || ''));
        },
        async deleteByOwner(ownerType, ownerId) {
            const ok = ownerCompositeKey(ownerType, ownerId);
            let removed = 0;
            for (const [k, v] of records.entries()) {
                if (v.ownerKey === ok) {
                    records.delete(k);
                    removed++;
                }
            }
            return removed;
        },
        async clear() {
            records.clear();
        }
    };
}

function getIndexedDB(idbRef) {
    if (idbRef !== undefined) return idbRef;
    return typeof indexedDB !== 'undefined' ? indexedDB : null;
}

export function createIdbMediaAdapter(idbRef) {
    let dbPromise = null;

    function openMediaDB() {
        if (dbPromise) return dbPromise;
        const idb = getIndexedDB(idbRef);
        if (!idb) return Promise.resolve(null);
        dbPromise = new Promise((resolve) => {
            try {
                const req = idb.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
                req.onupgradeneeded = (e) => {
                    const db = e.target.result;
                    let store;
                    if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
                        store = db.createObjectStore(MEDIA_STORE_NAME, { keyPath: 'id' });
                    } else {
                        store = req.transaction.objectStore(MEDIA_STORE_NAME);
                    }
                    if (!store.indexNames.contains('ownerKey')) {
                        store.createIndex('ownerKey', 'ownerKey', { unique: false });
                    }
                };
                req.onsuccess = (e) => resolve(e.target.result);
                req.onerror = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
        return dbPromise;
    }

    return {
        async getAll() {
            const db = await openMediaDB();
            if (!db) return [];
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
                    const req = tx.objectStore(MEDIA_STORE_NAME).getAll();
                    req.onsuccess = () => {
                        const rows = Array.isArray(req.result) ? req.result : [];
                        rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
                        resolve(rows);
                    };
                    req.onerror = () => resolve([]);
                } catch {
                    resolve([]);
                }
            });
        },
        async getByOwner(ownerType, ownerId) {
            const db = await openMediaDB();
            if (!db) return [];
            const ok = ownerCompositeKey(ownerType, ownerId);
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
                    const store = tx.objectStore(MEDIA_STORE_NAME);
                    const idx = store.index('ownerKey');
                    const req = idx.getAll(ok);
                    req.onsuccess = () => {
                        const rows = Array.isArray(req.result) ? req.result : [];
                        rows.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
                        resolve(rows);
                    };
                    req.onerror = () => resolve([]);
                } catch {
                    resolve([]);
                }
            });
        },
        async put(item) {
            const norm = normalizeMediaRecord(item);
            if (!norm) throw new Error('Invalid media item');
            const db = await openMediaDB();
            if (!db) return norm;
            return new Promise((resolve, reject) => {
                try {
                    const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
                    tx.objectStore(MEDIA_STORE_NAME).put(norm);
                    tx.oncomplete = () => resolve(norm);
                    tx.onerror = () => reject(new Error('Failed to write media'));
                } catch (err) {
                    reject(err);
                }
            });
        },
        async deleteById(id) {
            const db = await openMediaDB();
            if (!db) return false;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
                    tx.objectStore(MEDIA_STORE_NAME).delete(String(id || ''));
                    tx.oncomplete = () => resolve(true);
                    tx.onerror = () => resolve(false);
                } catch {
                    resolve(false);
                }
            });
        },
        async deleteByOwner(ownerType, ownerId) {
            const rows = await this.getByOwner(ownerType, ownerId);
            if (!rows.length) return 0;
            const db = await openMediaDB();
            if (!db) return 0;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
                    const store = tx.objectStore(MEDIA_STORE_NAME);
                    for (const row of rows) {
                        store.delete(row.id);
                    }
                    tx.oncomplete = () => resolve(rows.length);
                    tx.onerror = () => resolve(0);
                } catch {
                    resolve(0);
                }
            });
        },
        async clear() {
            const db = await openMediaDB();
            if (!db) return;
            return new Promise((resolve) => {
                try {
                    const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
                    tx.objectStore(MEDIA_STORE_NAME).clear();
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => resolve();
                } catch {
                    resolve();
                }
            });
        }
    };
}

export function createMediaRepo(adapter = createIdbMediaAdapter()) {
    return {
        async listByOwner(ownerType, ownerId) {
            if (!VALID_MEDIA_OWNER_TYPES.includes(ownerType) || !ownerId) return [];
            return adapter.getByOwner(ownerType, ownerId);
        },
        async listAll() {
            return adapter.getAll();
        },
        async countByOwner(ownerType, ownerId) {
            const items = await this.listByOwner(ownerType, ownerId);
            return items.length;
        },
        async addMedia(input) {
            const norm = normalizeMediaRecord(input);
            if (!norm) {
                const err = new Error('INVALID_MEDIA_RECORD');
                err.code = 'INVALID_MEDIA_RECORD';
                throw err;
            }
            const existing = await adapter.getByOwner(norm.ownerType, norm.ownerId);
            if (existing.length >= MAX_MEDIA_PER_ITEM) {
                const err = new Error('MAX_MEDIA_REACHED');
                err.code = 'MAX_MEDIA_REACHED';
                throw err;
            }
            return adapter.put(norm);
        },
        async deleteById(id) {
            if (!id) return false;
            return adapter.deleteById(id);
        },
        async deleteByOwner(ownerType, ownerId) {
            if (!VALID_MEDIA_OWNER_TYPES.includes(ownerType) || !ownerId) return 0;
            return adapter.deleteByOwner(ownerType, ownerId);
        },
        async estimateStats() {
            const all = await adapter.getAll();
            let totalBytes = 0;
            for (const item of all) {
                totalBytes += Number(item.bytes) || (estimateDataUrlBytes(item.fullDataUrl) + estimateDataUrlBytes(item.thumbDataUrl));
            }
            return {
                count: all.length,
                totalBytes
            };
        },
        async exportAll() {
            return adapter.getAll();
        },
        async restoreAll(items, { replace = true } = {}) {
            const clean = validateBackupMediaItems(items);
            if (!clean) {
                throw new Error('INVALID_BACKUP_MEDIA');
            }
            if (replace) {
                await adapter.clear();
            }
            for (const item of clean) {
                await adapter.put(item);
            }
            return clean.length;
        },
        async clearAll() {
            await adapter.clear();
        }
    };
}

export const defaultMediaRepo = createMediaRepo();

// Fast synchronous lookup cache for rendering lists & cards without async flicker
const mediaCache = new Map();

export function clearMediaCache() {
    mediaCache.clear();
}

export async function hydrateMediaCache(repo = defaultMediaRepo) {
    const all = await repo.listAll();
    mediaCache.clear();
    for (const item of all) {
        const ok = ownerCompositeKey(item.ownerType, item.ownerId);
        const bucket = mediaCache.get(ok) || [];
        bucket.push(item);
        mediaCache.set(ok, bucket);
    }
    return all;
}

export function getCachedMediaForOwner(ownerType, ownerId) {
    const ok = ownerCompositeKey(ownerType, ownerId);
    const list = mediaCache.get(ok) || [];
    return list.slice();
}

export function getCachedPrimaryThumb(ownerType, ownerId) {
    const list = getCachedMediaForOwner(ownerType, ownerId);
    if (!list.length) return '';
    return list[0].thumbDataUrl || list[0].fullDataUrl || '';
}

export function upsertCachedMedia(item) {
    if (!item || !item.ownerType || !item.ownerId) return;
    const ok = ownerCompositeKey(item.ownerType, item.ownerId);
    const existing = (mediaCache.get(ok) || []).filter(x => x.id !== item.id);
    existing.push(item);
    existing.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    mediaCache.set(ok, existing);
}

export function removeCachedMedia(id, ownerType, ownerId) {
    if (ownerType && ownerId) {
        const ok = ownerCompositeKey(ownerType, ownerId);
        const list = (mediaCache.get(ok) || []).filter(x => x.id !== id);
        if (list.length) mediaCache.set(ok, list);
        else mediaCache.delete(ok);
        return;
    }
    for (const [ok, list] of mediaCache.entries()) {
        const next = list.filter(x => x.id !== id);
        if (next.length !== list.length) {
            if (next.length) mediaCache.set(ok, next);
            else mediaCache.delete(ok);
        }
    }
}

export function removeCachedOwnerMedia(ownerType, ownerId) {
    mediaCache.delete(ownerCompositeKey(ownerType, ownerId));
}

function loadImageElement(src) {
    return new Promise((resolve, reject) => {
        if (typeof Image === 'undefined') {
            reject(new Error('Image API unavailable'));
            return;
        }
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = (err) => reject(err || new Error('Image load failed'));
        img.src = src;
    });
}

function drawResizedDataUrl(img, targetW, targetH, quality) {
    if (typeof document === 'undefined') {
        throw new Error('Canvas unavailable');
    }
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    canvas.width = 0;
    canvas.height = 0;
    return dataUrl;
}

export async function resizeImageToMediaPayloads(
    source,
    { maxDim = MAX_MEDIA_DIM, thumbDim = THUMB_DIM, quality = MEDIA_QUALITY } = {}
) {
    let img = null;
    let objectUrl = '';
    try {
        if (source && typeof source === 'object' && ('naturalWidth' in source || 'width' in source) && typeof source.tagName === 'string') {
            img = source;
        } else if (typeof Blob !== 'undefined' && source instanceof Blob) {
            if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
                objectUrl = URL.createObjectURL(source);
                img = await loadImageElement(objectUrl);
            } else if (typeof FileReader !== 'undefined') {
                const srcUrl = await new Promise((resolve, reject) => {
                    const r = new FileReader();
                    r.onload = () => resolve(String(r.result || ''));
                    r.onerror = () => reject(new Error('File read failed'));
                    r.readAsDataURL(source);
                });
                img = await loadImageElement(srcUrl);
            }
        } else if (typeof source === 'string' && source) {
            img = await loadImageElement(source);
        }

        if (!img) throw new Error('Unsupported image source');
        const natW = Math.max(1, Number(img.naturalWidth || img.width || 0));
        const natH = Math.max(1, Number(img.naturalHeight || img.height || 0));
        const fullDims = computeScaledDimensions(natW, natH, maxDim);
        const thumbDims = computeScaledDimensions(natW, natH, thumbDim);
        if (!fullDims.width || !fullDims.height) throw new Error('Invalid image dimensions');

        const fullDataUrl = drawResizedDataUrl(img, fullDims.width, fullDims.height, quality);
        const thumbDataUrl = drawResizedDataUrl(img, thumbDims.width, thumbDims.height, quality);
        const bytes = estimateDataUrlBytes(fullDataUrl) + estimateDataUrlBytes(thumbDataUrl);
        return {
            fullDataUrl,
            thumbDataUrl,
            width: fullDims.width,
            height: fullDims.height,
            mime: 'image/jpeg',
            bytes
        };
    } finally {
        if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(objectUrl);
        }
    }
}

export function getCapacitorCameraPlugin(pluginsOverride) {
    if (pluginsOverride && pluginsOverride.Camera) return pluginsOverride.Camera;
    return (typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Camera) || null;
}

export async function captureMediaViaCapacitor(source = 'PHOTOS', pluginsOverride, { rawOnly = false } = {}) {
    const Camera = getCapacitorCameraPlugin(pluginsOverride);
    if (!Camera || typeof Camera.getPhoto !== 'function') {
        return { fallbackWeb: true, payload: null };
    }
    const camSource = source === 'CAMERA' ? 'CAMERA' : 'PHOTOS';
    const photo = await Camera.getPhoto({
        quality: 85,
        allowEditing: false,
        resultType: 'dataUrl',
        source: camSource,
        saveToGallery: false,
        correctOrientation: true
    });
    const imgSrc = photo?.dataUrl || photo?.webPath || photo?.path || photo?.uri || '';
    if (!imgSrc) {
        return { cancelled: true, payload: null };
    }
    if (rawOnly) {
        return { rawSrc: imgSrc, payload: null };
    }
    const payload = await resizeImageToMediaPayloads(imgSrc);
    return { payload };
}
