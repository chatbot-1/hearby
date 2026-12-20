"""Who is visible, and in which coarse cell. Entries expire on their own.

In-memory for now; the interface maps onto Redis GEO/TTL keys later.
"""

import threading
import time

# A cell change is accepted at most this often, so the radar lags real movement.
MOVE_DELAY_S = 120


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


presence = MemoryPresence()
