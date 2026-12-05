export const GENERIC_OCR_WORDS = new Set([
    'laboratoire', 'laboratoires', 'labo', 'lab', 'labs', 'pharma', 'pharmaceutique', 'pharmaceutiques',
    'pharmaceutical', 'pharmaceuticals', 'algerie', 'algeria', 'france', 'spain', 'medical', 'medicale',
    'institut', 'groupe', 'group', 'societe', 'sante', 'health', 'sarl', 'spa', 'eurl', 'made',
    'fabrique', 'distributed', 'manufactured', 'fabricant', 'titulaire', 'conditionnement',
    'boite', 'etui', 'flacon', 'tube', 'pack', 'box', 'voie', 'orale', 'oral', 'cutanee', 'externe',
    'external', 'usage', 'use', 'pour', 'for', 'sans', 'sucre', 'sugar', 'free', 'avec', 'with',
    'dans', 'par', 'les', 'des', 'une', 'sur', 'aux', 'est', 'and', 'the', 'conserver', 'store',
    'tenir', 'hors', 'portee', 'abri', 'lumiere', 'humidite', 'chaleur', 'light', 'moisture',
    'keep', 'out', 'reach', 'protect', 'from', 'below', 'above', 'away', 'celsius',
    'comprime', 'comprimes', 'comprim', 'pellicule', 'pellicules', 'orodispersible', 'effervescent', 'effervescents',
    'tablet', 'tablets', 'gelule', 'gelules', 'capsule', 'capsules', 'sirop', 'syrup', 'creme', 'cream',
    'pommade', 'ointment', 'solution', 'suspension', 'gouttes', 'drops', 'collyre', 'injectable',
    'poudre', 'powder', 'sachet', 'sachets', 'suppositoire', 'suppositoires', 'suppository',
    'buvable', 'dermique', 'ophtalmique', 'nasal', 'auriculaire', 'ovule', 'ovules',
    'mg', 'ml', 'ui', 'iu', 'mcg', 'gr', 'adulte', 'adultes', 'adult', 'enfant', 'enfants',
    'child', 'children', 'nourrisson', 'infant', 'liste', 'list', 'ppa', 'prix', 'tarif',
    'lot', 'batch', 'exp', 'expiry', 'expire', 'expiration', 'peremption', 'per', 'fab', 'mfg',
    'prod', 'dom', 'ref', 'code', 'sn', 'qr', 'gtin', 'ean', 'cip', 'amm', 'nhrn',
    'enreg', 'enregistrement', 'medicament', 'medicine', 'generique', 'generic',
    'notice', 'leaflet', 'posologie', 'dosage', 'excipient', 'excipients', 'composition',
    'indications', 'prescription', 'ordonnance', 'only', 'read', 'date', 'numero',
    'day', 'days', 'jour', 'jours', 'fois', 'times', 'ne', 'pas', 'depasser',
    'consultez', 'votre', 'avant', 'apres', 'chaque', 'prise'
]);

export function normalizeText(s) {
    return String(s || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[\u064B-\u0652\u0640]/g, '')
        .replace(/[إأآ]/g, 'ا')
        .replace(/ى/g, 'ي')
        .replace(/ة/g, 'ه')
        .trim();
}

export function normStrengthCompact(s) {
    return String(s || '').toLowerCase().replace(/,/g, '.').replace(/\s+/g, '');
}

export function tokenizeNormalized(s) {
    return normalizeText(String(s || '').replace(/[®™©]/g, ' '))
        .split(/[^a-z0-9\u0621-\u064A]+/)
        .filter((t) => t.length >= 3 && !/^\d+$/.test(t));
}

export function diceSimilarity(a, b) {
    const na = normalizeText(a).replace(/[^a-z0-9\u0621-\u064A]/g, '');
    const nb = normalizeText(b).replace(/[^a-z0-9\u0621-\u064A]/g, '');
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.length < 2 || nb.length < 2) return na === nb ? 1 : 0;
    if (nb.includes(na) || na.includes(nb)) {
        return Math.min(na.length, nb.length) / Math.max(na.length, nb.length) * 0.92;
    }
    const bigrams = new Map();
    for (let i = 0; i < na.length - 1; i++) {
        const bg = na.slice(i, i + 2);
        bigrams.set(bg, (bigrams.get(bg) || 0) + 1);
    }
    let matches = 0;
    for (let i = 0; i < nb.length - 1; i++) {
        const bg = nb.slice(i, i + 2);
        const c = bigrams.get(bg) || 0;
        if (c > 0) {
            bigrams.set(bg, c - 1);
            matches++;
        }
    }
    return (2 * matches) / (na.length + nb.length - 2);
}
