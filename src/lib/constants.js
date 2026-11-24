export const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

export const MONTH_NAMES = [
    'جانفي', 'فيفري', 'مارس', 'أفريل', 'ماي', 'جوان',
    'جويلية', 'أوت', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
];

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
export const CHIP_LABELS = { 6: 'سبت', 0: 'أحد', 1: 'إثنين', 2: 'ثلاثاء', 3: 'أربعاء', 4: 'خميس', 5: 'جمعة' };

export const FONT_SCALES = { 1: 1, 2: 1.15, 3: 1.3 };

export const SECTIONS = ['modules', 'profile', 'security', 'motion', 'notify', 'battery', 'stats', 'report', 'hijri', 'backup', 'guide', 'theme', 'font', 'lang', 'name', 'about'];

export const TAB_GROUPS = { monthly: 'cal', weekly: 'cal', appointments: 'care', notes: 'care', metrics: 'care' };
export const TABS = {
    cal: [['monthly', '📅 الشهري'], ['weekly', '📋 الأسبوعي']],
    care: [['appointments', '🩺 المواعيد'], ['notes', '📝 الملاحظات والأعراض']]
};

export const CELEBRATION_MSGS = [
    'أحسنت! أتممت جرعات اليوم كاملة 🎉',
    'التزامك اليوم يصنع فرقاً في صحتك غداً 💙',
    'يوم مكتمل، الحمد لله على العافية 🌿',
    'خطوة صغيرة كل يوم تصنع تعافياً كبيراً ✨',
    'عمل رائع، استمر على هذا النهج 👏',
    'جسمك يشكرك على هذا الانتظام 💚',
    'اكتمل يومك، خذ قسطاً من الراحة 🌙'
];

export const SUB_ROTATE = ['Medication & Care Companion', 'رفيق العناية بالأدوية'];
export const FOOTER_TIPS = [
    '💧 اشرب الماء بانتظام',
    '⏰ التزم بمواعيد جرعاتك',
    '🌿 الراحة جزء من العلاج',
    '🩺 لا تنسَ مراجعة طبيبك',
    '🌙 نم مبكراً لتتعافى أسرع'
];

export const KEY_RE = /^(meds_\d{4}-\d{2}-\d{2}|customMeds|wellness_structured_notes|wellness_appointments|darkMode|wellness_hijri_offset|wellness_last_backup|wellness_first_use|wellness_user_name|wellness_font_scale|wellness_notify|wellness_rem2|wellness_motion|wellness_lang|wellness_high_contrast|wellness_modules|wellness_water_cfg|wellness_water_logs|wellness_health_metrics|wellness_dose_logs|wellness_inbox|wellness_med_profile|wellness_schema_version)$/;
