"""Deployment pieces: migrations, Postgres placeholders, /health, the cron job, render.yaml."""

import json
from pathlib import Path

import pytest
import respx
import yaml
from fastapi.testclient import TestClient

from tidecut import jobs
from tidecut.api import create_app
from tidecut.config import Settings
from tidecut.db import MIGRATIONS, Database, to_pyformat, upsert

from .test_service import mock_all

ROOT = Path(__file__).resolve().parent.parent


def test_migrations_run_once_and_are_recorded(tmp_path):
    path = str(tmp_path / "m.db")
    db = Database(path)
    assert db.applied_migrations() == [v for v, _, _ in MIGRATIONS]
    assert Database(path).migrate() == []  # second start: nothing to do


def test_migration_versions_are_unique_and_increasing():
    versions = [v for v, _, _ in MIGRATIONS]
    assert versions == sorted(set(versions)) and versions[0] == 1


def test_placeholders_for_postgres():
    assert to_pyformat("SELECT * FROM t WHERE a=? AND b=:name") == "SELECT * FROM t WHERE a=%s AND b=%(name)s"
    assert to_pyformat("SELECT 'what?' , '50%', x % 2") == "SELECT 'what?' , '50%%', x %% 2"
    assert to_pyformat("SELECT '12:30'") == "SELECT '12:30'"


def test_upsert_replaces_a_row(tmp_path):
    db = Database(str(tmp_path / "u.db"))
    sql = upsert("meta", ["key", "value"], ["key"])
    with db.connect() as conn:
        conn.execute(sql, ("k", "one"))
        conn.execute(sql, ("k", "two"))
        assert [tuple(r.values()) for r in conn.execute("SELECT key, value FROM meta")] == [("k", "two")]


def test_rows_read_by_name_or_position(tmp_path):
    db = Database(str(tmp_path / "r.db"))
    with db.connect() as conn:
        row = conn.execute("SELECT 7 AS n, 'x' AS s").fetchone()
    assert row["n"] == 7 and row[0] == 7 and row[1] == "x"


def settings_for(tmp_path, **over):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "test-beach", "name": "Test Beach", "latitude": 26.7, "longitude": -80.03,
                                    "noaa_station": "8722670", "facing": "E"}]))
    base = {"db_path": str(tmp_path / "t.db"), "beaches_file": str(beaches), "refresh_on_start": False,
            "http_retries": 1, "photos_dir": str(tmp_path / "p")}
    return Settings(**{**base, **over})


def test_health_is_503_when_the_database_is_down(tmp_path):
    with TestClient(create_app(settings_for(tmp_path))) as client:
        ok = client.get("/health")
        assert ok.status_code == 200 and ok.json()["database"] is True
        client.app.state.accounts.db.ping = lambda: False
        down = client.get("/health")
    assert down.status_code == 503 and down.json() == {"status": "down", "database": False, "problems": []}


def test_web_service_can_leave_refreshing_to_the_cron_job(tmp_path, caplog):
    caplog.set_level("INFO")
    with TestClient(create_app(settings_for(tmp_path, scheduler=False, refresh_on_start=True))):
        pass
    assert "refreshes come from the cron job" in caplog.text


def test_cron_job_refreshes_due_beaches_then_sends_alerts(tmp_path, monkeypatch):
    settings = settings_for(tmp_path)
    monkeypatch.setattr(jobs, "Settings", lambda: settings)
    ran = []
    monkeypatch.setattr(jobs.StormAlerter, "run", lambda self, now=None: ran.append(True) or [])

    async def no_stations(self, client=None):
        return None
    monkeypatch.setattr(jobs.StationIndex, "ensure", no_stations)
    with respx.mock as router:
        mock_all(router)
        jobs.main()
        calls = router.routes[0].call_count
        jobs.main()  # run again right away: everything is fresh, nothing downloaded
        assert router.routes[0].call_count == calls == 1
    assert ran == [True, True]
    db = Database(settings.db_path)
    assert set(db.statuses("test-beach")) == {"tides", "marine", "weather"}


def test_cron_job_fails_only_when_everything_failed(tmp_path, monkeypatch):
    settings = settings_for(tmp_path, storm_alerts=False)
    monkeypatch.setattr(jobs, "Settings", lambda: settings)

    async def no_stations(self, client=None):
        return None
    monkeypatch.setattr(jobs.StationIndex, "ensure", no_stations)
    with respx.mock as router:
        mock_all(router, noaa=respx.MockResponse(500), marine=respx.MockResponse(500), forecast=respx.MockResponse(500))
        with pytest.raises(SystemExit) as e:
            jobs.main()
    assert e.value.code == 1


# ---- render.yaml -------------------------------------------------------------------------

def test_render_blueprint():
    bp = yaml.safe_load((ROOT / "render.yaml").read_text())
    web = next(s for s in bp["services"] if s["type"] == "web")
    cron = next(s for s in bp["services"] if s["type"] == "cron")
    db = bp["databases"][0]
    assert web["runtime"] == cron["runtime"] == "python"
    assert web["healthCheckPath"] == "/health"
    assert "--port $PORT" in web["startCommand"] and "--factory" in web["startCommand"]
    assert cron["startCommand"] == "python -m tidecut.jobs"
    assert len(cron["schedule"].split()) == 5

    def env(service):
        out = {}
        for e in service["envVars"]:
            if "fromGroup" in e:
                group = next(g for g in bp["envVarGroups"] if g["name"] == e["fromGroup"])
                out.update({g["key"]: g for g in group["envVars"]})
            else:
                out[e["key"]] = e
        return out
    for service in (web, cron):
        e = env(service)
        assert e["DATABASE_URL"]["fromDatabase"] == {"name": db["name"], "property": "connectionString"}
        # Secrets are never written in the file: the dashboard asks for them.
        for key in ("TIDECUT_ANTHROPIC_API_KEY", "TIDECUT_REVENUECAT_SECRET_KEY", "TIDECUT_S3_ACCESS_KEY_ID",
                    "TIDECUT_S3_SECRET_ACCESS_KEY"):
            if key in e:
                assert e[key] == {"key": key, "sync": False}, key
    assert env(web)["TIDECUT_SCHEDULER"]["value"] == "0"
    # sync: false can't be used inside an environment group (Render ignores it there).
    for g in bp.get("envVarGroups", []):
        assert all("sync" not in e for e in g["envVars"]), g["name"]
    assert (ROOT / ".python-version").read_text().strip()
