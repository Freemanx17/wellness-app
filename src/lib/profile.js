import { readJSON, safeSet } from './storage.js';

export const BLOOD_TYPES = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export function getMedProfile(customStore) {
    const raw = readJSON('wellness_med_profile', {}, customStore);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { bloodType: '', allergies: '', conditions: '', emergencyName: '', emergencyPhone: '' };
    }
    return {
        bloodType: BLOOD_TYPES.includes(raw.bloodType) ? raw.bloodType : '',
        allergies: typeof raw.allergies === 'string' ? raw.allergies.trim().slice(0, 300) : '',
        conditions: typeof raw.conditions === 'string' ? raw.conditions.trim().slice(0, 300) : '',
        emergencyName: typeof raw.emergencyName === 'string' ? raw.emergencyName.trim().slice(0, 60) : '',
        emergencyPhone: typeof raw.emergencyPhone === 'string' ? raw.emergencyPhone.trim().slice(0, 30) : ''
    };
}

export function saveMedProfile(input = {}, customStore) {
    const clean = {
        bloodType: BLOOD_TYPES.includes(input.bloodType) ? input.bloodType : '',
        allergies: String(input.allergies || '').trim().slice(0, 300),
        conditions: String(input.conditions || '').trim().slice(0, 300),
        emergencyName: String(input.emergencyName || '').trim().slice(0, 60),
        emergencyPhone: String(input.emergencyPhone || '').trim().slice(0, 30)
    };
    safeSet('wellness_med_profile', JSON.stringify(clean), { store: customStore });
    return clean;
}

export function hasMedProfileData(profile) {
    if (!profile || typeof profile !== 'object') return false;
    return !!(
        profile.bloodType ||
        profile.allergies ||
        profile.conditions ||
        profile.emergencyName ||
        profile.emergencyPhone
    );
}
