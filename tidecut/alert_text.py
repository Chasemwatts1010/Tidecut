"""Push alert text in each phone's language and units.

The phone registers its language and units with its push token. Templates are English sentences
that are also in the app's English text (app/src/lib/alertText.ts), so translate.py translates them
with the rest of the app; a language not translated yet falls back to English.
"""

from __future__ import annotations

from datetime import datetime

from .db import Database

STORM_TITLE = "Storm surf at {{beach}}"
STORM_BODY = ("Surf builds to {{peak}} by {{day}}, then calms. "
              "Best window: {{window}} (low tide {{low}}, score {{score}}/10).")
STORM_BODY_NORMAL = ("Surf builds to {{peak}} ({{multiple}}x normal) by {{day}}, then calms. "
                     "Best window: {{window}} (low tide {{low}}, score {{score}}/10).")
WINDOW_TITLE = "Great detecting tomorrow at {{beach}}"
WINDOW_BODY = "Score {{score}}/10. Best window {{window}} (low tide {{low}}, {{height}})."
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
TEMPLATES = (STORM_TITLE, STORM_BODY, STORM_BODY_NORMAL, WINDOW_TITLE, WINDOW_BODY, *WEEKDAYS)


class Phrasebook:
    def __init__(self, lang: str | None = None, units: str | None = None, strings: dict[str, str] | None = None):
        self.lang = lang if lang and lang != "en" else None
        self.metric = units == "m"
        self.strings = strings or {}

    @classmethod
    def load(cls, db: Database, lang: str | None, units: str | None) -> "Phrasebook":
        strings: dict[str, str] = {}
        if lang and lang != "en":
            with db.connect() as conn:
                strings = {r["key"]: r["text"] for r in conn.execute(
                    "SELECT key, text FROM translations WHERE lang=?", (lang,))}
        return cls(lang, units, strings)

    def t(self, template: str, **params) -> str:
        out = self.strings.get(template) or template
        for k, v in params.items():
            out = out.replace("{{" + k + "}}", str(v))
        return out

    def day(self, dt: datetime) -> str:
        """"Mon" in English; the translated weekday name otherwise."""
        return self.t(WEEKDAYS[dt.weekday()]) if self.lang else dt.strftime("%a")

    def clock(self, dt: datetime) -> str:
        """"3:40 PM" in English; "15:40" otherwise, as most of the world writes it."""
        return dt.strftime("%I:%M %p").lstrip("0") if not self.lang else dt.strftime("%H:%M")

    def height(self, ft: float, digits: int = 1) -> str:
        return f"{ft * 0.3048:.{digits}f} m" if self.metric else f"{ft:.{digits}f} ft"
