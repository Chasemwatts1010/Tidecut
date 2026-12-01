"""Run the whole suite on Postgres too: set TIDECUT_TEST_DATABASE_URL to an empty database
you can create schemas in, e.g.

    TIDECUT_TEST_DATABASE_URL=postgresql://tidecut:tidecut@localhost:5432/tidecut_test pytest

Every SQLite path a test uses is swapped for its own fresh Postgres schema, dropped after
the test. Tests marked sqlite_only (upgrading old SQLite files) are skipped then.
"""

import hashlib
import os

import pytest

from tidecut import db as dbmod

PG = os.environ.get("TIDECUT_TEST_DATABASE_URL")


def pytest_configure(config):
    config.addinivalue_line("markers", "sqlite_only: needs a SQLite file (skipped on Postgres)")


def pytest_collection_modifyitems(config, items):
    if PG:
        skip = pytest.mark.skip(reason="SQLite only")
        for item in items:
            if "sqlite_only" in item.keywords:
                item.add_marker(skip)


if PG:
    import psycopg

    _created: list = []
    _schemas: set = set()
    _orig_init = dbmod.Database.__init__

    def _init(self, location):
        if not dbmod.is_postgres_url(location):
            schema = "t_" + hashlib.sha1(location.encode()).hexdigest()[:16]
            with psycopg.connect(PG, autocommit=True) as c:
                c.execute(f"CREATE SCHEMA IF NOT EXISTS {schema}")
            _schemas.add(schema)
            sep = "&" if "?" in PG else "?"
            location = f"{PG}{sep}options=-csearch_path%3D{schema}"
        _orig_init(self, location)
        _created.append(self)

    dbmod.Database.__init__ = _init

    @pytest.fixture(autouse=True)
    def _postgres_cleanup():
        yield
        while _created:
            _created.pop().close()
        if _schemas:
            with psycopg.connect(PG, autocommit=True) as c:
                for schema in _schemas:
                    c.execute(f"DROP SCHEMA IF EXISTS {schema} CASCADE")
            _schemas.clear()
