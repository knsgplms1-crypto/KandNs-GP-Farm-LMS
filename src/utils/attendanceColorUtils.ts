import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db, auth } from '../firebase';
import { CalendarCardColorConfig, AttendanceCalendarColors, AttendanceSettingsConfig } from '../types';

/**
 * Ordered list of configuration keys representing the 13 attendance status entries
 * specified in the system requirement:
 * 1. P - Present
 * 2. A - Absent
 * 3. OD - Out Duty
 * 4. TRF - Transferred
 * 5. RES - Resigned
 * 6. LFT - Left
 * 7. AL - Annual Leave
 * 8. CL - Casual Leave
 * 9. SL - Sick Leave
 * 10. LWP - Leave Without Pay
 * 11. MO - Monthly
 * 12. GL - Gazetted
 * 13. GL - Islamic
 */
export const ATTENDANCE_STATUS_KEYS: string[] = [
  'P',
  'A',
  'OD',
  'TRF',
  'RES',
  'LFT',
  'AL',
  'CL',
  'SL',
  'LWP',
  'MO',
  'GL_GAZETTED',
  'GL_ISLAMIC',
];

/**
 * System default color configuration preserving the exact existing application colors:
 * - P: Emerald 800 (#065f46)
 * - A: Red 600 (#dc2626)
 * - OD: Emerald 400 (#34d399)
 * - TRF: Teal 600 (#0d9488)
 * - RES: Orange 600 (#ea580c)
 * - LFT: Slate 700 (#334155)
 * - AL: Yellow 200 (#fef08a)
 * - CL: Orange 200 (#fed7aa)
 * - SL: Sky 200 (#bae6fd)
 * - LWP: Slate 300 (#cbd5e1)
 * - MO: Pink 200 (#fbcfe8)
 * - GL Gazetted: Brown / Amber 900 (#78350f)
 * - GL Islamic: Purple 600 (#9333ea)
 */
export const DEFAULT_CALENDAR_CARD_COLORS: AttendanceCalendarColors = {
  P: {
    key: 'P',
    code: 'P',
    description: 'Present',
    bgColor: '#065f46',
    textColor: '#ffffff',
    borderColor: '#064e3b',
  },
  A: {
    key: 'A',
    code: 'A',
    description: 'Absent',
    bgColor: '#dc2626',
    textColor: '#ffffff',
    borderColor: '#b91c1c',
  },
  OD: {
    key: 'OD',
    code: 'OD',
    description: 'Out Duty',
    bgColor: '#34d399',
    textColor: '#022c22',
    borderColor: '#10b981',
  },
  TRF: {
    key: 'TRF',
    code: 'TRF',
    description: 'Transferred',
    bgColor: '#0d9488',
    textColor: '#ffffff',
    borderColor: '#0f766e',
  },
  RES: {
    key: 'RES',
    code: 'RES',
    description: 'Resigned',
    bgColor: '#ea580c',
    textColor: '#ffffff',
    borderColor: '#c2410c',
  },
  LFT: {
    key: 'LFT',
    code: 'LFT',
    description: 'Left',
    bgColor: '#334155',
    textColor: '#ffffff',
    borderColor: '#1e293b',
  },
  AL: {
    key: 'AL',
    code: 'AL',
    description: 'Annual Leave',
    bgColor: '#fef08a',
    textColor: '#422006',
    borderColor: '#facc15',
  },
  CL: {
    key: 'CL',
    code: 'CL',
    description: 'Casual Leave',
    bgColor: '#fed7aa',
    textColor: '#431407',
    borderColor: '#fb923c',
  },
  SL: {
    key: 'SL',
    code: 'SL',
    description: 'Sick Leave',
    bgColor: '#bae6fd',
    textColor: '#082f49',
    borderColor: '#38bdf8',
  },
  LWP: {
    key: 'LWP',
    code: 'LWP',
    description: 'Leave Without Pay',
    bgColor: '#cbd5e1',
    textColor: '#0f172a',
    borderColor: '#94a3b8',
  },
  MO: {
    key: 'MO',
    code: 'MO',
    description: 'Monthly',
    bgColor: '#fbcfe8',
    textColor: '#500724',
    borderColor: '#f472b6',
  },
  GL_GAZETTED: {
    key: 'GL_GAZETTED',
    code: 'GL',
    description: 'Gazetted',
    bgColor: '#78350f',
    textColor: '#ffffff',
    borderColor: '#451a03',
  },
  GL_ISLAMIC: {
    key: 'GL_ISLAMIC',
    code: 'GL',
    description: 'Islamic',
    bgColor: '#9333ea',
    textColor: '#ffffff',
    borderColor: '#7e22ce',
  },
};

/**
 * Curated Palette Presets for quick, attractive, and accessible color selection.
 * Each swatch is visually distinguishable and pairs with balanced text and border colors.
 */
export interface PalettePreset {
  name: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
}

export const PRESET_COLOR_PALETTE: PalettePreset[] = [
  // Greens / Emeralds
  { name: 'Forest Emerald', bgColor: '#065f46', textColor: '#ffffff', borderColor: '#064e3b' },
  { name: 'Mint Green', bgColor: '#34d399', textColor: '#022c22', borderColor: '#10b981' },
  { name: 'Leaf Green', bgColor: '#16a34a', textColor: '#ffffff', borderColor: '#15803d' },
  { name: 'Vibrant Lime', bgColor: '#65a30d', textColor: '#ffffff', borderColor: '#4d7c0f' },
  { name: 'Pale Mint', bgColor: '#a7f3d0', textColor: '#064e3b', borderColor: '#6ee7b7' },

  // Reds / Pinks / Roses
  { name: 'Crimson Red', bgColor: '#dc2626', textColor: '#ffffff', borderColor: '#b91c1c' },
  { name: 'Rose Red', bgColor: '#e11d48', textColor: '#ffffff', borderColor: '#be123c' },
  { name: 'Soft Rose', bgColor: '#fecdd3', textColor: '#881337', borderColor: '#fda4af' },
  { name: 'Pastel Pink', bgColor: '#fbcfe8', textColor: '#500724', borderColor: '#f472b6' },
  { name: 'Deep Wine', bgColor: '#881337', textColor: '#ffffff', borderColor: '#4c0519' },

  // Oranges / Ambers / Yellows
  { name: 'Deep Orange', bgColor: '#ea580c', textColor: '#ffffff', borderColor: '#c2410c' },
  { name: 'Golden Amber', bgColor: '#d97706', textColor: '#ffffff', borderColor: '#b45309' },
  { name: 'Soft Apricot', bgColor: '#fed7aa', textColor: '#431407', borderColor: '#fb923c' },
  { name: 'Canary Yellow', bgColor: '#fef08a', textColor: '#422006', borderColor: '#facc15' },
  { name: 'Warm Brown', bgColor: '#78350f', textColor: '#ffffff', borderColor: '#451a03' },

  // Blues / Teals / Cyans
  { name: 'Dark Teal', bgColor: '#0d9488', textColor: '#ffffff', borderColor: '#0f766e' },
  { name: 'Ocean Cyan', bgColor: '#0891b2', textColor: '#ffffff', borderColor: '#0e7490' },
  { name: 'Sky Blue', bgColor: '#bae6fd', textColor: '#082f49', borderColor: '#38bdf8' },
  { name: 'Royal Blue', bgColor: '#2563eb', textColor: '#ffffff', borderColor: '#1d4ed8' },
  { name: 'Midnight Navy', bgColor: '#1e3a8a', textColor: '#ffffff', borderColor: '#172554' },

  // Purples / Violets / Indigos
  { name: 'Royal Purple', bgColor: '#9333ea', textColor: '#ffffff', borderColor: '#7e22ce' },
  { name: 'Electric Violet', bgColor: '#7c3aed', textColor: '#ffffff', borderColor: '#6d28d9' },
  { name: 'Soft Lavender', bgColor: '#ddd6fe', textColor: '#4c1d95', borderColor: '#c4b5fd' },
  { name: 'Indigo Night', bgColor: '#4f46e5', textColor: '#ffffff', borderColor: '#4338ca' },

  // Neutrals / Slates
  { name: 'Slate Gray', bgColor: '#cbd5e1', textColor: '#0f172a', borderColor: '#94a3b8' },
  { name: 'Charcoal Slate', bgColor: '#334155', textColor: '#ffffff', borderColor: '#1e293b' },
  { name: 'Dark Zinc', bgColor: '#27272a', textColor: '#ffffff', borderColor: '#18181b' },
];

/**
 * Calculates high-contrast text color (#ffffff or #0f172a) based on W3C relative luminance
 */
export function getHighContrastTextColor(hexColor: string): string {
  if (!hexColor || typeof hexColor !== 'string') return '#ffffff';
  let hex = hexColor.replace('#', '').trim();
  if (hex.length === 3) {
    hex = hex.split('').map((c) => c + c).join('');
  }
  if (hex.length !== 6) return '#ffffff';

  const r = parseInt(hex.substring(0, 2), 16) / 255;
  const g = parseInt(hex.substring(2, 4), 16) / 255;
  const b = parseInt(hex.substring(4, 6), 16) / 255;

  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const L = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);

  // If background luminance is high (light color), use dark slate text; otherwise white text
  return L > 0.45 ? '#0f172a' : '#ffffff';
}

/**
 * Generates an appropriate slightly deeper/darker border shade for a hex color
 */
export function getCardBorderColor(hexColor: string): string {
  if (!hexColor || typeof hexColor !== 'string') return '#000000';
  let hex = hexColor.replace('#', '').trim();
  if (hex.length === 3) {
    hex = hex.split('').map((c) => c + c).join('');
  }
  if (hex.length !== 6) return '#000000';

  const r = Math.max(0, Math.floor(parseInt(hex.substring(0, 2), 16) * 0.8));
  const g = Math.max(0, Math.floor(parseInt(hex.substring(2, 4), 16) * 0.8));
  const b = Math.max(0, Math.floor(parseInt(hex.substring(4, 6), 16) * 0.8));

  const pad = (n: number) => n.toString(16).padStart(2, '0');
  return `#${pad(r)}${pad(g)}${pad(b)}`;
}

/**
 * Merges configured card colors with the system defaults, ensuring all 13 keys
 * are present, valid, and have accurate descriptions and codes.
 */
export function getEffectiveCalendarCardColors(
  saved?: AttendanceCalendarColors | null
): AttendanceCalendarColors {
  const result: AttendanceCalendarColors = {};

  for (const key of ATTENDANCE_STATUS_KEYS) {
    const fallback = DEFAULT_CALENDAR_CARD_COLORS[key];
    const candidate = saved?.[key];

    if (candidate && candidate.bgColor) {
      result[key] = {
        key: fallback.key,
        code: fallback.code,
        description: fallback.description,
        bgColor: candidate.bgColor,
        textColor: candidate.textColor || getHighContrastTextColor(candidate.bgColor),
        borderColor: candidate.borderColor || getCardBorderColor(candidate.bgColor),
      };
    } else {
      result[key] = { ...fallback };
    }
  }

  return result;
}

/**
 * Authoritatively maps a calendar day status code & category to its corresponding configuration key.
 * Crucial: Distinguishes between GL Gazetted ('GL_GAZETTED') and GL Islamic ('GL_ISLAMIC').
 */
export function getStatusColorKey(
  displayCode: string,
  category?: string,
  displayLabel?: string
): string {
  if (displayCode === 'GL') {
    const cat = (category || '').toLowerCase();
    const lbl = (displayLabel || '').toLowerCase();
    const isIslamic =
      cat.includes('islamic') ||
      cat.includes('eid') ||
      lbl.includes('islamic') ||
      lbl.includes('eid');

    return isIslamic ? 'GL_ISLAMIC' : 'GL_GAZETTED';
  }

  return displayCode;
}

/**
 * Resolves the final visual presentation styles (background, text, and border)
 * for any attendance status using the centralized color configuration.
 */
export function getAttendanceCardStyle(
  displayCode: string,
  category?: string,
  displayLabel?: string,
  configuredColors?: AttendanceCalendarColors | null
): {
  bgColor: string;
  textColor: string;
  borderColor: string;
  isConfigured: boolean;
} {
  const key = getStatusColorKey(displayCode, category, displayLabel);
  const effective = getEffectiveCalendarCardColors(configuredColors);
  const colorConfig = effective[key];

  if (colorConfig) {
    return {
      bgColor: colorConfig.bgColor,
      textColor: colorConfig.textColor,
      borderColor: colorConfig.borderColor,
      isConfigured: true,
    };
  }

  return {
    bgColor: '',
    textColor: '',
    borderColor: '',
    isConfigured: false,
  };
}

/**
 * Loads attendance settings persistently from Firestore.
 * Supports primary WebsiteSystemSettings/attendanceSettings with fallback to AttendanceSettings.
 */
export async function loadAttendanceSettingsFromDb(): Promise<AttendanceSettingsConfig> {
  try {
    // 1. Try WebsiteSystemSettings/attendanceSettings
    const docRef1 = doc(db, 'WebsiteSystemSettings', 'attendanceSettings');
    const snap1 = await getDoc(docRef1);
    if (snap1.exists()) {
      const data = snap1.data() as AttendanceSettingsConfig;
      return {
        ...data,
        calendarCardColors: getEffectiveCalendarCardColors(data.calendarCardColors),
      };
    }

    // 2. Try fallback AttendanceSettings/calendarCardColors
    const docRef2 = doc(db, 'AttendanceSettings', 'calendarCardColors');
    const snap2 = await getDoc(docRef2);
    if (snap2.exists()) {
      const data = snap2.data() as AttendanceSettingsConfig;
      return {
        ...data,
        calendarCardColors: getEffectiveCalendarCardColors(data.calendarCardColors),
      };
    }
  } catch (err) {
    console.warn('[ATTENDANCE SETTINGS LOAD]: Non-fatal load notice, falling back to system defaults:', err);
  }

  // Return baseline default configuration
  return {
    id: 'attendanceSettings',
    compensatoryOffRules: {},
    monthlyOffRules: {},
    calendarCardColors: getEffectiveCalendarCardColors(null),
  };
}

/**
 * Saves attendance settings persistently to Firestore.
 */
export async function saveAttendanceSettingsToDb(
  colors: AttendanceCalendarColors,
  userFullName: string
): Promise<void> {
  const sanitizedColors: AttendanceCalendarColors = {};
  for (const key of ATTENDANCE_STATUS_KEYS) {
    const item = colors[key] || DEFAULT_CALENDAR_CARD_COLORS[key];
    sanitizedColors[key] = {
      key: item.key,
      code: item.code,
      description: item.description,
      bgColor: item.bgColor,
      textColor: item.textColor || getHighContrastTextColor(item.bgColor),
      borderColor: item.borderColor || getCardBorderColor(item.bgColor),
    };
  }

  const payload: AttendanceSettingsConfig = {
    id: 'attendanceSettings',
    compensatoryOffRules: {},
    monthlyOffRules: {},
    calendarCardColors: sanitizedColors,
    lastUpdated: new Date().toISOString(),
    lastUpdatedBy: userFullName || 'Authorized User',
  };

  // Save to WebsiteSystemSettings/attendanceSettings (and mirror to AttendanceSettings for redundancy)
  const docRef1 = doc(db, 'WebsiteSystemSettings', 'attendanceSettings');
  await setDoc(docRef1, payload, { merge: true });

  try {
    const docRef2 = doc(db, 'AttendanceSettings', 'calendarCardColors');
    await setDoc(docRef2, payload, { merge: true });
  } catch (mirrorErr) {
    // Secondary mirror write is best-effort
    console.warn('[ATTENDANCE SETTINGS MIRROR]:', mirrorErr);
  }
}
