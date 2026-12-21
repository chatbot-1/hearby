"""Shared fixtures for the backend tests.

Each test that asks for `app` or `client` gets a fresh Hearby app on its own throwaway SQLite file. Nothing here
reads backend/.env, touches backend/hearby.db, reaches a real Spotify, or sleeps.
"""

import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# app/config.py calls load_dotenv(backend/.env) and reads the environment once, when it is first imported.
# Switch .env loading off and pin a known environment before any test imports the app, so the developer's
# .env and shell (a REDIS_URL, a real Spotify client ID, DEMO_MODE=1) never leak into a test.
import dotenv  # noqa: E402

dotenv.load_dotenv = lambda *args, **kwargs: False
os.environ.update(
    {
        "SECRET_KEY": "test-secret-key",
        "DATABASE_URL": "sqlite://",  # in memory; every test app below gets its own file anyway
        "DEMO_MODE": "0",
        "SPOTIFY_CLIENT_ID": "test-client",
        "FRONTEND_URL": "http://localhost:5173",
        "LASTFM_API_KEY": "",
        "LASTFM_SHARED_SECRET": "",
        "PRODUCTION": "0",
    }
)
for _name in ("REDIS_URL", "RENDER", "RENDER_GIT_COMMIT", "CLIENT_IP_HEADER", "EXTRA_ORIGINS", "DATABASE_SSL"):
    os.environ.pop(_name, None)


# ---------------------------------------------------------------- the app


@pytest.fixture
def app_config():
    """Config overrides for the test app. Override this fixture in a test module to change them."""
    return {}


@pytest.fixture
def app(tmp_path, app_config, monkeypatch):
    from app import create_app
    from app.config import Config
    from app.extensions import db

    _no_sleep(monkeypatch)
    _no_network(monkeypatch)

    settings = {
        "TESTING": True,
        "SECRET_KEY": "test-secret-key",
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{tmp_path / 'hearby-test.db'}",
        "REDIS_URL": "",  # rate limits and radar presence stay in memory
        "DEMO_MODE": False,
        "FRONTEND_URL": "http://localhost:5173",
        "SPOTIFY_CLIENT_ID": "test-client",
        "SPOTIFY_REDIRECT_URI": "http://127.0.0.1:5050/api/auth/spotify/callback",
        "LASTFM_API_KEY": "",
        "LASTFM_SHARED_SECRET": "",
        "LASTFM_CALLBACK_URL": "http://localhost:5173/api/auth/lastfm/callback",
        "PRODUCTION": False,
        "CLIENT_IP_HEADER": "",
        "EXTRA_ORIGINS": [],
        "COMMIT": "",
        **app_config,
    }
    assert str(tmp_path) in settings["SQLALCHEMY_DATABASE_URI"], "tests must never use the real database"
    application = create_app(type("TestConfig", (Config,), settings))
    _reset_memory_state()
    yield application
    _reset_memory_state()
    with application.app_context():
        db.session.remove()
        db.engine.dispose()


@pytest.fixture
def client(app):
    return app.test_client()


# ---------------------------------------------------------------- people


@pytest.fixture
def signup(client):
    """signup(name) -> (auth headers, user id) for a new verified adult."""

    def _signup(name: str, birthdate: str = "1995-01-01") -> tuple[dict, str]:
        res = client.post("/api/auth/signup", json={"name": name, "birthdate": birthdate, "consent": True})
        assert res.status_code == 201, res.get_json()
        body = res.get_json()
        return {"Authorization": f"Bearer {body['token']}"}, body["me"]["id"]

    return _signup


@pytest.fixture
def connect_spotify(app):
    """connect_spotify(user_id, name, **fields): give someone a Spotify account that never expires."""
    from app.extensions import db
    from app.models import SpotifyAccount
    from app.music import spotify

    def _connect(user_id: str, name: str, **fields) -> None:
        row = {
            "spotify_id": "sp_" + name,
            "display_name": name,
            "access_token": "t",
            "expires_at": datetime(2099, 1, 1),
            "scope": spotify.SCOPES,
            **fields,
        }
        with app.app_context():
            db.session.add(SpotifyAccount(user_id=user_id, **row))
            db.session.commit()

    return _connect


@pytest.fixture
def update_user(app):
    """update_user(user_id, **columns): change a User row directly, as if time had passed."""
    from app.extensions import db
    from app.models import User

    def _update(user_id: str, **columns) -> None:
        with app.app_context():
            user = db.session.get(User, user_id)
            for name, value in columns.items():
                setattr(user, name, value)
            db.session.commit()

    return _update


# ---------------------------------------------------------------- a fake Spotify


class FakeResponse:
    """The parts of requests.Response that app.music.spotify reads."""

    def __init__(self, status: int, body=None):
        self.status_code = status
        self._body = body
        self.headers = {"content-type": "application/json"} if body is not None else {}
        self.text = json.dumps(body) if body is not None else ""

    def json(self):
        return self._body


class FakeSpotify:
    Response = FakeResponse

    def __init__(self, monkeypatch):
        self._monkeypatch = monkeypatch

    def install(self, handler):
        """Send every Spotify Web API call to handler(acc, method, path, **kwargs) -> FakeResponse."""
        from app.music import spotify

        self._monkeypatch.setattr(spotify, "_call", handler)
        return handler


@pytest.fixture
def fake_spotify(monkeypatch):
    return FakeSpotify(monkeypatch)


# ---------------------------------------------------------------- isolation helpers


class _TimeWithoutSleep:
    """The time module, except sleep() returns at once."""

    def __getattr__(self, name):
        return getattr(time, name)

    @staticmethod
    def sleep(_seconds):
        return None


def _no_sleep(monkeypatch) -> None:
    from app.music import nowplaying, spotify

    for module in (nowplaying, spotify):
        monkeypatch.setattr(module, "time", _TimeWithoutSleep())


def _no_network(monkeypatch) -> None:
    """Anything that slips past the fake Spotify fails like an offline network instead of going out."""
    import requests

    def _offline(self, method, url, *args, **kwargs):
        raise requests.ConnectionError(f"network is off in tests: {method} {url}")

    monkeypatch.setattr(requests.sessions.Session, "request", _offline)


def _empty_in_memory(store, depth: int = 0) -> None:
    """Empty an in-process store whatever wraps it: a reset() method, or the dicts inside a facade's store."""
    if store is None or depth > 3:
        return
    reset = getattr(store, "reset", None)
    if callable(reset):
        try:
            reset()
        except TypeError:
            pass
    for name in ("_hits", "_entries"):
        held = getattr(store, name, None)
        if hasattr(held, "clear"):
            held.clear()
    for name in ("store", "_store", "backend", "_backend"):
        inner = getattr(store, name, None)
        if inner is not None and inner is not store:
            _empty_in_memory(inner, depth + 1)


def _reset_memory_state() -> None:
    """Rate limits, radar presence and cached follow-on songs live in module globals that outlast an app."""
    from app import presence, security
    from app.music import spotify

    _empty_in_memory(getattr(security, "limiter", None))
    _empty_in_memory(getattr(presence, "presence", None))
    follow_on = getattr(spotify, "_FOLLOW_ON", None)
    if hasattr(follow_on, "clear"):
        follow_on.clear()
