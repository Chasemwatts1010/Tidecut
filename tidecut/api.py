"""HTTP API. Start with:  uvicorn tidecut.api:create_app --factory"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse

from .accounts import Accounts, create_accounts_router
from .alerts import ExpoPush, StormAlerter
from .great_window import GreatWindowAlerter
from .apple_auth import AppleAuth
from .beaches import SOURCES, ForecastCache, beach_summary, create_beaches_router
from .coastline import CoastlineService
from .config import Settings, load_beaches
from .db import Database, utcnow
from .community import create_community_router
from .finds import create_finds_router
from .geocode import Geocoder
from .photos import PhotoStore, make_photo_store
from .jobs import run_cycle
from .legal import create_legal_router
from .stations import StationIndex
from .discover import BeachFinder
from .translate import Translator, create_i18n_router
from .subscriptions import ProChecker
from .scanner import create_scanner_router
from .rates import RateService, create_rates_router
from .refresh import setup_logging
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
               push: ExpoPush | None = None, photo_store: PhotoStore | None = None,
               rates: RateService | None = None, finder: BeachFinder | None = None) -> FastAPI:
    settings = settings or Settings()
    setup_logging(settings.log_level)
    beaches = load_beaches(settings.beaches_file)
    beaches_by_id = {b.id: b for b in beaches}
    scoring_cfg = scoring_config or load_scoring_config()
    db = Database(settings.database_location)
    db.sync_beaches(beaches)
    stations = StationIndex(db)
    cache = ForecastCache(db, settings, median_for=lambda i: getattr(beaches_by_id.get(i), "median_wave_ft", None))
    geocoder = geocoder or Geocoder(settings.geocoder_url, settings.user_agent, settings.osm_contact)
    coastline = coastline or CoastlineService(settings.overpass_url, settings.user_agent)
    finder = finder or BeachFinder(settings.overpass_url, settings.user_agent)

    lock = asyncio.Lock()

    async def locked_refresh():
        """One refresh cycle (see jobs.py), never two at once."""
        async with lock:
            await run_cycle(db, settings, beaches, stations, cache, app.state.alerter, app.state.window_alerter)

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
        task = None
        if settings.scheduler:
            log.info("loaded %d beaches; refreshing every %g h", len(beaches), settings.refresh_hours)
            task = asyncio.create_task(scheduler())
        else:
            log.info("loaded %d beaches; refreshes come from the cron job (TIDECUT_SCHEDULER=0)", len(beaches))
        try:
            yield
        finally:
            if task:
                task.cancel()
            db.close()

    app = FastAPI(title="Tidecut", version="0.1.0", lifespan=lifespan)
    app.state.db = db
    app.state.settings = settings
    pro = pro_checker or ProChecker(settings.revenuecat_secret_key, settings.pro_entitlement)
    photos = photo_store or make_photo_store(settings)
    accounts = Accounts(db, settings, apple_auth or _apple_auth(settings), pro, photos)
    app.state.accounts = accounts
    push = push or ExpoPush(settings.expo_access_token)
    overrides = {b.id: b.median_wave_ft for b in beaches if b.median_wave_ft is not None}
    app.state.alerter = StormAlerter(db, scoring_cfg, pro, push, overrides)
    app.state.window_alerter = GreatWindowAlerter(db, scoring_cfg, pro, push, overrides)
    app.include_router(create_accounts_router(accounts))
    app.include_router(create_legal_router(settings))
    app.include_router(create_rates_router(rates or RateService()))
    app.include_router(create_i18n_router(Translator(db, settings, scan_client_factory)))
    app.include_router(create_finds_router(db, settings, accounts.require_user, photos, scoring_cfg, overrides))
    app.include_router(create_community_router(db, accounts.require_user, pro, photos))
    app.include_router(create_scanner_router(db, settings, accounts.require_user, scan_client_factory, pro))
    # Before /beaches/{beach_id}, so /beaches/lookup isn't read as a beach id.
    app.include_router(create_beaches_router(db, settings, stations, cache, geocoder, coastline,
                                             accounts.require_user, pro, finder))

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
        """For uptime checks (Render's health check uses it).

        503 if the database can't be reached (the service is broken). Otherwise 200, with
        status 'ok' if every source has succeeded recently for every featured beach, or
        'degraded' (forecasts are stale or a source is failing, but the API works).
        """
        if not db.ping():
            return JSONResponse(status_code=503, content={"status": "down", "database": False, "problems": []})
        problems = []
        for b in db.list_beaches():
            for name, s in source_report(db, b["id"], settings).items():
                if s["stale"] or not s["ok"]:
                    problems.append({"beach": b["id"], "source": name,
                                     "stale": s["stale"], "last_error": s["last_error"]})
        return {"status": "degraded" if problems else "ok", "database": True, "problems": problems}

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
            "beach": {"id": b["id"], "name": b["name"], "facing_deg": facing, "timezone": b.get("timezone")},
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

