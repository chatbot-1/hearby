"""Spotify Web API: PKCE sign-in, now playing, top artists, and queueing for hosts.

Every call uses the person's own token. Hearby never looks up anyone else.
"""

import base64
import hashlib
import secrets
from datetime import timedelta
from urllib.parse import urlencode

import requests
from flask import current_app

from ..errors import ApiError
from ..extensions import db
from ..models import SpotifyAccount
from ..util import utcnow

AUTH_URL = "https://accounts.spotify.com/authorize"
TOKEN_URL = "https://accounts.spotify.com/api/token"
API = "https://api.spotify.com/v1"
SCOPES = "user-read-currently-playing user-read-playback-state user-top-read user-modify-playback-state"
TIMEOUT = 8


class SpotifyError(Exception):
    def __init__(self, status: int, message: str = ""):
        super().__init__(message or f"Spotify answered {status}")
        self.status = status
        self.message = message


def configured() -> bool:
    return bool(current_app.config["SPOTIFY_CLIENT_ID"])


def new_verifier() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(64)[:96]
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    return verifier, challenge


def authorize_url(state: str, challenge: str) -> str:
    cfg = current_app.config
    return AUTH_URL + "?" + urlencode(
        {
            "client_id": cfg["SPOTIFY_CLIENT_ID"],
            "response_type": "code",
            "redirect_uri": cfg["SPOTIFY_REDIRECT_URI"],
            "code_challenge_method": "S256",
            "code_challenge": challenge,
            "scope": SCOPES,
            "state": state,
        }
    )


def _token_request(data: dict) -> dict:
    data = {**data, "client_id": current_app.config["SPOTIFY_CLIENT_ID"]}
    res = requests.post(TOKEN_URL, data=data, timeout=TIMEOUT)
    if res.status_code != 200:
        body = res.json() if res.headers.get("content-type", "").startswith("application/json") else {}
        raise SpotifyError(res.status_code, body.get("error_description") or body.get("error") or "")
    return res.json()


def exchange_code(code: str, verifier: str) -> dict:
    return _token_request(
        {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": current_app.config["SPOTIFY_REDIRECT_URI"],
            "code_verifier": verifier,
        }
    )


def profile(access_token: str) -> dict:
    res = requests.get(f"{API}/me", headers={"Authorization": f"Bearer {access_token}"}, timeout=TIMEOUT)
    if res.status_code != 200:
        raise SpotifyError(res.status_code)
    return res.json()


def store_tokens(acc: SpotifyAccount, tok: dict) -> None:
    acc.access_token = tok["access_token"]
    if tok.get("refresh_token"):
        acc.refresh_token = tok["refresh_token"]
    acc.expires_at = utcnow() + timedelta(seconds=int(tok.get("expires_in", 3600)) - 60)
    acc.scope = tok.get("scope", acc.scope or "")
    acc.needs_reauth = False


def _refresh(acc: SpotifyAccount) -> None:
    if not acc.refresh_token:
        acc.needs_reauth = True
        db.session.commit()
        raise SpotifyError(401, "Spotify needs you to sign in again.")
    try:
        tok = _token_request({"grant_type": "refresh_token", "refresh_token": acc.refresh_token})
    except SpotifyError:
        # Spotify now expires refresh tokens: the person has to connect again.
        acc.needs_reauth = True
        db.session.commit()
        raise
    store_tokens(acc, tok)
    db.session.commit()


def _call(acc: SpotifyAccount, method: str, path: str, **kwargs) -> requests.Response:
    if acc.needs_reauth:
        raise SpotifyError(401, "Spotify needs you to sign in again.")
    if utcnow() >= acc.expires_at:
        _refresh(acc)
    for attempt in range(2):
        res = requests.request(
            method, f"{API}{path}", headers={"Authorization": f"Bearer {acc.access_token}"}, timeout=TIMEOUT, **kwargs
        )
        if res.status_code == 401 and attempt == 0:
            _refresh(acc)
            continue
        return res
    return res


def current_track(acc: SpotifyAccount) -> dict | None:
    res = _call(acc, "GET", "/me/player/currently-playing", params={"additional_types": "track,episode"})
    if res.status_code == 204:
        return None
    if res.status_code != 200:
        raise SpotifyError(res.status_code)
    data = res.json() or {}
    item = data.get("item")
    if not item:
        return None
    if item.get("type") == "episode":
        artist = (item.get("show") or {}).get("name", "")
        images = item.get("images") or []
        album = artist
    else:
        artist = ", ".join(a.get("name", "") for a in item.get("artists", []) if a.get("name"))
        album_obj = item.get("album") or {}
        images = album_obj.get("images") or []
        album = album_obj.get("name")
    return {
        "title": item.get("name", "")[:200],
        "artist": artist[:200],
        "album": (album or "")[:200] or None,
        "art": images[0]["url"] if images else None,
        "url": (item.get("external_urls") or {}).get("spotify"),
        "playing": bool(data.get("is_playing")),
    }


def top_taste(acc: SpotifyAccount) -> tuple[list[str], list[str]]:
    artists: list[str] = []
    genre_counts: dict[str, int] = {}
    for time_range in ("medium_term", "short_term", "long_term"):
        res = _call(acc, "GET", "/me/top/artists", params={"limit": 30, "time_range": time_range})
        if res.status_code != 200:
            raise SpotifyError(res.status_code)
        items = res.json().get("items", [])
        for it in items:
            name = it.get("name")
            if name and name not in artists:
                artists.append(name)
            for g in it.get("genres") or []:
                genre_counts[g] = genre_counts.get(g, 0) + 1
        if len(artists) >= 10:
            break
    genres = [g for g, _ in sorted(genre_counts.items(), key=lambda kv: -kv[1])][:10]
    return artists[:30], genres


def queue_search(acc: SpotifyAccount, query: str) -> str:
    """Find the best match for a guest's request and add it to the host's queue."""
    res = _call(acc, "GET", "/search", params={"q": query, "type": "track", "limit": 1})
    if res.status_code != 200:
        raise ApiError(502, "spotify_error", "Spotify search didn't answer. Try again.")
    items = (res.json().get("tracks") or {}).get("items") or []
    if not items:
        raise ApiError(404, "no_match", f"Spotify found nothing for “{query}”.")
    track = items[0]
    res = _call(acc, "POST", "/me/player/queue", params={"uri": track["uri"]})
    if res.status_code in (200, 202, 204):
        artists = ", ".join(a["name"] for a in track.get("artists", []))
        return f"{track['name']} by {artists}"
    if res.status_code == 404:
        raise ApiError(409, "no_device", "Open Spotify on a phone or speaker and start playing, then try again.")
    if res.status_code == 403:
        raise ApiError(403, "premium_required", "Spotify only lets Premium accounts add to the queue.")
    raise ApiError(502, "spotify_error", "Spotify didn't take the request. Try again.")
