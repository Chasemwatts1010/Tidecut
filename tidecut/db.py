"""Storage: Postgres in production (DATABASE_URL), SQLite for local development and tests.

All SQL in the app is written to work on both: `?` placeholders (and `:name` ones),
INSERT ... ON CONFLICT for upserts, no SQLite-only functions. On Postgres, statements
are translated to psycopg's placeholder style. Rows can be read by column name or by
position. All timestamps are stored as UTC ISO-8601 strings ending in 'Z'.

Schema changes are numbered migrations (MIGRATIONS below), recorded in the
schema_migrations table and applied on startup, under a lock so the web service and
the cron job never apply them at the same time.
"""

from __future__ import annotations

import logging
import os
import re
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from .config import Beach

log = logging.getLogger("tidecut.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS beaches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    noaa_station TEXT NOT NULL,
    facing_deg DOUBLE PRECISION NOT NULL
    -- more columns are added by Database._migrate (BEACH_COLUMNS)
);

-- NOAA tide prediction stations (see stations.py).
CREATE TABLE IF NOT EXISTS noaa_stations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    state TEXT NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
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
    height_ft DOUBLE PRECISION NOT NULL,           -- relative to MLLW
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (beach_id, time)
);

CREATE TABLE IF NOT EXISTS marine_hourly (
    beach_id TEXT NOT NULL,
    time TEXT NOT NULL,
    wave_height_m DOUBLE PRECISION,
    wave_direction_deg DOUBLE PRECISION,
    wave_period_s DOUBLE PRECISION,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (beach_id, time)
);

CREATE TABLE IF NOT EXISTS weather_hourly (
    beach_id TEXT NOT NULL,
    time TEXT NOT NULL,
    precip_probability_pct DOUBLE PRECISION,
    wind_speed_mph DOUBLE PRECISION,
    wind_direction_deg DOUBLE PRECISION,
    wind_gusts_mph DOUBLE PRECISION,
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
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    accuracy_m DOUBLE PRECISION,
    beach_id TEXT,
    depth_in DOUBLE PRECISION,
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
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    facing_deg DOUBLE PRECISION,                   -- the user's own direction, if they changed it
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


def _pg_row_factory(cursor):
    names = [c.name for c in cursor.description] if cursor.description else []
    return lambda values: Row(zip(names, values))


# Columns added to `beaches` after the first release (part of migration 1).
BEACH_COLUMNS = {
    "kind": "TEXT NOT NULL DEFAULT 'featured'",   # 'featured' (beaches.json) | 'user' (added in the app)
    "facing_source": "TEXT NOT NULL DEFAULT 'config'",  # 'config' | 'coastline' | 'user'
    "station_name": "TEXT",
    "station_distance_mi": "DOUBLE PRECISION",
    "created_by": "TEXT",                         # device ID that added it (user beaches)
    "created_at": "TEXT",
    "last_requested_at": "TEXT",                  # last time any phone opened it
}


def utcnow() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def upsert(table: str, cols: list[str], key: list[str]) -> str:
    """INSERT ... ON CONFLICT (key) DO UPDATE: insert a row or replace it (SQLite and Postgres)."""
    rest = [c for c in cols if c not in key]
    action = "DO UPDATE SET " + ", ".join(f"{c}=excluded.{c}" for c in rest) if rest else "DO NOTHING"
    return (f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)}) "
            f"ON CONFLICT ({', '.join(key)}) {action}")


def _statements(script: str) -> list[str]:
    """Split a schema script into statements (drops -- comments; no ';' inside strings)."""
    lines = [ln.split("--", 1)[0] for ln in script.splitlines()]
    return [st.strip() for st in "\n".join(lines).split(";") if st.strip()]


# Numbered schema migrations. Never edit one that has shipped; add a new one instead.
# Each is a list of statements that work on both SQLite and Postgres.
MIGRATIONS: list[tuple[int, str, list[str]]] = [
    (1, "initial schema", _statements(SCHEMA)
        + [f"ALTER TABLE beaches ADD COLUMN {col} {ddl}" for col, ddl in BEACH_COLUMNS.items()]
        + ["CREATE INDEX IF NOT EXISTS beaches_lat ON beaches (latitude)"]),
    # The beach's IANA time zone (e.g. America/New_York), from Open-Meteo, so phones and alerts
    # can show the beach's own clock. NULL until the first weather download.
    (2, "beach time zone", ["ALTER TABLE beaches ADD COLUMN timezone TEXT"]),
    # Great-window alerts (great_window.py): each account's settings, and what was sent.
    (3, "great-window alerts", [
        """CREATE TABLE IF NOT EXISTS alert_prefs (
            user_id TEXT PRIMARY KEY,
            great_windows INTEGER NOT NULL DEFAULT 1,  -- send great-window alerts (Pro)
            min_score INTEGER NOT NULL DEFAULT 8,      -- only for lows scoring at least this
            quiet_start INTEGER,                       -- quiet hours on the account's clock (0-23), or NULL
            quiet_end INTEGER,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS window_alerts (
            user_id TEXT NOT NULL,
            beach_id TEXT NOT NULL,
            day TEXT NOT NULL,                         -- the low's day on the beach's clock
            low_time TEXT NOT NULL,
            sent_at TEXT NOT NULL,
            PRIMARY KEY (user_id, beach_id, day)
        )""",
    ]),
    # Conditions when each find was made (insights.py), as JSON; NULL until worked out.
    (4, "find conditions", ["ALTER TABLE finds ADD COLUMN conditions TEXT"]),
    # Community finds (community.py): finds the owner chose to share, what they were, and
    # reports, blocks and display names.
    (5, "community finds", [
        "ALTER TABLE finds ADD COLUMN shared INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE finds ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",  # hidden after reports
        "ALTER TABLE finds ADD COLUMN category TEXT",  # coin | jewelry | relic | other
        "ALTER TABLE finds ADD COLUMN title TEXT",  # e.g. "1964 silver dime"
        "CREATE INDEX IF NOT EXISTS finds_shared ON finds (shared, latitude)",
        """CREATE TABLE IF NOT EXISTS community_profiles (
            user_id TEXT PRIMARY KEY,
            display_name TEXT,
            updated_at TEXT NOT NULL
        )""",
        """CREATE TABLE IF NOT EXISTS community_reports (
            reporter_id TEXT NOT NULL,
            user_id TEXT NOT NULL,                     -- the find's owner
            find_id TEXT NOT NULL,
            reason TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (reporter_id, user_id, find_id)
        )""",
        """CREATE TABLE IF NOT EXISTS community_blocks (
            user_id TEXT NOT NULL,
            blocked_key TEXT NOT NULL,                 -- community.author_key() of the blocked finder
            created_at TEXT NOT NULL,
            PRIMARY KEY (user_id, blocked_key)
        )""",
    ]),
    # App text translated by Claude (translate.py), one row per language and i18next key.
    (6, "translations", [
        """CREATE TABLE IF NOT EXISTS translations (
            lang TEXT NOT NULL,
            key TEXT NOT NULL,
            text TEXT NOT NULL,
            created_at TEXT NOT NULL,
            PRIMARY KEY (lang, key)
        )""",
    ]),
    # Each phone's language and units, so its push alerts are written for it (alert_text.py).
    (7, "push token language", [
        "ALTER TABLE push_tokens ADD COLUMN language TEXT",
        "ALTER TABLE push_tokens ADD COLUMN units TEXT",
    ]),
]


class Row(dict):
    """A result row: read a column by name (row["id"]) or by position (row[0])."""

    def __getitem__(self, key):
        if isinstance(key, int):
            return list(self.values())[key]
        return super().__getitem__(key)


def _sqlite_row(cursor: sqlite3.Cursor, values: tuple) -> Row:
    return Row(zip((d[0] for d in cursor.description), values))


_PLACEHOLDER = re.compile(r"""'[^']*'|"[^"]*"|(\?)|(?<![:\w]):([A-Za-z_]\w*)|(%)""")


def to_pyformat(sql: str) -> str:
    """SQLite-style placeholders to psycopg's: ? -> %s, :name -> %(name)s, % -> %%."""
    def sub(m: re.Match) -> str:
        if m.group(1):
            return "%s"
        if m.group(2):
            return f"%({m.group(2)})s"
        if m.group(3):
            return "%%"
        return m.group(0).replace("%", "%%")  # quoted: placeholders stay literal; psycopg still needs %%
    return _PLACEHOLDER.sub(sub, sql)


class _PgConnection:
    """Wraps a psycopg connection so code written for sqlite3 runs unchanged."""

    def __init__(self, conn):
        self._conn = conn

    def execute(self, sql: str, params: Any = ()):
        cur = self._conn.cursor()
        cur.execute(to_pyformat(sql), params if params else None)
        return cur

    def executemany(self, sql: str, seq):
        seq = list(seq)
        cur = self._conn.cursor()
        if seq:
            cur.executemany(to_pyformat(sql), seq)
        return cur


def is_postgres_url(location: str) -> bool:
    return location.startswith(("postgres://", "postgresql://"))


class Database:
    """`location`: a Postgres URL (postgresql://...) or a SQLite file path."""

    def __init__(self, location: str):
        self.location = location
        self.postgres = is_postgres_url(location)
        self.path = None if self.postgres else location
        self._pool = None
        if self.postgres:
            from psycopg_pool import ConnectionPool

            def configure(conn):
                conn.row_factory = _pg_row_factory
            self._pool = ConnectionPool(
                location.replace("postgres://", "postgresql://", 1),
                min_size=0, max_size=int(os.environ.get("TIDECUT_DB_POOL_SIZE", "10")),
                configure=configure, open=True, timeout=30)
        self.migrate()

    def close(self) -> None:
        if self._pool:
            self._pool.close()

    @contextmanager
    def connect(self) -> Iterator[Any]:
        if self.postgres:
            with self._pool.connection() as conn:  # commits on success, rolls back on error
                yield _PgConnection(conn)
            return
        conn = sqlite3.connect(self.path, timeout=30)
        conn.row_factory = _sqlite_row
        conn.execute("PRAGMA journal_mode=WAL")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    # ---- migrations -------------------------------------------------------------

    def applied_migrations(self) -> list[int]:
        with self.connect() as conn:
            return [r["version"] for r in conn.execute("SELECT version FROM schema_migrations ORDER BY version")]

    def migrate(self) -> list[int]:
        """Apply any migrations not applied yet. Returns the versions applied now."""
        applied_now = []
        with self.connect() as conn:
            if self.postgres:
                conn.execute("SELECT pg_advisory_xact_lock(727172)")  # one migrator at a time
            conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations "
                         "(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)")
            done = {r["version"] for r in conn.execute("SELECT version FROM schema_migrations")}
            if not done and not self.postgres and self._sqlite_has_tables(conn):
                # A SQLite file from before numbered migrations: bring it up to version 1.
                self._upgrade_unversioned_sqlite(conn)
                conn.execute("INSERT INTO schema_migrations VALUES (1, 'initial schema', ?)", (utcnow(),))
                done.add(1)
                applied_now.append(1)
            for version, name, statements in MIGRATIONS:
                if version in done:
                    continue
                for st in statements:
                    conn.execute(st)
                conn.execute("INSERT INTO schema_migrations VALUES (?, ?, ?)", (version, name, utcnow()))
                applied_now.append(version)
                log.info("database migration %d applied: %s", version, name)
        return applied_now

    @staticmethod
    def _sqlite_has_tables(conn) -> bool:
        return conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' "
                            "AND name IN ('beaches', 'finds', 'scan_usage')").fetchone()[0] > 0

    @staticmethod
    def _upgrade_unversioned_sqlite(conn) -> None:
        for st in _statements(SCHEMA):  # new tables (CREATE ... IF NOT EXISTS)
            conn.execute(st)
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

    def ping(self) -> bool:
        try:
            with self.connect() as conn:
                return conn.execute("SELECT 1").fetchone()[0] == 1
        except Exception as e:
            log.error("database check failed: %s", e)
            return False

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
            conn.executemany(upsert("noaa_stations", ["id", "name", "state", "latitude", "longitude", "reference"], ["id"]),
                             [(s.id, s.name, s.state, s.latitude, s.longitude, int(s.reference)) for s in stations])
            conn.execute(upsert("meta", ["key", "value"], ["key"]), ("stations_fetched_at", fetched_at))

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
                upsert("tide_predictions", ["beach_id", "time", "type", "height_ft", "fetched_at"], ["beach_id", "time"]),
                [(beach_id, r["time"], r["type"], r["height_ft"], fetched_at) for r in rows],
            )

    def save_marine(self, beach_id: str, rows: list[dict], fetched_at: str) -> None:
        with self.connect() as conn:
            conn.executemany(
                upsert("marine_hourly", ["beach_id", "time", "wave_height_m", "wave_direction_deg", "wave_period_s",
                                         "fetched_at"], ["beach_id", "time"]),
                [(beach_id, r["time"], r["wave_height_m"], r["wave_direction_deg"],
                  r["wave_period_s"], fetched_at) for r in rows],
            )

    def save_weather(self, beach_id: str, hourly: list[dict], daily: list[dict], fetched_at: str) -> None:
        with self.connect() as conn:
            conn.executemany(
                upsert("weather_hourly", ["beach_id", "time", "precip_probability_pct", "wind_speed_mph",
                                          "wind_direction_deg", "wind_gusts_mph", "weather_code", "fetched_at"],
                       ["beach_id", "time"]),
                [(beach_id, r["time"], r["precip_probability_pct"], r["wind_speed_mph"],
                  r["wind_direction_deg"], r["wind_gusts_mph"], r["weather_code"], fetched_at)
                 for r in hourly],
            )
            conn.executemany(
                upsert("daily_sun", ["beach_id", "date", "sunrise", "sunset", "fetched_at"], ["beach_id", "date"]),
                [(beach_id, d["date"], d["sunrise"], d["sunset"], fetched_at) for d in daily],
            )

    def set_beach_timezone(self, beach_id: str, tz: str) -> None:
        with self.connect() as conn:
            conn.execute("UPDATE beaches SET timezone=? WHERE id=? AND (timezone IS NULL OR timezone<>?)",
                         (tz, beach_id, tz))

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
