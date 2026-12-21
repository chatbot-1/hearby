"""Who is visible, and in which coarse cell. Entries expire on their own.

Kept in this process by default. With REDIS_URL set it lives in Redis instead, so every
worker sees the same radar and a restart doesn't empty it.
"""

import threading
import time

try:
    import redis
except ImportError:  # only needed when REDIS_URL is set
    redis = None

# A cell change is accepted at most this often, so the radar lags real movement.
MOVE_DELAY_S = 120


def redis_client(app):
    """The app's Redis client, or None when REDIS_URL is unset or Redis can't be reached."""
    url = app.config.get("REDIS_URL")
    if not url:
        return None
    if "hearby_redis" not in app.extensions:
        app.extensions["hearby_redis"] = _connect(app, url)
    return app.extensions["hearby_redis"]


def _connect(app, url: str):
    fallback = "Keeping the radar and rate limits in memory."
    if redis is None:
        app.logger.warning("REDIS_URL is set but the redis package isn't installed. %s", fallback)
        return None
    try:
        client = redis.Redis.from_url(url, decode_responses=True, socket_connect_timeout=2, socket_timeout=2)
        client.ping()
        return client
    except (redis.RedisError, OSError, ValueError) as err:
        app.logger.warning("Redis at %s is unreachable (%s). %s", url.rsplit("@", 1)[-1], err, fallback)
        return None


class MemoryPresence:
    def __init__(self):
        self._lock = threading.Lock()
        self._entries: dict[str, dict] = {}

    def put(self, user_id: str, cell: str, expires_at: float) -> str:
        now = time.time()
        with self._lock:
            cur = self._entries.get(user_id)
            if cur and cur["cell"] != cell and now - cur["moved_at"] < MOVE_DELAY_S and cur["expires_at"] > now:
                cur["expires_at"] = expires_at
                return cur["cell"]
            moved_at = cur["moved_at"] if cur and cur["cell"] == cell else now
            self._entries[user_id] = {"cell": cell, "expires_at": expires_at, "moved_at": moved_at}
            return cell

    def remove(self, user_id: str) -> None:
        with self._lock:
            self._entries.pop(user_id, None)

    def get(self, user_id: str) -> str | None:
        with self._lock:
            e = self._entries.get(user_id)
            return e["cell"] if e and e["expires_at"] > time.time() else None

    def in_cells(self, cells: set[str]) -> list[tuple[str, str]]:
        now = time.time()
        with self._lock:
            for uid in [u for u, e in self._entries.items() if e["expires_at"] <= now]:
                del self._entries[uid]
            return [(uid, e["cell"]) for uid, e in self._entries.items() if e["cell"] in cells]


class RedisPresence:
    """The same rules in Redis: a hash per user that expires with them, and a set per cell scored by expiry.

    The client must decode responses to str.
    """

    PREFIX = "hearby:presence:"

    def __init__(self, client):
        self.r = client

    def _user(self, user_id: str) -> str:
        return f"{self.PREFIX}user:{user_id}"

    def _cell(self, cell: str) -> str:
        return f"{self.PREFIX}cell:{cell}"

    def put(self, user_id: str, cell: str, expires_at: float) -> str:
        key = self._user(user_id)
        with self.r.pipeline() as p:
            while True:
                try:
                    p.watch(key)  # retried if the same user writes in between
                    cur = p.hgetall(key)
                    now = time.time()
                    if cur and cur["cell"] != cell and now - float(cur["moved_at"]) < MOVE_DELAY_S and float(cur["expires_at"]) > now:
                        cell, moved_at, left = cur["cell"], float(cur["moved_at"]), None
                    else:
                        moved_at = float(cur["moved_at"]) if cur and cur["cell"] == cell else now
                        left = cur["cell"] if cur and cur["cell"] != cell else None
                    ms = int(expires_at * 1000)
                    p.multi()
                    p.hset(key, mapping={"cell": cell, "moved_at": moved_at, "expires_at": expires_at})
                    p.pexpireat(key, ms)
                    if left:
                        p.zrem(self._cell(left), user_id)
                    p.zadd(self._cell(cell), {user_id: expires_at})
                    # The cell's set lives as long as its latest member.
                    p.pexpireat(self._cell(cell), ms, nx=True)
                    p.pexpireat(self._cell(cell), ms, gt=True)
                    p.execute()
                    return cell
                except redis.WatchError:
                    continue

    def remove(self, user_id: str) -> None:
        key = self._user(user_id)
        cell = self.r.hget(key, "cell")
        p = self.r.pipeline()
        p.delete(key)
        if cell:
            p.zrem(self._cell(cell), user_id)
        p.execute()

    def get(self, user_id: str) -> str | None:
        cell, exp = self.r.hmget(self._user(user_id), "cell", "expires_at")
        return cell if cell and exp and float(exp) > time.time() else None

    def in_cells(self, cells: set[str]) -> list[tuple[str, str]]:
        cells = list(cells)
        if not cells:
            return []
        now = time.time()
        p = self.r.pipeline()
        for c in cells:
            p.zremrangebyscore(self._cell(c), "-inf", now)
            p.zrange(self._cell(c), 0, -1)
        res = p.execute()
        pairs = [(uid, c) for c, uids in zip(cells, res[1::2]) for uid in uids]
        if not pairs:
            return []
        # A set can briefly hold someone who just moved or hid; their own hash has the final word.
        p = self.r.pipeline(transaction=False)
        for uid, _ in pairs:
            p.hmget(self._user(uid), "cell", "expires_at")
        return [(uid, c) for (uid, c), (cur, exp) in zip(pairs, p.execute()) if cur == c and exp and float(exp) > now]


class Presence:
    """What the routes call. create_app() picks the store: Redis when REDIS_URL works, else memory."""

    def __init__(self):
        self.store = MemoryPresence()

    def init_app(self, app) -> None:
        client = redis_client(app)
        if client is not None:
            self.store = RedisPresence(client)
        elif not isinstance(self.store, MemoryPresence):
            self.store = MemoryPresence()

    def put(self, user_id: str, cell: str, expires_at: float) -> str:
        return self.store.put(user_id, cell, expires_at)

    def remove(self, user_id: str) -> None:
        self.store.remove(user_id)

    def get(self, user_id: str) -> str | None:
        return self.store.get(user_id)

    def in_cells(self, cells: set[str]) -> list[tuple[str, str]]:
        return self.store.in_cells(cells)


presence = Presence()
