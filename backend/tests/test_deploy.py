"""Going live: CORS for the web app's own address, the visitor's address behind a proxy, production refusals,
the quick start-up, and settings for a hosted MySQL/TiDB database."""

import importlib

import pytest
from flask import Flask
from sqlalchemy import event, text

FRONTEND = "http://localhost:5173"
SIGNUP = {"name": "Party", "birthdate": "1990-01-01", "consent": True}


def _preflight(client, origin, path="/api/me"):
    return client.open(
        path,
        method="OPTIONS",
        headers={"Origin": origin, "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization"},
    )


# ---------------------------------------------------------------- CORS


def test_preflight_from_the_web_app_is_allowed(client):
    res = _preflight(client, FRONTEND)
    assert res.status_code == 200
    assert res.headers["Access-Control-Allow-Origin"] == FRONTEND
    assert "Authorization" in res.headers["Access-Control-Allow-Headers"]
    assert "DELETE" in res.headers["Access-Control-Allow-Methods"]
    assert "Origin" in res.headers["Vary"]


def test_other_sites_get_no_cors_headers(client):
    res = _preflight(client, "https://evil.example")
    assert "Access-Control-Allow-Origin" not in res.headers
    res = client.get("/api/me", headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in res.headers


def test_errors_carry_cors_headers_so_the_app_can_read_them(client):
    res = client.get("/api/me", headers={"Origin": FRONTEND})
    assert res.status_code == 401
    assert res.headers["Access-Control-Allow-Origin"] == FRONTEND
    assert res.get_json()["error"]["code"]


def test_no_origin_means_no_cors_headers(client):
    res = client.get("/api/health")
    assert "Access-Control-Allow-Origin" not in res.headers


class TestExtraOrigins:
    @pytest.fixture
    def app_config(self):
        return {"FRONTEND_URL": "https://hearby.pages.dev", "EXTRA_ORIGINS": ["https://preview.hearby.pages.dev"]}

    def test_extra_origins_are_allowed_too(self, client):
        for origin in ("https://hearby.pages.dev", "https://preview.hearby.pages.dev"):
            assert _preflight(client, origin).headers.get("Access-Control-Allow-Origin") == origin
        assert "Access-Control-Allow-Origin" not in _preflight(client, FRONTEND).headers


def test_health_answers_without_touching_the_database(app, client):
    from app.extensions import db

    queries = []
    with app.app_context():
        engine = db.engine
    listener = lambda *args, **kwargs: queries.append(args[2])  # noqa: E731
    event.listen(engine, "before_cursor_execute", listener)
    try:
        res = client.get("/api/health", headers={"Origin": FRONTEND})
    finally:
        event.remove(engine, "before_cursor_execute", listener)
    assert res.status_code == 200 and res.get_json() == {"ok": True}
    assert res.headers["Cache-Control"] == "no-store"
    assert res.headers["Access-Control-Allow-Origin"] == FRONTEND
    assert queries == []


def test_health_names_the_commit_render_runs(app, client):
    """The GitHub workflow waits for this to match the pushed commit before calling the deploy done."""
    app.config["COMMIT"] = "0123456789abcdef0123456789abcdef01234567"
    res = client.get("/api/health")
    assert res.get_json() == {"ok": True, "commit": "0123456789abcdef0123456789abcdef01234567"}
    assert res.headers["Cache-Control"] == "no-store"


# ---------------------------------------------------------------- the visitor's address


class TestBehindAProxy:
    @pytest.fixture
    def app_config(self):
        return {"CLIENT_IP_HEADER": "X-Forwarded-For"}

    def test_a_shared_wifi_gets_sixty_signups_and_other_visitors_are_unaffected(self, client):
        from app.api.auth import SIGNUP_LIMIT

        party = {"X-Forwarded-For": "203.0.113.7, 10.0.0.1"}
        for _ in range(SIGNUP_LIMIT):
            assert client.post("/api/auth/signup", json=SIGNUP, headers=party).status_code == 201
        refused = client.post("/api/auth/signup", json=SIGNUP, headers=party)
        assert refused.status_code == 429
        assert refused.get_json()["error"]["code"] == "rate_limited"
        # The proxy's own address (the last entry) is not the key, so a different visitor still gets in.
        other = {"X-Forwarded-For": "198.51.100.9, 10.0.0.1"}
        assert client.post("/api/auth/signup", json=SIGNUP, headers=other).status_code == 201


def test_without_a_proxy_the_header_is_ignored(client):
    """Locally nothing sits in front of the API, so a made-up X-Forwarded-For must not dodge the limit."""
    from app.api.auth import SIGNUP_LIMIT

    for i in range(SIGNUP_LIMIT):
        res = client.post("/api/auth/signup", json=SIGNUP, headers={"X-Forwarded-For": f"192.0.2.{i}"})
        assert res.status_code == 201
    res = client.post("/api/auth/signup", json=SIGNUP, headers={"X-Forwarded-For": "192.0.2.250"})
    assert res.status_code == 429


# ---------------------------------------------------------------- production refusals


def _production_app(**config):
    from app import _check_production

    app = Flask("check")
    app.config.update(PRODUCTION=True, FRONTEND_URL="https://hearby.pages.dev", **config)
    _check_production(app)
    return app


LONG_KEY = "k" * 43
MYSQL = "mysql+pymysql://u:p@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/hearby"


@pytest.mark.parametrize("key", ["", "dev-only-change-me", "change-me", "short-but-not-default"])
def test_production_refuses_a_placeholder_or_short_secret_key(key):
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        _production_app(SECRET_KEY=key, SQLALCHEMY_DATABASE_URI=MYSQL)


def test_production_refuses_sqlite():
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        _production_app(SECRET_KEY=LONG_KEY, SQLALCHEMY_DATABASE_URI="sqlite:///hearby.db")


def test_production_starts_with_a_real_key_and_database():
    _production_app(SECRET_KEY=LONG_KEY, SQLALCHEMY_DATABASE_URI=MYSQL)


def test_create_app_runs_the_production_check(tmp_path):
    from app import create_app
    from app.config import Config

    settings = {"PRODUCTION": True, "SECRET_KEY": "change-me", "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp_path / 'x.db'}"}
    with pytest.raises(RuntimeError, match="won't start in production"):
        create_app(type("ProdConfig", (Config,), settings))


def test_local_development_still_starts_with_the_dev_key(app):
    assert app.config["SECRET_KEY"]  # the conftest app is not production, and it started


def test_render_means_production_with_demo_off(monkeypatch):
    import app.config as config

    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("PRODUCTION", raising=False)
    monkeypatch.delenv("DEMO_MODE", raising=False)
    monkeypatch.delenv("CLIENT_IP_HEADER", raising=False)
    try:
        fresh = importlib.reload(config)
        assert fresh.Config.PRODUCTION is True
        assert fresh.Config.DEMO_MODE is False
        assert fresh.Config.CLIENT_IP_HEADER == "X-Forwarded-For"
    finally:
        monkeypatch.undo()
        importlib.reload(config)


# ---------------------------------------------------------------- quick start-up


def _boot(tmp_path):
    from app import create_app
    from app.config import Config

    settings = {"TESTING": True, "SECRET_KEY": "test-secret-key", "DEMO_MODE": False, "REDIS_URL": "",
                "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp_path / 'boot.db'}"}
    app = create_app(type("BootConfig", (Config,), settings))
    with app.app_context():
        from app.extensions import db

        db.session.remove()
        db.engine.dispose()
    return app


def test_restart_with_the_same_schema_skips_the_setup(tmp_path, monkeypatch):
    import app as hearby

    calls = []
    real = hearby._add_missing_columns
    monkeypatch.setattr(hearby, "_add_missing_columns", lambda: (calls.append(1), real())[1])

    _boot(tmp_path)
    assert calls == [1], "a new database is set up in full"
    _boot(tmp_path)
    assert calls == [1], "a restart with nothing new skips create_all and the column check"

    monkeypatch.setattr(hearby, "SETUP_STEPS", hearby.SETUP_STEPS + 1)
    _boot(tmp_path)
    assert calls == [1, 1], "a changed schema or setup step runs the setup again"


def test_a_database_from_before_the_meta_table_is_set_up_and_remembered(tmp_path, monkeypatch):
    import app as hearby
    from app.extensions import db

    app = _boot(tmp_path)
    with app.app_context():
        db.session.execute(text("DROP TABLE hearby_meta"))
        db.session.commit()
        db.session.remove()
        db.engine.dispose()

    calls = []
    real = hearby._add_missing_columns
    monkeypatch.setattr(hearby, "_add_missing_columns", lambda: (calls.append(1), real())[1])
    app = _boot(tmp_path)
    assert calls == [1]
    with app.app_context():
        stored = db.session.execute(text("SELECT value FROM hearby_meta WHERE name = 'schema'")).scalar()
        assert stored == hearby._schema_fingerprint(db.engine.dialect)
        db.session.remove()
        db.engine.dispose()


def test_a_new_column_still_gets_added_on_the_next_start(tmp_path):
    """The skip must never hide a schema change: drop a column the code expects and it comes back."""
    import app as hearby
    from app.extensions import db

    app = _boot(tmp_path)
    with app.app_context():
        db.session.execute(text("ALTER TABLE users DROP COLUMN np_next_art"))
        # The stored fingerprint still matches the code, so pretend the code changed, as it would with a new column.
        db.session.execute(text("UPDATE hearby_meta SET value = 'old' WHERE name = 'schema'"))
        db.session.commit()
        db.session.remove()
        db.engine.dispose()
    app = _boot(tmp_path)
    with app.app_context():
        from sqlalchemy import inspect

        assert "np_next_art" in {c["name"] for c in inspect(db.engine).get_columns("users")}
        db.session.remove()
        db.engine.dispose()
    assert hearby.SETUP_STEPS >= 1


# ---------------------------------------------------------------- a hosted MySQL / TiDB database


def test_mysql_urls_get_the_driver_and_utf8mb4():
    from app.config import database_url

    assert database_url("mysql://u:p@h:4000/hearby") == "mysql+pymysql://u:p@h:4000/hearby?charset=utf8mb4"
    assert database_url("mysql+pymysql://u:p@h/hearby?charset=latin1").endswith("charset=latin1")
    assert database_url("mysql://u:p%40ss@h/db").startswith("mysql+pymysql://u:p%40ss@h/db")  # password kept as typed
    assert database_url("").startswith("sqlite:///")
    assert database_url("sqlite:///x.db") == "sqlite:///x.db"


def test_remote_mysql_gets_tls_and_short_lived_connections():
    import certifi

    from app.config import engine_options

    remote = engine_options("mysql+pymysql://u:p@gateway01.ap-southeast-1.prod.aws.tidbcloud.com:4000/hearby")
    assert remote["pool_pre_ping"] is True
    assert remote["pool_recycle"] < 300
    assert remote["connect_args"] == {"ssl": {"ca": certifi.where()}}

    assert "connect_args" not in engine_options("mysql+pymysql://u:p@127.0.0.1:3306/hearby")
    assert "connect_args" in engine_options("mysql+pymysql://u:p@127.0.0.1:3306/hearby", "on")
    assert "connect_args" not in engine_options("mysql+pymysql://u:p@db.example.com/hearby", "off")
    assert "connect_args" not in engine_options("mysql+pymysql://u:p@db.example.com/hearby?ssl_ca=/etc/ca.pem")
    assert engine_options("sqlite:///x.db") == {"pool_pre_ping": True}


def test_every_table_compiles_for_mysql_with_microsecond_times():
    from sqlalchemy.dialects import mysql
    from sqlalchemy.schema import CreateIndex, CreateTable

    from app import models  # noqa: F401
    from app.extensions import db

    ddl = ""
    for table in db.metadata.sorted_tables:
        ddl += str(CreateTable(table).compile(dialect=mysql.dialect()))
        for index in table.indexes:
            str(CreateIndex(index).compile(dialect=mysql.dialect()))
    assert "DATETIME(6)" in ddl
    assert "DATETIME NOT NULL" not in ddl and "DATETIME," not in ddl
    assert "hearby_meta" in ddl
