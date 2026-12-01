// The sign-in session (token + account), kept in the iPhone Keychain via SecureStore.
// The web preview has no Keychain, so it uses ordinary storage there.

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import type { AccountUser } from '../api';

export interface Session {
  token: string;
  user: AccountUser;
}

const KEY = 'tidecut.session';

function valid(s: unknown): s is Session {
  const v = s as Session | null;
  return !!v && typeof v.token === 'string' && !!v.user && typeof v.user.id === 'string';
}

export async function loadSession(): Promise<Session | null> {
  try {
    const raw = Platform.OS === 'web' ? await AsyncStorage.getItem(KEY) : await SecureStore.getItemAsync(KEY);
    const s = raw ? JSON.parse(raw) : null;
    return valid(s) ? s : null;
  } catch {
    return null;
  }
}

export async function saveSession(s: Session): Promise<void> {
  const raw = JSON.stringify(s);
  if (Platform.OS === 'web') await AsyncStorage.setItem(KEY, raw);
  else await SecureStore.setItemAsync(KEY, raw, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK });
}

export async function clearSession(): Promise<void> {
  try {
    if (Platform.OS === 'web') await AsyncStorage.removeItem(KEY);
    else await SecureStore.deleteItemAsync(KEY);
  } catch {}
}
