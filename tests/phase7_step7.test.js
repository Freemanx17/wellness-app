import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildBackupJSON } from '../src/lib/backup.js';
import {
    canonical,
    checkDrugGuideManifest,
    checkForDrugGuideUpdate,
    DRUG_GUIDE_MANIFEST_URL,
    DRUG_GUIDE_PUBLIC_KEY,
    hasPreviousDrugGuide,
    installDrugGuideUpdate,
    loadDrugGuide,
    rollbackDrugGuide,
    sha256Hex
} from '../src/lib/drugGuide.js';
import { setModuleEnabled } from '../src/lib/modules.js';
import { dgState } from '../src/views/drugGuide.js';
import {
    checkDrugGuideUpdatesNow,
    dgUpdateState,
    formatBytes,
    installPendingDrugGuideUpdate,
    isDrugGuideAutoUpdateEnabled,
    isDrugGuideWifiOnlyEnabled,
    isWifiOrAllowedNetwork,
    maybeAutoUpdateDrugGuide,
    renderDrugGuideInfo,
    resetDrugGuideUpdateState,
    rollbackDrugGuideVersion,
    setDrugGuideAutoUpdate,
    setDrugGuideWifiOnly
} from '../src/views/settings.js';
import { createMemoryStore } from './helpers.js';

function makeMockIdb(initial = {}) {
    const idbData = new Map(Object.entries(initial));
    const mockIdb = {
        open() {
            const req = {
                result: {
                    objectStoreNames: { contains: () => true },
                    transaction: () => ({
                        objectStore: () => ({
                            get: (k) => {
                                const gr = { result: idbData.get(k) ?? null };
                                queueMicrotask(() => gr.onsuccess && gr.onsuccess());
                                return gr;
                            },
                            put: (val, k) => {
                                idbData.set(k, val);
                            }
                        }),
                        set oncomplete(fn) {
                            this._oncomplete = fn;
                            queueMicrotask(() => fn && fn());
                        },
                        get oncomplete() { return this._oncomplete; }
                    }),
                    close() {}
                }
            };
            queueMicrotask(() => req.onsuccess && req.onsuccess());
            return req;
        }
    };
    return { idbData, mockIdb };
}

async function makeSignedPack(version = '2026.12.01', count = 100) {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const dictionaries = {
        classes: { unclassified: ['غير مصنّف', 'non classé', 'not classified'] },
        uses: {},
        flags: {},
        status: { unspecified: ['غير مذكورة', 'non précisée', 'not specified'] },
        productFields: ['registrationNumber', 'brandName', 'formRef', 'dosageRaw', 'packaging', 'labRef', 'countryRef', 'type', 'origin', 'list', 'retail', 'hospital'],
        refs: { forms: ['COMPRIME'], labs: ['LAB'], countries: ['ALGERIE'] }
    };
    const drugs = Array.from({ length: count }, (_, i) => ({
        id: `dz-item-${i}`,
        inn: `item-${i}`,
        name: { ar: `مادة ${i}`, fr: `Item ${i}`, en: `item ${i}` },
        atc: null,
        class: 'unclassified',
        uses: [],
        status: 'unspecified',
        forms: [{ type: 'pill', strengths: ['500 mg'] }],
        brands: ['BRAND'],
        flags: [],
        q: `item ${i}`,
        official: null,
        products: [],
        descriptionSource: null,
        source: 'test',
        reviewStatus: 'unreviewed',
        reviewedBy: null,
        verifiedAt: null
    }));
    const checksum = await sha256Hex(canonical({ dictionaries, drugs }));
    const guide = {
        meta: {
            schema: 1,
            version,
            date: '2026-12-01',
            count,
            productCount: 0,
            nomenclature: { edition: 'août 2026' },
            checksum: { algorithm: 'sha256', scope: 'canonical JSON', value: checksum },
            disclaimer: { ar: 'معلومة عامة', fr: 'Info', en: 'General info' }
        },
        dictionaries,
        drugs
    };
    const bytes = Buffer.byteLength(JSON.stringify(guide));
    const s = createSign('SHA256');
    s.update(`${version}|${checksum}`);
    const signature = s.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
    const manifest = {
        schema: 1,
        version,
        date: '2026-12-01',
        count,
        url: 'drug-guide.json',
        sha256: checksum,
        bytes,
        signature
    };
    return { jwk, privateKey, manifest, guide };
}

function makeSimpleDoc(ids = []) {
    const els = new Map();
    const makeNode = (id = '') => {
        const classes = new Set();
        const attrs = new Map();
        return {
            id,
            innerHTML: '',
            innerText: '',
            value: '',
            checked: false,
            style: {},
            classList: {
                add: (...c) => c.forEach((x) => classes.add(x)),
                remove: (...c) => c.forEach((x) => classes.delete(x)),
                toggle: (x, f) => (f === undefined ? (classes.has(x) ? (classes.delete(x), false) : (classes.add(x), true)) : (f ? (classes.add(x), true) : (classes.delete(x), false))),
                contains: (x) => classes.has(x)
            },
            setAttribute(k, v) { attrs.set(k, String(v)); },
            getAttribute(k) { return attrs.get(k) ?? null; },
            addEventListener() {}
        };
    };
    ids.forEach((id) => els.set(id, makeNode(id)));
    return {
        els,
        doc: {
            getElementById: (id) => els.get(id) || null,
            querySelector: () => null
        }
    };
}

test('Step 7 defaults: manifest URL matches GitHub Pages, public key is valid P-256 JWK (null fails closed), auto-update OFF, Wi-Fi-only ON, excluded from backups', async () => {
    assert.equal(DRUG_GUIDE_MANIFEST_URL, 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json');
    assert.equal(DRUG_GUIDE_PUBLIC_KEY?.kty, 'EC');
    assert.equal(DRUG_GUIDE_PUBLIC_KEY?.crv, 'P-256');
    const imported = await globalThis.crypto.subtle.importKey('jwk', DRUG_GUIDE_PUBLIC_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    assert.equal(imported.type, 'public');
    assert.deepEqual(await checkDrugGuideManifest('2026.11.25', { publicKey: null }), { status: 'disabled', reason: 'no-public-key' });

    const store = createMemoryStore({ wellness_user_name: 'أمين' });
    assert.equal(isDrugGuideAutoUpdateEnabled(store), false);
    assert.equal(isDrugGuideWifiOnlyEnabled(store), true);

    setDrugGuideAutoUpdate(true, store);
    setDrugGuideWifiOnly(false, store);
    assert.equal(isDrugGuideAutoUpdateEnabled(store), true);
    assert.equal(isDrugGuideWifiOnlyEnabled(store), false);

    // Backup must exclude wellness_dg_* preferences
    const backup = JSON.parse(buildBackupJSON(store));
    assert.equal('wellness_dg_auto_update' in backup.data, false);
    assert.equal('wellness_dg_wifi_only' in backup.data, false);
});

test('Wi-Fi-only and offline network guard checks connection status properly', () => {
    assert.deepEqual(isWifiOrAllowedNetwork(true, { onLine: false }), { allowed: false, reason: 'offline' });
    assert.deepEqual(isWifiOrAllowedNetwork(true, { onLine: true, connection: { type: 'cellular' } }), { allowed: false, reason: 'wifi-only' });
    assert.deepEqual(isWifiOrAllowedNetwork(true, { onLine: true, connection: { type: 'wifi', saveData: true } }), { allowed: false, reason: 'wifi-only' });
    assert.deepEqual(isWifiOrAllowedNetwork(false, { onLine: true, connection: { type: 'cellular' } }), { allowed: true });
    assert.deepEqual(isWifiOrAllowedNetwork(true, { onLine: true, connection: { type: 'wifi' } }), { allowed: true });
});

test('checkDrugGuideManifest previews size before download, rejects invalid signatures/checksums, and swaps/rolls back atomically', async () => {
    const prevIdb = globalThis.indexedDB;
    const prevPack = await makeSignedPack('2026.11.25');
    const nextPack = await makeSignedPack('2026.12.01');
    const { idbData, mockIdb } = makeMockIdb({ current: prevPack.guide });
    globalThis.indexedDB = mockIdb;

    try {
        assert.equal(await hasPreviousDrugGuide(), false);

        // 1) Manifest check does NOT download the full guide yet
        let fetchedUrls = [];
        const checkRes = await checkDrugGuideManifest('2026.11.25', {
            manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
            publicKey: nextPack.jwk,
            fetcher: async (url) => {
                fetchedUrls.push(url);
                if (url.endsWith('latest.json')) return nextPack.manifest;
                throw new Error('should-not-download-bundle-yet');
            }
        });
        assert.equal(checkRes.status, 'update-available');
        assert.equal(checkRes.version, '2026.12.01');
        assert.equal(checkRes.date, '2026-12-01');
        assert.equal(checkRes.bytes, nextPack.manifest.bytes);
        assert.deepEqual(fetchedUrls, ['https://freemanx17.github.io/wellness-app/drug-guide/latest.json']);

        // 2) Tampered signature fails closed
        const badSigRes = await checkDrugGuideManifest('2026.11.25', {
            manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
            publicKey: nextPack.jwk,
            fetcher: async () => ({ ...nextPack.manifest, version: '2099.01.01' })
        });
        assert.deepEqual(badSigRes, { status: 'rejected', reason: 'bad-signature' });

        // 3) Tampered bundle checksum keeps previous version untouched
        const tamperedGuide = structuredClone(nextPack.guide);
        tamperedGuide.drugs[0].inn = 'tampered';
        const badHashRes = await installDrugGuideUpdate(checkRes.manifest, {
            manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
            publicKey: nextPack.jwk,
            fetcher: async () => tamperedGuide
        });
        assert.deepEqual(badHashRes, { status: 'rejected', reason: 'bad-checksum' });
        assert.equal(idbData.get('current').meta.version, '2026.11.25');
        assert.equal(idbData.has('previous'), false);

        // 4) Valid install swaps atomically and enables rollback
        const okInstall = await installDrugGuideUpdate(checkRes.manifest, {
            manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
            publicKey: nextPack.jwk,
            fetcher: async () => nextPack.guide
        });
        assert.equal(okInstall.status, 'updated');
        assert.equal(okInstall.version, '2026.12.01');
        assert.equal(idbData.get('current').meta.version, '2026.12.01');
        assert.equal(idbData.get('previous').meta.version, '2026.11.25');
        assert.equal(await hasPreviousDrugGuide(), true);

        // 5) Check combined helper up-to-date
        const upToDateRes = await checkForDrugGuideUpdate('2026.12.01', {
            manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
            publicKey: nextPack.jwk,
            fetcher: async () => nextPack.manifest
        });
        assert.equal(upToDateRes.status, 'up-to-date');

        // 6) Rollback restores 2026.11.25
        assert.equal(await rollbackDrugGuide(), true);
        assert.equal(idbData.get('current').meta.version, '2026.11.25');
        assert.equal(idbData.get('previous').meta.version, '2026.12.01');
    } finally {
        globalThis.indexedDB = prevIdb;
    }
});

test('Settings UI shows pre-download size, performs install and rollback, and guards auto-update', async () => {
    const prevDoc = globalThis.document;
    const prevLs = globalThis.localStorage;
    const prevIdb = globalThis.indexedDB;

    const store = createMemoryStore();
    setModuleEnabled('drugGuide', true, store);
    globalThis.localStorage = store;

    const { els, doc } = makeSimpleDoc([
        'drug-guide-info-box',
        'drug-guide-update-box',
        'toast-notification',
        'toast-icon',
        'toast-message'
    ]);
    globalThis.document = doc;

    const prevPack = await makeSignedPack('2026.11.25');
    const nextPack = await makeSignedPack('2026.12.01');
    const { idbData, mockIdb } = makeMockIdb({ current: prevPack.guide });
    globalThis.indexedDB = mockIdb;

    try {
        resetDrugGuideUpdateState();
        dgState.guide = prevPack.guide;

        await renderDrugGuideInfo({
            store,
            lang: 'ar',
            loader: async () => idbData.get('current')
        });

        // Initial render has auto-update OFF and Wi-Fi-only ON, no rollback button yet
        const initialHtml = els.get('drug-guide-update-box').innerHTML;
        assert.ok(initialHtml.includes('تحديث الدليل تلقائياً'));
        assert.ok(initialHtml.includes('عبر Wi-Fi فقط'));
        assert.ok(initialHtml.includes('تحقق الآن'));
        assert.equal(initialHtml.includes('dg-rollback'), false);

        // MaybeAutoUpdate skips while auto-update is OFF
        const skipAutoOff = await maybeAutoUpdateDrugGuide({ store });
        assert.deepEqual(skipAutoOff, { skipped: true, reason: 'auto-off' });

        // Manual check shows version, date, and download size BEFORE download
        const checkRes = await checkDrugGuideUpdatesNow({
            store,
            lang: 'ar',
            env: { onLine: true, connection: { type: 'wifi' } },
            loader: async () => idbData.get('current'),
            checkOpts: {
                manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
                publicKey: nextPack.jwk,
                fetcher: async () => nextPack.manifest
            }
        });
        assert.equal(checkRes.status, 'update-available');
        const previewHtml = els.get('drug-guide-update-box').innerHTML;
        assert.ok(previewHtml.includes('2026.12.01'));
        assert.ok(previewHtml.includes(formatBytes(nextPack.manifest.bytes)));
        assert.ok(previewHtml.includes('dg-install-update'));

        // Install update atomically & invalidate search cache
        const instRes = await installPendingDrugGuideUpdate({
            store,
            lang: 'ar',
            env: { onLine: true, connection: { type: 'wifi' } },
            loader: async () => idbData.get('current'),
            installOpts: {
                manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
                publicKey: nextPack.jwk,
                fetcher: async () => nextPack.guide
            }
        });
        assert.equal(instRes.status, 'updated');
        assert.equal(dgState.guide, null);
        assert.ok(els.get('drug-guide-info-box').innerHTML.includes('2026.12.01'));
        assert.ok(els.get('drug-guide-update-box').innerHTML.includes('dg-rollback'));

        // Rollback restores 2026.11.25
        const rbRes = await rollbackDrugGuideVersion({
            store,
            lang: 'ar',
            loader: async () => idbData.get('current')
        });
        assert.deepEqual(rbRes, { ok: true });
        assert.ok(els.get('drug-guide-info-box').innerHTML.includes('2026.11.25'));
        assert.equal(idbData.get('current').meta.version, '2026.11.25');

        // Auto-update triggers when enabled on Wi-Fi after throttle reset
        setDrugGuideAutoUpdate(true, store);
        store.removeItem('wellness_dg_last_checked');
        const blockedCellular = await maybeAutoUpdateDrugGuide({
            store,
            env: { onLine: true, connection: { type: 'cellular' } }
        });
        assert.deepEqual(blockedCellular, { skipped: true, reason: 'wifi-only' });

        const autoRes = await maybeAutoUpdateDrugGuide({
            store,
            lang: 'ar',
            now: Date.now() + 99999999,
            env: { onLine: true, connection: { type: 'wifi' } },
            loader: async () => idbData.get('current'),
            checkOpts: {
                manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
                publicKey: nextPack.jwk,
                fetcher: async () => nextPack.manifest
            },
            installOpts: {
                manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
                publicKey: nextPack.jwk,
                fetcher: async () => nextPack.guide
            }
        });
        assert.equal(autoRes.status, 'updated');
        assert.equal(idbData.get('current').meta.version, '2026.12.01');
    } finally {
        resetDrugGuideUpdateState();
        dgState.guide = null;
        globalThis.document = prevDoc;
        globalThis.localStorage = prevLs;
        globalThis.indexedDB = prevIdb;
    }
});

test('tools/build-drug-pack.js converts CSV official input into a signed pack', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'dg-tool-'));
    try {
        const official = JSON.parse(readFileSync('data/drug-guide.official.json', 'utf8'));
        const cols = ['registrationNumber', 'code', 'dci', 'brandName', 'form', 'dosage', 'packaging', 'list', 'hospitalUse', 'retailUse', 'laboratory', 'country', 'type', 'origin'];
        const csvEscape = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
        const seenDci = new Set();
        const sampleRows = [];
        for (const r of official) {
            if (!seenDci.has(r.dci)) {
                seenDci.add(r.dci);
                sampleRows.push(r);
                if (sampleRows.length >= 250) break;
            }
        }
        const csvLines = [
            cols.join(','),
            ...sampleRows.map((r) => cols.map((c) => csvEscape(r[c])).join(','))
        ];
        const csvPath = path.join(tmp, 'sample.csv');
        const outDir = path.join(tmp, 'out');
        const reportPath = path.join(tmp, 'report.json');
        writeFileSync(csvPath, csvLines.join('\n'));

        const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
        const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
        const jwk = publicKey.export({ format: 'jwk' });

        execFileSync(process.execPath, [
            'tools/build-drug-pack.js',
            '--input', csvPath,
            '--version', '2026.12.15',
            '--out', outDir,
            '--report', reportPath,
            '--sign'
        ], {
            env: { ...process.env, DRUG_GUIDE_PRIVATE_KEY: pem },
            stdio: 'pipe'
        });

        const builtManifest = JSON.parse(readFileSync(path.join(outDir, 'latest.json'), 'utf8'));
        const builtGuide = JSON.parse(readFileSync(path.join(outDir, 'drug-guide.json'), 'utf8'));
        assert.equal(builtManifest.version, '2026.12.15');
        assert.equal(builtGuide.meta.productCount, 250);
        assert.ok(builtManifest.signature);

        const prevIdb = globalThis.indexedDB;
        const { idbData, mockIdb } = makeMockIdb({});
        globalThis.indexedDB = mockIdb;
        try {
            const verified = await checkForDrugGuideUpdate('2026.11.25', {
                manifestUrl: 'https://freemanx17.github.io/wellness-app/drug-guide/latest.json',
                publicKey: jwk,
                fetcher: async (u) => (u.endsWith('latest.json') ? builtManifest : builtGuide)
            });
            assert.ok(fs.existsSync(path.join(outDir, 'drug-guide.json')));
            assert.deepEqual(verified, { status: 'updated', version: '2026.12.15', date: builtManifest.date });
            assert.equal(idbData.get('current').meta.version, '2026.12.15');
        } finally {
            globalThis.indexedDB = prevIdb;
        }
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
});
