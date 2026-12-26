"""Find scanner tests. Claude is replaced by a fake client, so these run offline and cost nothing."""

import base64
import importlib
import json
from types import SimpleNamespace

import anthropic
import pytest
from fastapi.testclient import TestClient

from tidecut.api import create_app

from .auth_helpers import auth_headers
from tidecut.config import Settings
from tidecut.scanner import RESULT_SCHEMA, ScanContext, load_prompt, next_month_start, render_prompt

try:
    httpx = importlib.import_module("httpx2")
except ImportError:  # older SDKs
    httpx = importlib.import_module("httpx")

DEV = "device-aaaa-1111"
JPEG = base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 200).decode()
PNG = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200).decode()

GOOD = {
    "category": "coin", "identification": "1964 Washington quarter", "details": "Profile and date visible",
    "likely_age": "1964", "likely_material": "90% silver", "confidence": "high",
    "alternatives": ["1965 clad quarter"], "value_estimate": "$5-8 for silver content",
    "cleaning_advice": "Rinse only", "safety_alert": None, "legal_note": None,
    "better_photo_tips": "Photograph the reverse",
}


class FakeClaude:
    """Stands in for anthropic.Anthropic(): records the request, returns a canned reply or raises."""

    def __init__(self, reply=GOOD, stop_reason="end_turn", error=None, script=None):
        self.reply, self.stop_reason, self.error, self.calls = reply, stop_reason, error, []
        # script: a list of (stop_reason, content blocks) returned in order, before the canned reply.
        self.script = list(script or [])
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        usage = SimpleNamespace(input_tokens=1500, output_tokens=300)
        if self.script:
            stop, content = self.script.pop(0)
            return SimpleNamespace(model=kwargs["model"], stop_reason=stop, content=content, usage=usage,
                                   container=SimpleNamespace(id="cntr_1"))
        text = self.reply if isinstance(self.reply, str) else json.dumps(self.reply)
        return SimpleNamespace(
            model=kwargs["model"], stop_reason=self.stop_reason,
            content=[SimpleNamespace(type="text", text=text)] if text else [],
            usage=usage,
        )


class FakePro:
    """Stands in for the RevenueCat check."""

    def __init__(self, devices):
        self.devices = set(devices)

    def is_pro(self, device_id):
        return device_id in self.devices


@pytest.fixture
def make(tmp_path):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "vero", "name": "Vero", "latitude": 27.6, "longitude": -80.3,
                                    "noaa_station": "8722105", "facing": "E"}]))
    fake = {"client": FakeClaude()}

    def build(pro_devices=(), **settings_over):
        settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                            photos_dir=str(tmp_path / "photos"), **settings_over)
        checker = FakePro(pro_devices)
        fake["pro"] = checker
        return TestClient(create_app(settings, scan_client_factory=lambda: fake["client"], pro_checker=checker)), fake
    return build


def scan(client, images=None, context=None, dev=DEV):
    body = {"images": images or [{"media_type": "image/jpeg", "data": JPEG}]}
    if context is not None:
        body["context"] = context
    return client.post("/scan", json=body, headers=auth_headers(client, dev))


def status_error(cls, code):
    req = httpx.Request("POST", "https://api.anthropic.com/v1/messages")
    return cls("boom", response=httpx.Response(code, request=req), body=None)


# ---- success ------------------------------------------------------------------

def test_scan_returns_result_and_quota(make):
    client, fake = make()
    r = scan(client)
    assert r.status_code == 200
    body = r.json()
    assert body["result"] == {**GOOD, "value_low_usd": None, "value_high_usd": None}  # older-shape reply
    assert body["quota"]["used"] == 1 and body["quota"]["remaining"] == 2


def test_request_sent_to_claude(make):
    client, fake = make()
    scan(client, images=[{"media_type": "image/jpeg", "data": JPEG}, {"media_type": "image/png", "data": PNG}],
         context={"location_type": "ocean beach, wet sand", "region": "Vero Beach, FL", "depth": "7 in",
                  "target_id": "VDI 82", "user_notes": "Heavy for its size"})
    call = fake["client"].calls[0]
    assert call["model"] == "claude-opus-5-6"
    assert call["output_config"]["format"] == {"type": "json_schema", "schema": RESULT_SCHEMA}
    assert call["output_config"]["effort"] == "high"
    assert call["tools"] == [{"type": "web_search_20260318", "name": "web_search", "max_uses": 5}]
    assert call["fallbacks"] == "default" and call["betas"] == ["server-side-fallback-2026-07-01"]
    images = [b for b in call["messages"][0]["content"] if b["type"] == "image"]
    assert [i["source"]["media_type"] for i in images] == ["image/jpeg", "image/png"]
    assert "2 photos show the same object" in call["messages"][0]["content"][-1]["text"]
    system = call["system"]
    assert "- Where found: ocean beach, wet sand\n" in system
    assert "- Region: Vero Beach, FL\n" in system
    assert "- Detector reading: VDI 82\n" in system
    assert "{{" not in system


def test_model_and_effort_are_configurable(make):
    client, fake = make(scan_model="claude-sonnet-5-5", scan_effort="high")
    scan(client)
    assert fake["client"].calls[0]["model"] == "claude-sonnet-5-5"
    assert fake["client"].calls[0]["output_config"]["effort"] == "high"


def test_safety_alert_passes_through(make):
    client, fake = make()
    fake["client"] = FakeClaude(reply={**GOOD, "category": "ordnance", "safety_alert": "Do not touch it. Call 911."})
    assert scan(client).json()["result"]["safety_alert"] == "Do not touch it. Call 911."


# ---- prompt file ---------------------------------------------------------------

def test_prompt_file_placeholders_all_filled():
    text = render_prompt(load_prompt(), ScanContext())
    assert "{{" not in text and "}}" not in text
    assert "- Where found: \n" in text  # blank when not given


def test_custom_prompt_file(make, tmp_path):
    custom = tmp_path / "p.md"
    custom.write_text("Region is {{region, e.g. x}}. Unknown: [{{nope}}]")
    client, fake = make(scan_prompt_path=str(custom))
    scan(client, context={"region": "Treasure Coast"})
    assert fake["client"].calls[0]["system"] == "Region is Treasure Coast. Unknown: []"


# ---- monthly limit ---------------------------------------------------------------

def test_three_free_scans_then_402(make):
    client, fake = make()
    for _ in range(3):
        assert scan(client).status_code == 200
    r = scan(client)
    assert r.status_code == 402
    detail = r.json()["detail"]
    assert "used all 3 free scans" in detail["message"]
    assert detail["quota"]["remaining"] == 0
    assert len(fake["client"].calls) == 3  # Claude not called for the 4th


def test_limit_is_per_device(make):
    client, _ = make(free_scans_per_month=1)
    assert scan(client).status_code == 200
    assert scan(client).status_code == 402
    assert scan(client, dev="device-bbbb-2222").status_code == 200


def test_quota_endpoint(make):
    client, _ = make()
    scan(client)
    q = client.get("/scan/quota", headers=auth_headers(client, DEV)).json()
    assert q["used"] == 1 and q["limit"] == 3 and q["remaining"] == 2
    assert q["resets_on"] == next_month_start(q["month"])


def test_next_month_rolls_over_the_year():
    assert next_month_start("2026-12") == "2027-01-01"
    assert next_month_start("2026-11") == "2026-12-01"


# ---- failures don't use up a scan -------------------------------------------------

@pytest.mark.parametrize("error,status,text", [
    (lambda: status_error(anthropic.RateLimitError, 429), 503, "busy"),
    (lambda: status_error(anthropic.AuthenticationError, 401), 503, "API key rejected"),
    (lambda: status_error(anthropic.InternalServerError, 500), 502, "had a problem"),
    (lambda: status_error(anthropic.BadRequestError, 400), 400, "couldn't be read"),
    (lambda: anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com")), 503, "can't be reached"),
    (lambda: TypeError('"Could not resolve authentication method. Expected one of api_key"'), 503, "no API key"),
])
def test_api_errors_are_friendly_and_refunded(make, error, status, text):
    client, fake = make()
    fake["client"] = FakeClaude(error=error())
    r = scan(client)
    assert r.status_code == status
    assert text in r.json()["detail"]["message"]
    assert r.json()["detail"]["quota"]["used"] == 0


@pytest.mark.parametrize("client_kwargs,status,text", [
    ({"stop_reason": "refusal", "reply": ""}, 422, "couldn't be analyzed"),
    ({"stop_reason": "max_tokens"}, 502, "cut off"),
    ({"reply": "not json"}, 502, "unexpected format"),
    ({"reply": {**GOOD, "confidence": "certain"}}, 502, "unexpected format"),
    ({"reply": ""}, 502, "no answer"),
])
def test_bad_replies_are_refunded(make, client_kwargs, status, text):
    client, fake = make()
    fake["client"] = FakeClaude(**client_kwargs)
    r = scan(client)
    assert r.status_code == status and text in r.json()["detail"]["message"]
    assert r.json()["detail"]["quota"]["used"] == 0


# ---- input checks (before any scan is used) ------------------------------------------

@pytest.mark.parametrize("images,status", [
    ([], 422),                                                              # no photos
    ([{"media_type": "image/jpeg", "data": JPEG}] * 4, 422),                # too many
    ([{"media_type": "image/gif", "data": JPEG}], 422),                     # type not allowed
    ([{"media_type": "image/jpeg", "data": "!!!not base64"}], 400),
    ([{"media_type": "image/jpeg", "data": PNG}], 415),                     # content doesn't match
    ([{"media_type": "image/jpeg", "data": base64.b64encode(b"\xff\xd8\xff" + b"0" * (5 * 1024 * 1024)).decode()}], 413),
])
def test_bad_photos_rejected_without_using_a_scan(make, images, status):
    client, fake = make()
    r = client.post("/scan", json={"images": images}, headers=auth_headers(client, DEV))
    assert r.status_code == status
    assert fake["client"].calls == []
    assert client.get("/scan/quota", headers=auth_headers(client, DEV)).json()["used"] == 0


def test_invalid_context_rejected(make):
    client, _ = make()
    assert scan(client, context={"location_type": "moon"}).status_code == 422


def test_sign_in_required(make):
    client, _ = make()
    assert client.post("/scan", json={"images": [{"media_type": "image/jpeg", "data": JPEG}]}).status_code == 401


def test_default_client_reads_tidecut_key(monkeypatch):
    from tidecut import scanner
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("TIDECUT_ANTHROPIC_API_KEY", "sk-test-not-real")
    assert scanner.default_client().api_key == "sk-test-not-real"


def test_missing_tidecut_key_fails_without_using_a_scan(make, monkeypatch, tmp_path):
    monkeypatch.delenv("TIDECUT_ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-should-be-ignored")
    beaches = tmp_path / "b.json"
    beaches.write_text(json.dumps([{"id": "vero", "name": "Vero", "latitude": 27.6, "longitude": -80.3,
                                    "noaa_station": "8722105", "facing": "E"}]))
    settings = Settings(db_path=str(tmp_path / "k.db"), beaches_file=str(beaches), refresh_on_start=False,
                        photos_dir=str(tmp_path / "photos"))
    client = TestClient(create_app(settings))  # real default client factory
    r = scan(client)
    assert r.status_code == 503
    assert "isn't set up yet" in r.json()["detail"]["message"]
    assert r.json()["detail"]["quota"]["used"] == 0


# ---- Tidecut Pro ----------------------------------------------------------------

def test_pro_device_has_unlimited_scans(make):
    client, fake = make(pro_devices={DEV})
    for _ in range(5):
        r = scan(client)
        assert r.status_code == 200
    q = r.json()["quota"]
    assert q["pro"] is True and q["limit"] is None and q["remaining"] is None and q["used"] == 5


def test_quota_endpoint_reports_pro(make):
    client, _ = make(pro_devices={DEV})
    q = client.get("/scan/quota", headers=auth_headers(client, DEV)).json()
    assert q["pro"] is True and q["limit"] is None
    q = client.get("/scan/quota", headers=auth_headers(client, "device-bbbb-2222")).json()
    assert q["pro"] is False and q["limit"] == 3 and q["remaining"] == 3


def test_subscribing_after_the_free_limit_unlocks_scans(make):
    client, fake = make()
    for _ in range(3):
        assert scan(client).status_code == 200
    r = scan(client)
    assert r.status_code == 402
    assert "Tidecut Pro" in r.json()["detail"]["message"]
    fake["pro"].devices.add(DEV)
    assert scan(client).status_code == 200


def test_failed_pro_scan_is_refunded(make):
    client, fake = make(pro_devices={DEV})
    fake["client"] = FakeClaude(stop_reason="refusal")
    r = scan(client)
    assert r.status_code == 422
    assert r.json()["detail"]["quota"] == {**r.json()["detail"]["quota"], "used": 0, "pro": True}


def test_result_keeps_numeric_value_range():
    from tidecut.scanner import ScanResult
    r = ScanResult.model_validate({**GOOD, "value_low_usd": 5, "value_high_usd": 8.5})
    assert (r.value_low_usd, r.value_high_usd) == (5, 8.5)


def test_paused_search_is_resumed_and_last_text_is_the_answer(make):
    client, fake = make()
    search = SimpleNamespace(type="server_tool_use", id="srv_1", name="web_search")
    fake["client"] = FakeClaude(script=[
        ("pause_turn", [SimpleNamespace(type="text", text="Checking silver spot price."), search]),
        ("end_turn", [SimpleNamespace(type="text", text="Found it."),
                      SimpleNamespace(type="text", text=json.dumps(GOOD))]),
    ])
    r = scan(client)
    assert r.status_code == 200, r.text
    assert r.json()["result"]["identification"] == GOOD["identification"]
    calls = fake["client"].calls
    assert len(calls) == 2
    # Resumed by sending the paused turn back unchanged, with no extra user message, in the same container.
    assert [m["role"] for m in calls[1]["messages"]] == ["user", "assistant"]
    assert calls[1]["container"] == "cntr_1"


def test_schema_failure_is_retried_once_then_reported(make):
    client, fake = make()
    fake["client"] = FakeClaude(script=[("schema_enforcement_failed", [])])
    assert scan(client).status_code == 200
    assert len(fake["client"].calls) == 2

    fake["client"] = FakeClaude(script=[("schema_enforcement_failed", []), ("schema_enforcement_failed", [])])
    r = scan(client)
    assert r.status_code == 502 and r.json()["detail"]["quota"]["used"] == 1


def test_web_search_can_be_turned_off(make, monkeypatch):
    client, fake = make()
    from tidecut import scanner
    from tidecut.config import Settings
    off = Settings(scan_web_search=False)
    scanner.call_claude(fake["client"], "sys", [scanner.ScanImage(media_type="image/jpeg", data=JPEG)], off)
    assert "tools" not in fake["client"].calls[-1]


def test_language_instruction():
    from tidecut.scanner import language_instruction

    assert language_instruction(None) == ""
    assert language_instruction("en") == ""
    assert language_instruction("xx") == ""
    line = language_instruction("fr")
    assert "French" in line and "JSON keys" in line
