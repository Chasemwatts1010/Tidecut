"""Exchange rates, so find values can be shown in each phone's own currency.

- GET /rates   {"base": "USD", "rates": {"EUR": 0.92, ...}, "updated": ISO time, "attribution": ...}

Rates come from ExchangeRate-API's free open endpoint (updated once a day, no key needed, attribution
required). They're kept in memory for 12 hours. If the source is down, the last rates are served; with
none at all, the endpoint answers 503 and the app shows dollars.
"""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import datetime, timezone

import httpx
from fastapi import APIRouter, HTTPException

log = logging.getLogger("tidecut.rates")

RATES_URL = "https://open.er-api.com/v6/latest/USD"
ATTRIBUTION = "Rates by Exchange Rate API (exchangerate-api.com)"
CACHE_S = 12 * 3600
RETRY_S = 10 * 60  # after a failure, wait this long before asking the source again


class RatesUnavailable(Exception):
    pass


class RateService:
    def __init__(self, url: str = RATES_URL, timeout: float = 15.0):
        self.url, self.timeout = url, timeout
        self._rates: dict[str, float] | None = None
        self._updated: str | None = None
        self._next_fetch = 0.0
        self._lock = asyncio.Lock()

    async def get(self) -> tuple[dict[str, float], str]:
        if self._rates is not None and time.monotonic() < self._next_fetch:
            return self._rates, self._updated or ""
        async with self._lock:
            if self._rates is None or time.monotonic() >= self._next_fetch:
                await self._fetch()
        if self._rates is None:
            raise RatesUnavailable("no exchange rates yet")
        return self._rates, self._updated or ""

    async def _fetch(self) -> None:
        try:
            async with httpx.AsyncClient(timeout=self.timeout) as c:
                res = await c.get(self.url)
            res.raise_for_status()
            data = res.json()
            if data.get("result") != "success" or not isinstance(data.get("rates"), dict):
                raise ValueError(f"unexpected answer: {data.get('result')!r}")
            rates = {str(k).upper(): float(v) for k, v in data["rates"].items()
                     if isinstance(v, (int, float)) and v > 0 and len(str(k)) == 3}
            rates["USD"] = 1.0
            ts = data.get("time_last_update_unix")
            self._rates = rates
            self._updated = (datetime.fromtimestamp(ts, timezone.utc) if isinstance(ts, (int, float))
                             else datetime.now(timezone.utc)).strftime("%Y-%m-%dT%H:%M:%SZ")
            self._next_fetch = time.monotonic() + CACHE_S
            log.info("exchange rates updated (%d currencies)", len(rates))
        except (httpx.HTTPError, ValueError, TypeError) as e:
            log.error("exchange rates unavailable: %s", e)
            self._next_fetch = time.monotonic() + RETRY_S  # keep any old rates meanwhile


def create_rates_router(service: RateService) -> APIRouter:
    router = APIRouter(tags=["rates"])

    @router.get("/rates")
    async def rates():
        try:
            values, updated = await service.get()
        except RatesUnavailable:
            raise HTTPException(503, "Exchange rates aren't available right now.") from None
        return {"base": "USD", "rates": values, "updated": updated, "attribution": ATTRIBUTION}

    return router
