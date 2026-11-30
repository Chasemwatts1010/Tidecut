export type FindKind = 'find' | 'spot';

export interface SyncState {
  /** Has the latest version of the details reached the backend? */
  data: 'pending' | 'synced';
  /** Photo upload state ('none' when there's no photo). */
  photo: 'none' | 'pending' | 'synced';
  /** Deleted on the phone; still needs deleting on the backend. */
  deleted?: boolean;
  lastError?: string | null;
  lastAttempt?: string | null;
}

export interface Find {
  id: string; // UUID made on the phone
  kind: FindKind;
  foundAt: string; // ISO, UTC
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  beachId: string | null;
  depthIn: number | null;
  detectorReading: string | null;
  notes: string | null;
  /** File name inside the app's photo folder (not a full path: iOS moves the app folder on updates). */
  photoFile: string | null;
  updatedAt: string;
  sync: SyncState;
}

export type NewFind = Omit<Find, 'sync' | 'updatedAt' | 'photoFile'> & { photoFile?: string | null };
