import test from 'node:test';
import assert from 'node:assert/strict';
import { extractExpiryFromText } from '../src/lib/scan.js';

const TODAY = { today: '2026-11-25' };

test('camera timestamp outside the box is ignored (user bug)', () => {
    for (const stamp of ['2026-11-25 10:31', '2026/11/25 10:31:07', '25/11/2026 10:31', '25.11.2026', 'Nov 25, 2026 10:31']) {
        const r = extractExpiryFromText(`SULPIRIDE 50 mg\nMERINAL\n${stamp}`, TODAY);
        assert.equal(r.value, null, stamp);
    }
});

test('real expiry next to a keyword wins over a camera stamp', () => {
    const r = extractExpiryFromText('EXP 03/2028\nLOT 24A112\n2026-11-25 10:31', TODAY);
    assert.equal(r.value, '2028-03-31');
    assert.equal(r.confidence, 'medium');
});

test('French / English keywords and keyword on the previous line still work', () => {
    assert.equal(extractExpiryFromText('PER: 09/2027', TODAY).value, '2027-09-30');
    assert.equal(extractExpiryFromText('EXP.\n15/05/2028', TODAY).value, '2028-05-15');
    assert.equal(extractExpiryFromText('Use by 06.2029', TODAY).value, '2029-06-30');
});

test('gallery photo: the capture date is rejected even if it differs from today', () => {
    const r = extractExpiryFromText('LOT 1\n2026-10-02', { today: '2026-11-25', captureDate: '2026-10-02' });
    assert.equal(r.value, null);
});

test('manufacturing dates are never used as expiry', () => {
    assert.equal(extractExpiryFromText('FAB 03/2025\nEXP 03/2028', TODAY).value, '2028-03-31');
    assert.equal(extractExpiryFromText('FAB 03/2025', TODAY).value, null);
});
