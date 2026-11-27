import { MED_TYPES } from '../lib/constants.js';
import { describeDrug, describeProduct, loadDrugGuide, searchDrugs, searchProducts } from '../lib/drugGuide.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { isModuleEnabled } from '../lib/modules.js';
import { findByRegistration, parseRegistrationCandidates } from '../lib/scanReg.js';
import { esc } from '../lib/storage.js';
import { openAddFromDrugGuide } from './modals.js';

export const MAX_SEARCH_RESULTS = 30;
export const PRODUCTS_PAGE_SIZE = 20;
export const SEARCH_DEBOUNCE_MS = 250;

export const dgState = {
    guide: null,
    loading: false,
    loadError: false,
    query: '',
    debounceTimer: null,
    selectedDrug: null,
    productsShown: PRODUCTS_PAGE_SIZE,
    selectedFormIndex: 0,
    selectedStrength: ''
};

export function resetDrugGuideViewState() {
    if (dgState.debounceTimer) clearTimeout(dgState.debounceTimer);
    dgState.guide = null;
    dgState.loading = false;
    dgState.loadError = false;
    dgState.query = '';
    dgState.debounceTimer = null;
    dgState.selectedDrug = null;
    dgState.productsShown = PRODUCTS_PAGE_SIZE;
    dgState.selectedFormIndex = 0;
    dgState.selectedStrength = '';
}

export function invalidateDrugGuideCache() {
    dgState.guide = null;
    dgState.loadError = false;
    dgState.selectedDrug = null;
}

export function guessFormTypeFromLabel(rawForm, fallbackType = 'pill') {
    const s = String(rawForm || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    if (!s) return MED_TYPES[fallbackType] ? fallbackType : 'pill';
    if (/SACHET|SUPPOSITOIRE|OVULE/.test(s)) return 'other';
    if (/GOUTTES|COLLYRE|AURICULAIRE/.test(s)) return 'drops';
    if (/INJECT|PERFUS|SERINGUE|STYLO|AMPOULE|LYOPHILISAT POUR/.test(s)) return 'injection';
    if (/BUVABLE|SIROP/.test(s)) return 'syrup';
    if (/TRANSDERMIQUE|PATCH|EMPLATRE/.test(s)) return 'patch';
    if (/SPRAY|AEROSOL|INHALATION|NEBULIS|NASAL/.test(s)) return 'spray';
    if (/CREME|POMMADE|GEL|LOTION|ONGUENT|EMULSION|PATE|SHAMPOO/.test(s)) return 'ointment';
    if (/COMPRIME|GELULE|CAPSULE|DRAGEE|PASTILLE|LYOPHILISAT ORAL/.test(s)) return 'pill';
    return MED_TYPES[fallbackType] ? fallbackType : 'other';
}

export function combineDrugGuideSearch(guide, query, limit = MAX_SEARCH_RESULTS) {
    const cap = Math.max(1, Math.min(MAX_SEARCH_RESULTS, limit));
    if (!guide || !String(query || '').trim()) return [];
    const byId = new Map();

    const regCandidates = parseRegistrationCandidates(query);
    if (regCandidates.length > 0) {
        const regRes = findByRegistration(guide, regCandidates);
        for (const hit of regRes.hits) {
            if (!hit || !hit.drug || !hit.drug.id) continue;
            if (!byId.has(hit.drug.id)) {
                if (byId.size >= cap) break;
                byId.set(hit.drug.id, { drug: hit.drug, matchedBrands: new Set(), matchedRegs: new Set() });
            }
            const entry = byId.get(hit.drug.id);
            if (hit.product?.[1]) entry.matchedBrands.add(hit.product[1]);
            if (hit.product?.[0]) entry.matchedRegs.add(hit.product[0]);
        }
    }

    for (const drug of searchDrugs(guide, query, cap)) {
        if (!drug || !drug.id || byId.has(drug.id)) continue;
        if (byId.size >= cap) break;
        byId.set(drug.id, { drug, matchedBrands: new Set(), matchedRegs: new Set() });
    }

    for (const hit of searchProducts(guide, query, cap)) {
        if (!hit || !hit.drug || !hit.drug.id) continue;
        const { drug, product } = hit;
        if (!byId.has(drug.id)) {
            if (byId.size >= cap) break;
            byId.set(drug.id, { drug, matchedBrands: new Set(), matchedRegs: new Set() });
        }
        const entry = byId.get(drug.id);
        if (product && product[1]) entry.matchedBrands.add(product[1]);
        if (regCandidates.length > 0 && product && product[0]) entry.matchedRegs.add(product[0]);
    }

    return [...byId.values()].slice(0, cap).map((entry) => ({
        drug: entry.drug,
        matchedBrands: [...entry.matchedBrands].slice(0, 3),
        matchedRegNumbers: [...entry.matchedRegs].slice(0, 3)
    }));
}

function getDisclaimerText(guide, lang) {
    return (guide?.meta?.disclaimer && (guide.meta.disclaimer[lang] || guide.meta.disclaimer.en || guide.meta.disclaimer.ar))
        || t('drugGuideDefaultDisclaimer', {}, lang);
}

function renderStatusCard(message) {
    return `<div class="bg-white dark:bg-slate-900 p-6 rounded-3xl border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-600 dark:text-slate-300 leading-relaxed">${esc(message)}</div>`;
}

export function renderDrugGuideResults(opts = {}) {
    const box = typeof document !== 'undefined' ? document.getElementById('dg-results-list') : null;
    if (!box) return [];
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('drugGuide', opts.store)) {
        box.innerHTML = '';
        return [];
    }

    const guide = opts.guide || dgState.guide;
    const discEl = document.getElementById('dg-search-disclaimer');
    if (discEl) discEl.innerText = getDisclaimerText(guide, lang);

    if (dgState.loading) {
        box.innerHTML = renderStatusCard(t('drugGuideLoadingList', {}, lang));
        return [];
    }
    if (dgState.loadError || !guide || !Array.isArray(guide.drugs) || !guide.dictionaries) {
        box.innerHTML = renderStatusCard(t('drugGuideUnavailable', {}, lang));
        return [];
    }

    const q = (opts.query !== undefined ? String(opts.query) : dgState.query).trim();
    if (!q) {
        box.innerHTML = renderStatusCard(t('drugGuideSearchPrompt', {}, lang));
        return [];
    }

    const hits = combineDrugGuideSearch(guide, q, MAX_SEARCH_RESULTS);
    if (hits.length === 0) {
        box.innerHTML = renderStatusCard(t('drugGuideNoResults', {}, lang));
        return [];
    }

    const cardsHtml = hits.map(({ drug, matchedBrands, matchedRegNumbers = [] }) => {
        const d = describeDrug(guide, drug, lang);
        const badges = [];
        if (drug.reviewStatus === 'unreviewed') {
            badges.push(`<span class="text-[11px] font-bold bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 px-2 py-0.5 rounded-md">${esc(t('drugGuideBadgeUnreviewed', {}, lang))}</span>`);
        }
        if (drug.descriptionSource === null) {
            badges.push(`<span class="text-[11px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-2 py-0.5 rounded-md">${esc(t('drugGuideBadgeIdentityOnly', {}, lang))}</span>`);
        }
        badges.push(`<span class="text-[11px] font-semibold bg-indigo-50 dark:bg-indigo-950/50 text-[var(--color-primary)] dark:text-indigo-300 px-2 py-0.5 rounded-md">${esc(t('drugGuidePresentationsCount', { n: d.productCount }, lang))}</span>`);

        const innLine = d.inn && d.inn.toLowerCase() !== String(d.title || '').toLowerCase()
            ? `<p class="text-xs text-slate-600 dark:text-slate-300 font-medium">${esc(d.inn)}</p>`
            : '';
        const matchBrandsLine = matchedBrands.length > 0
            ? `<p class="text-[11px] text-slate-500 dark:text-slate-400 truncate">${esc(matchedBrands.join(' · '))}</p>`
            : '';
        const matchRegLine = matchedRegNumbers.length > 0
            ? `<p class="text-[11px] font-bold text-[var(--color-primary)] dark:text-indigo-300">${esc(t('drugGuideRegLabel', {}, lang))}: ${matchedRegNumbers.map((r) => `<bdi dir="ltr">${esc(r)}</bdi>`).join(' · ')}</p>`
            : '';

        return `<div role="button" tabindex="0" data-action="dg-open-drug" data-drug-id="${esc(drug.id)}" class="bg-white dark:bg-slate-900 p-4 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-sm cursor-pointer space-y-2 min-h-[64px]">
            <div class="flex items-start justify-between gap-2">
                <h3 class="font-black text-sm text-slate-900 dark:text-slate-100 leading-snug">${esc(d.title)}</h3>
                <span class="text-slate-400 shrink-0" aria-hidden="true">›</span>
            </div>
            ${innLine}
            ${matchBrandsLine}
            ${matchRegLine}
            <div class="flex flex-wrap gap-1.5">${badges.join('')}</div>
        </div>`;
    }).join('');

    const capNote = hits.length >= MAX_SEARCH_RESULTS
        ? `<p class="text-[11px] text-center text-slate-500 dark:text-slate-400 px-2">${esc(t('drugGuideMaxResultsNote', { n: MAX_SEARCH_RESULTS }, lang))}</p>`
        : '';

    box.innerHTML = cardsHtml + capNote;
    return hits;
}

export async function initDrugGuideView(opts = {}) {
    const lang = opts.lang || getLang();
    if (!isModuleEnabled('drugGuide', opts.store)) return null;

    const searchInput = typeof document !== 'undefined' ? document.getElementById('dg-search-input') : null;
    if (searchInput && opts.resetQuery) {
        dgState.query = '';
        searchInput.value = '';
    }

    if (dgState.guide && !dgState.loadError && !opts.forceReload) {
        renderDrugGuideResults(opts);
        return { available: true, count: dgState.guide.drugs.length };
    }

    dgState.loading = true;
    dgState.loadError = false;
    renderDrugGuideResults(opts);

    const loader = opts.loader || loadDrugGuide;
    try {
        const loaded = await loader();
        if (!loaded || !loaded.meta || !loaded.dictionaries || !Array.isArray(loaded.drugs)) {
            throw new Error('invalid-guide');
        }
        dgState.guide = loaded;
        dgState.loadError = false;
        dgState.loading = false;
        renderDrugGuideResults({ ...opts, guide: loaded });
        return { available: true, count: loaded.drugs.length };
    } catch {
        dgState.guide = null;
        dgState.loadError = true;
        dgState.loading = false;
        renderDrugGuideResults(opts);
        return { available: false };
    }
}

export function handleDrugGuideSearchInput(value, opts = {}) {
    dgState.query = String(value || '');
    if (dgState.debounceTimer) clearTimeout(dgState.debounceTimer);
    const delay = typeof opts.delay === 'number' ? opts.delay : SEARCH_DEBOUNCE_MS;
    dgState.debounceTimer = setTimeout(() => {
        dgState.debounceTimer = null;
        renderDrugGuideResults(opts);
    }, delay);
    return dgState.debounceTimer;
}

export function selectDrugGuideForm(formIdx, strength = '') {
    dgState.selectedFormIndex = Number.isFinite(Number(formIdx)) ? Number(formIdx) : 0;
    dgState.selectedStrength = String(strength || '');
    renderDrugGuideDetail();
}

export function showMoreDrugGuideProducts() {
    dgState.productsShown += PRODUCTS_PAGE_SIZE;
    renderDrugGuideDetail();
}

export function openDrugGuideDetail(drugId, opts = {}) {
    const guide = opts.guide || dgState.guide;
    if (!guide || !Array.isArray(guide.drugs)) return null;
    const drug = guide.drugs.find((d) => d.id === drugId);
    if (!drug) return null;

    if (opts.guide) dgState.guide = opts.guide;
    dgState.selectedDrug = drug;
    dgState.productsShown = PRODUCTS_PAGE_SIZE;
    dgState.selectedFormIndex = 0;
    dgState.selectedStrength = drug.forms?.[0]?.strengths?.[0] || '';

    renderDrugGuideDetail(opts);
    const modal = typeof document !== 'undefined' ? document.getElementById('drug-guide-detail-modal') : null;
    if (modal) modal.classList.remove('hidden');
    return drug;
}

export function closeDrugGuideDetail() {
    dgState.selectedDrug = null;
    const modal = typeof document !== 'undefined' ? document.getElementById('drug-guide-detail-modal') : null;
    if (modal) modal.classList.add('hidden');
}

export function addSelectedDrugToMeds(opts = {}) {
    const guide = opts.guide || dgState.guide;
    const drug = opts.drug || dgState.selectedDrug;
    if (!guide || !drug) return null;

    const lang = opts.lang || getLang();
    const d = describeDrug(guide, drug, lang);
    const forms = Array.isArray(drug.forms) ? drug.forms : [];
    const chosenForm = forms[dgState.selectedFormIndex] || forms[0];
    const type = chosenForm && MED_TYPES[chosenForm.type] ? chosenForm.type : 'pill';
    const strength = dgState.selectedStrength || chosenForm?.strengths?.[0] || '';
    const payload = { name: d.title, type, strength };

    const addFn = opts.onAddMed || openAddFromDrugGuide;
    addFn(payload);
    return payload;
}

export function addProductToMeds(productIndex, opts = {}) {
    const guide = opts.guide || dgState.guide;
    const drug = opts.drug || dgState.selectedDrug;
    if (!guide || !drug || !Array.isArray(drug.products)) return null;
    const row = drug.products[productIndex];
    if (!row) return null;

    const lang = opts.lang || getLang();
    const d = describeDrug(guide, drug, lang);
    const dp = describeProduct(guide, row);
    const fallbackType = drug.forms?.[0]?.type || 'pill';
    const type = guessFormTypeFromLabel(dp.form, fallbackType);
    const payload = {
        name: dp.brandName || d.title,
        type,
        strength: dp.dosage || ''
    };

    const addFn = opts.onAddMed || openAddFromDrugGuide;
    addFn(payload);
    return payload;
}

export function renderDrugGuideDetail(opts = {}) {
    const guide = opts.guide || dgState.guide;
    const drug = opts.drug || dgState.selectedDrug;
    const body = typeof document !== 'undefined' ? document.getElementById('dg-detail-body') : null;
    if (!guide || !drug || !body) return null;

    const lang = opts.lang || getLang();
    const dict = getDict(lang);
    const d = describeDrug(guide, drug, lang);

    const discEl = document.getElementById('dg-detail-disclaimer');
    if (discEl) discEl.innerText = d.disclaimer || getDisclaimerText(guide, lang);
    const titleEl = document.getElementById('dg-detail-title');
    if (titleEl) titleEl.innerText = d.title;
    const innEl = document.getElementById('dg-detail-inn');
    if (innEl) {
        const showInn = d.inn && d.inn.toLowerCase() !== String(d.title || '').toLowerCase();
        innEl.innerText = showInn ? d.inn : '';
        innEl.classList.toggle('hidden', !showInn);
    }

    const badges = [];
    if (drug.reviewStatus === 'unreviewed') {
        badges.push(`<span class="text-[11px] font-bold bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 px-2.5 py-1 rounded-lg">${esc(t('drugGuideBadgeUnreviewed', {}, lang))}</span>`);
    }
    if (drug.descriptionSource === null) {
        badges.push(`<span class="text-[11px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200 px-2.5 py-1 rounded-lg">${esc(t('drugGuideBadgeIdentityOnly', {}, lang))}</span>`);
    } else {
        badges.push(`<span class="text-[11px] font-bold bg-indigo-50 dark:bg-indigo-950/50 text-[var(--color-primary)] dark:text-indigo-200 px-2.5 py-1 rounded-lg">${esc(t('drugGuideBadgeAssistive', {}, lang))}</span>`);
    }

    let describedHtml = '';
    if (drug.descriptionSource === null) {
        describedHtml = `<div class="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">${esc(t('drugGuideIdentityOnlyNotice', {}, lang))}</div>`;
    } else {
        const blocks = [];
        if (d.classLabel && drug.class && drug.class !== 'unclassified') {
            blocks.push(`<div><div class="font-bold text-slate-700 dark:text-slate-200">${esc(t('drugGuideClassLabel', {}, lang))}</div><div class="text-slate-600 dark:text-slate-300 mt-0.5">${esc(d.classLabel)}</div></div>`);
        }
        if (Array.isArray(drug.uses) && drug.uses.length > 0 && d.usesText) {
            blocks.push(`<div><div class="font-bold text-slate-700 dark:text-slate-200">${esc(t('drugGuideUsesLabel', {}, lang))}</div><div class="text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">${esc(d.usesText)}</div></div>`);
        }
        const notes = (d.notes || []).filter(Boolean);
        if (notes.length > 0) {
            blocks.push(`<div><div class="font-bold text-amber-900 dark:text-amber-300">${esc(t('drugGuideFlagsLabel', {}, lang))}</div><ul class="mt-1 space-y-1 text-amber-900 dark:text-amber-200">${notes.map((n) => `<li>• ${esc(n)}</li>`).join('')}</ul></div>`);
        }
        if (blocks.length > 0) {
            describedHtml = `<div class="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 space-y-2.5 text-xs">${blocks.join('')}</div>`;
        }
    }

    const officialStatusHtml = `
        <div class="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-3.5 text-xs space-y-1">
            <div class="font-bold text-slate-700 dark:text-slate-200">${esc(t('drugGuideOfficialStatusLabel', {}, lang))}</div>
            <div class="font-bold text-slate-900 dark:text-slate-100">${esc(d.statusLabel || drug.status || '—')}</div>
        </div>`;

    const forms = Array.isArray(drug.forms) ? drug.forms : [];
    const formsHtml = forms.length > 0 ? `
        <div class="space-y-2">
            <h4 class="font-black text-xs text-slate-700 dark:text-slate-200">${esc(t('drugGuideFormsLabel', {}, lang))}</h4>
            <div class="space-y-2">
                ${forms.map((f, fIdx) => {
                    const formType = MED_TYPES[f.type] ? f.type : 'other';
                    const formIcon = MED_TYPES[formType][0];
                    const formName = (dict.medTypes && dict.medTypes[formType]) || MED_TYPES[formType][1];
                    const strengths = Array.isArray(f.strengths) ? f.strengths : [];
                    const isSelectedForm = dgState.selectedFormIndex === fIdx;
                    const strengthsChips = strengths.map((s) => {
                        const active = isSelectedForm && dgState.selectedStrength === s;
                        return `<button type="button" data-action="dg-select-form" data-form-index="${fIdx}" data-strength="${esc(s)}" class="px-2.5 py-1 rounded-xl text-xs font-bold border transition ${active ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]' : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'}">${esc(s)}</button>`;
                    }).join('');
                    return `<div class="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-xs font-bold text-slate-800 dark:text-slate-100">${formIcon} ${esc(formName)}</span>
                            ${strengths.length === 0 ? `<button type="button" data-action="dg-select-form" data-form-index="${fIdx}" data-strength="" class="px-2.5 py-1 rounded-xl text-xs font-bold border ${isSelectedForm ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]' : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700'}">${esc(formName)}</button>` : ''}
                        </div>
                        ${strengthsChips ? `<div class="flex flex-wrap gap-1.5">${strengthsChips}</div>` : ''}
                    </div>`;
                }).join('')}
            </div>
        </div>` : '';

    const addBtnHtml = `<button type="button" id="dg-add-to-meds-btn" data-action="dg-add-to-meds" class="w-full btn-primary">${esc(t('drugGuideAddToMedsBtn', {}, lang))}</button>`;

    const products = Array.isArray(drug.products) ? drug.products : [];
    const shownCount = Math.min(products.length, dgState.productsShown);
    const visibleProducts = products.slice(0, shownCount);

    const grouped = new Map();
    visibleProducts.forEach((row, idx) => {
        const dp = describeProduct(guide, row);
        const brandKey = dp.brandName || '—';
        if (!grouped.has(brandKey)) grouped.set(brandKey, []);
        grouped.get(brandKey).push({ idx, dp });
    });

    const groupsHtml = grouped.size > 0
        ? [...grouped.entries()].map(([brandName, items]) => `
            <div class="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-3 space-y-2.5">
                <div class="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 pb-2">
                    <h5 class="font-black text-xs text-slate-900 dark:text-slate-100">${esc(brandName)}</h5>
                    <span class="text-[11px] font-bold text-slate-500 dark:text-slate-400">${esc(String(items.length))}</span>
                </div>
                <div class="space-y-2">
                    ${items.map(({ idx, dp }) => `
                        <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 space-y-1.5 text-xs">
                            <div class="flex items-center justify-between gap-2 flex-wrap">
                                <span class="font-bold text-[var(--color-primary)] dark:text-indigo-300">${esc(t('drugGuideRegLabel', {}, lang))}: <bdi dir="ltr">${esc(dp.registrationNumber || '—')}</bdi></span>
                                <span class="text-[11px] font-mono text-slate-600 dark:text-slate-300" dir="ltr">type: ${esc(dp.type || '—')} · origin: ${esc(dp.origin || '—')}</span>
                            </div>
                            <div class="text-slate-700 dark:text-slate-200"><span class="font-semibold">${esc(t('drugGuideFormLabel', {}, lang))}:</span> ${esc(dp.form || '—')}</div>
                            <div class="text-slate-700 dark:text-slate-200"><span class="font-semibold">${esc(t('drugGuideDosageLabel', {}, lang))}:</span> ${esc(dp.dosage || '—')}</div>
                            <div class="text-slate-600 dark:text-slate-300"><span class="font-semibold">${esc(t('drugGuidePackagingLabel', {}, lang))}:</span> ${esc(dp.packaging || '—')}</div>
                            <div class="text-slate-600 dark:text-slate-300"><span class="font-semibold">${esc(t('drugGuideLabLabel', {}, lang))}:</span> ${esc(dp.laboratory || '—')} (${esc(dp.country || '—')})</div>
                            <button type="button" data-action="dg-add-product-to-meds" data-product-index="${idx}" class="btn-secondary !min-h-[38px] !py-1.5 !px-3 text-xs mt-1">${esc(t('drugGuideAddToMedsBtn', {}, lang))}</button>
                        </div>
                    `).join('')}
                </div>
            </div>`).join('')
        : `<div class="p-4 text-center text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 rounded-2xl">${esc(t('drugGuideNoPresentations', {}, lang))}</div>`;

    const remaining = products.length - shownCount;
    const showMoreHtml = remaining > 0
        ? `<button type="button" id="dg-show-more-btn" data-action="dg-show-more" class="w-full btn-secondary">${esc(t('drugGuideShowMore', { n: remaining }, lang))}</button>`
        : '';

    body.innerHTML = `
        <div class="flex flex-wrap gap-1.5">${badges.join('')}</div>
        ${describedHtml}
        ${officialStatusHtml}
        ${formsHtml}
        ${addBtnHtml}
        <div class="space-y-2.5 pt-1">
            <h4 class="font-black text-xs text-slate-700 dark:text-slate-200">${esc(t('drugGuidePresentationsSection', {}, lang))} (${esc(String(products.length))})</h4>
            <div class="space-y-2.5">${groupsHtml}</div>
            ${showMoreHtml}
        </div>`;

    return {
        title: d.title,
        shownCount,
        totalCount: products.length
    };
}
