// Translations. Each English sentence is its own key: t('Where are we hunting?') shows the English
// until a translation exists, so nothing is ever blank. Translation files live in ./locales, one per
// language (see languages.ts); `npm run i18n:extract` lists every sentence the app uses in en.json.

import { createInstance } from 'i18next';
import { getLocales } from 'expo-localization';
import { initReactI18next } from 'react-i18next';

import { matchLanguage } from './languages';
import { RESOURCES } from './resources';

/** The language the phone is set to, if Tidecut speaks it; else English. */
export function deviceLanguage(): string {
  try {
    for (const l of getLocales()) {
      const m = matchLanguage(l.languageTag);
      if (m && RESOURCES[m]) return m;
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
  react: { useSuspense: false },
});

/** Use `setting` ('auto' or a language code) from now on. */
export function applyLanguage(setting: string | undefined): void {
  const want = !setting || setting === 'auto' ? deviceLanguage() : setting;
  const code = RESOURCES[want] ? want : 'en';
  if (i18n.language !== code) i18n.changeLanguage(code);
}

/** The app's current language as a locale for dates and numbers ("fr", "zh-Hant", ...). */
export function appLocale(): string {
  return i18n.language || 'en';
}

export const t = i18n.t.bind(i18n);

/** Marks a sentence kept in a constant (a list of options, say) for translation: show it with t(value). */
export const tk = <S extends string>(s: S): S => s;
export { useTranslation } from 'react-i18next';
export default i18n;
