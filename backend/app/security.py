"""Bearer-token sessions, the auth decorator, and a small in-memory rate limiter."""

import hashlib
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import timedelta
from functools import wraps

from flask import g, request

from .errors import ApiError
from .extensions import db
from .models import Session, User
from .util import utcnow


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


class RateLimiter:
    """Sliding-window limits kept in memory. Swap for Redis when running several workers."""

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


limiter = RateLimiter()
