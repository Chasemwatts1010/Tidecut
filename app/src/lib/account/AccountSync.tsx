// Keeps saved beaches and scan history in step with the account. (Finds sync themselves:
// see finds/FindsContext.) Renders nothing.

import { useEffect, useRef } from 'react';
import { AppState as RNAppState } from 'react-native';

import { getSavedBeachesRemote, listScansRemote, putSavedBeachesRemote, putScanRemote } from '../api';
import { useAppState } from '../AppState';
import { loadScans, replaceScans } from '../storage';
import { useKnownBeaches } from '../useOfflineData';
import { useAuth } from './AuthContext';
import { mergeScans, savedFromRemote, savedSyncDirection, savedToRemote } from './merge';

export function AccountSync() {
  const app = useAppState();
  const { token, epoch, registerFlusher } = useAuth();
  const known = useKnownBeaches();
  const latest = useRef(app);
  const knownRef = useRef(known);
  useEffect(() => {
    latest.current = app;
    knownRef.current = known;
  });

  // Saved beaches from before accounts have no timestamp: give them one so they upload.
  useEffect(() => {
    if (app.ready && app.saved.length && !app.savedUpdatedAt) {
      app.replaceSaved({ saved: app.saved, savedInfo: app.savedInfo, facing: app.facing }, new Date().toISOString());
    }
  }, [app]);

  // After switching accounts the phone's copy was cleared: read it again.
  useEffect(() => {
    if (epoch > 0) latest.current.reloadSaved();
  }, [epoch]);

  const syncSaved = useRef(async (): Promise<boolean> => true);
  useEffect(() => {
    syncSaved.current = async () => {
      const a = latest.current;
      if (!token || !a.ready) return false;
      const remote = await getSavedBeachesRemote(a.settings.backendUrl, token);
      const dir = savedSyncDirection(a.savedUpdatedAt, remote.updated_at);
      if (dir === 'pull') {
        a.replaceSaved(savedFromRemote(remote.beaches, a.facing), remote.updated_at);
      } else if (dir === 'push' && a.savedUpdatedAt) {
        const local = { saved: a.saved, savedInfo: a.savedInfo, facing: a.facing, alertsOff: a.alertsOff, updatedAt: a.savedUpdatedAt };
        const list = savedToRemote(local, knownRef.current);
        if (list.length < a.saved.length) return false; // names not known yet (offline at first launch); later
        const res = await putSavedBeachesRemote(a.settings.backendUrl, token, list, a.savedUpdatedAt);
        if (!res.accepted) a.replaceSaved(savedFromRemote(res.beaches, a.facing), res.updated_at);
      }
      return true;
    };
  });

  // When signed in or the account changes, and shortly after every change on this phone.
  useEffect(() => {
    if (!token || !app.ready) return;
    const t = setTimeout(() => syncSaved.current().catch(() => {}), 800);
    return () => clearTimeout(t);
  }, [token, epoch, app.ready, app.savedUpdatedAt]);

  useEffect(() => {
    const sub = RNAppState.addEventListener('change', (s) => {
      if (s === 'active') syncSaved.current().catch(() => {});
    });
    return () => sub.remove();
  }, []);

  useEffect(() => registerFlusher(() => syncSaved.current().catch(() => false)), [registerFlusher]);

  // Scan history: the account's, plus any made on this phone before accounts (uploaded once).
  useEffect(() => {
    if (!token || !app.ready) return;
    let cancelled = false;
    (async () => {
      const url = latest.current.settings.backendUrl;
      const [local, remote] = await Promise.all([loadScans(), listScansRemote(url, token)]);
      const { list, upload } = mergeScans(local, remote);
      for (const s of upload) {
        if (cancelled) return;
        await putScanRemote(url, token, { id: s.id, at: s.at, find_id: s.findId, context: s.context, result: s.result,
          thumb: s.thumb ?? null, photo_count: s.photoCount ?? 1 });
      }
      if (!cancelled) await replaceScans(list);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [token, epoch, app.ready]);

  return null;
}
