// The signed-in account. Every phone starts as a guest automatically (no sign-in screen);
// Sign in with Apple later keeps the guest's data. Signing out or deleting the account
// clears this phone's copy of the account's data and starts a fresh guest.

import * as AppleAuthentication from 'expo-apple-authentication';
import { addNetworkStateListener } from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState as RNAppState, Platform } from 'react-native';

import {
  ApiError, createGuest, deleteAccountRemote, setUnauthorizedHandler, signInWithAppleRemote, signOutRemote,
  type AccountUser,
} from '../api';
import { useAppState } from '../AppState';
import { deleteAllPhotos } from '../finds/photos';
import { clearAccountData, readLegacyDeviceId } from '../storage';
import { clearSession, loadSession, saveSession, type Session } from './session';
import { t } from '../i18n';

/** Uploads anything not yet on the server. Resolves true when nothing is left waiting. */
export type Flusher = () => Promise<boolean>;

export type AuthStatus = 'loading' | 'ready' | 'offline';

interface AuthState {
  status: AuthStatus;
  token: string | null;
  user: AccountUser | null;
  /** Goes up whenever the account changes, so synced data reloads from the server. */
  epoch: number;
  appleAvailable: boolean;
  signInWithApple: () => Promise<{ merged: boolean; guestWasPro: boolean } | null>;
  /** `force`: sign out even if some changes couldn't be uploaded (they're lost). */
  signOut: (force?: boolean) => Promise<'done' | 'unsynced'>;
  deleteAccount: () => Promise<void>;
  registerFlusher: (fn: Flusher) => () => void;
}

const Ctx = createContext<AuthState | null>(null);

export class UnsyncedChangesError extends Error {}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { settings, ready: settingsReady } = useAppState();
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [epoch, setEpoch] = useState(0);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const flushers = useRef(new Set<Flusher>());
  const starting = useRef(false);
  const baseUrl = settings.backendUrl;

  // Start as a guest when there's no session (first launch, or after signing out).
  const startGuest = useCallback(async () => {
    if (starting.current) return;
    starting.current = true;
    try {
      const reply = await createGuest(baseUrl, await readLegacyDeviceId());
      const s = { token: reply.token, user: reply.user };
      await saveSession(s);
      setSession(s);
      setStatus('ready');
    } catch {
      setStatus('offline'); // works on the phone meanwhile; tried again when signal returns
    } finally {
      starting.current = false;
    }
  }, [baseUrl]);

  useEffect(() => {
    if (!settingsReady) return;
    let cancelled = false;
    loadSession().then((s) => {
      if (cancelled) return;
      if (s) {
        setSession(s);
        setStatus('ready');
      } else {
        startGuest();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [settingsReady, startGuest]);

  // No session yet because we were offline: try again when it makes sense.
  useEffect(() => {
    if (status !== 'offline') return;
    const net = addNetworkStateListener((st) => st.isConnected && startGuest());
    const app = RNAppState.addEventListener('change', (st) => st === 'active' && startGuest());
    return () => {
      net.remove();
      app.remove();
    };
  }, [status, startGuest]);

  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => {});
  }, []);

  const flushAll = useCallback(async () => {
    const results = await Promise.all([...flushers.current].map((f) => f().catch(() => false)));
    return results.every(Boolean);
  }, []);

  /** This phone's copy of the account's data goes; a new account (or guest) starts clean. */
  const switchAccount = useCallback(async (next: Session | null) => {
    await clearAccountData();
    deleteAllPhotos();
    if (next) {
      await saveSession(next);
      setSession(next);
      setStatus('ready');
    } else {
      await clearSession();
      setSession(null);
      await startGuest();
    }
    setEpoch((e) => e + 1);
  }, [startGuest]);

  // The server no longer accepts this session (e.g. the account was deleted on another phone).
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);
  useEffect(() => {
    let handling = false;
    setUnauthorizedHandler(() => {
      if (handling || !sessionRef.current) return;
      handling = true;
      switchAccount(null).finally(() => {
        handling = false;
      });
    });
    return () => setUnauthorizedHandler(null);
  }, [switchAccount]);

  const signInWithApple = useCallback(async () => {
    let cred: AppleAuthentication.AppleAuthenticationCredential;
    try {
      cred = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return null;
      throw e;
    }
    if (!cred.identityToken) throw new Error(t('Apple didn’t return a sign-in token. Try again.'));
    // Upload anything waiting first: if this account merges into another, the guest's
    // data moves on the server, and this phone's copy is replaced by the account's.
    if (!(await flushAll())) {
      throw new UnsyncedChangesError(t('Some finds haven’t uploaded yet. Connect to the internet and try again, so nothing is lost.'));
    }
    const reply = await signInWithAppleRemote(baseUrl, sessionRef.current?.token ?? null, {
      identity_token: cred.identityToken, authorization_code: cred.authorizationCode, email: cred.email,
    });
    const next = { token: reply.token, user: reply.user };
    if (reply.user.id !== sessionRef.current?.user.id) {
      await switchAccount(next);
    } else {
      await saveSession(next); // same account, upgraded from guest: nothing to reload
      setSession(next);
    }
    return { merged: !!reply.merged_guest, guestWasPro: !!reply.guest_was_pro };
  }, [baseUrl, flushAll, switchAccount]);

  const signOut = useCallback(async (force = false) => {
    if (!(await flushAll()) && !force) return 'unsynced' as const;
    const token = sessionRef.current?.token;
    if (token) await signOutRemote(baseUrl, token).catch(() => {});
    await switchAccount(null);
    return 'done' as const;
  }, [baseUrl, flushAll, switchAccount]);

  const deleteAccount = useCallback(async () => {
    const token = sessionRef.current?.token;
    if (!token) throw new ApiError(t('Not signed in.'));
    await deleteAccountRemote(baseUrl, token); // throws if it didn't work: nothing is cleared then
    await switchAccount(null);
  }, [baseUrl, switchAccount]);

  const registerFlusher = useCallback((fn: Flusher) => {
    flushers.current.add(fn);
    return () => {
      flushers.current.delete(fn);
    };
  }, []);

  const value = useMemo<AuthState>(() => ({
    status, token: session?.token ?? null, user: session?.user ?? null, epoch, appleAvailable,
    signInWithApple, signOut, deleteAccount, registerFlusher,
  }), [status, session, epoch, appleAvailable, signInWithApple, signOut, deleteAccount, registerFlusher]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
