import { MED_TYPES } from '../lib/constants.js';
import { describeDrug, describeProduct, loadDrugGuide, searchDrugs, searchProducts } from '../lib/drugGuide.js';
import { getDict, getLang, t } from '../lib/i18n.js';
import { ICONS } from '../lib/icons.js';
import { isModuleEnabled } from '../lib/modules.js';
import { findByRegistration, parseRegistrationCandidates } from '../lib/scanReg.js';
import { closeModal, openModal } from '../lib/scrollLock.js';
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

function renderStatusCard(message, icon = ICONS.emptyDrugGuide) {
    return `<div class="card p-6 text-center space-y-2.5"><div class="text-[var(--color-primary)]" aria-hidden="true">${icon}</div><p class="t-caption text-[var(--text-muted)] leading-relaxed">${esc(message)}</p></div>`;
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
        box.innerHTML = renderStatusCard(t('drugGuideNoResults', {}, lang), ICONS.emptySearch);
        return [];
    }

    const cardsHtml = hits.map(({ drug, matchedBrands, matchedRegNumbers = [] }) => {
        const d = describeDrug(guide, drug, lang);
        const badges = [];
        if (drug.reviewStatus === 'unreviewed') {
            badges.push(`<span class="t-caption font-bold bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning)] px-2 py-0.5 rounded-md">${esc(t('drugGuideBadgeUnreviewed', {}, lang))}</span>`);
        }
        if (drug.descriptionSource === null) {
            badges.push(`<span class="t-caption font-bold bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-main)] px-2 py-0.5 rounded-md">${esc(t('drugGuideBadgeIdentityOnly', {}, lang))}</span>`);
        }
        badges.push(`<span class="t-caption font-semibold bg-[var(--color-primary-soft)] text-[var(--color-primary-text)] px-2 py-0.5 rounded-md">${esc(t('drugGuidePresentationsCount', { n: d.productCount }, lang))}</span>`);

        const innLine = d.inn && d.inn.toLowerCase() !== String(d.title || '').toLowerCase()
            ? `<p class="t-caption text-[var(--text-muted)] font-medium"><bdi>${esc(d.inn)}</bdi></p>`
            : '';
        const matchBrandsLine = matchedBrands.length > 0
            ? `<p class="t-caption text-[var(--text-muted)] truncate"><bdi>${esc(matchedBrands.join(' · '))}</bdi></p>`
            : '';
        const matchRegLine = matchedRegNumbers.length > 0
            ? `<p class="t-caption font-bold text-[var(--color-primary-text)]">${esc(t('drugGuideRegLabel', {}, lang))}: ${matchedRegNumbers.map((r) => `<bdi dir="ltr">${esc(r)}</bdi>`).join(' · ')}</p>`
            : '';

        return `<div role="button" tabindex="0" data-action="dg-open-drug" data-drug-id="${esc(drug.id)}" class="card p-4 cursor-pointer space-y-2 min-h-[64px]">
            <div class="flex items-start justify-between gap-2">
                <h3 class="t-title text-[var(--text-main)] leading-snug"><bdi>${esc(d.title)}</bdi></h3>
                <span class="inline-flex rtl:rotate-180 text-[var(--text-muted)] shrink-0" aria-hidden="true">${ICONS.chevronRight}</span>
            </div>
            ${innLine}
            ${matchBrandsLine}
            ${matchRegLine}
            <div class="flex flex-wrap gap-1.5">${badges.join('')}</div>
        </div>`;
    }).join('');

    const capNote = hits.length >= MAX_SEARCH_RESULTS
        ? `<p class="t-caption text-center text-[var(--text-muted)] px-2">${esc(t('drugGuideMaxResultsNote', { n: MAX_SEARCH_RESULTS }, lang))}</p>`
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
    openModal('drug-guide-detail-modal');
    return drug;
}

export function closeDrugGuideDetail() {
    dgState.selectedDrug = null;
    closeModal('drug-guide-detail-modal');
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
        badges.push(`<span class="t-caption font-bold bg-[var(--color-warning-bg)] border border-[var(--color-warning-border)] text-[var(--color-warning)] px-2.5 py-1 rounded-lg">${esc(t('drugGuideBadgeUnreviewed', {}, lang))}</span>`);
    }
    if (drug.descriptionSource === null) {
        badges.push(`<span class="t-caption font-bold bg-[var(--bg-subtle)] border border-[var(--border-subtle)] text-[var(--text-main)] px-2.5 py-1 rounded-lg">${esc(t('drugGuideBadgeIdentityOnly', {}, lang))}</span>`);
    } else {
        badges.push(`<span class="t-caption font-bold bg-[var(--color-primary-soft)] text-[var(--color-primary-text)] px-2.5 py-1 rounded-lg">${esc(t('drugGuideBadgeAssistive', {}, lang))}</span>`);
    }

    let describedHtml = '';
    if (drug.descriptionSource === null) {
        describedHtml = `<div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl p-3.5 t-caption text-[var(--text-main)] leading-relaxed">${esc(t('drugGuideIdentityOnlyNotice', {}, lang))}</div>`;
    } else {
        const blocks = [];
        if (d.classLabel && drug.class && drug.class !== 'unclassified') {
            blocks.push(`<div><div class="font-bold text-[var(--text-main)]">${esc(t('drugGuideClassLabel', {}, lang))}</div><div class="text-[var(--text-muted)] mt-0.5">${esc(d.classLabel)}</div></div>`);
        }
        if (Array.isArray(drug.uses) && drug.uses.length > 0 && d.usesText) {
            blocks.push(`<div><div class="font-bold text-[var(--text-main)]">${esc(t('drugGuideUsesLabel', {}, lang))}</div><div class="text-[var(--text-muted)] mt-0.5 leading-relaxed">${esc(d.usesText)}</div></div>`);
        }
        const notes = (d.notes || []).filter(Boolean);
        if (notes.length > 0) {
            blocks.push(`<div><div class="font-bold text-[var(--color-warning)]">${esc(t('drugGuideFlagsLabel', {}, lang))}</div><ul class="mt-1 space-y-1 text-[var(--color-warning)]">${notes.map((n) => `<li>• ${esc(n)}</li>`).join('')}</ul></div>`);
        }
        if (blocks.length > 0) {
            describedHtml = `<div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl p-3.5 space-y-2.5 t-caption">${blocks.join('')}</div>`;
        }
    }

    const officialStatusHtml = `
        <div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl p-3.5 t-caption space-y-1">
            <div class="font-bold text-[var(--text-muted)]">${esc(t('drugGuideOfficialStatusLabel', {}, lang))}</div>
            <div class="font-bold text-[var(--text-main)]">${esc(d.statusLabel || drug.status || '—')}</div>
        </div>`;

    const forms = Array.isArray(drug.forms) ? drug.forms : [];
    const formsHtml = forms.length > 0 ? `
        <div class="space-y-2">
            <h4 class="font-extrabold t-caption text-[var(--text-main)]">${esc(t('drugGuideFormsLabel', {}, lang))}</h4>
            <div class="space-y-2">
                ${forms.map((f, fIdx) => {
                    const formType = MED_TYPES[f.type] ? f.type : 'other';
                    const formIcon = MED_TYPES[formType][0];
                    const formName = (dict.medTypes && dict.medTypes[formType]) || MED_TYPES[formType][1];
                    const strengths = Array.isArray(f.strengths) ? f.strengths : [];
                    const isSelectedForm = dgState.selectedFormIndex === fIdx;
                    const strengthsChips = strengths.map((s) => {
                        const active = isSelectedForm && dgState.selectedStrength === s;
                        return `<button type="button" data-action="dg-select-form" data-form-index="${fIdx}" data-strength="${esc(s)}" class="px-2.5 py-1 rounded-xl t-caption font-bold border transition ${active ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]' : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-subtle)]'}"><bdi>${esc(s)}</bdi></button>`;
                    }).join('');
                    return `<div class="p-3 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border-subtle)] space-y-2">
                        <div class="flex items-center justify-between gap-2">
                            <span class="t-caption font-bold text-[var(--text-main)]">${formIcon} ${esc(formName)}</span>
                            ${strengths.length === 0 ? `<button type="button" data-action="dg-select-form" data-form-index="${fIdx}" data-strength="" class="px-2.5 py-1 rounded-xl t-caption font-bold border ${isSelectedForm ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]' : 'bg-[var(--bg-surface)] text-[var(--text-main)] border-[var(--border-subtle)]'}">${esc(formName)}</button>` : ''}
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
            <div class="bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl p-3 space-y-2.5">
                <div class="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
                    <h5 class="font-extrabold t-caption text-[var(--text-main)]"><bdi>${esc(brandName)}</bdi></h5>
                    <span class="t-caption font-bold text-[var(--text-muted)] tabular-nums">${esc(String(items.length))}</span>
                </div>
                <div class="space-y-2">
                    ${items.map(({ idx, dp }) => `
                        <div class="card p-2.5 space-y-1.5 t-caption">
                            <div class="flex items-center justify-between gap-2 flex-wrap">
                                <span class="font-bold text-[var(--color-primary-text)]">${esc(t('drugGuideRegLabel', {}, lang))}: <bdi dir="ltr">${esc(dp.registrationNumber || '—')}</bdi></span>
                                <span class="t-caption font-mono text-[var(--text-muted)]" dir="ltr">type: ${esc(dp.type || '—')} · origin: ${esc(dp.origin || '—')}</span>
                            </div>
                            <div class="text-[var(--text-main)]"><span class="font-semibold">${esc(t('drugGuideFormLabel', {}, lang))}:</span> ${esc(dp.form || '—')}</div>
                            <div class="text-[var(--text-main)]"><span class="font-semibold">${esc(t('drugGuideDosageLabel', {}, lang))}:</span> <bdi>${esc(dp.dosage || '—')}</bdi></div>
                            <div class="text-[var(--text-muted)]"><span class="font-semibold">${esc(t('drugGuidePackagingLabel', {}, lang))}:</span> ${esc(dp.packaging || '—')}</div>
                            <div class="text-[var(--text-muted)]"><span class="font-semibold">${esc(t('drugGuideLabLabel', {}, lang))}:</span> <bdi>${esc(dp.laboratory || '—')} (${esc(dp.country || '—')})</bdi></div>
                            <button type="button" data-action="dg-add-product-to-meds" data-product-index="${idx}" class="btn-secondary !min-h-[38px] !py-1.5 !px-3 t-caption mt-1">${esc(t('drugGuideAddToMedsBtn', {}, lang))}</button>
                        </div>
                    `).join('')}
                </div>
            </div>`).join('')
        : `<div class="p-4 text-center t-caption text-[var(--text-muted)] bg-[var(--bg-subtle)] border border-[var(--border-subtle)] rounded-2xl">${esc(t('drugGuideNoPresentations', {}, lang))}</div>`;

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
            <h4 class="font-extrabold t-caption text-[var(--text-main)]">${esc(t('drugGuidePresentationsSection', {}, lang))} (${esc(String(products.length))})</h4>
            <div class="space-y-2.5">${groupsHtml}</div>
            ${showMoreHtml}
        </div>`;

    return {
        title: d.title,
        shownCount,
        totalCount: products.length
    };
}
