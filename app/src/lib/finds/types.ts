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

/**
 * Conditions when a find was made, worked out by the server from its forecast data (see the
 * root README, "Finds log"). Missing for finds the server couldn't work it out for yet.
 */
export interface FindConditions {
  /** The detecting score of the nearest low tide (null if there was no low tide close by). */
  score: number | null;
  low_time: string | null;
  /** Hours from that low tide (negative: before it). */
  hours_from_low: number | null;
  /** Tide height at the time, ft above MLLW. */
  tide_ft: number | null;
  /** Biggest surf in the 72 hours before, ft. */
  surf_peak_ft: number | null;
  /** Surf at the time, ft. */
  surf_ft: number | null;
  wind_mph: number | null;
}

export type FindCategory = 'coin' | 'jewelry' | 'relic' | 'other';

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
  /** What it was, for the log and the community feed. */
  category?: FindCategory | null;
  title?: string | null;
  /** Shown to Tidecut Pro members at nearby beaches (never the exact spot). Finds only, never spots. */
  shared?: boolean;
  /** File name inside the app's photo folder (not a full path: iOS moves the app folder on updates). */
  photoFile: string | null;
  updatedAt: string;
  conditions?: FindConditions | null;
  sync: SyncState;
}

export type NewFind = Omit<Find, 'sync' | 'updatedAt' | 'photoFile'> & { photoFile?: string | null };
