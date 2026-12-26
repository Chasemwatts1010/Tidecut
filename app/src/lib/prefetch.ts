// Keep a fresh copy of every saved beach on the phone, so it opens at the beach even with no signal.
// Runs when the app starts or comes back to the front, one beach at a time, quietly.

import { useEffect, useRef } from 'react';
import { AppState as RNAppState } from 'react-native';

import { fetchSnapshot } from './api';
import { useAppState } from './AppState';
import { loadSnapshot, saveSnapshot } from './storage';

/** A saved copy older than this is downloaded again. */
export const PREFETCH_MAX_AGE_MS = 3 * 60 * 60 * 1000;

export function needsRefresh(downloadedAt: string | null | undefined, now: number, maxAgeMs = PREFETCH_MAX_AGE_MS): boolean {
  if (!downloadedAt) return true;
  const at = Date.parse(downloadedAt);
  return !Number.isFinite(at) || now - at > maxAgeMs;
}

export function usePrefetchSavedBeaches(): void {
  const { saved, settings, ready, facingFor } = useAppState();
  const running = useRef(false);
  const latest = useRef({ saved, url: settings.backendUrl, facingFor });
  useEffect(() => { latest.current = { saved, url: settings.backendUrl, facingFor }; });

  useEffect(() => {
    if (!ready) return;
    async function run() {
      if (running.current) return;
      running.current = true;
      try {
        for (const id of latest.current.saved) {
          const cached = await loadSnapshot(id).catch(() => null);
          if (!needsRefresh(cached?.downloadedAt, Date.now())) continue;
          try {
            await saveSnapshot(await fetchSnapshot(latest.current.url, id, latest.current.facingFor(id) ?? null));
          } catch {
            return; // offline or the server is down: try again next time the app opens
          }
        }
      } finally {
        running.current = false;
      }
    }
    run();
    const sub = RNAppState.addEventListener('change', (s) => { if (s === 'active') run(); });
    return () => sub.remove();
  }, [ready, saved.length, settings.backendUrl]);
}
