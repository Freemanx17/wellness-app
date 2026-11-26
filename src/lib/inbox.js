import { readArr, safeSet } from './storage.js';

export const MAX_INBOX_ITEMS = 50;

export function getInbox(customStore) {
    return readArr('wellness_inbox', customStore)
        .filter(item => item && typeof item === 'object' && typeof item.id === 'string')
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export function getUnreadInboxCount(customStore) {
    return getInbox(customStore).reduce((acc, item) => acc + (item.read ? 0 : 1), 0);
}

export function addInboxItem({ id, dedupeKey = '', type = 'info', title = '', body = '', createdAt, read = false, target = null } = {}, customStore) {
    const cleanTitle = String(title || '').trim();
    const cleanBody = String(body || '').trim();
    if (!cleanTitle && !cleanBody) return null;

    const list = getInbox(customStore);
    if (dedupeKey && list.some(x => x.dedupeKey === dedupeKey)) {
        return null;
    }

    const entry = {
        id: id || ('inb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)),
        dedupeKey: String(dedupeKey || ''),
        type: String(type || 'info'),
        title: cleanTitle,
        body: cleanBody,
        createdAt: typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : Date.now(),
        read: !!read,
        target: target && typeof target === 'object' ? target : null
    };

    const next = [entry, ...list].slice(0, MAX_INBOX_ITEMS);
    safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return entry;
}

export function markInboxRead(id, customStore) {
    if (!id) return false;
    const list = getInbox(customStore);
    let changed = false;
    const next = list.map(item => {
        if (item.id === id && !item.read) {
            changed = true;
            return { ...item, read: true };
        }
        return item;
    });
    if (changed) safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return changed;
}

export function markInboxReadByDedupeKey(dedupeKey, customStore) {
    if (!dedupeKey) return false;
    const list = getInbox(customStore);
    let changed = false;
    const next = list.map(item => {
        if (item.dedupeKey === dedupeKey && !item.read) {
            changed = true;
            return { ...item, read: true };
        }
        return item;
    });
    if (changed) safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return changed;
}

export function markAllInboxRead(customStore) {
    const list = getInbox(customStore);
    if (!list.some(item => !item.read)) return false;
    const next = list.map(item => ({ ...item, read: true }));
    safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return true;
}

export function deleteInboxItem(id, customStore) {
    if (!id) return false;
    const list = getInbox(customStore);
    const next = list.filter(item => item.id !== id);
    if (next.length === list.length) return false;
    safeSet('wellness_inbox', JSON.stringify(next), { store: customStore });
    return true;
}

export function clearInbox(customStore) {
    return safeSet('wellness_inbox', '[]', { store: customStore });
}
