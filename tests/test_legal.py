"""The privacy policy and terms of use pages."""

import json
import re

import pytest
from fastapi.testclient import TestClient

from tidecut.api import create_app
from tidecut.config import Settings


@pytest.fixture
def make(tmp_path):
    (tmp_path / "b.json").write_text(json.dumps([]))

    def build(**over):
        s = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(tmp_path / "b.json"), refresh_on_start=False,
                     **{"legal_operator": "Jane Doe", "legal_contact": "help@tidecut.example", **over})
        return TestClient(create_app(s))
    return build


@pytest.mark.parametrize("path", ["/privacy", "/terms"])
def test_pages_are_public_html_with_the_operators_details(make, path):
    r = make().get(path)  # no sign-in needed
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/html")
    assert "Jane Doe" in r.text and "mailto:help@tidecut.example" in r.text
    assert "December 1, 2026" in r.text
    assert not re.search(r"\{\{\w+\}\}", r.text), "an unfilled placeholder"
    assert '<meta name="viewport"' in r.text  # readable on a phone


def test_privacy_names_every_service_that_gets_data(make):
    text = make().get("/privacy").text
    for service in ("Anthropic", "RevenueCat", "OpenStreetMap", "NOAA", "Open-Meteo", "Render", "Cloudflare",
                    "Apple", "Expo"):
        assert service in text, service
    for collected in ("precise location", "Photos you attach", "small thumbnail", "push notification token",
                      "IP address", "Delete my account"):
        assert collected.lower() in text.lower(), collected


def test_terms_have_the_finds_and_rules_disclaimer(make):
    text = make().get("/terms").text
    assert "Scores can’t promise finds" in text.replace("'", "’")
    assert "Follow local detecting rules" in text
    assert "call 911" in text
    assert "stdeula" in text  # Apple's standard EULA for App Store users


def test_governing_law_only_when_set(make):
    assert "governed by the laws of" not in make().get("/terms").text
    assert "governed by the laws of the State of Indiana" in make(legal_governing_law="the State of Indiana").get("/terms").text


def test_settings_are_escaped(make):
    r = make(legal_operator="<script>alert(1)</script>").get("/privacy")
    assert "<script>alert" not in r.text and "&lt;script&gt;" in r.text
