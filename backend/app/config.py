import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _flag(name: str, default: str = "0") -> bool:
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes", "on"}


class Config:
    SECRET_KEY = os.getenv("SECRET_KEY", "dev-only-change-me")

    # SQLite for now. For MySQL set e.g.
    # DATABASE_URL=mysql+pymysql://user:pass@host:3306/hearby?charset=utf8mb4
    SQLALCHEMY_DATABASE_URI = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'hearby.db'}")
    SQLALCHEMY_ENGINE_OPTIONS = {"pool_pre_ping": True}
    JSON_SORT_KEYS = False

    # Redis keeps the radar and rate limits shared across workers and restarts,
    # e.g. REDIS_URL=redis://localhost:6379/0. Empty keeps them in this process.
    REDIS_URL = os.getenv("REDIS_URL", "").strip()

    # Where the React app lives; OAuth callbacks send people back here.
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")

    # Spotify: register this exact redirect URI in the Spotify dashboard.
    # Spotify does not accept "localhost", so it points at 127.0.0.1.
    SPOTIFY_CLIENT_ID = os.getenv("SPOTIFY_CLIENT_ID", "").strip()
    SPOTIFY_REDIRECT_URI = os.getenv("SPOTIFY_REDIRECT_URI", "http://127.0.0.1:5050/api/auth/spotify/callback")

    # Last.fm web auth (free for non-commercial use)
    LASTFM_API_KEY = os.getenv("LASTFM_API_KEY", "").strip()
    LASTFM_SHARED_SECRET = os.getenv("LASTFM_SHARED_SECRET", "").strip()
    LASTFM_CALLBACK_URL = os.getenv("LASTFM_CALLBACK_URL", "http://localhost:5173/api/auth/lastfm/callback")

    # Demo listeners fill rooms and the radar so the app can be tried alone.
    DEMO_MODE = _flag("DEMO_MODE", "1")
