"""Tidecut Pro: checks with RevenueCat whether a phone has an active subscription.

The app sets RevenueCat's app user ID to the phone's device ID (the same X-Device-Id
the rest of the API uses), so the server can look the device up with RevenueCat's
REST API and its secret key. The app's own "Pro" flag is never trusted for anything
that costs money (find scans).
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timezone
from urllib.parse import quote

import httpx

log = logging.getLogger("tidecut.subscriptions")

API_BASE = "https://api.revenuecat.com/v1"
# Keep a confirmed "Pro" answer this long before asking RevenueCat again.
# A "not Pro" answer is never cached, so a new purchase counts right away.
POSITIVE_TTL_S = 10 * 60


def _parse_time(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def entitlement_active(subscriber: dict, entitlement: str, now: datetime | None = None) -> datetime | None | bool:
    """Whether `entitlement` is active in a RevenueCat v1 subscriber object.

    Returns False if it isn't active. If it is, returns when it ends (None for no end date).
    A billing grace period counts as active.
    """
    now = now or datetime.now(timezone.utc)
    ent = (subscriber.get("entitlements") or {}).get(entitlement)
    if not ent:
        return False
    if ent.get("expires_date") is None:
        return None  # no end date (e.g. a lifetime grant)
    ends = [t for t in (_parse_time(ent["expires_date"]), _parse_time(ent.get("grace_period_expires_date"))) if t]
    latest = max(ends)
    return latest if latest > now else False


class ProChecker:
    """Answers "does this device have Tidecut Pro?" using RevenueCat's REST API."""

    def __init__(self, secret_key: str | None, entitlement: str = "pro",
                 client: httpx.Client | None = None, timeout: float = 8.0):
        self.secret_key = (secret_key or "").strip() or None
        self.entitlement = entitlement
        self._client = client or httpx.Client(timeout=timeout)
        # device -> (time.monotonic() deadline for the cache, entitlement end or None)
        self._cache: dict[str, tuple[float, datetime | None]] = {}
        self._lock = threading.Lock()
        if not self.secret_key:
            log.warning("TIDECUT_REVENUECAT_SECRET_KEY is not set: every device gets the free scan limit")

    @property
    def enabled(self) -> bool:
        return self.secret_key is not None

    def is_pro(self, device_id: str) -> bool:
        if not self.secret_key:
            return False
        now_wall = datetime.now(timezone.utc)
        with self._lock:
            cached = self._cache.get(device_id)
        if cached and cached[0] > time.monotonic() and (cached[1] is None or cached[1] > now_wall):
            return True

        try:
            res = self._client.get(
                f"{API_BASE}/subscribers/{quote(device_id, safe='')}",
                headers={"Authorization": f"Bearer {self.secret_key}", "Accept": "application/json"},
            )
            res.raise_for_status()
            active = entitlement_active(res.json().get("subscriber") or {}, self.entitlement, now_wall)
        except (httpx.HTTPError, ValueError) as e:
            # RevenueCat is down or answered oddly. Honor a Pro answer we already had if its
            # subscription period hasn't ended; otherwise fall back to the free limit.
            log.error("RevenueCat check failed for %s…: %s", device_id[:8], e)
            return bool(cached) and (cached[1] is None or cached[1] > now_wall)

        with self._lock:
            if active is False:
                self._cache.pop(device_id, None)
            else:
                self._cache[device_id] = (time.monotonic() + POSITIVE_TTL_S, active)
        return active is not False

    def delete_customer(self, app_user_id: str) -> bool | None:
        """Delete this customer's data at RevenueCat (account deletion). None if not configured.

        This removes RevenueCat's record only. An App Store subscription keeps renewing
        until the user cancels it in their Apple ID settings.
        """
        if not self.secret_key:
            return None
        try:
            res = self._client.delete(
                f"{API_BASE}/subscribers/{quote(app_user_id, safe='')}",
                headers={"Authorization": f"Bearer {self.secret_key}"},
            )
        except httpx.HTTPError as e:
            log.error("RevenueCat delete failed for %s…: %s", app_user_id[:8], e)
            return False
        with self._lock:
            self._cache.pop(app_user_id, None)
        if res.status_code in (200, 404):  # 404: already gone
            return True
        log.error("RevenueCat delete for %s… answered HTTP %s", app_user_id[:8], res.status_code)
        return False
