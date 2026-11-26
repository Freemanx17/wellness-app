// Local drug guide: bundled offline copy + optional signed update with rollback.
// Isolation rule: this module uses its OWN IndexedDB database and never reads or writes
// localStorage / user keys (meds, schedules, logs). Backups and restores never touch it.

export const DRUG_GUIDE_BUNDLED_URL = 'assets/data/drug-guide.json';
export const DRUG_GUIDE_BUNDLED_MANIFEST_URL = 'assets/data/latest.json'; // tiny file: lets us compare versions without parsing the big guide
// Fixed URL you control (GitHub Pages). Leave empty to disable online updates.
export const DRUG_GUIDE_MANIFEST_URL = 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json';
// ECDSA P-256 public key (JWK) printed by scripts/gen-drug-guide-keys.mjs. Without it updates are refused.
export const DRUG_GUIDE_PUBLIC_KEY = {"kty":"EC","x":"aFy24YExm6SnTB9d4_FCaM4Jfhovvg3Y8H9fk1KqO3E","y":"6gkzdbUnm2J2pgU-qLWrkKV85kXvDFDy3v_r0vk7AjM","crv":"P-256"}

const DB_NAME = 'wellness_drug_guide';
const STORE = 'guide';
const MIN_COUNT = 100;
const FETCH_TIMEOUT_MS = 15000;

/* ---------- pure helpers (testable in Node) ---------- */

export function canonical(v) {
    if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
    if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
    return JSON.stringify(v);
}

const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function sha256Hex(text) {
    return toHex(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

export function compareVersions(a, b) {
    const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
    const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d > 0 ? 1 : -1;
    }
    return 0;
}

export function validateGuideShape(g) {
    if (!g || typeof g !== 'object') return false;
    if (!g.meta || g.meta.schema !== 1 || typeof g.meta.version !== 'string') return false;
    if (!g.dictionaries || !Array.isArray(g.drugs) || g.drugs.length < MIN_COUNT) return false;
    const ids = new Set();
    for (const d of g.drugs) {
        if (!d || typeof d.id !== 'string' || ids.has(d.id) || !d.name || typeof d.name.ar !== 'string') return false;
        if (!Array.isArray(d.forms) || !Array.isArray(d.uses) || !Array.isArray(d.flags)) return false;
        ids.add(d.id);
    }
    return true;
}

/** Recomputes the checksum stored in meta and compares it (and the manifest value if given). */
export async function verifyIntegrity(guide, expectedSha256) {
    if (!validateGuideShape(guide)) return false;
    const actual = await sha256Hex(canonical({ dictionaries: guide.dictionaries, drugs: guide.drugs }));
    if (actual !== guide.meta.checksum?.value) return false;
    return expectedSha256 ? actual === expectedSha256 : true;
}

export async function verifySignature(manifest, publicKeyJwk = DRUG_GUIDE_PUBLIC_KEY) {
    if (!publicKeyJwk || !manifest?.signature) return false; // fail closed
    try {
        const key = await globalThis.crypto.subtle.importKey('jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
        const data = new TextEncoder().encode(`${manifest.version}|${manifest.sha256}`);
        return await globalThis.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, fromB64(manifest.signature), data);
    } catch {
        return false;
    }
}

const LANGS = { ar: 0, fr: 1, en: 2 };
const lx = (arr, lang) => (arr ? arr[LANGS[lang] ?? 0] : '');
const norm = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').trim();

export function searchDrugs(guide, query, limit = 12) {
    const tokens = norm(query).split(/\s+/).filter(Boolean);
    if (!tokens.length || !guide) return [];
    const scored = [];
    for (const d of guide.drugs) {
        const hay = d.q;
        if (!tokens.every((t) => hay.includes(t))) continue;
        const starts = tokens.some((t) => hay.startsWith(t) || hay.includes(' ' + t));
        scored.push([starts ? 0 : 1, d]);
    }
    return scored.sort((a, b) => a[0] - b[0]).slice(0, limit).map((x) => x[1]);
}

/** Display model. Never states that "there is no interaction"; the guide has no interaction check. */
export function describeDrug(guide, drug, lang = 'ar') {
    const dict = guide.dictionaries;
    return {
        id: drug.id,
        title: drug.name[lang] || drug.name.fr || drug.name.en || drug.inn,
        inn: drug.inn,
        brands: drug.brands,
        classLabel: lx(dict.classes[drug.class], lang),
        usesText: drug.uses.map((u) => lx(dict.uses[u], lang)).join(' · '),
        statusLabel: lx(dict.status[drug.status], lang),
        forms: drug.forms,
        notes: drug.flags.map((f) => lx(dict.flags[f], lang)),
        disclaimer: guide.meta.disclaimer[lang] || guide.meta.disclaimer.en,
        version: guide.meta.version,
        reviewed: drug.reviewStatus === 'reviewed',
        described: drug.descriptionSource === 'ai-assisted',
        productCount: drug.products?.length ?? 0,
    };
}

/** Product-level search (brand name or registration number) over every presentation. Returns [{drug, product}]. */
export function searchProducts(guide, query, limit = 20) {
    const q = String(query).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
    if (q.length < 2 || !guide) return [];
    const out = [];
    for (const drug of guide.drugs) {
        for (const p of drug.products || []) {
            if (p[1].toLowerCase().includes(q) || p[0].toLowerCase().replace(/\s+/g, '').includes(q.replace(/\s+/g, ''))) {
                out.push({ drug, product: p });
                if (out.length >= limit) return out;
            }
        }
    }
    return out;
}

/** Readable view of one product row (field order is documented in guide.dictionaries.productFields). */
export function describeProduct(guide, p) {
    const refs = guide.dictionaries.refs;
    return {
        registrationNumber: p[0], brandName: p[1], form: refs.forms[p[2]], dosage: p[3], packaging: p[4],
        laboratory: refs.labs[p[5]], country: refs.countries[p[6]], type: p[7], origin: p[8], list: p[9],
        retail: p[10] === 1, hospital: p[11] === 1,
    };
}

/* ---------- storage (own IndexedDB, atomic swap, rollback) ---------- */

function openDB() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'));
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}
const idbGet = (db, key) => new Promise((res, rej) => { const r = db.transaction(STORE).objectStore(STORE).get(key); r.onsuccess = () => res(r.result ?? null); r.onerror = () => rej(r.error); });

/** One transaction: previous := current, current := next. All-or-nothing. */
async function swapIn(next) {
    const db = await openDB();
    try {
        const cur = await idbGet(db, 'current');
        await new Promise((res, rej) => {
            const tx = db.transaction(STORE, 'readwrite');
            const st = tx.objectStore(STORE);
            if (cur) st.put(cur, 'previous');
            st.put(next, 'current');
            tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
        });
    } finally { db.close(); }
}

export async function rollbackDrugGuide() {
    const db = await openDB();
    try {
        const [cur, prev] = [await idbGet(db, 'current'), await idbGet(db, 'previous')];
        if (!prev) return false;
        await new Promise((res, rej) => {
            const tx = db.transaction(STORE, 'readwrite');
            const st = tx.objectStore(STORE);
            st.put(prev, 'current'); if (cur) st.put(cur, 'previous');
            tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
        });
        return true;
    } finally { db.close(); }
}

async function fetchJSON(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
        const r = await fetch(url, { cache: 'no-store', signal: ctl.signal });
        if (!r.ok) throw new Error(`http-${r.status}`);
        return await r.json();
    } finally { clearTimeout(timer); }
}

/** Offline-first: updated copy if valid, otherwise the bundled copy. */
export async function loadDrugGuide() {
    let stored = null;
    try {
        const db = await openDB();
        const cur = await idbGet(db, 'current'); db.close();
        if (cur && await verifyIntegrity(cur)) stored = cur;
    } catch { /* ignore: fall back to bundled */ }
    if (stored) {
        // After an app update the bundled copy may be newer than a previously downloaded one.
        let bundledVersion = null;
        try { bundledVersion = (await fetchJSON(DRUG_GUIDE_BUNDLED_MANIFEST_URL)).version; } catch { /* keep stored */ }
        if (!bundledVersion || compareVersions(stored.meta.version, bundledVersion) >= 0) return stored;
    }
    return fetchJSON(DRUG_GUIDE_BUNDLED_URL);
}

/**
 * Optional update. Returns { status: 'disabled'|'up-to-date'|'updated'|'rejected'|'error', version? }.
 * Never touches user data. Requires manifest signature + sha256 + internal checksum to all agree.
 */
export async function checkDrugGuideManifest(currentVersion, opts = {}) {
    const manifestUrl = "manifestUrl" in opts ? opts.manifestUrl : DRUG_GUIDE_MANIFEST_URL;
    const publicKey = "publicKey" in opts ? opts.publicKey : DRUG_GUIDE_PUBLIC_KEY;
    const fetcher = opts.fetcher || fetchJSON;
    if (!manifestUrl) return { status: "disabled", reason: "no-manifest-url" };
    if (!publicKey) return { status: "disabled", reason: "no-public-key" };
    try {
        const manifest = await fetcher(manifestUrl);
        if (!manifest || typeof manifest.version !== "string") {
            return { status: "error", reason: "invalid-manifest" };
        }
        if (compareVersions(manifest.version, currentVersion) <= 0) {
            return { status: "up-to-date", version: manifest.version };
        }
        if (!(await verifySignature(manifest, publicKey))) {
            return { status: "rejected", reason: "bad-signature" };
        }
        const resolvedUrl = manifest.url ? new URL(manifest.url, manifestUrl).href : "";
        return {
            status: "update-available",
            version: manifest.version,
            date: manifest.date ?? "",
            bytes: manifest.bytes ?? manifest.size ?? 0,
            url: resolvedUrl,
            sha256: manifest.sha256 ?? "",
            manifest,
        };
    } catch (e) {
        return { status: "error", reason: String(e?.message || e) };
    }
}

export async function hasPreviousDrugGuide() {
    try {
        const db = await openDB();
        try {
            const prev = await idbGet(db, "previous");
            return Boolean(prev && await verifyIntegrity(prev));
        } finally {
            db.close();
        }
    } catch {
        return false;
    }
}

export async function installDrugGuideUpdate(manifest, opts = {}) {
    const manifestUrl = "manifestUrl" in opts ? opts.manifestUrl : DRUG_GUIDE_MANIFEST_URL;
    const publicKey = "publicKey" in opts ? opts.publicKey : DRUG_GUIDE_PUBLIC_KEY;
    const fetcher = opts.fetcher || fetchJSON;
    if (!manifest || !manifest.url) {
        return { status: "rejected", reason: "missing-manifest" };
    }
    if (!publicKey) {
        return { status: "rejected", reason: "no-public-key" };
    }
    if (!(await verifySignature(manifest, publicKey))) {
        return { status: "rejected", reason: "bad-signature" };
    }
    try {
        const targetUrl = manifestUrl ? new URL(manifest.url, manifestUrl).href : manifest.url;
        const next = await fetcher(targetUrl);
        if (next?.meta?.version !== manifest.version) {
            return { status: "rejected", reason: "version-mismatch" };
        }
        if (!(await verifyIntegrity(next, manifest.sha256))) {
            return { status: "rejected", reason: "bad-checksum" };
        }
        await swapIn(next);
        return { status: "updated", version: next.meta.version, date: manifest.date ?? next.meta?.date ?? "" };
    } catch (e) {
        return { status: "error", reason: String(e?.message || e) };
    }
}

export async function checkForDrugGuideUpdate(currentVersion, opts = {}) {
    const check = await checkDrugGuideManifest(currentVersion, opts);
    if (check.status !== "update-available") return check;
    return installDrugGuideUpdate(check.manifest, opts);
}
