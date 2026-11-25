#!/usr/bin/env node
// Standalone CLI packager for Wellness drug guide packs (CSV or JSON official source -> signed drug-guide.json + latest.json).
// Delegates the deterministic grouping, checksum, and ECDSA P-256 signing to scripts/build-drug-guide.mjs.
//
// Usage:
//   node tools/build-drug-pack.js [--input data/drug-guide.official.json|nomenclature.csv] [--version 2026.11.25] [--out site/drug-guide] [--sign]

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (name, def) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : def;
};

function parseCsvRows(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') inQuotes = false;
            else field += ch;
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            row.push(field.trim());
            field = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && text[i + 1] === '\n') i++;
            row.push(field.trim());
            if (row.some(Boolean)) rows.push(row);
            row = [];
            field = '';
        } else {
            field += ch;
        }
    }
    if (field.length || row.length) {
        row.push(field.trim());
        if (row.some(Boolean)) rows.push(row);
    }
    return rows;
}

function csvToOfficialJson(csvText) {
    const rows = parseCsvRows(csvText);
    if (rows.length < 2) throw new Error('CSV input must contain header + at least one row');
    const headers = rows[0].map((h) => h.trim());
    const boolVal = (v) => v === true || v === 1 || /^(1|true|oui|yes)$/i.test(String(v || '').trim());
    return rows.slice(1).map((cols) => {
        const obj = {};
        headers.forEach((h, idx) => { obj[h] = cols[idx] ?? ''; });
        obj.hospitalUse = boolVal(obj.hospitalUse);
        obj.retailUse = boolVal(obj.retailUse);
        return obj;
    });
}

const inputPath = String(opt('input', 'data/drug-guide.official.json'));
const outDir = String(opt('out', 'assets/data'));
const version = opt('version', '');
const reportPath = String(opt('report', 'build-report.json'));
const shouldSign = !!opt('sign', false);

let tmpDir = null;
let officialPath = inputPath;
try {
    if (inputPath.toLowerCase().endsWith('.csv')) {
        const converted = csvToOfficialJson(readFileSync(inputPath, 'utf8'));
        tmpDir = mkdtempSync(path.join(tmpdir(), 'dg-pack-'));
        officialPath = path.join(tmpDir, 'official.json');
        writeFileSync(officialPath, JSON.stringify(converted, null, 2));
    }

    const childArgs = ['scripts/build-drug-guide.mjs', '--official', officialPath, '--out', outDir, '--report', reportPath];
    if (version) childArgs.push('--version', String(version));
    if (shouldSign) childArgs.push('--sign');

    execFileSync(process.execPath, childArgs, { stdio: 'inherit' });
} finally {
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
}
