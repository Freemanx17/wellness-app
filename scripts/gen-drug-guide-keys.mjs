#!/usr/bin/env node
// One-time: generates an ECDSA P-256 key pair for signing the drug guide.
//  - Put the PRIVATE PEM in the GitHub secret DRUG_GUIDE_PRIVATE_KEY (never commit it).
//  - Paste the PUBLIC JWK into DRUG_GUIDE_PUBLIC_KEY in src/lib/drugGuide.js.
import { generateKeyPairSync } from 'node:crypto';
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
console.log('--- PRIVATE KEY (GitHub secret DRUG_GUIDE_PRIVATE_KEY) ---');
console.log(privateKey.export({ type: 'pkcs8', format: 'pem' }));
console.log('--- PUBLIC KEY (paste into src/lib/drugGuide.js) ---');
console.log(JSON.stringify(publicKey.export({ format: 'jwk' })));
