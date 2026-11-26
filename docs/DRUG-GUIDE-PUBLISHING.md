# Publishing & Verifying Drug Guide Updates

## 1. Key Generation (One-Time)
Run:
```bash
node scripts/gen-drug-guide-keys.mjs
```
- Save the **PRIVATE PEM** output in GitHub Repository Secrets as `DRUG_GUIDE_PRIVATE_KEY` (never commit it).
- Paste the **PUBLIC JWK** JSON object into `DRUG_GUIDE_PUBLIC_KEY` in `src/lib/drugGuide.js`.

## 2. Building & Signing a Pack
From `data/drug-guide.official.json` (or a CSV matching the nomenclature columns):
```bash
export DRUG_GUIDE_PRIVATE_KEY="$(cat private.pem)"
export DRUG_GUIDE_BASE_URL="https://freemanx17.github.io/wellness-app/drug-guide/"
node tools/build-drug-pack.js --input data/drug-guide.official.json --version 2026.12.01 --out site/drug-guide --sign
```
This outputs:
- `site/drug-guide/drug-guide.json` — canonical dataset with embedded SHA-256 checksum.
- `site/drug-guide/latest.json` — lightweight manifest (`version`, `date`, `count`, `url`, `sha256`, `bytes`, `signature`).

## 3. Automated Publishing (GitHub Pages)
Pushing changes to `data/drug-guide.*` or triggering `.github/workflows/drug-guide.yml` builds, verifies (`tests/drugGuide.test.js`), signs using `DRUG_GUIDE_PRIVATE_KEY`, and publishes `latest.json` + `drug-guide.json` to GitHub Pages.

## 4. Client Verification & Atomic Rollback
1. The app checks `latest.json` via `GET` with `credentials: 'omit'` (zero personal or medication data sent).
2. If Wi-Fi-only is enabled, cellular/metered connections pause the download.
3. Before downloading `drug-guide.json`, the client validates the ECDSA P-256 signature and displays version, date, and download size.
4. After download, SHA-256 and canonical integrity checks run before swapping atomically into `wellness_drug_guide` IndexedDB (`previous` is preserved for instant rollback).
