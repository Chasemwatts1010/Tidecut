import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from tidecut.api import create_app
from tidecut.config import Settings
from tidecut.db import Database
from tidecut.translate import LANGUAGES, Translator, accept, work_items

SOURCE = {
    "Where are we hunting?": "Where are we hunting?",
    "Hi {{name}}": "Hi {{name}}",
    "{{count}} beach_one": "{{count}} beach",
    "{{count}} beach_other": "{{count}} beaches",
}


class FakeClaude:
    """Answers each batch by 'translating' into French-ish text; `bad` breaks placeholders."""

    def __init__(self, bad=False):
        self.bad, self.calls = bad, []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        items = []
        for it in json.loads(kw["messages"][0]["content"]):
            if it.get("plural"):
                items.append({"id": it["id"], "text": None, "forms": {
                    "zero": None, "two": None, "few": None, "many": "{{count}} de plages",
                    "one": "{{count}} plage", "other": "{{count}} plages"}})
            else:
                text = "Salut {{nom}}" if self.bad and "{{" in it["text"] else "FR " + it["text"]
                items.append({"id": it["id"], "text": text, "forms": None})
        return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=json.dumps({"items": items}))])


@pytest.fixture
def setup(tmp_path):
    src = tmp_path / "en.json"
    src.write_text(json.dumps(SOURCE))
    settings = Settings(db_path=str(tmp_path / "t.db"), refresh_on_start=False, photos_dir=str(tmp_path / "p"),
                        i18n_source=str(src))
    return settings


def test_work_items_pair_plural_forms():
    items = work_items(SOURCE)
    assert {"key": "Hi {{name}}", "text": "Hi {{name}}"} in items
    assert {"base": "{{count}} beach", "one": "{{count}} beach", "other": "{{count}} beaches"} in items
    assert len(items) == 3


def test_accept_rejects_broken_placeholders():
    item = {"key": "Hi {{name}}", "text": "Hi {{name}}"}
    assert accept(item, {"text": "Salut {{name}}"}, ("one", "other")) == {"Hi {{name}}": "Salut {{name}}"}
    assert accept(item, {"text": "Salut {{nom}}"}, ("one", "other")) == {}
    plural = {"base": "{{count}} beach", "one": "{{count}} beach", "other": "{{count}} beaches"}
    got = accept(plural, {"forms": {"one": "une plage", "other": "{{count}} plages", "many": "{{x}}"}}, ("one", "many", "other"))
    assert got == {"{{count}} beach_one": "une plage", "{{count}} beach_other": "{{count}} plages"}


def test_translates_missing_once_and_stores(setup):
    db = Database(setup.database_location)
    fake = FakeClaude()
    tr = Translator(db, setup, lambda: fake)
    strings, missing = tr.snapshot("fr")
    assert strings == {} and len(missing) == 3
    assert tr.run("fr", missing) == 2 + 3  # two sentences, three plural forms for French
    strings, missing = tr.snapshot("fr")
    assert missing == []
    assert strings["Hi {{name}}"] == "FR Hi {{name}}"
    assert strings["{{count}} beach_many"] == "{{count}} de plages"
    system = fake.calls[0]["system"]
    assert "French" in system and "{{placeholder}}" in system and "one, many, other" in system
    assert fake.calls[0]["model"] == "claude-opus-5-6"


def test_bad_translations_fall_back_to_english(setup):
    db = Database(setup.database_location)
    tr = Translator(db, setup, lambda: FakeClaude(bad=True))
    tr.run("de", tr.snapshot("de")[1])
    strings, missing = tr.snapshot("de")
    assert "Hi {{name}}" not in strings and [m.get("key") for m in missing] == ["Hi {{name}}"]


def test_endpoint(setup):
    fake = FakeClaude()
    client = TestClient(create_app(setup, scan_client_factory=lambda: fake))
    assert client.get("/i18n/xx").status_code == 404
    first = client.get("/i18n/ja").json()
    assert first["lang"] == "ja" and first["pending"] == 3
    # The background job ran during the request (TestClient waits for it); now it's all there.
    later = client.get("/i18n/ja").json()
    assert later["pending"] == 0 and later["strings"]["Where are we hunting?"] == "FR Where are we hunting?"


def test_languages_match_the_app():
    import re
    from pathlib import Path
    ts = (Path(__file__).resolve().parent.parent / "app/src/lib/i18n/languages.ts").read_text()
    codes = set(re.findall(r"code: '([^']+)'", ts)) - {"en"}
    assert codes == set(LANGUAGES)
