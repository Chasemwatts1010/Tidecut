// Mirrors the JSON shape in prompts/find_scanner.md (validated on the backend).

export interface ScanResult {
  category: 'coin' | 'jewelry' | 'relic' | 'modern trash' | 'ordnance' | 'unknown';
  identification: string;
  details: string;
  likely_age: string;
  likely_material: string;
  confidence: 'high' | 'medium' | 'low';
  alternatives: string[];
  value_estimate: string;
  /** The same range as plain US dollars (newer servers; null when Claude couldn't price it). */
  value_low_usd?: number | null;
  value_high_usd?: number | null;
  cleaning_advice: string;
  safety_alert: string | null;
  legal_note: string | null;
  better_photo_tips: string;
}

export const LOCATION_TYPES = [
  'ocean beach, wet sand',
  'ocean beach, dry sand',
  'lake beach',
  'farm field',
  'park',
  'other',
] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

export interface ScanContext {
  location_type?: LocationType | null;
  region?: string | null;
  depth?: string | null;
  target_id?: string | null;
  user_notes?: string | null;
}

export interface ScanImage {
  media_type: 'image/jpeg' | 'image/png';
  data: string; // base64
}

export interface ScanQuota {
  used: number;
  /** null for Tidecut Pro (no limit). */
  limit: number | null;
  remaining: number | null;
  month: string;
  resets_on: string; // YYYY-MM-DD
  /** The server confirmed a Tidecut Pro subscription with RevenueCat. Missing on older servers. */
  pro?: boolean;
}

/** A finished scan, kept on the phone so a result is never lost. */
export interface SavedScan {
  id: string;
  at: string;
  findId: string | null;
  context: ScanContext;
  result: ScanResult;
  /** Small JPEG thumbnail as a data URL, for the history list and result header. */
  thumb: string | null;
  photoCount: number;
}
