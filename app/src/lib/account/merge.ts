// How data on this phone is combined with the account's copy on the server.
// Pure functions, so the rules can be tested without a phone or a server.

import type { RemoteFind, RemoteSavedBeach, RemoteScan } from '../api';
import type { Find } from '../finds/types';
import type { SavedScan } from '../scanner/types';
import type { SavedBeachInfo } from '../storage';

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : -Infinity);

function fromRemote(r: RemoteFind, photoFile: string | null): Find {
  return {
    id: r.id,
    kind: r.kind,
    foundAt: r.found_at,
    latitude: r.latitude,
    longitude: r.longitude,
    accuracyM: r.accuracy_m,
    beachId: r.beach_id,
    depthIn: r.depth_in,
    detectorReading: r.detector_reading,
    notes: r.notes,
    category: r.category ?? null,
    title: r.title ?? null,
    shared: !!r.shared,
    photoFile,
    updatedAt: r.updated_at,
    sync: { data: 'synced', photo: r.has_photo ? 'synced' : 'none', lastError: null },
    conditions: r.conditions ?? null,
  };
}

/** The server works out a find's conditions; take them even when this phone's copy of the find wins. */
function withConditions(l: Find, r: RemoteFind): Find {
  return r.conditions !== undefined && r.conditions !== null ? { ...l, conditions: r.conditions } : l;
}

/**
 * Combine this phone's finds with the account's. Changes not uploaded yet always win
 * (they upload next); otherwise the newer copy wins. A find that was uploaded but is no
 * longer in the account was deleted on another phone, so it goes here too.
 * `download`: finds whose photo is in the account but not on this phone.
 */
export function mergeFinds(local: Find[], remote: RemoteFind[]): { list: Find[]; download: string[] } {
  const byId = new Map(remote.map((r) => [r.id, r]));
  const download: string[] = [];
  const list: Find[] = [];
  for (const l of local) {
    const r = byId.get(l.id);
    const pending = l.sync.deleted || l.sync.data === 'pending' || l.sync.photo === 'pending';
    if (!r) {
      if (pending) list.push(l); // not uploaded yet
      continue; // deleted on another phone
    }
    byId.delete(l.id);
    if (pending || time(l.updatedAt) >= time(r.updated_at)) {
      list.push(withConditions(l, r));
      continue;
    }
    list.push(fromRemote(r, l.photoFile));
    if (r.has_photo && !l.photoFile) download.push(r.id);
  }
  for (const r of byId.values()) {
    list.push(fromRemote(r, null));
    if (r.has_photo) download.push(r.id);
  }
  list.sort((a, b) => time(b.foundAt) - time(a.foundAt));
  return { list, download };
}

export interface LocalSaved {
  saved: string[];
  savedInfo: Record<string, SavedBeachInfo>;
  facing: Record<string, number>;
  /** Saved beaches with storm alerts turned off. */
  alertsOff?: string[];
  updatedAt: string | null;
}

/**
 * The saved-beach list as the server stores it (in save order, with the user's own facing).
 * `known`: where to find the name and position of beaches saved before those were stored
 * with them (the featured list). A beach found in neither is left out until it is.
 */
export function savedToRemote(s: LocalSaved, known: SavedBeachInfo[] = []): RemoteSavedBeach[] {
  const out: RemoteSavedBeach[] = [];
  for (const id of s.saved) {
    const info = s.savedInfo[id] ?? known.find((k) => k.id === id);
    if (info) {
      out.push({
        id, name: info.name, latitude: info.latitude, longitude: info.longitude, facing_deg: s.facing[id] ?? null,
        storm_alerts: !(s.alertsOff ?? []).includes(id),
      });
    }
  }
  return out;
}

/** The account's saved-beach list as this phone stores it. Facing for unsaved beaches is kept. */
export function savedFromRemote(beaches: RemoteSavedBeach[], keepFacing: Record<string, number>): Omit<LocalSaved, 'updatedAt'> {
  const savedInfo: Record<string, SavedBeachInfo> = {};
  const facing: Record<string, number> = {};
  const ids = new Set(beaches.map((b) => b.id));
  for (const [id, deg] of Object.entries(keepFacing)) if (!ids.has(id)) facing[id] = deg;
  for (const b of beaches) {
    savedInfo[b.id] = { id: b.id, name: b.name, latitude: b.latitude, longitude: b.longitude };
    if (b.facing_deg != null) facing[b.id] = b.facing_deg;
  }
  return {
    saved: beaches.map((b) => b.id), savedInfo, facing,
    alertsOff: beaches.filter((b) => b.storm_alerts === false).map((b) => b.id),
  };
}

/** Which way to sync the saved-beach list: the newer side wins. */
export function savedSyncDirection(localUpdatedAt: string | null, remoteUpdatedAt: string | null): 'pull' | 'push' | 'none' {
  if (localUpdatedAt === remoteUpdatedAt) return 'none';
  if (!localUpdatedAt) return remoteUpdatedAt ? 'pull' : 'none';
  if (!remoteUpdatedAt) return 'push';
  return time(remoteUpdatedAt) > time(localUpdatedAt) ? 'pull' : 'push';
}

export function scanFromRemote(r: RemoteScan): SavedScan {
  return { id: r.id, at: r.at, findId: r.find_id, context: r.context, result: r.result, thumb: r.thumb, photoCount: r.photo_count };
}

export function scanToRemote(s: SavedScan): RemoteScan {
  return {
    id: s.id, at: s.at, find_id: s.findId, context: s.context, result: s.result, thumb: s.thumb ?? null,
    photo_count: s.photoCount ?? 1,
  };
}

/** Scan history: the account's scans plus any only on this phone (which then get uploaded). */
export function mergeScans(local: SavedScan[], remote: RemoteScan[]): { list: SavedScan[]; upload: SavedScan[] } {
  const remoteIds = new Set(remote.map((r) => r.id));
  const upload = local.filter((s) => !remoteIds.has(s.id));
  const list = [...remote.map(scanFromRemote), ...upload].sort((a, b) => time(b.at) - time(a.at));
  return { list, upload };
}
