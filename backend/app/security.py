"""Bearer-token sessions, the auth decorator, and a sliding-window rate limiter."""

import hashlib
import logging
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import timedelta
from functools import wraps

from flask import current_app, g, request

from .errors import ApiError
from .extensions import db
from .models import Session, User
from .presence import redis, redis_client
from .util import utcnow

log = logging.getLogger(__name__)


def client_ip() -> str:
    """The visitor's address. Behind a proxy, the first address in CLIENT_IP_HEADER is the visitor's."""
    header = current_app.config.get("CLIENT_IP_HEADER")
    if header:
        first = request.headers.get(header, "").split(",")[0].strip()
        if first:
            return first[:64]
    return request.remote_addr or "unknown"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(user: User) -> str:
    token = secrets.token_urlsafe(32)
    db.session.add(Session(token_hash=hash_token(token), user_id=user.id))
    return token


def _bearer() -> str | None:
    header = request.headers.get("Authorization", "")
    if header.startswith("Bearer "):
        return header[7:].strip() or None
    return None


def current_user() -> User | None:
    token = _bearer()
    if not token:
        return None
    sess = db.session.get(Session, hash_token(token))
    if not sess:
        return None
    now = utcnow()
    if now - sess.last_seen_at > timedelta(minutes=5):
        sess.last_seen_at = now
        db.session.commit()
    return db.session.get(User, sess.user_id)


def end_session() -> None:
    token = _bearer()
    if token:
        Session.query.filter_by(token_hash=hash_token(token)).delete()
        db.session.commit()


def auth_required(verified: bool = True):
    """Require a signed-in user. With verified=True they must also have passed the 18+ check."""

    def deco(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            user = current_user()
            if not user:
                raise ApiError(401, "unauthorized", "Sign in to continue.")
            if verified and not user.age_verified:
                raise ApiError(403, "age_unverified", "Confirm your age to use Hearby.")
            g.user = user
            return fn(*args, **kwargs)

        return wrapper

    return deco


class MemoryRateLimiter:
    """Sliding-window limits kept in this process."""

    def __init__(self):
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window_s: int, message: str) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > window_s:
                q.popleft()
            if len(q) >= limit:
                raise ApiError(429, "rate_limited", message)
            q.append(now)


class RedisRateLimiter:
    """The same window in Redis, shared by every worker. Lets requests through while Redis is down."""

    PREFIX = "hearby:rl:"

    def __init__(self, client):
        self.r = client
        self._warned_at = 0.0

    def hit(self, key: str, limit: int, window_s: int, message: str) -> None:
        k = self.PREFIX + key
        now = time.time()
        member = f"{now:.6f}:{secrets.token_hex(4)}"
        try:
            p = self.r.pipeline()
            p.zremrangebyscore(k, "-inf", f"({now - window_s}")
            p.zadd(k, {member: now})
            p.zcard(k)
            p.expire(k, int(window_s) + 1)
            count = p.execute()[2]
            if count > limit:
                self.r.zrem(k, member)  # a refused hit doesn't count, same as in memory
        except (redis.RedisError, OSError) as err:
            if now - self._warned_at > 60:
                self._warned_at = now
                log.warning("Rate limits are off until Redis is back: %s", err)
            return
        if count > limit:
            raise ApiError(429, "rate_limited", message)


class RateLimiter:
    """What the routes call. create_app() picks the store: Redis when REDIS_URL works, else memory."""

    def __init__(self):
        self.store = MemoryRateLimiter()

    def init_app(self, app) -> None:
        client = redis_client(app)
        if client is not None:
            self.store = RedisRateLimiter(client)
        elif not isinstance(self.store, MemoryRateLimiter):
            self.store = MemoryRateLimiter()

    def hit(self, key: str, limit: int, window_s: int, message: str) -> None:
        self.store.hit(key, limit, window_s, message)


limiter = RateLimiter()
