// The finds log: saved on the phone first, synced to the backend when there's signal.

import { randomUUID } from 'expo-crypto';
import { addNetworkStateListener } from 'expo-network';
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { AppState as RNAppState } from 'react-native';

import { deleteFindRemote, putFindRemote } from '../api';
import { useAppState } from '../AppState';
import { loadDeviceId, loadFinds, saveFinds } from '../storage';
import { deletePhoto, uploadPhoto } from './photos';
import { applyUpdate, pendingCount, syncFinds, type Update } from './sync';
import type { Find, NewFind } from './types';

export type SyncStatus =
  | { state: 'idle'; at: string | null }
  | { state: 'syncing' }
  | { state: 'offline'; message: string; at: string }
  | { state: 'error'; message: string; at: string };

interface FindsState {
  ready: boolean;
  finds: Find[]; // newest first, deleted ones hidden
  pending: number;
  status: SyncStatus;
  add: (f: NewFind) => Find;
  update: (id: string, patch: Partial<Pick<Find, 'notes' | 'beachId' | 'depthIn' | 'detectorReading'>>) => void;
  remove: (id: string) => void;
  syncNow: () => void;
  get: (id: string) => Find | undefined;
}

const Ctx = createContext<FindsState | null>(null);
const nowIso = () => new Date().toISOString();

export function FindsProvider({ children }: { children: ReactNode }) {
  const { settings, ready: settingsReady } = useAppState();
  const [all, setAll] = useState<Find[]>([]);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<SyncStatus>({ state: 'idle', at: null });
  const deviceId = useRef<string | null>(null);
  const allRef = useRef<Find[]>([]);
  const running = useRef(false);
  const again = useRef(false);
  const backendUrl = useRef(settings.backendUrl);

  useEffect(() => {
    backendUrl.current = settings.backendUrl;
  }, [settings.backendUrl]);

  // Every change goes through here: update memory, then save to the phone.
  const commit = useCallback((fn: (list: Find[]) => Find[]) => {
    setAll((prev) => {
      const next = fn(prev);
      allRef.current = next;
      saveFinds(next);
      return next;
    });
  }, []);

  const runSync = useCallback(async () => {
    if (!deviceId.current) return;
    if (running.current) {
      again.current = true; // something changed mid-run; go again afterwards
      return;
    }
    if (pendingCount(allRef.current) === 0) {
      setStatus({ state: 'idle', at: nowIso() });
      return;
    }
    running.current = true;
    setStatus({ state: 'syncing' });
    const dev = deviceId.current;
    const url = backendUrl.current;
    try {
      do {
        again.current = false;
        const result = await syncFinds(
          allRef.current,
          {
            putFind: (f) => putFindRemote(url, dev, f),
            putPhoto: (f) => uploadPhoto(url, dev, f.id, f.photoFile as string),
            deleteFind: (id) => deleteFindRemote(url, dev, id),
          },
          (u: Update) => commit((list) => applyUpdate(list, u)),
        );
        if (result.offline) {
          const err = allRef.current.find((f) => f.sync.lastError)?.sync.lastError ?? 'No connection.';
          setStatus({ state: 'offline', message: err, at: nowIso() });
          return;
        }
        if (result.failed) {
          setStatus({ state: 'error', message: `${result.failed} couldn’t be uploaded.`, at: nowIso() });
          return;
        }
      } while (again.current);
      setStatus({ state: 'idle', at: nowIso() });
    } finally {
      running.current = false;
    }
  }, [commit]);

  // Load from the phone, then sync.
  useEffect(() => {
    if (!settingsReady) return;
    let cancelled = false;
    (async () => {
      const [list, dev] = await Promise.all([loadFinds(), loadDeviceId(randomUUID)]);
      if (cancelled) return;
      deviceId.current = dev;
      allRef.current = list;
      setAll(list);
      setReady(true);
      runSync();
    })();
    return () => {
      cancelled = true;
    };
  }, [settingsReady, runSync]);

  // Sync again when signal comes back, when the app returns to the foreground,
  // and when the backend address changes.
  useEffect(() => {
    if (!ready) return;
    const net = addNetworkStateListener((s) => {
      if (s.isConnected && s.isInternetReachable !== false) runSync();
    });
    const app = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') runSync();
    });
    return () => {
      net.remove();
      app.remove();
    };
  }, [ready, runSync]);
  useEffect(() => {
    if (ready) runSync();
  }, [ready, settings.backendUrl, runSync]);

  const add = useCallback((nf: NewFind): Find => {
    const f: Find = {
      ...nf,
      photoFile: nf.photoFile ?? null,
      updatedAt: nowIso(),
      sync: { data: 'pending', photo: nf.photoFile ? 'pending' : 'none' },
    };
    commit((list) => [f, ...list]);
    setTimeout(runSync, 0);
    return f;
  }, [commit, runSync]);

  const update: FindsState['update'] = useCallback((id, patch) => {
    commit((list) => list.map((f) => (f.id === id
      ? { ...f, ...patch, updatedAt: nowIso(), sync: { ...f.sync, data: 'pending' } }
      : f)));
    setTimeout(runSync, 0);
  }, [commit, runSync]);

  const remove = useCallback((id: string) => {
    const f = allRef.current.find((x) => x.id === id);
    if (f?.photoFile) deletePhoto(f.photoFile);
    // Keep a "deleted" marker until the backend confirms, even if it was never
    // uploaded: a sync may be uploading it right now (the delete is idempotent).
    commit((list) => list.map((x) => (x.id === id
      ? { ...x, photoFile: null, updatedAt: nowIso(), sync: { ...x.sync, deleted: true } }
      : x)));
    setTimeout(runSync, 0);
  }, [commit, runSync]);

  const value = useMemo<FindsState>(() => {
    const visible = all.filter((f) => !f.sync.deleted).sort((a, b) => b.foundAt.localeCompare(a.foundAt));
    return {
      ready,
      finds: visible,
      pending: pendingCount(all),
      status,
      add,
      update,
      remove,
      syncNow: () => {
        runSync();
      },
      get: (id) => visible.find((f) => f.id === id),
    };
  }, [all, ready, status, add, update, remove, runSync]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFinds(): FindsState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFinds must be used inside FindsProvider');
  return v;
}

export const newFindId = () => randomUUID();
