// Settings and saved beaches, persisted on the phone and shared by every screen.

import { applyLanguage } from './i18n/remote';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  DEFAULT_SETTINGS, loadAlertsOff, loadFacing, loadSaved, loadSavedInfo, loadSavedUpdatedAt, loadSettings,
  saveAlertsOff, saveFacing, saveSaved, saveSavedInfo, saveSavedUpdatedAt, saveSettings, type SavedBeachInfo,
  type Settings,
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
  /** Storm alerts (Pro) for a saved beach: on unless the user turned them off. */
  alertsOn: (id: string) => boolean;
  setAlerts: (id: string, on: boolean) => void;
  alertsOff: string[];
  /** When the saved-beach list (or a saved beach's facing or alerts) last changed on this phone. */
  savedUpdatedAt: string | null;
  /** Take the account's saved-beach list (from the server). */
  replaceSaved: (next: SavedState, updatedAt: string | null) => void;
  /** Read saved beaches from the phone again (after switching accounts). */
  reloadSaved: () => Promise<void>;
}

export interface SavedState {
  saved: string[];
  savedInfo: Record<string, SavedBeachInfo>;
  facing: Record<string, number>;
  alertsOff?: string[];
}

const Ctx = createContext<AppState | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [saved, setSaved] = useState<string[]>([]);
  const [savedInfo, setSavedInfo] = useState<Record<string, SavedBeachInfo>>({});
  const [facing, setFacingMap] = useState<Record<string, number>>({});
  const [savedUpdatedAt, setSavedUpdatedAt] = useState<string | null>(null);
  const [alertsOff, setAlertsOff] = useState<string[]>([]);

  const reloadSaved = useCallback(async () => {
    const [ids, info, f, at, off] = await Promise.all([
      loadSaved(), loadSavedInfo(), loadFacing(), loadSavedUpdatedAt(), loadAlertsOff()]);
    setSaved(ids);
    setSavedInfo(info);
    setFacingMap(f);
    setSavedUpdatedAt(at);
    setAlertsOff(off);
  }, []);

  useEffect(() => {
    Promise.all([loadSettings(), loadSaved(), loadSavedInfo(), loadFacing(), loadSavedUpdatedAt(), loadAlertsOff()])
      .then(([s, ids, info, f, at, off]) => {
        setSettings(s);
        setSaved(ids);
        setSavedInfo(info);
        setFacingMap(f);
        setSavedUpdatedAt(at);
        setAlertsOff(off);
        setReady(true);
      });
  }, []);

  const touchSaved = useCallback(() => {
    const now = new Date().toISOString();
    setSavedUpdatedAt(now);
    saveSavedUpdatedAt(now);
  }, []);

  const replaceSaved = useCallback((next: SavedState, updatedAt: string | null) => {
    setSaved(next.saved);
    setSavedInfo(next.savedInfo);
    setFacingMap(next.facing);
    setSavedUpdatedAt(updatedAt);
    saveSaved(next.saved);
    saveSavedInfo(next.savedInfo);
    saveFacing(next.facing);
    saveSavedUpdatedAt(updatedAt);
    if (next.alertsOff) {
      setAlertsOff(next.alertsOff);
      saveAlertsOff(next.alertsOff);
    }
  }, []);

  const setAlerts = useCallback((id: string, on: boolean) => {
    setAlertsOff((prev) => {
      const next = on ? prev.filter((x) => x !== id) : [...new Set([...prev, id])];
      saveAlertsOff(next);
      return next;
    });
    touchSaved(); // part of the synced saved-beach list
  }, [touchSaved]);

  useEffect(() => { void applyLanguage(settings.language, settings.backendUrl); }, [settings.language, settings.backendUrl]);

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
      alertsOn: (id: string) => !alertsOff.includes(id), setAlerts, alertsOff,
    }),
    [ready, settings, updateSettings, saved, savedInfo, toggleSaved, facing, setFacing, savedUpdatedAt, replaceSaved,
      reloadSaved, alertsOff, setAlerts],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAppState must be used inside AppStateProvider');
  return v;
}
