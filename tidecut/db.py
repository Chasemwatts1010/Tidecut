"""SQLite storage. All timestamps are stored as UTC ISO-8601 strings ending in 'Z'."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Iterator

from .config import Beach

SCHEMA = """
CREATE TABLE IF NOT EXISTS beaches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    noaa_station TEXT NOT NULL,
    facing_deg REAL NOT NULL
    -- more columns are added by Database._migrate (BEACH_COLUMNS)
);

-- NOAA tide prediction stations (see stations.py).
CREATE TABLE IF NOT EXISTS noaa_stations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    reference INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT
);

-- One row per (beach, source): the latest attempt and the latest success.
CREATE TABLE IF NOT EXISTS source_status (
    beach_id TEXT NOT NULL,
    source TEXT NOT NULL,              -- 'tides' | 'marine' | 'weather'
    last_attempt TEXT,
    last_success TEXT,
    last_error TEXT,                   -- NULL when the latest attempt succeeded
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (beach_id, source)
);

CREATE TABLE IF NOT EXISTS tide_predictions (
    beach_id TEXT NOT NULL,
    time TEXT NOT NULL,
    type TEXT NOT NULL,                -- 'high' | 'low'
    height_ft REAL NOT NULL,           -- relative to MLLW
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (beach_id, time)
);

CREATE TABLE IF NOT EXISTS marine_hourly (
    beach_id TEXT NOT NULL,
    time TEXT NOT NULL,
    wave_height_m REAL,
    wave_direction_deg REAL,
    wave_period_s REAL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (beach_id, time)
);

CREATE TABLE IF NOT EXISTS weather_hourly (
    beach_id TEXT NOT NULL,
    time TEXT NOT NULL,
    precip_probability_pct REAL,
    wind_speed_mph REAL,
    wind_direction_deg REAL,
    wind_gusts_mph REAL,
    weather_code INTEGER,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (beach_id, time)
);

CREATE TABLE IF NOT EXISTS daily_sun (
    beach_id TEXT NOT NULL,
    date TEXT NOT NULL,
    sunrise TEXT,
    sunset TEXT,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (beach_id, date)
);

-- Finds and marked spots, uploaded from phones. The phone makes the id, so a
-- retried upload overwrites the same row instead of creating a duplicate.
CREATE TABLE IF NOT EXISTS finds (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    kind TEXT NOT NULL,                -- 'find' | 'spot'
    found_at TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    accuracy_m REAL,
    beach_id TEXT,
    depth_in REAL,
    detector_reading TEXT,
    notes TEXT,
    photo_file TEXT,
    photo_type TEXT,
    updated_at TEXT NOT NULL,          -- phone's last edit time (last write wins)
    received_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
);

-- Accounts (see accounts.py). A guest account has no Apple ID yet.
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,                -- 'guest' | 'apple'
    apple_sub TEXT UNIQUE,             -- Apple's stable user ID
    email TEXT,
    apple_refresh_token TEXT,          -- kept only to revoke Sign in with Apple on account deletion
    created_at TEXT NOT NULL,
    last_seen_at TEXT
);

-- Sign-in sessions. Only a SHA-256 hash of each token is stored.
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

CREATE TABLE IF NOT EXISTS saved_beaches (
    user_id TEXT NOT NULL,
    beach_id TEXT NOT NULL,
    position INTEGER NOT NULL,         -- save order; the first is the free plan's beach
    name TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    facing_deg REAL,                   -- the user's own direction, if they changed it
    storm_alerts INTEGER NOT NULL DEFAULT 1,  -- send storm alerts for this beach (Pro)
    PRIMARY KEY (user_id, beach_id)
);

-- Expo push tokens, one per phone the account is signed in on.
CREATE TABLE IF NOT EXISTS push_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    timezone TEXT,                     -- the phone's IANA time zone, for times in the message
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS push_tokens_user ON push_tokens (user_id);

-- Storm alerts sent, so each beach gets at most one per storm.
CREATE TABLE IF NOT EXISTS storm_alerts (
    user_id TEXT NOT NULL,
    beach_id TEXT NOT NULL,
    storm_start TEXT NOT NULL,
    storm_end TEXT NOT NULL,
    low_time TEXT NOT NULL,            -- the window's low tide
    sent_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS storm_alerts_user_beach ON storm_alerts (user_id, beach_id);

-- When each user's saved-beach list last changed (the phone's clock).
CREATE TABLE IF NOT EXISTS saved_beaches_version (
    user_id TEXT PRIMARY KEY,
    updated_at TEXT NOT NULL
);

-- Find scanner results, so they follow the account to a new phone.
CREATE TABLE IF NOT EXISTS scans (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    find_id TEXT,
    context TEXT NOT NULL,             -- JSON
    result TEXT NOT NULL,              -- JSON
    thumb TEXT,                        -- small data: URL made on the phone
    photo_count INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (user_id, id)
);

-- Find scans used per user per month (see scanner.py).
CREATE TABLE IF NOT EXISTS scan_usage (
    user_id TEXT NOT NULL,
    month TEXT NOT NULL,               -- 'YYYY-MM' (UTC)
    used INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, month)
);
"""


# Columns added to `beaches` after the first release; old databases get them on startup.
BEACH_COLUMNS = {
    "kind": "TEXT NOT NULL DEFAULT 'featured'",   # 'featured' (beaches.json) | 'user' (added in the app)
    "facing_source": "TEXT NOT NULL DEFAULT 'config'",  # 'config' | 'coastline' | 'user'
    "station_name": "TEXT",
    "station_distance_mi": "REAL",
    "created_by": "TEXT",                         # device ID that added it (user beaches)
    "created_at": "TEXT",
    "last_requested_at": "TEXT",                  # last time any phone opened it
}


def utcnow() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class Database:
    def __init__(self, path: str):
        self.path = path
        with self.connect() as conn:
            conn.executescript(SCHEMA)
            self._migrate(conn)

    @staticmethod
    def _migrate(conn: sqlite3.Connection) -> None:
        # Before accounts, finds and scan counts belonged to a device ID. Each such device ID
        # becomes the ID of a guest account when that phone first signs in (see accounts.py).
        for table in ("finds", "scan_usage"):
            cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})")}
            if "device_id" in cols and "user_id" not in cols:
                conn.execute(f"ALTER TABLE {table} RENAME COLUMN device_id TO user_id")
        sb = {r["name"] for r in conn.execute("PRAGMA table_info(saved_beaches)")}
        if "storm_alerts" not in sb:
            conn.execute("ALTER TABLE saved_beaches ADD COLUMN storm_alerts INTEGER NOT NULL DEFAULT 1")
        have = {r["name"] for r in conn.execute("PRAGMA table_info(beaches)")}
        for col, ddl in BEACH_COLUMNS.items():
            if col not in have:
                conn.execute(f"ALTER TABLE beaches ADD COLUMN {col} {ddl}")
        conn.execute("CREATE INDEX IF NOT EXISTS beaches_lat ON beaches (latitude)")

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.path, timeout=30)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    # ---- writes -------------------------------------------------------------

    def sync_beaches(self, beaches: list[Beach]) -> None:
        """Store the featured beaches from beaches.json."""
        with self.connect() as conn:
            conn.executemany(
                """INSERT INTO beaches (id, name, latitude, longitude, noaa_station, facing_deg, kind, facing_source)
                   VALUES (?, ?, ?, ?, ?, ?, 'featured', 'config')
                   ON CONFLICT(id) DO UPDATE SET name=excluded.name, latitude=excluded.latitude,
                     longitude=excluded.longitude, noaa_station=excluded.noaa_station,
                     facing_deg=excluded.facing_deg, kind='featured', facing_source='config'""",
                [(b.id, b.name, b.latitude, b.longitude, b.noaa_station, b.facing_deg) for b in beaches],
            )

    def add_user_beach(self, b: dict) -> None:
        with self.connect() as conn:
            conn.execute(
                """INSERT INTO beaches (id, name, latitude, longitude, noaa_station, facing_deg, kind,
                     facing_source, station_name, station_distance_mi, created_by, created_at, last_requested_at)
                   VALUES (:id, :name, :latitude, :longitude, :noaa_station, :facing_deg, 'user',
                     :facing_source, :station_name, :station_distance_mi, :created_by, :created_at, :created_at)""",
                b,
            )

    def touch_beach(self, beach_id: str, when: str) -> None:
        with self.connect() as conn:
            conn.execute("UPDATE beaches SET last_requested_at=? WHERE id=?", (when, beach_id))

    def save_stations(self, stations, fetched_at: str) -> None:
        with self.connect() as conn:
            conn.execute("DELETE FROM noaa_stations")
            conn.executemany("INSERT OR REPLACE INTO noaa_stations VALUES (?, ?, ?, ?, ?, ?)",
                             [(s.id, s.name, s.state, s.latitude, s.longitude, int(s.reference)) for s in stations])
            conn.execute("INSERT OR REPLACE INTO meta VALUES ('stations_fetched_at', ?)", (fetched_at,))

    def record_success(self, beach_id: str, source: str, when: str) -> None:
        with self.connect() as conn:
            conn.execute(
                """INSERT INTO source_status (beach_id, source, last_attempt, last_success, last_error, consecutive_failures)
                   VALUES (?, ?, ?, ?, NULL, 0)
                   ON CONFLICT(beach_id, source) DO UPDATE SET last_attempt=excluded.last_attempt,
                     last_success=excluded.last_success, last_error=NULL, consecutive_failures=0""",
                (beach_id, source, when, when),
            )

    def record_failure(self, beach_id: str, source: str, when: str, error: str) -> None:
        with self.connect() as conn:
            conn.execute(
                """INSERT INTO source_status (beach_id, source, last_attempt, last_error, consecutive_failures)
                   VALUES (?, ?, ?, ?, 1)
                   ON CONFLICT(beach_id, source) DO UPDATE SET last_attempt=excluded.last_attempt,
                     last_error=excluded.last_error,
                     consecutive_failures=source_status.consecutive_failures + 1""",
                (beach_id, source, when, error[:1000]),
            )

    def save_tides(self, beach_id: str, rows: list[dict], fetched_at: str, window: tuple[str, str]) -> None:
        """Replace tide predictions inside the fetched window (NOAA can revise them)."""
        with self.connect() as conn:
            conn.execute(
                "DELETE FROM tide_predictions WHERE beach_id=? AND time>=? AND time<=?",
                (beach_id, *window),
            )
            conn.executemany(
                "INSERT OR REPLACE INTO tide_predictions VALUES (?, ?, ?, ?, ?)",
                [(beach_id, r["time"], r["type"], r["height_ft"], fetched_at) for r in rows],
            )

    def save_marine(self, beach_id: str, rows: list[dict], fetched_at: str) -> None:
        with self.connect() as conn:
            conn.executemany(
                "INSERT OR REPLACE INTO marine_hourly VALUES (?, ?, ?, ?, ?, ?)",
                [(beach_id, r["time"], r["wave_height_m"], r["wave_direction_deg"],
                  r["wave_period_s"], fetched_at) for r in rows],
            )

    def save_weather(self, beach_id: str, hourly: list[dict], daily: list[dict], fetched_at: str) -> None:
        with self.connect() as conn:
            conn.executemany(
                "INSERT OR REPLACE INTO weather_hourly VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                [(beach_id, r["time"], r["precip_probability_pct"], r["wind_speed_mph"],
                  r["wind_direction_deg"], r["wind_gusts_mph"], r["weather_code"], fetched_at)
                 for r in hourly],
            )
            conn.executemany(
                "INSERT OR REPLACE INTO daily_sun VALUES (?, ?, ?, ?, ?)",
                [(beach_id, d["date"], d["sunrise"], d["sunset"], fetched_at) for d in daily],
            )

    def prune(self, older_than: str) -> None:
        """Drop rows older than a cutoff so the database doesn't grow forever."""
        with self.connect() as conn:
            for table in ("tide_predictions", "marine_hourly", "weather_hourly"):
                conn.execute(f"DELETE FROM {table} WHERE time < ?", (older_than,))
            conn.execute("DELETE FROM daily_sun WHERE date < ?", (older_than[:10],))

    # ---- reads --------------------------------------------------------------

    def get_beach(self, beach_id: str) -> dict | None:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM beaches WHERE id=?", (beach_id,)).fetchone()
            return dict(row) if row else None

    def list_beaches(self, kind: str | None = "featured") -> list[dict]:
        """Featured beaches by default; kind=None lists every beach, user-added ones too."""
        with self.connect() as conn:
            if kind is None:
                return [dict(r) for r in conn.execute("SELECT * FROM beaches ORDER BY name")]
            return [dict(r) for r in conn.execute("SELECT * FROM beaches WHERE kind=? ORDER BY name", (kind,))]

    def beaches_near(self, lat: float, lon: float, deg: float) -> list[dict]:
        """Beaches inside a small lat/lon box (callers then check the real distance)."""
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(
                "SELECT * FROM beaches WHERE latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?",
                (lat - deg, lat + deg, lon - deg * 3, lon + deg * 3))]

    def warm_beaches(self, since: str) -> list[dict]:
        """Beaches the scheduler keeps up to date: featured ones, user beaches opened recently,
        and saved beaches with storm alerts on for an account that can receive them."""
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(
                """SELECT * FROM beaches WHERE kind='featured' OR last_requested_at >= ?
                   OR id IN (SELECT sb.beach_id FROM saved_beaches sb JOIN push_tokens pt ON pt.user_id = sb.user_id
                             WHERE sb.storm_alerts = 1)
                   ORDER BY name""", (since,))]

    def beaches_created_since(self, device_id: str, since: str) -> int:
        with self.connect() as conn:
            return conn.execute("SELECT COUNT(*) FROM beaches WHERE created_by=? AND created_at >= ?",
                                (device_id, since)).fetchone()[0]

    def load_stations(self) -> list[dict]:
        with self.connect() as conn:
            return [dict(r) for r in conn.execute("SELECT * FROM noaa_stations")]

    def stations_fetched_at(self) -> str | None:
        with self.connect() as conn:
            row = conn.execute("SELECT value FROM meta WHERE key='stations_fetched_at'").fetchone()
            return row["value"] if row else None

    def statuses(self, beach_id: str) -> dict[str, dict]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM source_status WHERE beach_id=?", (beach_id,))
            return {r["source"]: dict(r) for r in rows}

    def _rows(self, sql: str, args: tuple) -> list[dict]:
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(sql, args)]

    def tides(self, beach_id: str, start: str, end: str) -> list[dict]:
        return self._rows(
            "SELECT time, type, height_ft FROM tide_predictions WHERE beach_id=? AND time BETWEEN ? AND ? ORDER BY time",
            (beach_id, start, end))

    def marine(self, beach_id: str, start: str, end: str) -> list[dict]:
        return self._rows(
            """SELECT time, wave_height_m, wave_direction_deg, wave_period_s FROM marine_hourly
               WHERE beach_id=? AND time BETWEEN ? AND ? ORDER BY time""",
            (beach_id, start, end))

    def weather(self, beach_id: str, start: str, end: str) -> list[dict]:
        return self._rows(
            """SELECT time, precip_probability_pct, wind_speed_mph, wind_direction_deg, wind_gusts_mph, weather_code
               FROM weather_hourly WHERE beach_id=? AND time BETWEEN ? AND ? ORDER BY time""",
            (beach_id, start, end))

    def sun(self, beach_id: str, start: str, end: str) -> list[dict]:
        return self._rows(
            "SELECT date, sunrise, sunset FROM daily_sun WHERE beach_id=? AND date BETWEEN ? AND ? ORDER BY date",
            (beach_id, start[:10], end[:10]))
