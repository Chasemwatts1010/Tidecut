"""Settings (from environment variables) and the beach list (from a JSON file)."""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path

COMPASS = {
    "N": 0, "NNE": 22.5, "NE": 45, "ENE": 67.5,
    "E": 90, "ESE": 112.5, "SE": 135, "SSE": 157.5,
    "S": 180, "SSW": 202.5, "SW": 225, "WSW": 247.5,
    "W": 270, "WNW": 292.5, "NW": 315, "NNW": 337.5,
}


@dataclass(frozen=True)
class Settings:
    db_path: str = os.environ.get("TIDECUT_DB", "tidecut.db")  # SQLite file, when there's no DATABASE_URL
    # Postgres in production, e.g. postgresql://user:password@host:5432/tidecut (contains a password).
    database_url: str | None = field(default=os.environ.get("DATABASE_URL") or None, repr=False)
    beaches_file: str = os.environ.get("TIDECUT_BEACHES", "beaches.json")
    refresh_hours: float = float(os.environ.get("TIDECUT_REFRESH_HOURS", "3"))
    # Run a refresh as soon as the server starts (turn off for tests).
    refresh_on_start: bool = os.environ.get("TIDECUT_REFRESH_ON_START", "1") == "1"
    # The web service refreshes on its own timer unless a cron job does it (Render: TIDECUT_SCHEDULER=0).
    scheduler: bool = os.environ.get("TIDECUT_SCHEDULER", "1") == "1"
    http_timeout: float = float(os.environ.get("TIDECUT_HTTP_TIMEOUT", "20"))
    http_retries: int = int(os.environ.get("TIDECUT_HTTP_RETRIES", "3"))
    forecast_days: int = int(os.environ.get("TIDECUT_FORECAST_DAYS", "7"))
    marine_past_days: int = 3
    log_level: str = os.environ.get("TIDECUT_LOG_LEVEL", "INFO")
    photos_dir: str = os.environ.get("TIDECUT_PHOTOS", "photos")
    # Find photos: an S3-compatible bucket (Cloudflare R2 recommended) when TIDECUT_S3_BUCKET
    # is set; otherwise the photos_dir folder (development only: Render's disk is wiped on deploy).
    s3_bucket: str | None = os.environ.get("TIDECUT_S3_BUCKET") or None
    s3_endpoint: str | None = os.environ.get("TIDECUT_S3_ENDPOINT") or None  # R2: https://<account id>.r2.cloudflarestorage.com
    s3_region: str = os.environ.get("TIDECUT_S3_REGION", "auto")
    s3_access_key_id: str | None = field(default=os.environ.get("TIDECUT_S3_ACCESS_KEY_ID"), repr=False)
    s3_secret_access_key: str | None = field(default=os.environ.get("TIDECUT_S3_SECRET_ACCESS_KEY"), repr=False)
    max_photo_mb: float = float(os.environ.get("TIDECUT_MAX_PHOTO_MB", "10"))
    # Find scanner (Claude API). The API key comes from TIDECUT_ANTHROPIC_API_KEY.
    scan_model: str = os.environ.get("TIDECUT_SCAN_MODEL", "claude-opus-5-6")
    scan_effort: str = os.environ.get("TIDECUT_SCAN_EFFORT", "high")
    # App translations (translate.py): Claude translates the app's English text once per language.
    translate_model: str = os.environ.get("TIDECUT_TRANSLATE_MODEL", "claude-opus-5-6")
    translate_effort: str = os.environ.get("TIDECUT_TRANSLATE_EFFORT", "medium")
    i18n_source: str | None = os.environ.get("TIDECUT_I18N_SOURCE")  # default: the app's en.json
    # Let Claude look up today's metal prices and recent sold prices while it identifies a find.
    scan_web_search: bool = os.environ.get("TIDECUT_SCAN_WEB_SEARCH", "1") not in ("0", "false", "no")
    free_scans_per_month: int = int(os.environ.get("TIDECUT_FREE_SCANS", "3"))
    scan_prompt_path: str | None = os.environ.get("TIDECUT_SCAN_PROMPT")
    # Tidecut Pro (RevenueCat). Pro devices get unlimited find scans. The secret key is
    # RevenueCat's server-side key; without it, every device gets the free limit.
    revenuecat_secret_key: str | None = field(
        default=os.environ.get("TIDECUT_REVENUECAT_SECRET_KEY"), repr=False)
    pro_entitlement: str = os.environ.get("TIDECUT_PRO_ENTITLEMENT", "pro")
    # Adding beaches anywhere in the US.
    station_warn_miles: float = float(os.environ.get("TIDECUT_STATION_WARN_MILES", "15"))
    station_max_miles: float = float(os.environ.get("TIDECUT_STATION_MAX_MILES", "100"))
    # A new beach this close to an existing one (same tide station) reuses it and its forecasts.
    same_beach_miles: float = float(os.environ.get("TIDECUT_SAME_BEACH_MILES", "0.5"))
    # User-added beaches stay refreshed on schedule while someone opened them in this many days.
    keep_warm_days: float = float(os.environ.get("TIDECUT_KEEP_WARM_DAYS", "7"))
    # Download a beach's forecast when a phone opens it and it's stale (turn off for tests).
    fetch_on_demand: bool = os.environ.get("TIDECUT_FETCH_ON_DEMAND", "1") == "1"
    new_beaches_per_day: int = int(os.environ.get("TIDECUT_NEW_BEACHES_PER_DAY", "20"))
    new_beaches_per_day_pro: int = int(os.environ.get("TIDECUT_NEW_BEACHES_PER_DAY_PRO", "200"))
    geocoder_url: str = os.environ.get("TIDECUT_GEOCODER_URL", "https://nominatim.openstreetmap.org/search")
    overpass_url: str = os.environ.get("TIDECUT_OVERPASS_URL", "https://overpass-api.de/api/interpreter")
    # Contact for OpenStreetMap's usage policies (an email or URL). Sent in the User-Agent.
    osm_contact: str | None = os.environ.get("TIDECUT_OSM_CONTACT")

    # Sign in with Apple. The bundle ID is the identity token's audience. The team ID, key ID
    # and .p8 key file are optional; with them the server can revoke Apple sign-in when an
    # account is deleted, as Apple asks.
    apple_bundle_id: str = os.environ.get("TIDECUT_APPLE_BUNDLE_ID", "app.tidecut")
    apple_team_id: str | None = os.environ.get("TIDECUT_APPLE_TEAM_ID")
    apple_key_id: str | None = os.environ.get("TIDECUT_APPLE_KEY_ID")
    apple_private_key_file: str | None = os.environ.get("TIDECUT_APPLE_PRIVATE_KEY_FILE")

    # Storm alerts (push notifications through Expo's push service). The access token is only
    # needed if "enhanced push security" is turned on for the project at expo.dev.
    storm_alerts: bool = os.environ.get("TIDECUT_STORM_ALERTS", "1") == "1"
    great_window_alerts: bool = os.environ.get("TIDECUT_GREAT_WINDOW_ALERTS", "1") == "1"
    expo_access_token: str | None = field(default=os.environ.get("TIDECUT_EXPO_ACCESS_TOKEN"), repr=False)

    # The privacy policy and terms (GET /privacy, /terms): who runs Tidecut and how to reach them.
    legal_operator: str = os.environ.get("TIDECUT_LEGAL_NAME") or "Tidecut"
    legal_contact: str | None = os.environ.get("TIDECUT_LEGAL_CONTACT") or None
    legal_effective_date: str = os.environ.get("TIDECUT_LEGAL_EFFECTIVE_DATE") or "December 1, 2026"
    legal_governing_law: str | None = os.environ.get("TIDECUT_LEGAL_GOVERNING_LAW") or None  # e.g. "the State of Indiana"

    @property
    def database_location(self) -> str:
        return self.database_url or self.db_path

    @property
    def user_agent(self) -> str:
        return f"Tidecut/0.1 ({self.osm_contact})" if self.osm_contact else "Tidecut/0.1"


@dataclass(frozen=True)
class Beach:
    id: str
    name: str
    latitude: float
    longitude: float
    noaa_station: str
    facing_deg: float  # compass bearing the beach faces, looking out to sea
    median_wave_ft: float | None = None  # optional fixed "typical surf" for scoring


def beach_from_row(row: dict, median_wave_ft: float | None = None) -> "Beach":
    return Beach(id=row["id"], name=row["name"], latitude=row["latitude"], longitude=row["longitude"],
                 noaa_station=row["noaa_station"], facing_deg=row["facing_deg"], median_wave_ft=median_wave_ft)


def parse_facing(value: str | int | float) -> float:
    """Accept degrees (90, "90") or compass points ("E", "SE", "SSW")."""
    if isinstance(value, (int, float)):
        deg = float(value)
    else:
        text = value.strip().upper()
        if text in COMPASS:
            deg = COMPASS[text]
        else:
            try:
                deg = float(text)
            except ValueError:
                raise ValueError(f"unrecognized facing direction: {value!r}") from None
    if not 0 <= deg < 360:
        raise ValueError(f"facing must be 0-359 degrees, got {deg}")
    return deg


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")


def load_beaches(path: str | Path) -> list[Beach]:
    raw = json.loads(Path(path).read_text())
    beaches: list[Beach] = []
    seen: set[str] = set()
    for i, item in enumerate(raw):
        try:
            lat, lon = float(item["latitude"]), float(item["longitude"])
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError("latitude/longitude out of range")
            beach = Beach(
                id=item.get("id") or _slug(item["name"]),
                name=item["name"],
                latitude=lat,
                longitude=lon,
                noaa_station=str(item["noaa_station"]).strip(),
                facing_deg=parse_facing(item["facing"]),
                median_wave_ft=(float(item["median_wave_ft"])
                                if item.get("median_wave_ft") is not None else None),
            )
            if beach.median_wave_ft is not None and beach.median_wave_ft <= 0:
                raise ValueError("median_wave_ft must be positive")
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"beach #{i} in {path} is invalid: {exc}") from exc
        if beach.id in seen:
            raise ValueError(f"duplicate beach id {beach.id!r} in {path}")
        seen.add(beach.id)
        beaches.append(beach)
    return beaches
