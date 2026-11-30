export const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export const MED_TYPES = {
    pill: ['💊', 'قرص / كبسولة'],
    injection: ['💉', 'حقنة'],
    ointment: ['🧴', 'مرهم / كريم'],
    syrup: ['🥄', 'شراب / مشروب'],
    drops: ['💧', 'قطرات'],
    spray: ['🌬️', 'بخاخ'],
    patch: ['🩹', 'لصقة'],
    other: ['🧪', 'أخرى']
};

export const SLOT_LABEL = { 1: 'صباحاً', 2: 'منتصف النهار', 3: 'قبل النوم' };
export const DEFAULT_TIMES = { 1: '08:00', 2: '13:00', 3: '21:30' };

export const CHIP_ORDER = [6, 0, 1, 2, 3, 4, 5];

export const FONT_SCALES = { 1: 1, 2: 1.15, 3: 1.3 };

export const SECTIONS = ['modules', 'drugGuide', 'profile', 'security', 'motion', 'hijri', 'weekStart', 'feedback', 'notify', 'battery', 'stats', 'report', 'backup', 'guide', 'theme', 'font', 'lang', 'name', 'about'];

export const TAB_GROUPS = { monthly: 'cal', weekly: 'cal', appointments: 'care', notes: 'care', metrics: 'care', mood: 'care', reports: 'care' };

export const CELEBRATION_MSGS = [
    'أحسنت! أتممت جرعات اليوم كاملة 🎉',
    'التزامك اليوم يصنع فرقاً في صحتك غداً 💙',
    'يوم مكتمل، الحمد لله على العافية 🌿',
    'خطوة صغيرة كل يوم تصنع تعافياً كبيراً ✨',
    'عمل رائع، استمر على هذا النهج 👏',
    'جسمك يشكرك على هذا الانتظام 💚',
    'اكتمل يومك، خذ قسطاً من الراحة 🌙'
];

export const KEY_RE = /^(meds_\d{4}-\d{2}-\d{2}|customMeds|wellness_structured_notes|wellness_appointments|darkMode|wellness_hijri_offset|wellness_week_start|wellness_meds_sort|wellness_sound_check|wellness_confetti_dose|wellness_last_backup|wellness_first_use|wellness_user_name|wellness_font_scale|wellness_notify|wellness_rem2|wellness_motion|wellness_lang|wellness_high_contrast|wellness_modules|wellness_water_cfg|wellness_water_logs|wellness_health_metrics|wellness_mood_log|wellness_mood_prompt_dismissed|wellness_daily_msg_state|wellness_daily_msg_themes|wellness_dose_logs|wellness_inbox|wellness_med_profile|wellness_schema_version)$/;
