import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { verifyIntegrity, verifySignature, compareVersions, searchDrugs, searchProducts, describeDrug, describeProduct, validateGuideShape } from '../src/lib/drugGuide.js';

const guide = JSON.parse(readFileSync('assets/data/drug-guide.json', 'utf8'));
const official = JSON.parse(readFileSync('data/drug-guide.official.json', 'utf8'));
const byId = (id) => guide.drugs.find((d) => d.id === id);

test('every official row is present exactly once and unchanged', () => {
    assert.equal(guide.meta.productCount, official.length);
    const refs = guide.dictionaries.refs;
    const fromGuide = guide.drugs.flatMap((d) => d.products).map((p) => `${p[0]}|${p[1]}|${p[3]}|${p[4]}|${refs.labs[p[5]]}`).sort();
    const fromOfficial = official.map((r) => `${r.registrationNumber}|${r.brandName.replace(/[®™]/g, '').replace(/\s+/g, ' ').trim()}|${r.dosage.trim()}|${r.packaging.trim()}|${r.laboratory.trim()}`).sort();
    assert.deepEqual(fromGuide, fromOfficial);
});

test('guide is well-formed with unique ids and resolvable dictionary codes', () => {
    assert.ok(validateGuideShape(guide));
    assert.equal(new Set(guide.drugs.map((d) => d.id)).size, guide.drugs.length);
    const { classes, uses, flags, status } = guide.dictionaries;
    for (const d of guide.drugs) {
        assert.ok(classes[d.class], `${d.id} class`);
        assert.ok(status[d.status], `${d.id} status`);
        d.uses.forEach((u) => assert.ok(uses[u], `${d.id} use ${u}`));
        d.flags.forEach((f) => assert.ok(flags[f], `${d.id} flag ${f}`));
        assert.ok(d.name.fr, `${d.id} fr name`);
        assert.ok(d.forms.length && d.forms.every((f) => f.strengths.length), `${d.id} forms`);
        assert.ok(d.atc === null || /^[A-Z]\d{2}[A-Z]{1,2}(\d{2})?$/.test(d.atc), `${d.id} atc`);
        assert.ok(['unreviewed', 'reviewed'].includes(d.reviewStatus));
        d.products.forEach((p) => assert.equal(p.length, guide.dictionaries.productFields.length));
    }
});

test('AI-assisted entries are labelled; identity-only entries carry no invented description', () => {
    for (const d of guide.drugs) {
        if (d.descriptionSource === 'ai-assisted') assert.equal(d.reviewStatus, 'unreviewed');
        else { assert.deepEqual(d.uses, []); assert.deepEqual(d.flags, []); assert.equal(d.class, 'unclassified'); assert.equal(d.atc, null); }
    }
    assert.ok(guide.drugs.filter((d) => d.descriptionSource).length >= 150);
});

test('no administration-timing or storage instructions are shipped', () => {
    for (const k of ['food', 'empty_stomach', 'cold_chain']) assert.equal(k in guide.dictionaries.flags, false);
    const text = JSON.stringify(guide.dictionaries.flags) + JSON.stringify(guide.dictionaries.uses);
    assert.equal(/refrigerat|réfrigérateur|empty stomach|à jeun|معدة فارغة|الثلاجة/i.test(text), false);
});

test('embedded checksum matches the canonical content and detects tampering', async () => {
    assert.ok(await verifyIntegrity(guide));
    const tampered = structuredClone(guide);
    tampered.drugs[0].products[0][3] = '9999MG';
    assert.equal(await verifyIntegrity(tampered), false);
});

test('committed JSON equals a fresh build from source (no drift)', () => {
    const out = mkdtempSync(path.join(tmpdir(), 'dg-'));
    execFileSync('node', ['scripts/build-drug-guide.mjs', '--version', guide.meta.version, '--out', out, '--report', path.join(out, 'report.json')], { stdio: 'pipe' });
    const fresh = JSON.parse(readFileSync(path.join(out, 'drug-guide.json'), 'utf8'));
    assert.equal(fresh.meta.checksum.value, guide.meta.checksum.value);
});

test('signature verification accepts a valid signature and fails closed otherwise', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const manifest = { version: guide.meta.version, sha256: guide.meta.checksum.value };
    const s = createSign('SHA256'); s.update(`${manifest.version}|${manifest.sha256}`);
    manifest.signature = s.sign({ key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
    assert.equal(await verifySignature(manifest, jwk), true);
    assert.equal(await verifySignature({ ...manifest, version: '2099.01.01' }, jwk), false);
    assert.equal(await verifySignature({ ...manifest, signature: null }, jwk), false);
    assert.equal(await verifySignature(manifest, null), false);
});

test('version comparison', () => {
    assert.equal(compareVersions('2026.11.24', '2026.11.9'), 1);
    assert.equal(compareVersions('2026.11.24', '2026.11.24'), 0);
    assert.equal(compareVersions('2026.2.1', '2026.11.1'), -1);
});

test('search works by INN, French/Arabic name and Algerian brand; titles never empty', () => {
    assert.ok(searchDrugs(guide, 'doliprane').some((d) => d.id === 'dz-paracetamol'));
    assert.ok(searchDrugs(guide, 'باراسيتامول').some((d) => d.id === 'dz-paracetamol'));
    assert.ok(searchDrugs(guide, 'artiz').length > 0);                 // Algerian brand from the nomenclature
    assert.ok(searchDrugs(guide, 'carbocisteine').length >= 1);
    assert.ok(searchDrugs(guide, 'metformine').length > 0);
    for (const d of guide.drugs.slice(0, 400)) assert.ok(describeDrug(guide, d, 'ar').title, d.id);
});

test('product search by brand and registration number; product view is readable', () => {
    const hit = searchProducts(guide, 'ARTIZ')[0];
    assert.ok(hit);
    const view = describeProduct(guide, hit.product);
    assert.equal(view.brandName.toUpperCase().includes('ARTIZ'), true);
    assert.ok(view.laboratory && view.form);
    const byReg = searchProducts(guide, hit.product[0].replace(/\s+/g, ''));
    assert.ok(byReg.some((x) => x.product[0] === hit.product[0]));
});

test('description carries the disclaimer and never claims absence of interactions', () => {
    const m = describeDrug(guide, byId('dz-paracetamol'), 'ar');
    assert.ok(m.disclaimer.includes('طبيبك'));
    assert.ok(m.described && m.productCount > 20);
    const text = JSON.stringify(guide.dictionaries) + JSON.stringify(guide.meta);
    for (const bad of ['لا يوجد تعارض', 'aucune interaction', 'no interaction', 'no interactions']) {
        assert.equal(text.toLowerCase().includes(bad.toLowerCase()), false, bad);
    }
});

test('safety notes survive on the entries that need them', () => {
    const f = (id) => byId(id).flags;
    assert.ok(f('dz-insulin-glargine').includes('hypoglycemia'));
    assert.ok(f('dz-rivaroxaban').includes('bleeding'));
    assert.ok(f('dz-bromazepam').includes('dependence'));
});

test('capsules (GELULE/GELLULE) are never typed as gel/ointment', async () => {
    const { guessMedTypeFromText } = await import('../src/lib/scan/barcode.js');
    for (const [txt, want] of [['GELULE', 'pill'], ['GELLULE GASTRO RESISTANTE', 'pill'], ['GEL DERMIQUE', 'ointment'], ['GEL OPHTALMIQUE', 'drops'], ['GEL BUVABLE', 'syrup'], ['POUDRE POUR INHALATION EN GELULE', 'spray']]) {
        assert.equal(guessMedTypeFromText(txt, ''), want, txt);
    }
    const d = guide.drugs.find((x) => x.id === 'dz-sulpiride');
    assert.ok(d.forms.some((f) => f.type === 'pill' && f.strengths.includes('50 mg')));
    assert.ok(!d.forms.some((f) => f.type === 'ointment'));
});
