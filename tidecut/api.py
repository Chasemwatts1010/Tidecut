"""HTTP API. Start with:  uvicorn tidecut.api:create_app --factory"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException, Query

from .config import Settings, load_beaches
from .db import Database
from .finds import create_finds_router
from .scanner import create_scanner_router
from .refresh import refresh_all, setup_logging
from .scoring import load_scoring_config, score_low_tides

log = logging.getLogger(__name__)
SOURCES = ("tides", "marine", "weather")


def relation_to_beach(from_deg: float | None, facing_deg: float) -> str | None:
    """Classify wind or swell by the direction it comes FROM, relative to the beach.

    'onshore' blows/arrives from the sea straight at the beach, 'offshore' from
    land out to sea, 'cross-shore' roughly along it.
    """
    if from_deg is None:
        return None
    diff = abs((from_deg - facing_deg + 180) % 360 - 180)  # 0..180
    if diff <= 45:
        return "onshore"
    if diff >= 135:
        return "offshore"
    return "cross-shore"


def _fmt(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse(ts: str | None) -> datetime | None:
    return datetime.fromisoformat(ts.replace("Z", "+00:00")) if ts else None


def source_report(db: Database, beach_id: str, settings: Settings) -> dict:
    now = datetime.now(timezone.utc)
    stale_after = timedelta(hours=settings.refresh_hours * 2 + 1)
    report = {}
    statuses = db.statuses(beach_id)
    for name in SOURCES:
        s = statuses.get(name)
        last_success = _parse(s["last_success"]) if s else None
        report[name] = {
            "ok": bool(s) and s["last_error"] is None,
            "last_attempt": s["last_attempt"] if s else None,
            "last_success": s["last_success"] if s else None,
            "last_error": s["last_error"] if s else None,
            "consecutive_failures": s["consecutive_failures"] if s else 0,
            "stale": last_success is None or now - last_success > stale_after,
        }
    return report


def create_app(settings: Settings | None = None, scoring_config: dict | None = None,
               scan_client_factory=None, pro_checker=None) -> FastAPI:
    settings = settings or Settings()
    setup_logging(settings.log_level)
    beaches = load_beaches(settings.beaches_file)
    beaches_by_id = {b.id: b for b in beaches}
    scoring_cfg = scoring_config or load_scoring_config()
    db = Database(settings.db_path)
    db.sync_beaches(beaches)

    lock = asyncio.Lock()

    async def locked_refresh():
        async with lock:
            await refresh_all(db, beaches, settings)

    async def scheduler():
        interval = settings.refresh_hours * 3600
        first = True
        while True:
            if not first or settings.refresh_on_start:
                try:
                    await locked_refresh()
                except Exception:
                    log.exception("refresh cycle crashed; will try again next cycle")
            first = False
            await asyncio.sleep(interval)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        log.info("loaded %d beaches; refreshing every %g h", len(beaches), settings.refresh_hours)
        task = asyncio.create_task(scheduler())
        try:
            yield
        finally:
            task.cancel()

    app = FastAPI(title="Tidecut", version="0.1.0", lifespan=lifespan)
    app.state.db = db
    app.state.settings = settings
    app.include_router(create_finds_router(db, settings))
    app.include_router(create_scanner_router(db, settings, scan_client_factory, pro_checker))

    @app.get("/health")
    def health():
        """'ok' if every source has succeeded recently for every beach, else 'degraded'."""
        problems = []
        for b in db.list_beaches():
            for name, s in source_report(db, b["id"], settings).items():
                if s["stale"] or not s["ok"]:
                    problems.append({"beach": b["id"], "source": name,
                                     "stale": s["stale"], "last_error": s["last_error"]})
        return {"status": "degraded" if problems else "ok", "problems": problems}

    @app.get("/beaches")
    def list_beaches():
        return [{
            "id": b["id"],
            "name": b["name"],
            "latitude": b["latitude"],
            "longitude": b["longitude"],
            "noaa_station": b["noaa_station"],
            "facing_deg": b["facing_deg"],
            "sources": source_report(db, b["id"], settings),
        } for b in db.list_beaches()]

    @app.get("/beaches/{beach_id}")
    def beach_detail(
        beach_id: str,
        hours_back: int = Query(72, ge=0, le=24 * 14, description="History to include (marine data goes back 3 days)"),
        hours_ahead: int = Query(168, ge=1, le=24 * 16, description="Forecast to include"),
    ):
        b = db.get_beach(beach_id)
        if not b:
            raise HTTPException(404, f"unknown beach {beach_id!r}")
        now = datetime.now(timezone.utc)
        start, end = _fmt(now - timedelta(hours=hours_back)), _fmt(now + timedelta(hours=hours_ahead))
        facing = b["facing_deg"]

        marine = db.marine(beach_id, start, end)
        for m in marine:
            m["swell_relation"] = relation_to_beach(m["wave_direction_deg"], facing)
        weather = db.weather(beach_id, start, end)
        for w in weather:
            w["wind_relation"] = relation_to_beach(w["wind_direction_deg"], facing)

        return {
            "beach": b,
            "generated_at": _fmt(now),
            "window": {"start": start, "end": end},
            "units": {"tide_height": "ft above MLLW", "wave_height": "m", "wave_period": "s",
                      "wind_speed": "mph", "times": "UTC"},
            "sources": source_report(db, beach_id, settings),
            "tides": db.tides(beach_id, start, end),
            "sun": db.sun(beach_id, start, end),
            "marine_hourly": marine,
            "weather_hourly": weather,
        }

    @app.get("/beaches/{beach_id}/scores")
    def beach_scores(beach_id: str):
        """A 1-10 metal detecting score, with reasons, for every upcoming low tide."""
        b = db.get_beach(beach_id)
        if not b:
            raise HTTPException(404, f"unknown beach {beach_id!r}")
        now = datetime.now(timezone.utc)
        days = scoring_cfg["tide_rank"]["window_days"]
        lookback = scoring_cfg["storm_surf"]["lookback_hours"]
        pad = timedelta(hours=scoring_cfg["weather"]["window_hours"] + 1)
        far = _fmt(now + timedelta(days=days) + pad)
        override = beaches_by_id.get(beach_id)
        scores = score_low_tides(
            tides=db.tides(beach_id, _fmt(now), far),
            # all stored waves: the lookback needs the past, the median uses everything
            marine=db.marine(beach_id, "0000", "9999"),
            weather=db.weather(beach_id, _fmt(now - pad), far),
            sun=db.sun(beach_id, _fmt(now - timedelta(days=1)), far),
            facing_deg=b["facing_deg"],
            now=now,
            cfg=scoring_cfg,
            median_wave_ft=override.median_wave_ft if override else None,
        )
        return {
            "beach": {"id": b["id"], "name": b["name"]},
            "generated_at": _fmt(now),
            "surf_lookback_hours": lookback,
            "sources": source_report(db, beach_id, settings),
            "low_tides": [s.as_dict() for s in scores],
        }

    @app.post("/refresh", status_code=202)
    async def trigger_refresh():
        """Start an immediate refresh in the background (one at a time)."""
        if lock.locked():
            raise HTTPException(409, "a refresh is already running")
        app.state.manual_refresh = asyncio.create_task(locked_refresh())
        return {"status": "started"}

    return app

