import uuid
from datetime import datetime, timezone


def utcnow() -> datetime:
    """Naive UTC, so SQLite and MySQL store and compare it the same way."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_id() -> str:
    return uuid.uuid4().hex


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat(timespec="seconds") + "Z" if dt else None


def clean_text(value, max_len: int) -> str:
    if not isinstance(value, str):
        return ""
    value = "".join(ch for ch in value if ch.isprintable())
    return " ".join(value.split())[:max_len]
