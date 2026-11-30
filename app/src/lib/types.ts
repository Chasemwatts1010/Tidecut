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

export interface BeachSummary {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  noaa_station: string;
  facing_deg: number;
  sources: Record<SourceName, SourceStatus>;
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
  beach: Omit<BeachSummary, 'sources'>;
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
}
