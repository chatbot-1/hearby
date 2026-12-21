"""Presence and rate limits behave the same in memory and in Redis (fakeredis), and Redis is optional."""

import logging
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

fakeredis = pytest.importorskip("fakeredis")
import redis  # noqa: E402
from flask import Flask  # noqa: E402

from app import presence as presence_mod  # noqa: E402
from app.errors import ApiError  # noqa: E402
from app.presence import MemoryPresence, RedisPresence, presence  # noqa: E402
from app.security import MemoryRateLimiter, RedisRateLimiter, limiter  # noqa: E402

UNREACHABLE = "redis://127.0.0.1:1/0"


def fake_client(connected: bool = True):
    server = fakeredis.FakeServer()
    server.connected = connected
    return fakeredis.FakeRedis(server=server, decode_responses=True)


@pytest.fixture(params=["memory", "redis"])
def store(request):
    return MemoryPresence() if request.param == "memory" else RedisPresence(fake_client())


@pytest.fixture(params=["memory", "redis"])
def rl(request):
    return MemoryRateLimiter() if request.param == "memory" else RedisRateLimiter(fake_client())


@pytest.fixture
def restore_stores():
    saved = presence.store, limiter.store
    yield
    presence.store, limiter.store = saved


def flask_app(**config):
    app = Flask("stores_test")
    app.config.update(config)
    return app


# Presence


def test_put_get_remove(store):
    soon = time.time() + 60
    assert store.put("u1", "cellA", soon) == "cellA"
    assert store.get("u1") == "cellA"
    assert store.in_cells({"cellA"}) == [("u1", "cellA")]
    assert store.in_cells({"cellB"}) == []
    store.remove("u1")
    assert store.get("u1") is None
    assert store.in_cells({"cellA"}) == []
    store.remove("nobody")  # removing a stranger is fine


def test_in_cells_reads_only_the_given_cells(store):
    soon = time.time() + 60
    store.put("u1", "cellA", soon)
    store.put("u2", "cellB", soon)
    store.put("u3", "cellC", soon)
    assert sorted(store.in_cells({"cellA", "cellB"})) == [("u1", "cellA"), ("u2", "cellB")]
    assert store.in_cells(set()) == []


def test_expired_entries_are_never_returned(store):
    assert store.put("old", "cellA", time.time() - 1) == "cellA"
    assert store.get("old") is None
    store.put("brief", "cellA", time.time() + 0.2)
    store.put("stays", "cellA", time.time() + 60)
    assert sorted(store.in_cells({"cellA"})) == [("brief", "cellA"), ("stays", "cellA")]
    time.sleep(0.3)
    assert store.get("brief") is None
    assert store.in_cells({"cellA"}) == [("stays", "cellA")]


def test_quick_move_keeps_old_cell_and_extends_expiry(store):
    store.put("u1", "cellA", time.time() + 0.2)
    assert store.put("u1", "cellB", time.time() + 60) == "cellA"
    assert store.get("u1") == "cellA"
    assert store.in_cells({"cellB"}) == []
    time.sleep(0.3)  # past the first expiry; the second put extended it
    assert store.get("u1") == "cellA"
    assert store.in_cells({"cellA", "cellB"}) == [("u1", "cellA")]


def test_move_after_delay_clears_old_cell(store, monkeypatch):
    monkeypatch.setattr(presence_mod, "MOVE_DELAY_S", 0.2)
    store.put("u1", "cellA", time.time() + 60)
    time.sleep(0.25)
    assert store.put("u1", "cellB", time.time() + 60) == "cellB"
    assert store.get("u1") == "cellB"
    assert store.in_cells({"cellA"}) == []
    assert store.in_cells({"cellA", "cellB"}) == [("u1", "cellB")]
    if isinstance(store, RedisPresence):
        assert store.r.zscore(store._cell("cellA"), "u1") is None


def test_staying_put_does_not_reset_the_move_clock(store, monkeypatch):
    monkeypatch.setattr(presence_mod, "MOVE_DELAY_S", 0.3)
    store.put("u1", "cellA", time.time() + 60)
    time.sleep(0.2)
    store.put("u1", "cellA", time.time() + 60)
    time.sleep(0.15)  # 0.35s since arriving in cellA, 0.15s since the refresh
    assert store.put("u1", "cellB", time.time() + 60) == "cellB"


def test_expired_entry_does_not_hold_you_back(store):
    store.put("u1", "cellA", time.time() + 0.2)
    time.sleep(0.25)
    assert store.put("u1", "cellB", time.time() + 60) == "cellB"
    assert store.in_cells({"cellA", "cellB"}) == [("u1", "cellB")]


def test_redis_stale_memberships_never_leak():
    store = RedisPresence(fake_client())
    store.put("u1", "cellA", time.time() + 60)
    # Leftovers a race could leave: no hash at all, or a hash that points elsewhere.
    store.r.zadd(store._cell("cellA"), {"ghost": time.time() + 60})
    store.r.zadd(store._cell("cellB"), {"u1": time.time() + 60})
    assert store.in_cells({"cellA"}) == [("u1", "cellA")]
    assert store.in_cells({"cellB"}) == []


def test_redis_keys_are_prefixed_and_expire():
    store = RedisPresence(fake_client())
    store.put("u1", "cellA", time.time() + 60)
    assert sorted(store.r.keys("*")) == ["hearby:presence:cell:cellA", "hearby:presence:user:u1"]
    for key in store.r.keys("*"):
        assert 0 < store.r.pttl(key) <= 60_000
    # A later member keeps the cell's set alive; an earlier one doesn't shorten it.
    store.put("u2", "cellA", time.time() + 600)
    store.put("u3", "cellA", time.time() + 30)
    assert store.r.pttl(store._cell("cellA")) > 500_000
    store.remove("u1")
    assert store.r.zscore(store._cell("cellA"), "u1") is None
    assert not store.r.exists(store._user("u1"))


# Rate limits


def test_limit_then_429_with_message(rl):
    for _ in range(3):
        rl.hit("k", 3, 60, "Slow down.")
    with pytest.raises(ApiError) as err:
        rl.hit("k", 3, 60, "Slow down.")
    assert (err.value.status, err.value.code, err.value.message) == (429, "rate_limited", "Slow down.")
    rl.hit("other", 3, 60, "Slow down.")  # keys are separate


def test_window_slides_and_refused_hits_do_not_count(rl):
    rl.hit("k", 2, 0.3, "x")
    time.sleep(0.15)
    rl.hit("k", 2, 0.3, "x")
    for _ in range(3):
        with pytest.raises(ApiError):
            rl.hit("k", 2, 0.3, "x")
    time.sleep(0.2)  # the first hit has left the window, the second hasn't
    rl.hit("k", 2, 0.3, "x")
    with pytest.raises(ApiError):
        rl.hit("k", 2, 0.3, "x")


def test_redis_limiter_keys_are_prefixed_and_expire():
    rl = RedisRateLimiter(fake_client())
    rl.hit("msg:u1", 5, 60, "x")
    assert rl.r.keys("*") == ["hearby:rl:msg:u1"]
    assert 0 < rl.r.ttl("hearby:rl:msg:u1") <= 61


def test_redis_limiter_fails_open(caplog):
    rl = RedisRateLimiter(fake_client(connected=False))
    with caplog.at_level(logging.WARNING, logger="app.security"):
        for _ in range(10):
            rl.hit("k", 1, 60, "x")
    assert len([r for r in caplog.records if "Rate limits are off" in r.message]) == 1


def test_redis_limiter_fails_open_on_raising_client():
    class Down:
        def pipeline(self, *a, **kw):
            raise redis.exceptions.ConnectionError("refused")

    rl = RedisRateLimiter(Down())
    rl.hit("k", 1, 60, "x")
    rl.hit("k", 1, 60, "x")


# Picking the store


def test_no_redis_url_uses_memory(restore_stores):
    app = flask_app(REDIS_URL="")
    presence.init_app(app)
    limiter.init_app(app)
    assert isinstance(presence.store, MemoryPresence)
    assert isinstance(limiter.store, MemoryRateLimiter)


def test_redis_url_uses_redis_and_back(restore_stores, monkeypatch):
    server = fakeredis.FakeServer()
    monkeypatch.setattr(presence_mod.redis.Redis, "from_url", lambda url, **kw: fakeredis.FakeRedis(server=server, **kw))
    app = flask_app(REDIS_URL="redis://example:6379/0")
    presence.init_app(app)
    limiter.init_app(app)
    assert isinstance(presence.store, RedisPresence)
    assert isinstance(limiter.store, RedisRateLimiter)
    assert presence.store.r is limiter.store.r  # one client per app

    assert presence.put("u1", "cellA", time.time() + 60) == "cellA"
    assert presence.get("u1") == "cellA"
    assert presence.in_cells({"cellA"}) == [("u1", "cellA")]
    presence.remove("u1")
    assert presence.get("u1") is None
    limiter.hit("k", 1, 60, "x")
    with pytest.raises(ApiError):
        limiter.hit("k", 1, 60, "x")

    # A later app without Redis goes back to memory.
    plain = flask_app()
    presence.init_app(plain)
    limiter.init_app(plain)
    assert isinstance(presence.store, MemoryPresence)
    assert isinstance(limiter.store, MemoryRateLimiter)


def test_unreachable_redis_falls_back_to_memory(restore_stores, caplog):
    app = flask_app(REDIS_URL=UNREACHABLE)
    with caplog.at_level(logging.WARNING):
        presence.init_app(app)
        limiter.init_app(app)
    assert isinstance(presence.store, MemoryPresence)
    assert isinstance(limiter.store, MemoryRateLimiter)
    warnings = [r for r in caplog.records if "unreachable" in r.message]
    assert len(warnings) == 1  # pinged once, shared by both stores
    assert "127.0.0.1:1/0" in warnings[0].message


def test_create_app_starts_without_redis(restore_stores):
    from app import create_app
    from app.config import Config

    class TestConfig(Config):
        SQLALCHEMY_DATABASE_URI = "sqlite://"
        DEMO_MODE = False
        REDIS_URL = UNREACHABLE

    app = create_app(TestConfig)
    assert app.test_client().get("/api/health").status_code == 200
    assert isinstance(presence.store, MemoryPresence)
    assert isinstance(limiter.store, MemoryRateLimiter)
