const docStates = new WeakMap();
let fallbackState = { count: 0, savedScrollY: 0 };

function getDocState(doc) {
    if (!doc || typeof doc !== 'object') return fallbackState;
    let state = docStates.get(doc);
    if (!state) {
        state = { count: 0, savedScrollY: 0 };
        docStates.set(doc, state);
    }
    return state;
}

function readScrollY(doc, win) {
    if (win && typeof win.scrollY === 'number' && Number.isFinite(win.scrollY)) return win.scrollY;
    if (win && typeof win.pageYOffset === 'number' && Number.isFinite(win.pageYOffset)) return win.pageYOffset;
    if (doc?.documentElement && typeof doc.documentElement.scrollTop === 'number' && Number.isFinite(doc.documentElement.scrollTop)) {
        return doc.documentElement.scrollTop;
    }
    if (doc?.body && typeof doc.body.scrollTop === 'number' && Number.isFinite(doc.body.scrollTop)) {
        return doc.body.scrollTop;
    }
    return 0;
}

function restoreScrollY(doc, win, y) {
    if (win && typeof win.scrollTo === 'function') {
        win.scrollTo(0, y);
        return;
    }
    if (doc?.documentElement && typeof doc.documentElement.scrollTop === 'number') {
        doc.documentElement.scrollTop = y;
    }
    if (doc?.body && typeof doc.body.scrollTop === 'number') {
        doc.body.scrollTop = y;
    }
}

export function lockScroll(doc = globalThis.document, win = globalThis.window) {
    const state = getDocState(doc);
    if (state.count === 0) {
        state.savedScrollY = readScrollY(doc, win);
        doc?.documentElement?.classList?.add('modal-open');
    }
    state.count += 1;
    return state.count;
}

export function unlockScroll(doc = globalThis.document, win = globalThis.window) {
    const state = getDocState(doc);
    if (state.count <= 0) {
        state.count = 0;
        doc?.documentElement?.classList?.remove('modal-open');
        return 0;
    }
    state.count -= 1;
    if (state.count === 0) {
        doc?.documentElement?.classList?.remove('modal-open');
        restoreScrollY(doc, win, state.savedScrollY);
    }
    return state.count;
}

export function getScrollLockCount(doc = globalThis.document) {
    return getDocState(doc).count;
}

export function resetScrollLock(doc = globalThis.document) {
    const state = getDocState(doc);
    state.count = 0;
    state.savedScrollY = 0;
    doc?.documentElement?.classList?.remove('modal-open');
}

function resolveModalEl(target, doc = globalThis.document) {
    if (!target) return null;
    if (typeof target === 'string') return doc?.getElementById ? doc.getElementById(target) : null;
    return target;
}

export function openModal(target, doc = globalThis.document, win = globalThis.window) {
    const el = resolveModalEl(target, doc);
    if (!el || !el.classList) return false;
    const wasHidden = el.classList.contains('hidden');
    el.classList.remove('hidden');
    if (wasHidden) lockScroll(doc, win);
    return true;
}

export function closeModal(target, doc = globalThis.document, win = globalThis.window) {
    const el = resolveModalEl(target, doc);
    if (!el || !el.classList) return false;
    const wasOpen = !el.classList.contains('hidden');
    el.classList.add('hidden');
    if (wasOpen) unlockScroll(doc, win);
    return true;
}
