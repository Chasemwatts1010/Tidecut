"""HTTP API. Start with:  uvicorn tidecut.api:create_app --factory"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException, Query

from .accounts import Accounts, create_accounts_router
from .alerts import ExpoPush, StormAlerter
from .apple_auth import AppleAuth
from .beaches import SOURCES, ForecastCache, beach_summary, create_beaches_router
from .coastline import CoastlineService
from .config import Settings, beach_from_row, load_beaches
from .db import Database, utcnow
from .finds import create_finds_router
from .geocode import Geocoder
from .stations import StationIndex
from .subscriptions import ProChecker
from .scanner import create_scanner_router
from .refresh import refresh_all, setup_logging
from .scoring import load_scoring_config, score_beach

log = logging.getLogger(__name__)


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


def _apple_auth(settings: Settings) -> AppleAuth:
    key = None
    if settings.apple_private_key_file:
        try:
            key = open(settings.apple_private_key_file).read()
        except OSError as e:
            log.error("can't read TIDECUT_APPLE_PRIVATE_KEY_FILE: %s", e)
    return AppleAuth(settings.apple_bundle_id, settings.apple_team_id, settings.apple_key_id, key)


def create_app(settings: Settings | None = None, scoring_config: dict | None = None,
               scan_client_factory=None, pro_checker=None, geocoder: Geocoder | None = None,
               coastline: CoastlineService | None = None, apple_auth: AppleAuth | None = None,
               push: ExpoPush | None = None) -> FastAPI:
    settings = settings or Settings()
    setup_logging(settings.log_level)
    beaches = load_beaches(settings.beaches_file)
    beaches_by_id = {b.id: b for b in beaches}
    scoring_cfg = scoring_config or load_scoring_config()
    db = Database(settings.db_path)
    db.sync_beaches(beaches)
    stations = StationIndex(db)
    cache = ForecastCache(db, settings, median_for=lambda i: getattr(beaches_by_id.get(i), "median_wave_ft", None))
    geocoder = geocoder or Geocoder(settings.geocoder_url, settings.user_agent, settings.osm_contact)
    coastline = coastline or CoastlineService(settings.overpass_url, settings.user_agent)

    lock = asyncio.Lock()

    async def locked_refresh():
        """Featured beaches, plus user beaches opened in the last week, unless already fresh."""
        async with lock:
            since = (datetime.now(timezone.utc) - timedelta(days=settings.keep_warm_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
            due = cache.due_for_scheduled_refresh(db.warm_beaches(since))
            await refresh_all(db, [beach_from_row(r, getattr(beaches_by_id.get(r["id"]), "median_wave_ft", None))
                                   for r in due], settings)
        if settings.storm_alerts:
            try:
                sent = await asyncio.to_thread(app.state.alerter.run)
                if sent:
                    log.info("storm alerts: %d sent", len(sent))
            except Exception:
                log.exception("storm alert check failed; will try again after the next refresh")

    async def scheduler():
        interval = settings.refresh_hours * 3600
        first = True
        while True:
            if not first or settings.refresh_on_start:
                try:
                    await stations.ensure()
                except Exception as e:
                    log.warning("NOAA station list not loaded: %s", e)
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
    pro = pro_checker or ProChecker(settings.revenuecat_secret_key, settings.pro_entitlement)
    accounts = Accounts(db, settings, apple_auth or _apple_auth(settings), pro)
    app.state.accounts = accounts
    app.state.alerter = StormAlerter(
        db, scoring_cfg, pro, push or ExpoPush(settings.expo_access_token),
        {b.id: b.median_wave_ft for b in beaches if b.median_wave_ft is not None})
    app.include_router(create_accounts_router(accounts))
    app.include_router(create_finds_router(db, settings, accounts.require_user))
    app.include_router(create_scanner_router(db, settings, accounts.require_user, scan_client_factory, pro))
    # Before /beaches/{beach_id}, so /beaches/lookup isn't read as a beach id.
    app.include_router(create_beaches_router(db, settings, stations, cache, geocoder, coastline,
                                             accounts.require_user))

    async def open_beach(beach_id: str) -> dict:
        """Look up a beach for a phone, and make sure its forecasts are fresh enough."""
        b = db.get_beach(beach_id)
        if not b:
            raise HTTPException(404, f"unknown beach {beach_id!r}")
        db.touch_beach(beach_id, utcnow())
        if settings.fetch_on_demand:
            if not cache.has_data(beach_id):
                await cache.ensure(b)           # first time: wait, so there's something to show
            else:
                cache.ensure_in_background(b)   # stale: serve what we have, update for next time
        return b

    def beach_json(b: dict, facing: float) -> dict:
        out = {**beach_summary(b, stations, settings), "facing_deg": facing, "facing_default_deg": b["facing_deg"]}
        return out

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
        """The featured beaches (from beaches.json). Beaches added in the app are opened by id."""
        return [{**beach_summary(b, stations, settings), "sources": source_report(db, b["id"], settings)}
                for b in db.list_beaches()]

    @app.get("/beaches/{beach_id}")
    async def beach_detail(
        beach_id: str,
        hours_back: int = Query(72, ge=0, le=24 * 14, description="History to include (marine data goes back 3 days)"),
        hours_ahead: int = Query(168, ge=1, le=24 * 16, description="Forecast to include"),
        facing: float | None = Query(None, ge=0, lt=360, description="The user's own facing direction"),
    ):
        b = await open_beach(beach_id)
        now = datetime.now(timezone.utc)
        start, end = _fmt(now - timedelta(hours=hours_back)), _fmt(now + timedelta(hours=hours_ahead))
        facing = b["facing_deg"] if facing is None else facing

        marine = db.marine(beach_id, start, end)
        for m in marine:
            m["swell_relation"] = relation_to_beach(m["wave_direction_deg"], facing)
        weather = db.weather(beach_id, start, end)
        for w in weather:
            w["wind_relation"] = relation_to_beach(w["wind_direction_deg"], facing)

        return {
            "beach": beach_json(b, facing),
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
    async def beach_scores(
        beach_id: str,
        facing: float | None = Query(None, ge=0, lt=360, description="The user's own facing direction"),
    ):
        """A 1-10 metal detecting score, with reasons, for every upcoming low tide."""
        b = await open_beach(beach_id)
        facing = b["facing_deg"] if facing is None else facing
        now = datetime.now(timezone.utc)
        lookback = scoring_cfg["storm_surf"]["lookback_hours"]
        override = beaches_by_id.get(beach_id)
        scores, _ = score_beach(db, beach_id, facing, now, scoring_cfg,
                                override.median_wave_ft if override else None)
        return {
            "beach": {"id": b["id"], "name": b["name"], "facing_deg": facing},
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

