"""The privacy policy and terms of use, served as public pages: GET /privacy and GET /terms.

The text lives in legal/*.html (edit it there). Who operates Tidecut, the contact email,
the effective date and the governing law come from settings, so they can be set per
deployment without editing the text.
"""

from __future__ import annotations

import html
import logging
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

from .config import Settings

log = logging.getLogger("tidecut.legal")

LEGAL_DIR = Path(__file__).resolve().parent.parent / "legal"

PAGE = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · Tidecut</title>
<style>
  :root {{ --bg: #f4f6f8; --card: #fff; --text: #14202b; --muted: #5b6b7a; --accent: #0a6ccf; --border: #dde3e9; --warn: #fff4dc; }}
  @media (prefers-color-scheme: dark) {{
    :root {{ --bg: #0d1117; --card: #161b22; --text: #e6edf3; --muted: #8b949e; --accent: #4aa3ff; --border: #30363d; --warn: #3a2a10; }}
  }}
  body {{ margin: 0; background: var(--bg); color: var(--text); font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }}
  main {{ max-width: 760px; margin: 0 auto; padding: 24px 16px 64px; }}
  nav {{ display: flex; gap: 16px; font-size: 14px; margin-bottom: 8px; }}
  a {{ color: var(--accent); }}
  h1 {{ font-size: 28px; line-height: 1.2; margin: 16px 0 4px; }}
  h2 {{ font-size: 20px; margin-top: 32px; }}
  h3 {{ font-size: 17px; margin-top: 20px; }}
  .meta {{ color: var(--muted); margin-top: 0; }}
  .summary, .important {{ background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 4px 16px; }}
  .important {{ background: var(--warn); }}
  .important h2 {{ margin-top: 12px; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 14px; }}
  th, td {{ text-align: left; vertical-align: top; padding: 8px; border-bottom: 1px solid var(--border); }}
  @media (max-width: 600px) {{
    table, thead, tbody, tr, th, td {{ display: block; }}
    thead {{ display: none; }}
    tr {{ border-bottom: 1px solid var(--border); padding: 8px 0; }}
    td {{ border: 0; padding: 2px 0; }}
    td:first-child {{ font-weight: 600; }}
  }}
</style>
</head>
<body><main>
<nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Use</a></nav>
{body}
</main></body>
</html>"""


def render_legal(name: str, settings: Settings) -> str:
    text = (LEGAL_DIR / f"{name}.html").read_text()
    contact = settings.legal_contact or settings.osm_contact or ""
    if "@" not in contact:
        log.warning("set TIDECUT_LEGAL_CONTACT to an email address for the privacy policy and terms")
        contact = contact or "the contact address in the App Store listing"
    law = (f"These terms are governed by the laws of {html.escape(settings.legal_governing_law)}, "
           "without regard to conflict-of-law rules. " if settings.legal_governing_law else "")
    for key, value in {
        "{{OPERATOR}}": html.escape(settings.legal_operator),
        "{{CONTACT}}": html.escape(contact),
        "{{EFFECTIVE}}": html.escape(settings.legal_effective_date),
        "{{GOVERNING_LAW}}": law,
    }.items():
        text = text.replace(key, value)
    title = "Privacy Policy" if name == "privacy" else "Terms of Use"
    return PAGE.format(title=title, body=text)


def create_legal_router(settings: Settings) -> APIRouter:
    router = APIRouter(tags=["legal"])

    @router.get("/privacy", response_class=HTMLResponse)
    def privacy():
        return HTMLResponse(render_legal("privacy", settings), headers={"Cache-Control": "public, max-age=3600"})

    @router.get("/terms", response_class=HTMLResponse)
    def terms():
        return HTMLResponse(render_legal("terms", settings), headers={"Cache-Control": "public, max-age=3600"})

    return router
