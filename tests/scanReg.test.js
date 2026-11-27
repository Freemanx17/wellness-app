import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRegistrationCandidates, findByRegistration } from '../src/lib/scanReg.js';

const guide = JSON.parse(readFileSync('assets/data/drug-guide.json', 'utf8'));
const brand = (h) => h.product[1];

test('box notation 1 (ZANITRA): "020/003 EN: 22/97 / 12 E" -> 003/12 E 020', () => {
    const c = parseRegistrationCandidates('رقم مقرر التسجيل : 020/003 EN: 22/97 / 12 E');
    assert.equal(c[0].key, '003/12 E 020');
    const r = findByRegistration(guide, c);
    assert.ok(r.hits.some((h) => brand(h) === 'ZANITRA'));
});

test('box notation 2: "ر. م. ت : 174/268 DE: 22/10 A" -> 268/10 A 174 (FAMOTIDINE MABO)', () => {
    const r = findByRegistration(guide, 'ر. م. ت : 174/268 DE: 22/10 A');
    assert.equal(r.candidates[0].key, '268/10 A 174');
    assert.ok(r.hits.some((h) => brand(h).startsWith('FAMOTIDINE MABO')));
});

test('official notation typed by the user finds an exact match', () => {
    const r = findByRegistration(guide, '003/12 E 020/97/25');
    assert.equal(r.hits[0].exact, true);
    assert.equal(brand(r.hits[0]), 'ZANITRA');
});

test('OCR confusions (O/I/l for digits) are tolerated', () => {
    const r = findByRegistration(guide, 'N° ENR : O2O/OO3 EN 22/97 / 12 E');
    assert.ok(r.hits.some((h) => brand(h) === 'ZANITRA'));
});

test('number split over two lines is still read', () => {
    const r = findByRegistration(guide, 'Enreg.\n174/268\nDE: 22/10 A\nLot 12345');
    assert.ok(r.hits.some((h) => brand(h).startsWith('FAMOTIDINE MABO')));
});

test('dates, lots, EAN and strengths are NOT mistaken for registration numbers', () => {
    for (const t of ['EXP 03/2028 LOT 123456', '2026/11/25 10:31', 'FAB 11/2026  PPA 250 DA', '6111234567890', 'SULPIRIDE 50 mg MERINAL', '12/2027 150/300 mg']) {
        assert.deepEqual(parseRegistrationCandidates(t), [], t);
    }
});

test('unknown registration is reported as not found (no guess)', () => {
    const r = findByRegistration(guide, '999/998 EN: 22/97 / 12 E');
    assert.equal(r.hits.length, 0);
    assert.deepEqual(r.notFound, ['998/12 E 999']);
});

test('lookup stays fast on the full guide', () => {
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) findByRegistration(guide, '020/003 EN: 22/97 / 12 E');
    assert.ok(performance.now() - t0 < 500);
});
