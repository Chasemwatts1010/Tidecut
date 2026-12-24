"""The app in every App Store language.

The app's English text lives in app/src/lib/i18n/locales/en.json (keys are the English
sentences; a key used with a count has "_one"/"_other" forms). Phones ask
GET /i18n/{lang} for a language's translations. What's already translated is
answered at once; anything missing is translated in the background by Claude and
stored, so each sentence is translated once per language, for every phone. Until
then the app shows English for it.

A translation is kept only if it has exactly the {{placeholders}} of the English
(plural forms may leave {{count}} out), so a bad one falls back to English rather
than showing broken text.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from pathlib import Path
from typing import Callable

import anthropic
from fastapi import APIRouter, HTTPException

from .config import Settings
from .db import Database, utcnow

log = logging.getLogger("tidecut.translate")

DEFAULT_SOURCE = Path(__file__).resolve().parent.parent / "app" / "src" / "lib" / "i18n" / "locales" / "en.json"
BATCH = 80
RETRY_AFTER_S = 600  # after a failed run, wait before trying that language again
PLACEHOLDER = re.compile(r"\{\{\s*(\w+)\s*\}\}")
CATEGORIES = ("zero", "one", "two", "few", "many", "other")

# The languages the app offers (app/src/lib/i18n/languages.ts), their English names for the
# prompt, and the plural forms each needs (CLDR cardinal categories).
LANGUAGES: dict[str, tuple[str, tuple[str, ...]]] = {
    "ar": ("Arabic", ("zero", "one", "two", "few", "many", "other")),
    "bn": ("Bengali", ("one", "other")),
    "ca": ("Catalan", ("one", "many", "other")),
    "zh-Hans": ("Simplified Chinese", ("other",)),
    "zh-Hant": ("Traditional Chinese", ("other",)),
    "hr": ("Croatian", ("one", "few", "other")),
    "cs": ("Czech", ("one", "few", "many", "other")),
    "da": ("Danish", ("one", "other")),
    "nl": ("Dutch", ("one", "other")),
    "fi": ("Finnish", ("one", "other")),
    "fr": ("French", ("one", "many", "other")),
    "de": ("German", ("one", "other")),
    "el": ("Greek", ("one", "other")),
    "gu": ("Gujarati", ("one", "other")),
    "he": ("Hebrew", ("one", "two", "other")),
    "hi": ("Hindi", ("one", "other")),
    "hu": ("Hungarian", ("one", "other")),
    "id": ("Indonesian", ("other",)),
    "it": ("Italian", ("one", "many", "other")),
    "ja": ("Japanese", ("other",)),
    "kn": ("Kannada", ("one", "other")),
    "ko": ("Korean", ("other",)),
    "ms": ("Malay", ("other",)),
    "ml": ("Malayalam", ("one", "other")),
    "mr": ("Marathi", ("one", "other")),
    "nb": ("Norwegian Bokmål", ("one", "other")),
    "or": ("Odia", ("one", "other")),
    "pl": ("Polish", ("one", "few", "many", "other")),
    "pt-BR": ("Brazilian Portuguese", ("one", "many", "other")),
    "pt-PT": ("European Portuguese", ("one", "many", "other")),
    "pa": ("Punjabi (Gurmukhi)", ("one", "other")),
    "ro": ("Romanian", ("one", "few", "other")),
    "ru": ("Russian", ("one", "few", "many", "other")),
    "sk": ("Slovak", ("one", "few", "many", "other")),
    "sl": ("Slovenian", ("one", "two", "few", "other")),
    "es": ("Spanish (Spain)", ("one", "many", "other")),
    "es-MX": ("Mexican Spanish", ("one", "many", "other")),
    "sv": ("Swedish", ("one", "other")),
    "ta": ("Tamil", ("one", "other")),
    "te": ("Telugu", ("one", "other")),
    "th": ("Thai", ("other",)),
    "tr": ("Turkish", ("one", "other")),
    "uk": ("Ukrainian", ("one", "few", "many", "other")),
    "ur": ("Urdu", ("one", "other")),
    "vi": ("Vietnamese", ("other",)),
}

SYSTEM = """You translate the user interface of Tidecut, an iPhone app for beach metal detecting: \
it forecasts the best low tides and conditions for detecting at beaches, logs finds, identifies \
finds from photos and estimates their value.

Translate each English string into {language} as it would appear in a well-made native app: \
natural, short, friendly and plain, with the same meaning and tone. Use the informal "you" where \
the language has one and apps normally use it.

Rules:
- Keep every {{{{placeholder}}}} exactly as written, untranslated (for example {{{{name}}}}, {{{{n}}}}, {{{{count}}}}).
- Keep "Tidecut" and "Tidecut Pro" as they are. Keep units and symbols (mi, km, ft, m, °F, °C, mph, km/h, %, $).
- Keep metal detecting terms that hobbyists use untranslated in their language where that is usual (for example VDI).
- Keep line breaks, punctuation style and any leading or trailing spaces.
- Items with "plural" set are counted phrases. Give a form for each of these plural categories: {categories}; \
use null for the other categories. Items without "plural" get "text" and null "forms".
Return one result for every id."""


def _nullable(schema: dict) -> dict:
    return {"anyOf": [schema, {"type": "null"}]}


RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "text": _nullable({"type": "string"}),
                    "forms": _nullable({
                        "type": "object",
                        "properties": {c: _nullable({"type": "string"}) for c in CATEGORIES},
                        "required": list(CATEGORIES),
                        "additionalProperties": False,
                    }),
                },
                "required": ["id", "text", "forms"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["items"],
    "additionalProperties": False,
}


def placeholders(s: str) -> set[str]:
    return set(PLACEHOLDER.findall(s))


def load_source(path: str | Path | None) -> dict[str, str]:
    try:
        data = json.loads(Path(path or DEFAULT_SOURCE).read_text())
    except (OSError, ValueError) as e:
        log.error("can't read the app's English text: %s", e)
        return {}
    return {k: v for k, v in data.items() if isinstance(k, str) and isinstance(v, str)}


def work_items(source: dict[str, str]) -> list[dict]:
    """One item per plain sentence, one per counted phrase (its _one/_other pair)."""
    items, seen = [], set()
    for key, text in source.items():
        if key.endswith("_one") or key.endswith("_other"):
            base = key.rsplit("_", 1)[0]
            if base in seen:
                continue
            seen.add(base)
            items.append({"base": base, "one": source.get(base + "_one", ""),
                          "other": source.get(base + "_other", "")})
        else:
            items.append({"key": key, "text": text})
    return items


def is_done(item: dict, have: set[str]) -> bool:
    return (item["key"] in have) if "key" in item else (item["base"] + "_other" in have)


def accept(item: dict, out: dict, categories: tuple[str, ...]) -> dict[str, str]:
    """The rows to store for one result, or none if it doesn't fit the English."""
    if "key" in item:
        text = out.get("text")
        if isinstance(text, str) and text.strip() and placeholders(text) == placeholders(item["text"]):
            return {item["key"]: text}
        return {}
    forms = out.get("forms") or {}
    allowed = placeholders(item["one"]) | placeholders(item["other"])
    rows = {}
    for cat in categories:
        f = forms.get(cat)
        if isinstance(f, str) and f.strip() and placeholders(f) <= allowed:
            rows[f"{item['base']}_{cat}"] = f
    return rows if f"{item['base']}_other" in rows else {}


class Translator:
    def __init__(self, db: Database, settings: Settings,
                 client_factory: Callable[[], anthropic.Anthropic] | None = None):
        self.db, self.settings = db, settings
        self.client_factory = client_factory
        self._running: set[str] = set()
        self._failed_at: dict[str, float] = {}

    # ---- storage ----

    def stored(self, lang: str) -> dict[str, str]:
        with self.db.connect() as conn:
            rows = conn.execute("SELECT key, text FROM translations WHERE lang=?", (lang,)).fetchall()
        return {r["key"]: r["text"] for r in rows}

    def store(self, lang: str, rows: dict[str, str]) -> None:
        now = utcnow()
        with self.db.connect() as conn:
            for key, text in rows.items():
                conn.execute(
                    "INSERT INTO translations (lang, key, text, created_at) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT (lang, key) DO UPDATE SET text=excluded.text, created_at=excluded.created_at",
                    (lang, key, text, now))

    # ---- the answer for a phone ----

    def snapshot(self, lang: str) -> tuple[dict[str, str], list[dict]]:
        source = load_source(self.settings.i18n_source)
        items = work_items(source)
        stored = self.stored(lang)
        have = set(stored)
        wanted = set(source)
        for it in items:
            if "base" in it:
                wanted |= {f"{it['base']}_{c}" for c in CATEGORIES}
        strings = {k: v for k, v in stored.items() if k in wanted}
        return strings, [it for it in items if not is_done(it, have)]

    def should_start(self, lang: str, missing: list[dict]) -> bool:
        if not missing or lang in self._running:
            return False
        failed = self._failed_at.get(lang)
        return not (failed and time.monotonic() - failed < RETRY_AFTER_S)

    # ---- translating ----

    def translate_batch(self, client: anthropic.Anthropic, lang: str, batch: list[dict]) -> dict[str, str]:
        name, categories = LANGUAGES[lang]
        payload = []
        for i, it in enumerate(batch):
            if "key" in it:
                payload.append({"id": i, "text": it["text"]})
            else:
                payload.append({"id": i, "plural": True, "one": it["one"], "other": it["other"]})
        response = client.beta.messages.create(
            model=self.settings.translate_model,
            max_tokens=32000,
            system=SYSTEM.format(language=name, categories=", ".join(categories)),
            messages=[{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
            output_config={"effort": self.settings.translate_effort,
                           "format": {"type": "json_schema", "schema": RESULT_SCHEMA}},
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
        if response.stop_reason != "end_turn":
            raise RuntimeError(f"translation stopped: {response.stop_reason}")
        texts = [b.text for b in response.content if b.type == "text" and b.text.strip()]
        if not texts:
            raise RuntimeError("translation returned no text")
        results = json.loads(texts[-1]).get("items") or []
        rows: dict[str, str] = {}
        for out in results:
            i = out.get("id")
            if isinstance(i, int) and 0 <= i < len(batch):
                rows.update(accept(batch[i], out, categories))
        return rows

    def run(self, lang: str, missing: list[dict]) -> int:
        """Translate everything missing for `lang`. Returns how many rows were stored."""
        from .scanner import default_client  # the same API key as the scanner

        client = (self.client_factory or default_client)()
        total = 0
        for start in range(0, len(missing), BATCH):
            rows = self.translate_batch(client, lang, missing[start:start + BATCH])
            self.store(lang, rows)
            total += len(rows)
        log.info("translated %s strings into %s", total, lang)
        return total

    async def run_in_background(self, lang: str, missing: list[dict]) -> None:
        self._running.add(lang)
        try:
            await asyncio.to_thread(self.run, lang, missing)
            self._failed_at.pop(lang, None)
        except Exception as e:  # ScanFailed (no key), API errors, bad JSON
            log.error("translating into %s failed: %s", lang, getattr(e, "message", e))
            self._failed_at[lang] = time.monotonic()
        finally:
            self._running.discard(lang)


def create_i18n_router(translator: Translator) -> APIRouter:
    router = APIRouter(tags=["i18n"])
    tasks: set[asyncio.Task] = set()

    @router.get("/i18n/{lang}")
    async def get_translations(lang: str):
        """The app's text in `lang`. `pending` counts sentences still being translated."""
        if lang not in LANGUAGES:
            raise HTTPException(404, f"unknown language {lang!r}")
        strings, missing = translator.snapshot(lang)
        if translator.should_start(lang, missing):
            task = asyncio.create_task(translator.run_in_background(lang, missing))
            tasks.add(task)
            task.add_done_callback(tasks.discard)
        return {"lang": lang, "strings": strings, "pending": len(missing)}

    return router
