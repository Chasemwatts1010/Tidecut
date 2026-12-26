// Shapes of the Tidecut backend's JSON. All times are UTC ISO strings ending in "Z".

export type SourceName = 'tides' | 'marine' | 'weather';

export interface SourceStatus {
  ok: boolean;
  last_attempt: string | null;
  last_success: string | null;
  last_error: string | null;
  consecutive_failures: number;
  stale: boolean;
}

/** The NOAA tide prediction station a beach's tides come from. */
export interface StationInfo {
  id: string;
  name: string | null;
  state?: string | null;
  latitude?: number;
  longitude?: number;
  distance_mi: number | null;
  /** More than 15 miles away: tides at the beach may be less accurate. */
  far: boolean;
  warning?: string | null;
  /** 'model': no tide station nearby, so tides come from a global ocean model. */
  source?: 'noaa' | 'model';
}

export interface BeachSummary {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  noaa_station: string;
  facing_deg: number;
  facing_compass?: string;
  facing_source?: 'config' | 'coastline' | 'user';
  /** 'featured' beaches are listed by the server; 'user' ones were added in the app. */
  kind?: 'featured' | 'user';
  station?: StationInfo | null;
  /** The beach's IANA time zone (e.g. "America/Los_Angeles"); null/absent until the server knows. */
  timezone?: string | null;
  sources: Record<SourceName, SourceStatus>;
}

/** GET /beaches/lookup: what adding a beach at a spot would look like. */
export interface SpotLookup {
  latitude: number;
  longitude: number;
  in_coverage: boolean;
  /** Where this spot's tides would come from: a NOAA station, or the global ocean model. */
  tide_source?: 'noaa' | 'model';
  coverage_message: string | null;
  stations: (StationInfo & { name: string })[];
  station_warning: string | null;
  facing: { deg: number; compass: string; source: 'coastline'; coast_distance_m: number; confidence: number } | null;
  facing_note: string | null;
  existing: { id: string; name: string; distance_mi: number } | null;
  attribution: string;
}

export interface PlaceResult {
  name: string;
  label: string;
  latitude: number;
  longitude: number;
  kind: string | null;
}

export interface TidePoint {
  time: string;
  type: 'high' | 'low';
  height_ft: number;
}

export interface MarineHour {
  time: string;
  wave_height_m: number | null;
  wave_direction_deg: number | null;
  wave_period_s: number | null;
  swell_relation: 'onshore' | 'offshore' | 'cross-shore' | null;
}

export interface WeatherHour {
  time: string;
  precip_probability_pct: number | null;
  wind_speed_mph: number | null;
  wind_direction_deg: number | null;
  wind_gusts_mph: number | null;
  weather_code: number | null;
  wind_relation: 'onshore' | 'offshore' | 'cross-shore' | null;
}

export interface SunDay {
  date: string;
  sunrise: string | null;
  sunset: string | null;
}

export interface BeachDetail {
  /** facing_deg is the one used for this answer; facing_default_deg is the beach's own. */
  beach: Omit<BeachSummary, 'sources'> & { facing_default_deg?: number };
  generated_at: string;
  sources: Record<SourceName, SourceStatus>;
  tides: TidePoint[];
  sun: SunDay[];
  marine_hourly: MarineHour[];
  weather_hourly: WeatherHour[];
}

export interface ScoredLow {
  time: string;
  height_ft: number;
  score: number;
  reasons: string[];
  /** The reasons as templates and numbers, for the app's language and units (newer servers). */
  reason_items?: { points: number; text: string; params: Record<string, number> }[];
}

export interface BeachScores {
  beach: { id: string; name: string };
  generated_at: string;
  sources: Record<SourceName, SourceStatus>;
  low_tides: ScoredLow[];
}

/** Everything the beach screen needs, saved together for offline use. */
export interface BeachSnapshot {
  beachId: string;
  downloadedAt: string; // when the phone downloaded it
  detail: BeachDetail;
  scores: BeachScores;
  /** The user's facing this was downloaded with (null: the beach's own). */
  facing?: number | null;
}
