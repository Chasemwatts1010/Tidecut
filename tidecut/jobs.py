"""One refresh cycle: what the cron job runs (and the web service, when it schedules itself).

1. Keep NOAA's station list current (downloaded weekly).
2. Refresh the beaches worth keeping fresh (featured ones, ones opened recently, and saved
   beaches with storm alerts on), skipping any refreshed in the last half interval.
3. Send any storm alerts that are due, then any great-window alerts (storm alerts first, so
   a window a storm alert covered never gets a second notification).

Run once from the command line:  python -m tidecut.jobs
(exit status 1 only if every source failed for every beach refreshed).
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from .alerts import ExpoPush, StormAlerter
from .great_window import GreatWindowAlerter
from .insights import backfill_conditions
from .beaches import ForecastCache
from .config import Beach, Settings, beach_from_row, load_beaches
from .db import Database
from .refresh import refresh_all, setup_logging
from .scoring import load_scoring_config
from .stations import StationIndex
from .subscriptions import ProChecker

log = logging.getLogger("tidecut.jobs")


@dataclass
class CycleResult:
    refreshed: dict[str, dict[str, bool]] = field(default_factory=dict)
    alerts_sent: int = 0
    window_alerts_sent: int = 0
    stations_ok: bool = True

    @property
    def all_failed(self) -> bool:
        return bool(self.refreshed) and not any(ok for r in self.refreshed.values() for ok in r.values())


async def run_cycle(db: Database, settings: Settings, featured: list[Beach], stations: StationIndex,
                    cache: ForecastCache, alerter: StormAlerter | None,
                    window_alerter: GreatWindowAlerter | None = None) -> CycleResult:
    result = CycleResult()
    medians = {b.id: b.median_wave_ft for b in featured}
    try:
        await stations.ensure()
    except Exception as e:
        result.stations_ok = False
        log.warning("NOAA station list not updated: %s", e)

    since = (datetime.now(timezone.utc) - timedelta(days=settings.keep_warm_days)).strftime("%Y-%m-%dT%H:%M:%SZ")
    due = cache.due_for_scheduled_refresh(db.warm_beaches(since))
    if due:
        result.refreshed = await refresh_all(db, [beach_from_row(r, medians.get(r["id"])) for r in due], settings)
    else:
        log.info("every beach is already fresh")

    if alerter:  # the alerter carries the scoring config; finds from the last days get their conditions
        try:
            filled = await asyncio.to_thread(backfill_conditions, db, alerter.cfg, alerter.median_overrides)
            if filled:
                log.info("find conditions: %d filled in", filled)
        except Exception:
            log.exception("find conditions backfill failed")

    if alerter and settings.storm_alerts:
        try:
            result.alerts_sent = len(await asyncio.to_thread(alerter.run))
            if result.alerts_sent:
                log.info("storm alerts: %d sent", result.alerts_sent)
        except Exception:
            log.exception("storm alert check failed; will try again after the next refresh")
    if window_alerter and settings.great_window_alerts:
        try:
            result.window_alerts_sent = len(await asyncio.to_thread(window_alerter.run))
            if result.window_alerts_sent:
                log.info("great-window alerts: %d sent", result.window_alerts_sent)
        except Exception:
            log.exception("great-window alert check failed; will try again after the next refresh")
    return result


def main() -> None:
    settings = Settings()
    setup_logging(settings.log_level)
    featured = load_beaches(settings.beaches_file)
    db = Database(settings.database_location)
    db.sync_beaches(featured)
    medians = {b.id: b.median_wave_ft for b in featured}
    cache = ForecastCache(db, settings, median_for=medians.get)
    pro = ProChecker(settings.revenuecat_secret_key, settings.pro_entitlement)
    cfg, push = load_scoring_config(), ExpoPush(settings.expo_access_token)
    overrides = {k: v for k, v in medians.items() if v is not None}
    alerter = StormAlerter(db, cfg, pro, push, overrides)
    window_alerter = GreatWindowAlerter(db, cfg, pro, push, overrides)
    result = asyncio.run(run_cycle(db, settings, featured, StationIndex(db), cache, alerter, window_alerter))
    db.close()
    log.info("cycle done: %d beaches refreshed, %d storm alerts and %d great-window alerts sent",
             len(result.refreshed), result.alerts_sent, result.window_alerts_sent)
    if result.all_failed:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
