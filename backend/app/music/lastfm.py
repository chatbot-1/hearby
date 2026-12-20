"""Last.fm: web auth, now playing from scrobbles, and top artists with tags.

Works for anyone who scrobbles from Spotify, Apple Music or YouTube Music,
and has no 5-user cap. Free for non-commercial use.
"""

import hashlib
from urllib.parse import urlencode

import requests
from flask import current_app

API = "https://ws.audioscrobbler.com/2.0/"
AUTH = "https://www.last.fm/api/auth/"
TIMEOUT = 8
_PLACEHOLDER = "2a96cbd8b46e442fc41c2b86b821562f"
_JUNK_TAGS = {"seen live", "favorites", "favourites", "favorite", "albums i own", "under 2000 listeners", "spotify"}


class LastfmError(Exception):
    pass


def configured() -> bool:
    cfg = current_app.config
    return bool(cfg["LASTFM_API_KEY"] and cfg["LASTFM_SHARED_SECRET"])


def auth_url(callback: str) -> str:
    return AUTH + "?" + urlencode({"api_key": current_app.config["LASTFM_API_KEY"], "cb": callback})


def _sign(params: dict) -> str:
    raw = "".join(f"{k}{params[k]}" for k in sorted(params) if k not in ("format", "callback"))
    return hashlib.md5((raw + current_app.config["LASTFM_SHARED_SECRET"]).encode()).hexdigest()


def _get(params: dict, signed: bool = False) -> dict:
    params = {**params, "api_key": current_app.config["LASTFM_API_KEY"]}
    if signed:
        params["api_sig"] = _sign(params)
    params["format"] = "json"
    res = requests.get(API, params=params, timeout=TIMEOUT, headers={"User-Agent": "Hearby/0.1"})
    try:
        data = res.json()
    except ValueError as e:
        raise LastfmError(f"Last.fm answered {res.status_code}") from e
    if "error" in data:
        raise LastfmError(data.get("message", "Last.fm error"))
    return data


def get_session(token: str) -> tuple[str, str]:
    data = _get({"method": "auth.getSession", "token": token}, signed=True)
    sess = data["session"]
    return sess["name"], sess["key"]


def current_track(username: str) -> dict | None:
    data = _get({"method": "user.getrecenttracks", "user": username, "limit": 1})
    tracks = (data.get("recenttracks") or {}).get("track") or []
    if isinstance(tracks, dict):
        tracks = [tracks]
    if not tracks:
        return None
    t = tracks[0]
    playing = (t.get("@attr") or {}).get("nowplaying") == "true"
    art = None
    for img in reversed(t.get("image") or []):
        url = img.get("#text")
        if url and _PLACEHOLDER not in url:
            art = url
            break
    return {
        "title": t.get("name", "")[:200],
        "artist": ((t.get("artist") or {}).get("#text") or "")[:200],
        "album": ((t.get("album") or {}).get("#text") or "")[:200] or None,
        "art": art,
        "url": t.get("url"),
        "playing": playing,
    }


def top_taste(username: str) -> tuple[list[str], list[str]]:
    data = _get({"method": "user.gettopartists", "user": username, "period": "6month", "limit": 30})
    artists = [a["name"] for a in (data.get("topartists") or {}).get("artist", []) if a.get("name")]
    counts: dict[str, int] = {}
    for name in artists[:6]:
        try:
            tags = _get({"method": "artist.gettoptags", "artist": name}).get("toptags", {}).get("tag", [])
        except LastfmError:
            continue
        for tag in tags[:4]:
            t = tag.get("name", "").strip().lower()
            if t and t not in _JUNK_TAGS and len(t) <= 30:
                counts[t] = counts.get(t, 0) + 1
    genres = [g for g, _ in sorted(counts.items(), key=lambda kv: -kv[1])][:10]
    return artists, genres
