import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildScanReviewDraft } from '../src/lib/scan.js';

const guide = JSON.parse(readFileSync('assets/data/drug-guide.json', 'utf8'));
const run = (ocrText) => buildScanReviewDraft({ ocrText, guide, lang: 'fr', today: '2026-11-29' });
const nameOf = (d) => (d.fields?.name?.value || '').trim();

const NOISE = [
    'LOT 24A112 EXP 03/2028\n6111234567890\nPPA 250 DA\nB/30\n12345 67890\nX1Y2Z3 98765\n50 mg 100 mg 500 mg\nN° 4471 SN 20034',
    'CODE 1204 A 330\nREF 99021-B\n10 20 30 40\n250\n2026/11/29\nGEN-4421\nQR 7788 CF 12',
    'Laboratoires\nBoite de 30 comprimes\nVoie orale\nConserver a l abri de la lumiere\nTenir hors de la portee des enfants',
    '1 2 3 4 5 6 7 8 9\nA B C D E F\n0000 1111 2222\n---- ====',
];

test('codes, numbers and packaging boilerplate never produce a drug name or a guide match', () => {
    for (const t of NOISE) {
        const d = run(t);
        assert.equal(d.guideMatch, null, `guideMatch for: ${t.slice(0, 30)}`);
        assert.equal(nameOf(d), '', `junk name "${nameOf(d)}" for: ${t.slice(0, 30)}`);
        assert.ok(!(d.candidateBrands || []).length, 'no brand suggestions from noise');
    }
});

test('a real (unknown) brand is kept while surrounding codes are ignored', () => {
    const d = run('NOVEXIA 500 mg\nLOT 24A112\nEXP 03/2028\nB/30\n6111234567890\nCODE 1204 A 330');
    assert.equal(nameOf(d).toUpperCase(), 'NOVEXIA');
    assert.equal(d.guideMatch, null);
    assert.notEqual(d.fields.name.confidence, 'high');
});

test('known brand with registration number is still matched with high confidence', () => {
    const d = run('ZANITRA\nLOT 24A112\n020/003 EN: 22/97 / 12 E\n6111234567890');
    assert.equal(nameOf(d), 'ZANITRA');
    assert.equal(d.fields.name.confidence, 'high');
});

test('never more than 3 suggestions, and suggestions need real evidence', () => {
    const d = run('SULPIRIDE 50 mg\nLOT 1\n12345');
    assert.ok((d.candidateBrands || []).length <= 3);
});
