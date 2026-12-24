// The languages Tidecut speaks: the App Store's own list. `code` is what the translation files and the
// server use; `name` is the language's name in itself, as the picker shows it.

export interface Language { code: string; name: string; english: string; rtl?: boolean }

export const LANGUAGES: Language[] = [
  { code: 'en', name: 'English', english: 'English' },
  { code: 'ar', name: 'العربية', english: 'Arabic', rtl: true },
  { code: 'bn', name: 'বাংলা', english: 'Bangla' },
  { code: 'ca', name: 'Català', english: 'Catalan' },
  { code: 'zh-Hans', name: '简体中文', english: 'Chinese (Simplified)' },
  { code: 'zh-Hant', name: '繁體中文', english: 'Chinese (Traditional)' },
  { code: 'hr', name: 'Hrvatski', english: 'Croatian' },
  { code: 'cs', name: 'Čeština', english: 'Czech' },
  { code: 'da', name: 'Dansk', english: 'Danish' },
  { code: 'nl', name: 'Nederlands', english: 'Dutch' },
  { code: 'fi', name: 'Suomi', english: 'Finnish' },
  { code: 'fr', name: 'Français', english: 'French' },
  { code: 'de', name: 'Deutsch', english: 'German' },
  { code: 'el', name: 'Ελληνικά', english: 'Greek' },
  { code: 'gu', name: 'ગુજરાતી', english: 'Gujarati' },
  { code: 'he', name: 'עברית', english: 'Hebrew', rtl: true },
  { code: 'hi', name: 'हिन्दी', english: 'Hindi' },
  { code: 'hu', name: 'Magyar', english: 'Hungarian' },
  { code: 'id', name: 'Bahasa Indonesia', english: 'Indonesian' },
  { code: 'it', name: 'Italiano', english: 'Italian' },
  { code: 'ja', name: '日本語', english: 'Japanese' },
  { code: 'kn', name: 'ಕನ್ನಡ', english: 'Kannada' },
  { code: 'ko', name: '한국어', english: 'Korean' },
  { code: 'ms', name: 'Bahasa Melayu', english: 'Malay' },
  { code: 'ml', name: 'മലയാളം', english: 'Malayalam' },
  { code: 'mr', name: 'मराठी', english: 'Marathi' },
  { code: 'nb', name: 'Norsk', english: 'Norwegian' },
  { code: 'or', name: 'ଓଡ଼ିଆ', english: 'Odia' },
  { code: 'pl', name: 'Polski', english: 'Polish' },
  { code: 'pt-BR', name: 'Português (Brasil)', english: 'Portuguese (Brazil)' },
  { code: 'pt-PT', name: 'Português (Portugal)', english: 'Portuguese (Portugal)' },
  { code: 'pa', name: 'ਪੰਜਾਬੀ', english: 'Punjabi' },
  { code: 'ro', name: 'Română', english: 'Romanian' },
  { code: 'ru', name: 'Русский', english: 'Russian' },
  { code: 'sk', name: 'Slovenčina', english: 'Slovak' },
  { code: 'sl', name: 'Slovenščina', english: 'Slovenian' },
  { code: 'es', name: 'Español', english: 'Spanish' },
  { code: 'es-MX', name: 'Español (México)', english: 'Spanish (Mexico)' },
  { code: 'sv', name: 'Svenska', english: 'Swedish' },
  { code: 'ta', name: 'தமிழ்', english: 'Tamil' },
  { code: 'te', name: 'తెలుగు', english: 'Telugu' },
  { code: 'th', name: 'ไทย', english: 'Thai' },
  { code: 'tr', name: 'Türkçe', english: 'Turkish' },
  { code: 'uk', name: 'Українська', english: 'Ukrainian' },
  { code: 'ur', name: 'اردو', english: 'Urdu', rtl: true },
  { code: 'vi', name: 'Tiếng Việt', english: 'Vietnamese' },
];

const CODES = new Set(LANGUAGES.map((l) => l.code));

/**
 * The best supported language for a phone locale: "fr-CA" → "fr", "zh-Hant-TW" → "zh-Hant",
 * "zh-CN" → "zh-Hans", "pt-PT" → "pt-PT", "pt" → "pt-BR", "no"/"nn" → "nb", "es-419" → "es-MX".
 */
export function matchLanguage(tag: string | null | undefined): string | null {
  if (!tag) return null;
  const parts = tag.replace('_', '-').split('-');
  const lang = parts[0].toLowerCase();
  const rest = parts.slice(1).map((p) => p.toUpperCase());
  if (lang === 'zh') {
    const traditional = rest.includes('HANT') || rest.some((r) => ['TW', 'HK', 'MO'].includes(r));
    return traditional ? 'zh-Hant' : 'zh-Hans';
  }
  if (lang === 'pt') return rest.some((r) => ['PT', 'AO', 'MZ', 'CV'].includes(r)) ? 'pt-PT' : 'pt-BR';
  if (lang === 'es') return rest.some((r) => r === 'ES') || rest.length === 0 ? 'es' : 'es-MX';
  if (lang === 'no' || lang === 'nn' || lang === 'nb') return 'nb';
  if (lang === 'iw') return 'he';
  if (lang === 'in') return 'id';
  return CODES.has(lang) ? lang : null;
}

export function languageInfo(code: string): Language {
  return LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
}
