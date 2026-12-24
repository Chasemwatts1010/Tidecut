// Languages other than English come from the server (GET /i18n/{lang}), which translates the
// app's English once per language. They're kept on the phone, so a language shows at once on the
// next launch and works offline; new sentences are picked up each time the app opens.

import AsyncStorage from '@react-native-async-storage/async-storage';

import { fetchTranslations } from '../api';
import { addTranslations, resolveLanguage, showLanguage } from './index';

const KEY = (code: string) => `tidecut:i18n:${code}`;
const RETRY_MS = 20_000; // while the server is still translating
const MAX_TRIES = 8;

let current = 0; // bumps on every language change, so an old download can't win

/** Switch to the language `setting` stands for, loading its translations. */
export async function applyLanguage(setting: string | undefined, baseUrl: string): Promise<void> {
  const code = resolveLanguage(setting);
  const run = ++current;
  if (code === 'en') {
    showLanguage('en');
    return;
  }
  try {
    const cached = await AsyncStorage.getItem(KEY(code));
    if (cached) addTranslations(code, JSON.parse(cached));
  } catch {}
  if (run !== current) return;
  showLanguage(code);

  for (let i = 0; i < MAX_TRIES && run === current; i++) {
    try {
      const r = await fetchTranslations(baseUrl, code);
      if (run !== current) return;
      addTranslations(code, r.strings);
      await AsyncStorage.setItem(KEY(code), JSON.stringify(r.strings)).catch(() => {});
      if (r.pending === 0) return;
    } catch {
      // Offline or the server is busy: keep what's cached and try again shortly.
    }
    await new Promise((res) => setTimeout(res, RETRY_MS));
  }
}
