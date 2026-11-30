"""Fetch all sources for all beaches and store them.

Each (beach, source) pair succeeds or fails on its own: if NOAA is down, the
wave and weather data still update, and the old tide data stays in place.

Run once from the command line (e.g. from cron):  python -m tidecut.refresh
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

import httpx

from . import sources
from .config import Beach, Settings, load_beaches
from .db import Database, utcnow

log = logging.getLogger("tidecut.refresh")

# Keep at most this many beaches in flight at once, to be polite to the free APIs.
CONCURRENCY = 4
KEEP_DAYS = 14


async def _run_source(db: Database, beach: Beach, name: str, coro) -> bool:
    try:
        result = await coro
    except sources.SourceError as exc:
        log.error("[%s] %s failed: %s", beach.id, name, exc)
        db.record_failure(beach.id, name, utcnow(), str(exc))
        return False
    except Exception as exc:  # a bug in parsing shouldn't take down the other sources
        log.exception("[%s] %s failed unexpectedly", beach.id, name)
        db.record_failure(beach.id, name, utcnow(), f"internal error: {type(exc).__name__}: {exc}")
        return False

    now = utcnow()
    if name == "tides":
        rows, window = result
        db.save_tides(beach.id, rows, now, window)
        count = len(rows)
    elif name == "marine":
        db.save_marine(beach.id, result, now)
        count = len(result)
    else:
        hourly, daily = result
        db.save_weather(beach.id, hourly, daily, now)
        count = len(hourly)
    db.record_success(beach.id, name, now)
    log.info("[%s] %s ok (%d rows)", beach.id, name, count)
    return True


async def refresh_beach(client: httpx.AsyncClient, db: Database, beach: Beach,
                        settings: Settings) -> dict[str, bool]:
    jobs = {
        "tides": sources.fetch_tides(client, beach, settings),
        "marine": sources.fetch_marine(client, beach, settings),
        "weather": sources.fetch_weather(client, beach, settings),
    }
    results = await asyncio.gather(*(_run_source(db, beach, n, c) for n, c in jobs.items()))
    return dict(zip(jobs, results))


async def refresh_all(db: Database, beaches: list[Beach], settings: Settings,
                      client: httpx.AsyncClient | None = None) -> dict[str, dict[str, bool]]:
    log.info("refresh started for %d beaches", len(beaches))
    sem = asyncio.Semaphore(CONCURRENCY)
    own_client = client is None
    client = client or httpx.AsyncClient(headers={"User-Agent": "tidecut/0.1"})
    try:
        async def one(beach: Beach):
            async with sem:
                return beach.id, await refresh_beach(client, db, beach, settings)
        results = dict(await asyncio.gather(*(one(b) for b in beaches)))
    finally:
        if own_client:
            await client.aclose()

    cutoff = (datetime.now(timezone.utc) - timedelta(days=KEEP_DAYS)).strftime("%Y-%m-%dT%H:%M:%SZ")
    db.prune(cutoff)

    failed = [f"{b}/{s}" for b, r in results.items() for s, ok in r.items() if not ok]
    if failed:
        log.warning("refresh finished with %d failure(s): %s", len(failed), ", ".join(failed))
    else:
        log.info("refresh finished, all sources ok")
    return results


def setup_logging(level: str) -> None:
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)


def main() -> None:
    settings = Settings()
    setup_logging(settings.log_level)
    beaches = load_beaches(settings.beaches_file)
    db = Database(settings.db_path)
    db.sync_beaches(beaches)
    results = asyncio.run(refresh_all(db, beaches, settings))
    if not any(ok for r in results.values() for ok in r.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
