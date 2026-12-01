// "Show the saved copy right away, then try to download a fresh one."
// If the download fails, keep showing the saved copy and say so.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ApiError, fetchBeaches, fetchSnapshot } from './api';
import { useAppState } from './AppState';
import { loadBeachList, loadSnapshot, saveBeachList, saveSnapshot } from './storage';
import type { BeachSnapshot, BeachSummary } from './types';

export type LoadStatus = 'loading' | 'refreshing' | 'fresh' | 'offline' | 'error';

export interface OfflineData<T> {
  data: T | null;
  downloadedAt: string | null;
  status: LoadStatus;
  error: string | null;
  refresh: () => Promise<void>;
}

interface State<T> {
  key: string; // which beach / server this state belongs to
  data: T | null;
  downloadedAt: string | null;
  status: LoadStatus;
  error: string | null;
}

const blank = <T,>(key: string): State<T> => ({ key, data: null, downloadedAt: null, status: 'loading', error: null });

function useOfflineData<T>(
  key: string,
  enabled: boolean,
  loadCached: () => Promise<{ data: T; downloadedAt: string } | null>,
  download: () => Promise<{ data: T; downloadedAt: string }>,
): OfflineData<T> {
  const [state, setState] = useState<State<T>>(() => blank<T>(key));
  const fns = useRef({ loadCached, download });
  const keyRef = useRef(key);
  useEffect(() => {
    fns.current = { loadCached, download };
    keyRef.current = key;
  });

  // Every update is tagged with its key, so a slow answer for a beach you've
  // already left can never overwrite the one you're looking at.
  const run = useCallback(async (k: string) => {
    setState((s) => (s.key === k ? { ...s, status: s.data ? 'refreshing' : 'loading' } : s));
    try {
      const fresh = await fns.current.download();
      setState((s) => (s.key === k
        ? { key: k, data: fresh.data, downloadedAt: fresh.downloadedAt, status: 'fresh', error: null }
        : s));
    } catch (e) {
      const message = e instanceof ApiError ? e.message : String(e);
      // With a saved copy we're "offline" (still useful); without one it's an error.
      setState((s) => (s.key === k ? { ...s, error: message, status: s.data ? 'offline' : 'error' } : s));
    }
  }, []);

  useEffect(() => {
    if (!enabled) return; // wait for settings to load
    let cancelled = false;
    (async () => {
      const cached = await fns.current.loadCached();
      if (cancelled) return;
      setState({
        key,
        data: cached?.data ?? null,
        downloadedAt: cached?.downloadedAt ?? null,
        status: cached ? 'refreshing' : 'loading',
        error: null,
      });
      await run(key);
    })();
    return () => {
      cancelled = true;
    };
  }, [key, enabled, run]);

  const refresh = useCallback(() => run(keyRef.current), [run]);
  const current = state.key === key ? state : blank<T>(key);
  return { ...current, refresh };
}

export function useBeachList(): OfflineData<BeachSummary[]> {
  const { settings, ready } = useAppState();
  return useOfflineData(
    `beaches|${settings.backendUrl}`,
    ready,
    async () => {
      const c = await loadBeachList();
      return c ? { data: c.beaches, downloadedAt: c.downloadedAt } : null;
    },
    async () => {
      const beaches = await fetchBeaches(settings.backendUrl);
      await saveBeachList(beaches);
      return { data: beaches, downloadedAt: new Date().toISOString() };
    },
  );
}

export function useBeachSnapshot(beachId: string): OfflineData<BeachSnapshot> {
  const { settings, ready, facingFor } = useAppState();
  const facing = facingFor(beachId) ?? null;
  return useOfflineData(
    // Changing the facing downloads again: scores depend on it.
    `snapshot|${beachId}|${settings.backendUrl}|${facing ?? ''}`,
    ready,
    async () => {
      const s = await loadSnapshot(beachId);
      return s ? { data: s, downloadedAt: s.downloadedAt } : null;
    },
    async () => {
      const s = await fetchSnapshot(settings.backendUrl, beachId, facing);
      await saveSnapshot(s);
      return { data: s, downloadedAt: s.downloadedAt };
    },
  );
}

export interface KnownBeach {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

/** Featured beaches from the server, plus beaches this user added (kept on the phone). */
export function useKnownBeaches(): KnownBeach[] {
  const featured = useBeachList().data;
  const { savedInfo } = useAppState();
  return useMemo(() => {
    const list: KnownBeach[] = [...(featured ?? [])];
    for (const b of Object.values(savedInfo)) if (!list.some((f) => f.id === b.id)) list.push(b);
    return list;
  }, [featured, savedInfo]);
}
