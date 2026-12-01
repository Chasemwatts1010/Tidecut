// Settings and saved beaches, persisted on the phone and shared by every screen.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  DEFAULT_SETTINGS, loadFacing, loadSaved, loadSavedInfo, loadSavedUpdatedAt, loadSettings, saveFacing, saveSaved,
  saveSavedInfo, saveSavedUpdatedAt, saveSettings, type SavedBeachInfo, type Settings,
} from './storage';

interface AppState {
  ready: boolean;
  settings: Settings;
  updateSettings: (patch: Partial<Settings>) => void;
  /** Saved beach IDs, in the order they were saved (the first one is the free plan's beach). */
  saved: string[];
  savedInfo: Record<string, SavedBeachInfo>;
  isSaved: (id: string) => boolean;
  /** Save or unsave. Pass `info` when saving a beach that isn't in the server's featured list. */
  toggleSaved: (id: string, info?: SavedBeachInfo) => void;
  /** The user's own facing direction for a beach, or undefined to use the beach's. */
  facingFor: (id: string) => number | undefined;
  /** Every beach the user set their own facing for. */
  facing: Record<string, number>;
  setFacing: (id: string, deg: number | null) => void;
  /** When the saved-beach list (or a saved beach's facing) last changed on this phone. */
  savedUpdatedAt: string | null;
  /** Take the account's saved-beach list (from the server). */
  replaceSaved: (next: { saved: string[]; savedInfo: Record<string, SavedBeachInfo>; facing: Record<string, number> }, updatedAt: string | null) => void;
  /** Read saved beaches from the phone again (after switching accounts). */
  reloadSaved: () => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState<string[]>([]);
  const [savedInfo, setSavedInfo] = useState<Record<string, SavedBeachInfo>>({});
  const [facing, setFacingMap] = useState<Record<string, number>>({});
  const [savedUpdatedAt, setSavedUpdatedAt] = useState<string | null>(null);

  const reloadSaved = useCallback(async () => {
    const [ids, info, f, at] = await Promise.all([loadSaved(), loadSavedInfo(), loadFacing(), loadSavedUpdatedAt()]);
    setSaved(ids);
    setSavedInfo(info);
    setFacingMap(f);
    setSavedUpdatedAt(at);
  }, []);

  useEffect(() => {
    Promise.all([loadSettings(), loadSaved(), loadSavedInfo(), loadFacing(), loadSavedUpdatedAt()])
      .then(([s, ids, info, f, at]) => {
        setSettings(s);
        setSaved(ids);
        setSavedInfo(info);
        setFacingMap(f);
        setSavedUpdatedAt(at);
        setReady(true);
      });
  }, []);

  const touchSaved = useCallback(() => {
    const now = new Date().toISOString();
    setSavedUpdatedAt(now);
    saveSavedUpdatedAt(now);
  }, []);

  const replaceSaved = useCallback((
    next: { saved: string[]; savedInfo: Record<string, SavedBeachInfo>; facing: Record<string, number> },
    updatedAt: string | null,
  ) => {
    setSaved(next.saved);
    setSavedInfo(next.savedInfo);
    setFacingMap(next.facing);
    setSavedUpdatedAt(updatedAt);
    saveSaved(next.saved);
    saveSavedInfo(next.savedInfo);
    saveFacing(next.facing);
    saveSavedUpdatedAt(updatedAt);
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  const toggleSaved = useCallback((id: string, info?: SavedBeachInfo) => {
    const removing = saved.includes(id);
    const nextSaved = removing ? saved.filter((x) => x !== id) : [...saved, id];
    const nextInfo = { ...savedInfo };
    if (removing) delete nextInfo[id];
    else if (info) nextInfo[id] = { ...info, id };
    setSaved(nextSaved);
    setSavedInfo(nextInfo);
    saveSaved(nextSaved);
    saveSavedInfo(nextInfo);
    touchSaved();
  }, [saved, savedInfo, touchSaved]);

  const setFacing = useCallback((id: string, deg: number | null) => {
    setFacingMap((prev) => {
      const next = { ...prev };
      if (deg === null) delete next[id];
      else next[id] = ((Math.round(deg) % 360) + 360) % 360;
      saveFacing(next);
      return next;
    });
    if (saved.includes(id)) touchSaved(); // a saved beach's facing is part of the synced list
  }, [saved, touchSaved]);

  const value = useMemo(
    () => ({
      ready, settings, updateSettings, saved, savedInfo, isSaved: (id: string) => saved.includes(id), toggleSaved,
      facingFor: (id: string) => facing[id], facing, setFacing, savedUpdatedAt, replaceSaved, reloadSaved,
    }),
    [ready, settings, updateSettings, saved, savedInfo, toggleSaved, facing, setFacing, savedUpdatedAt, replaceSaved, reloadSaved],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppState must be used inside AppStateProvider');
  return v;
}
