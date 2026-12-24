// Translations. Each English sentence is its own key: t('Where are we hunting?') shows the English
// until a translation exists, so nothing is ever blank. English ships in ./locales/en.json
// (`npm run i18n:extract` lists every sentence the app uses). Every other language comes from the
// server, which translates the English once per language; see remote.ts.

import { createInstance } from 'i18next';
import { getLocales } from 'expo-localization';
import { initReactI18next } from 'react-i18next';

import { LANGUAGES, matchLanguage } from './languages';
import { RESOURCES } from './resources';

/** The language the phone is set to, if Tidecut speaks it; else English. */
export function deviceLanguage(): string {
  try {
    for (const l of getLocales()) {
      const m = matchLanguage(l.languageTag);
      if (m && LANGUAGES.some((x) => x.code === m)) return m;
    }
  } catch {}
  return 'en';
}

const i18n = createInstance();
i18n.use(initReactI18next).init({
  resources: Object.fromEntries(Object.entries(RESOURCES).map(([k, v]) => [k, { translation: v }])),
  lng: deviceLanguage(),
  fallbackLng: 'en',
  keySeparator: false,
  nsSeparator: false,
  returnEmptyString: false,
  interpolation: { escapeValue: false },
  // Re-render when translations arrive from the server for the language already showing.
  react: { useSuspense: false, bindI18nStore: 'added' },
});

/** The language code `setting` ('auto' or a code) stands for. */
export function resolveLanguage(setting: string | undefined): string {
  const want = !setting || setting === 'auto' ? deviceLanguage() : setting;
  return LANGUAGES.some((x) => x.code === want) ? want : 'en';
}

const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];

/** Add translations for `code`. A counted phrase missing a plural form uses its "other" form. */
export function addTranslations(code: string, strings: Record<string, string>): void {
  const all = { ...strings };
  for (const key of Object.keys(strings)) {
    if (!key.endsWith('_other')) continue;
    const base = key.slice(0, -'_other'.length);
    for (const f of PLURAL_FORMS) if (!all[`${base}_${f}`]) all[`${base}_${f}`] = strings[key];
  }
  i18n.addResourceBundle(code, 'translation', all, true, true);
}

/** Show `code` now (English for anything not translated yet). */
export function showLanguage(code: string): void {
  if (i18n.language !== code) i18n.changeLanguage(code);
}

/** The locale for dates and numbers: the phone's own (e.g. en-GB, with its 24-hour clock) when the
 * app speaks the phone's language, else the app's language ("fr", "zh-Hant", ...). */
export function appLocale(): string {
  const lang = i18n.language || 'en';
  try {
    const tag = getLocales()[0]?.languageTag;
    if (tag && (tag === lang || tag.startsWith(lang.split('-')[0] + '-') || tag === lang.split('-')[0])) return tag;
  } catch {}
  return lang;
}

export const t = i18n.t.bind(i18n);

/** Marks a sentence kept in a constant (a list of options, say) for translation: show it with t(value). */
export const tk = <S extends string>(s: S): S => s;
export { useTranslation } from 'react-i18next';
export default i18n;
