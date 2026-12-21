import os
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

# Placeholder keys from this repo. Production refuses to start with any of them.
DEV_SECRET_KEYS = {"", "dev-only-change-me", "change-me"}


def _flag(name: str, default: str = "0") -> bool:
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes", "on"}


def _list(name: str) -> list[str]:
    return [part.strip().rstrip("/") for part in os.getenv(name, "").split(",") if part.strip()]


# Render sets RENDER=true on its servers, so a deploy there is production without extra setup.
ON_RENDER = bool(os.getenv("RENDER"))
PRODUCTION = _flag("PRODUCTION", "1" if ON_RENDER else "0")


def database_url(raw: str | None) -> str:
    """The database to use. Hosts hand out mysql://… URLs; SQLAlchemy needs the driver named, so add PyMySQL."""
    url = (raw or "").strip() or f"sqlite:///{BASE_DIR / 'hearby.db'}"
    if url.startswith("mysql://"):
        url = "mysql+pymysql://" + url[len("mysql://"):]
    if url.startswith("mysql+pymysql://"):
        parts = urlsplit(url)
        query = dict(parse_qsl(parts.query))
        query.setdefault("charset", "utf8mb4")
        url = urlunsplit(parts._replace(query=urlencode(query)))
    return url


def engine_options(url: str, ssl: str = "auto") -> dict:
    """Connection pool settings. Remote MySQL (TiDB Cloud, PlanetScale, Aiven…) gets TLS and short-lived connections."""
    options: dict = {"pool_pre_ping": True}
    if not url.startswith("mysql"):
        return options
    # Hosted MySQL closes idle connections after a few minutes; replace ours before that happens.
    options["pool_recycle"] = 280
    host = (urlsplit(url).hostname or "").lower()
    local = host in {"", "localhost", "127.0.0.1", "::1"} or host.endswith(".local")
    use_ssl = {"1": True, "on": True, "true": True, "0": False, "off": False, "false": False}.get(ssl.lower(), not local)
    named_in_url = any(key.startswith("ssl") for key, _ in parse_qsl(urlsplit(url).query))
    if use_ssl and not named_in_url:
        import certifi

        options["connect_args"] = {"ssl": {"ca": certifi.where()}}
    return options


class Config:
    PRODUCTION = PRODUCTION
    SECRET_KEY = os.getenv("SECRET_KEY", "dev-only-change-me")

    # SQLite on this computer by default. For MySQL or TiDB set e.g.
    # DATABASE_URL=mysql://user:pass@host:4000/hearby
    SQLALCHEMY_DATABASE_URI = database_url(os.getenv("DATABASE_URL"))
    SQLALCHEMY_ENGINE_OPTIONS = engine_options(SQLALCHEMY_DATABASE_URI, os.getenv("DATABASE_SSL", "auto"))
    JSON_SORT_KEYS = False

    # Redis keeps the radar and rate limits shared across workers and restarts,
    # e.g. REDIS_URL=redis://localhost:6379/0. Empty keeps them in this process.
    REDIS_URL = os.getenv("REDIS_URL", "").strip()

    # Where the React app lives; OAuth callbacks send people back here, and it may call the API from the browser.
    FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    # More web addresses allowed to call the API, comma separated (a preview deploy, a custom domain).
    EXTRA_ORIGINS = _list("EXTRA_ORIGINS")

    # Behind a hosting proxy the visitor's address arrives in a header. Render puts it first in X-Forwarded-For.
    # Empty uses the connection's own address, which is right when nothing sits in front of the API.
    CLIENT_IP_HEADER = os.getenv("CLIENT_IP_HEADER", "X-Forwarded-For" if ON_RENDER else "").strip()

    # The Git commit this server runs, which Render provides. /api/health reports it, so the GitHub workflow
    # can tell when a push has gone live. Empty when running locally.
    COMMIT = os.getenv("RENDER_GIT_COMMIT", "").strip()

    # Spotify: register this exact redirect URI in the Spotify dashboard.
    # Locally it points at the API (Spotify does not accept "localhost", so 127.0.0.1), which redirects back.
    # In production it is the web app's /auth/spotify/callback page, which posts to /api/auth/spotify/finish,
    # so nobody opens the API's own address (Chrome flagged hearby-api.onrender.com as a "dangerous site").
    SPOTIFY_CLIENT_ID = os.getenv("SPOTIFY_CLIENT_ID", "").strip()
    SPOTIFY_REDIRECT_URI = os.getenv("SPOTIFY_REDIRECT_URI", "http://127.0.0.1:5050/api/auth/spotify/callback")

    # Last.fm web auth (free for non-commercial use)
    LASTFM_API_KEY = os.getenv("LASTFM_API_KEY", "").strip()
    LASTFM_SHARED_SECRET = os.getenv("LASTFM_SHARED_SECRET", "").strip()
    LASTFM_CALLBACK_URL = os.getenv("LASTFM_CALLBACK_URL", "http://localhost:5173/api/auth/lastfm/callback")

    # Demo listeners fill rooms and the radar so the app can be tried alone. Off by default in production.
    DEMO_MODE = _flag("DEMO_MODE", "0" if PRODUCTION else "1")
