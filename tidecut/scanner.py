"""Find scanner: send 1-3 photos to Claude and return its identification as JSON.

The system prompt lives in prompts/find_scanner.md so it can be edited without
touching code. Its {{name, ...}} placeholders are filled from the optional
context the app sends (anything after the name inside the braces is just an
example for the reader and is ignored).

Free scans are limited per account per calendar month (UTC). A scan is reserved
before calling Claude and refunded if the call fails, so failures never use up
a free scan and two scans at once can't both slip past the limit.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Literal

import anthropic
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ValidationError

from .config import Settings
from .db import Database, utcnow
from .accounts import ScanIn, save_scan
from .finds import _looks_like
from .subscriptions import ProChecker

log = logging.getLogger("tidecut.scanner")

DEFAULT_PROMPT = Path(__file__).resolve().parent.parent / "prompts" / "find_scanner.md"
PLACEHOLDER_RE = re.compile(r"\{\{\s*(\w+)[^}]*\}\}")
IMAGE_TYPES = ("image/jpeg", "image/png")
MAX_IMAGE_BYTES = 5 * 1024 * 1024  # the API's per-image limit

# ---- request / response shapes --------------------------------------------

LocationType = Literal[
    "ocean beach, wet sand", "ocean beach, dry sand", "lake beach", "farm field", "park", "other",
]


class ScanImage(BaseModel):
    media_type: Literal["image/jpeg", "image/png"]
    data: str = Field(description="base64, no data: prefix")


class ScanContext(BaseModel):
    location_type: LocationType | None = None
    region: str | None = Field(default=None, max_length=200)
    depth: str | None = Field(default=None, max_length=50)
    target_id: str | None = Field(default=None, max_length=200)
    user_notes: str | None = Field(default=None, max_length=2000)


class ScanRequest(BaseModel):
    images: list[ScanImage] = Field(min_length=1, max_length=3)
    context: ScanContext = ScanContext()
    # Saved in the account's scan history (optional; the phone picks the ID).
    scan_id: str | None = Field(default=None, pattern=r"^[0-9a-fA-F-]{36}$")
    find_id: str | None = Field(default=None, max_length=64)
    thumb: str | None = Field(default=None, max_length=60_000, description="small data: URL of the first photo")
    # The app's language ("fr", "zh-Hant"...): the text of the answer is written in it.
    language: str | None = Field(default=None, max_length=16)


class ScanResult(BaseModel):
    """The JSON shape from the bottom of the prompt."""
    category: Literal["coin", "jewelry", "relic", "modern trash", "ordnance", "unknown"]
    identification: str
    details: str
    likely_age: str
    likely_material: str
    confidence: Literal["high", "medium", "low"]
    alternatives: list[str]
    value_estimate: str
    # The same range as numbers, for the app's find values (Pro). Older results don't have them.
    value_low_usd: float | None = Field(default=None, ge=0)
    value_high_usd: float | None = Field(default=None, ge=0)
    cleaning_advice: str
    safety_alert: str | None
    legal_note: str | None
    better_photo_tips: str


def _nullable_string() -> dict:
    return {"anyOf": [{"type": "string"}, {"type": "null"}]}


# Sent as the structured-output format, so Claude's reply always matches the prompt's shape.
RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "category": {"type": "string", "enum": ["coin", "jewelry", "relic", "modern trash", "ordnance", "unknown"]},
        "identification": {"type": "string"},
        "details": {"type": "string"},
        "likely_age": {"type": "string"},
        "likely_material": {"type": "string"},
        "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
        "alternatives": {"type": "array", "items": {"type": "string"}},
        "value_estimate": {"type": "string"},
        "value_low_usd": {"anyOf": [{"type": "number"}, {"type": "null"}]},
        "value_high_usd": {"anyOf": [{"type": "number"}, {"type": "null"}]},
        "cleaning_advice": {"type": "string"},
        "safety_alert": _nullable_string(),
        "legal_note": _nullable_string(),
        "better_photo_tips": {"type": "string"},
    },
    "required": list(ScanResult.model_fields),
    "additionalProperties": False,
}


# ---- prompt ------------------------------------------------------------------

def load_prompt(path: str | Path | None = None) -> str:
    return Path(path or os.environ.get("TIDECUT_SCAN_PROMPT") or DEFAULT_PROMPT).read_text()


def render_prompt(template: str, context: ScanContext) -> str:
    """Fill {{name, example...}} placeholders; unknown or empty ones become blank."""
    values = {k: (v or "").strip() for k, v in context.model_dump().items()}
    return PLACEHOLDER_RE.sub(lambda m: values.get(m.group(1), ""), template)


def language_instruction(code: str | None) -> str:
    """A line asking for the answer in the app's language; empty for English or a language we don't list."""
    from .translate import LANGUAGES  # here, to keep this module loadable on its own

    if not code or code == "en" or code not in LANGUAGES:
        return ""
    name = LANGUAGES[code][0]
    return (f"\n\nThe user reads {name}. Write every text value in the JSON in {name}. Keep the JSON keys, "
            "the category and confidence values, and the numbers exactly as specified above, in English.")


# ---- quota -------------------------------------------------------------------

def this_month(now: datetime | None = None) -> str:
    return (now or datetime.now(timezone.utc)).strftime("%Y-%m")


def next_month_start(month: str) -> str:
    y, m = map(int, month.split("-"))
    return f"{y + (m == 12)}-{1 if m == 12 else m + 1:02d}-01"


class Quota:
    def __init__(self, db: Database, limit: int):
        self.db, self.limit = db, limit  # the scan_usage table is created in db.py

    def used(self, device: str, month: str) -> int:
        with self.db.connect() as conn:
            row = conn.execute("SELECT used FROM scan_usage WHERE user_id=? AND month=?", (device, month)).fetchone()
            return row["used"] if row else 0

    def reserve(self, device: str, month: str, unlimited: bool = False) -> bool:
        """Atomically take one scan if any are left (Pro: always, but still counted)."""
        with self.db.connect() as conn:
            conn.execute("INSERT INTO scan_usage (user_id, month, used) VALUES (?, ?, 0) "
                         "ON CONFLICT (user_id, month) DO NOTHING", (device, month))
            cur = conn.execute(
                "UPDATE scan_usage SET used = used + 1 WHERE user_id=? AND month=? AND (? OR used < ?)",
                (device, month, unlimited, self.limit),
            )
            return cur.rowcount == 1

    def refund(self, device: str, month: str) -> None:
        with self.db.connect() as conn:
            conn.execute("UPDATE scan_usage SET used = CASE WHEN used > 0 THEN used - 1 ELSE 0 END "
                         "WHERE user_id=? AND month=?", (device, month))

    def report(self, device: str, month: str, pro: bool = False) -> dict:
        """Pro devices have no limit: `limit` and `remaining` are null."""
        used = self.used(device, month)
        return {"used": used, "limit": None if pro else self.limit,
                "remaining": None if pro else max(self.limit - used, 0),
                "month": month, "resets_on": next_month_start(month), "pro": pro}


# ---- calling Claude ------------------------------------------------------------

class ScanFailed(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


# Claude may look things up on the web while it works: today's metal spot prices and
# recent sold prices for the item it identified. This is what makes the dollar range
# current instead of a guess from memory. The search runs on Anthropic's side.
WEB_SEARCH_TOOL = {"type": "web_search_20260318", "name": "web_search", "max_uses": 5}
MAX_RESUMES = 3  # a long server-side search can pause the turn; resume it a few times at most


def call_claude(client: anthropic.Anthropic, system: str, images: list[ScanImage], settings: Settings) -> ScanResult:
    content: list[dict] = [
        {"type": "image", "source": {"type": "base64", "media_type": img.media_type, "data": img.data}}
        for img in images
    ]
    content.append({"type": "text", "text": "Identify this find." if len(images) == 1
                    else f"Identify this find. These {len(images)} photos show the same object."})
    messages: list[dict] = [{"role": "user", "content": content}]
    extra: dict = {"tools": [WEB_SEARCH_TOOL]} if settings.scan_web_search else {}

    def send(msgs: list[dict], container: str | None):
        return client.beta.messages.create(
            model=settings.scan_model,
            max_tokens=32000,
            system=system,
            messages=msgs,
            output_config={
                "effort": settings.scan_effort,
                "format": {"type": "json_schema", "schema": RESULT_SCHEMA},
            },
            # If Claude declines, retry on Anthropic's recommended fallback model instead of failing.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            **({"container": container} if container else {}),
            **extra,
        )

    try:
        response, attempts = None, 0
        while True:
            msgs, container = list(messages), None
            response = send(msgs, container)
            resumes = 0
            # A paused turn is resumed by sending it back unchanged (no extra user message).
            while response.stop_reason == "pause_turn" and resumes < MAX_RESUMES:
                container = getattr(getattr(response, "container", None), "id", None) or container
                msgs = msgs + [{"role": "assistant", "content": response.content}]
                response = send(msgs, container)
                resumes += 1
            # The answer never fit the schema: that response is thrown away; one fresh try.
            if response.stop_reason == "schema_enforcement_failed" and attempts == 0:
                log.warning("scan answer didn't match the schema; trying once more")
                attempts += 1
                continue
            break
    except anthropic.AuthenticationError:
        log.error("Claude API rejected the API key")
        raise ScanFailed(503, "The scanner isn't set up correctly (API key rejected).") from None
    except anthropic.PermissionDeniedError:
        log.error("Claude API key lacks permission")
        raise ScanFailed(503, "The scanner isn't set up correctly (API key lacks permission).") from None
    except anthropic.RateLimitError:
        log.warning("Claude API rate limited")
        raise ScanFailed(503, "The scanner is busy. Try again in a minute.") from None
    except anthropic.BadRequestError as e:
        log.error("Claude API rejected the request: %s", e.message)
        raise ScanFailed(400, "Those photos couldn't be read. Try different photos.") from None
    except anthropic.APIStatusError as e:
        log.error("Claude API error %s: %s", e.status_code, e.message)
        raise ScanFailed(502, "The identification service had a problem. Try again shortly.") from None
    except anthropic.APIConnectionError as e:
        log.error("Couldn't reach the Claude API: %s", e)
        raise ScanFailed(503, "The identification service can't be reached right now.") from None
    except TypeError as e:
        # The SDK raises TypeError when it finds no credentials at all.
        if "authentication" not in str(e):
            raise
        log.error("No Claude API key: set %s on the server", API_KEY_ENV)
        raise ScanFailed(503, "The scanner isn't set up yet (no API key on the server).") from None

    log.info("scan done: model=%s stop=%s in=%s out=%s", response.model, response.stop_reason,
             response.usage.input_tokens, response.usage.output_tokens)
    if response.stop_reason == "refusal":
        raise ScanFailed(422, "This photo couldn't be analyzed. Try a different photo of the object.")
    if response.stop_reason == "max_tokens":
        raise ScanFailed(502, "The answer was cut off. Try again.")
    if response.stop_reason in ("pause_turn", "schema_enforcement_failed"):
        raise ScanFailed(502, "The identification took too long. Try again.")
    # With web search there can be several text blocks; the JSON answer is the last one.
    texts = [b.text for b in response.content if b.type == "text" and b.text.strip()]
    if not texts:
        raise ScanFailed(502, "The identification service returned no answer. Try again.")
    try:
        return ScanResult.model_validate(json.loads(texts[-1]))
    except (json.JSONDecodeError, ValidationError) as e:
        log.error("Claude returned JSON that doesn't match the schema: %s", e)
        raise ScanFailed(502, "The identification came back in an unexpected format. Try again.") from None


# The key lives in TIDECUT_ANTHROPIC_API_KEY (some hosts reserve the name ANTHROPIC_API_KEY),
# and is passed to the client explicitly.
API_KEY_ENV = "TIDECUT_ANTHROPIC_API_KEY"


def default_client() -> anthropic.Anthropic:
    api_key = os.environ.get(API_KEY_ENV, "").strip()
    if not api_key:
        log.error("No Claude API key: set %s on the server", API_KEY_ENV)
        raise ScanFailed(503, "The scanner isn't set up yet (no API key on the server).")
    return anthropic.Anthropic(api_key=api_key, timeout=300.0, max_retries=2)


# ---- HTTP --------------------------------------------------------------------

def create_scanner_router(db: Database, settings: Settings, require_user,
                          client_factory: Callable[[], anthropic.Anthropic] | None = None,
                          pro_checker: ProChecker | None = None) -> APIRouter:
    router = APIRouter(prefix="/scan", tags=["scanner"])
    quota = Quota(db, settings.free_scans_per_month)
    pro = pro_checker or ProChecker(settings.revenuecat_secret_key, settings.pro_entitlement)
    make_client = client_factory or default_client

    current = Depends(require_user)

    @router.get("/quota")
    def get_quota(user: dict = current):
        dev = user["id"]
        return quota.report(dev, this_month(), pro.is_pro(dev))

    @router.post("")
    def scan(req: ScanRequest, user: dict = current):
        dev = user["id"]

        # Check the photos before using up a scan.
        for i, img in enumerate(req.images, 1):
            try:
                raw = base64.b64decode(img.data, validate=True)
            except ValueError:
                raise HTTPException(400, f"photo {i} is not valid base64") from None
            if not raw:
                raise HTTPException(400, f"photo {i} is empty")
            if len(raw) > MAX_IMAGE_BYTES:
                raise HTTPException(413, f"photo {i} is larger than 5 MB")
            if not _looks_like(img.media_type, raw):
                raise HTTPException(415, f"photo {i} is not a valid {img.media_type}")

        month = this_month()
        is_pro = pro.is_pro(dev)
        if not quota.reserve(dev, month, unlimited=is_pro):
            report = quota.report(dev, month)
            raise HTTPException(402, {
                "message": f"You've used all {report['limit']} free scans this month. "
                           f"More scans unlock on {report['resets_on']}, or get unlimited scans with Tidecut Pro.",
                "quota": report,
            })

        try:
            system = render_prompt(load_prompt(settings.scan_prompt_path), req.context) + language_instruction(req.language)
            result = call_claude(make_client(), system, req.images, settings)
        except ScanFailed as e:
            quota.refund(dev, month)
            raise HTTPException(e.status, {"message": e.message, "quota": quota.report(dev, month, is_pro)}) from None
        except Exception:
            quota.refund(dev, month)
            log.exception("scan failed unexpectedly")
            raise HTTPException(500, {"message": "Something went wrong. Your free scan wasn't used.",
                                      "quota": quota.report(dev, month, is_pro)}) from None

        log.info("[%s] scan: %s (%s confidence)%s", dev[:8], result.category, result.confidence,
                 " SAFETY ALERT" if result.safety_alert else "")
        scan_id = (req.scan_id or str(uuid.uuid4())).lower()
        save_scan(db, dev, scan_id, ScanIn(at=utcnow(), find_id=req.find_id, context=req.context.model_dump(),
                                           result=result.model_dump(), thumb=req.thumb, photo_count=len(req.images)))
        return {"result": result.model_dump(), "quota": quota.report(dev, month, is_pro), "scan_id": scan_id}

    return router
