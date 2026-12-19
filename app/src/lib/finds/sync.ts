// Upload pending finds to the backend. Pure logic: the network calls are passed
// in, so it can be tested without a phone.
//
// Order per find: delete (if deleted) → details → photo. A network failure stops
// the whole run (no signal, no point trying the rest); a server rejection is
// recorded on that find and the run moves on.

import { ApiError } from '../api';
import type { Find } from './types';

export interface SyncDeps {
  putFind: (find: Find) => Promise<void>;
  putPhoto: (find: Find) => Promise<void>;
  deleteFind: (id: string) => Promise<void>;
  now?: () => string;
}

/** Applies a change to one find, but only if it hasn't been edited since `seenUpdatedAt`. */
export type Update =
  | { type: 'patch'; id: string; seenUpdatedAt: string; patch: (f: Find) => Find }
  | { type: 'remove'; id: string };

export interface SyncResult {
  uploaded: number;
  failed: number;
  offline: boolean;
}

export function needsSync(f: Find): boolean {
  return !!f.sync.deleted || f.sync.data === 'pending' || f.sync.photo === 'pending';
}

export async function syncFinds(
  finds: Find[],
  deps: SyncDeps,
  apply: (u: Update) => void,
): Promise<SyncResult> {
  const now = deps.now ?? (() => new Date().toISOString());
  const result: SyncResult = { uploaded: 0, failed: 0, offline: false };

  for (const f of finds.filter(needsSync)) {
    const seen = f.updatedAt;
    const mark = (patch: (x: Find) => Find) => apply({ type: 'patch', id: f.id, seenUpdatedAt: seen, patch });
    try {
      if (f.sync.deleted) {
        await deps.deleteFind(f.id);
        apply({ type: 'remove', id: f.id });
        result.uploaded++;
        continue;
      }
      if (f.sync.data === 'pending') {
        await deps.putFind(f);
        mark((x) => ({ ...x, sync: { ...x.sync, data: 'synced', lastError: null, lastAttempt: now() } }));
      }
      if (f.sync.photo === 'pending' && f.photoFile) {
        await deps.putPhoto(f);
        mark((x) => ({ ...x, sync: { ...x.sync, photo: 'synced', lastError: null, lastAttempt: now() } }));
      }
      result.uploaded++;
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(String(e));
      // Record the error even if the find was edited meanwhile (it's still pending either way).
      apply({
        type: 'patch', id: f.id, seenUpdatedAt: '*',
        patch: (x) => ({ ...x, sync: { ...x.sync, lastError: err.message, lastAttempt: now() } }),
      });
      if (err.offline) {
        result.offline = true;
        break;
      }
      result.failed++;
    }
  }
  return result;
}

/** Apply an Update to a list (used by the app state and the tests). */
export function applyUpdate(list: Find[], u: Update): Find[] {
  if (u.type === 'remove') return list.filter((f) => f.id !== u.id);
  return list.map((f) => {
    if (f.id !== u.id) return f;
    if (u.seenUpdatedAt !== '*' && f.updatedAt !== u.seenUpdatedAt) return f; // edited during sync: stay pending
    return u.patch(f);
  });
}

export function pendingCount(list: Find[]): number {
  return list.filter(needsSync).length;
}

/**
 * A find after the person edits it: marked for upload, and with its conditions dropped if the
 * edit moved it (time, beach or kind), since the server works them out again for the new place.
 */
export function editFind(f: Find, patch: Partial<Find>, now: string): Find {
  const moved = (['foundAt', 'beachId', 'kind'] as const).some((k) => k in patch && patch[k] !== f[k]);
  return { ...f, ...patch, ...(moved ? { conditions: null } : {}), updatedAt: now, sync: { ...f.sync, data: 'pending' } };
}
