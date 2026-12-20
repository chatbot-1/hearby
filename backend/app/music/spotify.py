"""Spotify Web API: PKCE sign-in, now playing, top artists, your music, and playback control.

Every call uses the person's own token. Hearby never looks up anyone else.
"""

import base64
import hashlib
import random
import re
import secrets
import time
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
SCOPES = " ".join(
    [
        "user-read-currently-playing",
        "user-read-playback-state",
        "user-modify-playback-state",
        "user-top-read",
        "user-library-read",  # liked songs
        "playlist-read-private",
        "playlist-read-collaborative",
        # Spotify's in-browser player needs these three. Hearby never reads or stores the email.
        "streaming",
        "user-read-email",
        "user-read-private",
    ]
)
WEB_PLAYER_NAME = "Hearby web player"
TRACK_URI = re.compile(r"spotify:track:[A-Za-z0-9]{22}")
PLAYLIST_ID = re.compile(r"[A-Za-z0-9]{8,64}")
DEVICE_ID = re.compile(r"[A-Za-z0-9_.-]{1,128}")
TIMEOUT = 8


class SpotifyError(Exception):
    def __init__(self, status: int, message: str = ""):
        super().__init__(message or f"Spotify answered {status}")
        self.status = status
        self.message = message


def configured() -> bool:
    return bool(current_app.config["SPOTIFY_CLIENT_ID"])


def missing_scopes(acc: SpotifyAccount) -> set[str]:
    """Permissions Hearby asks for now that this login didn't grant (it was made before they were added)."""
    return set(SCOPES.split()) - set((acc.scope or "").split())


def clean_device_id(value) -> str | None:
    return value if isinstance(value, str) and DEVICE_ID.fullmatch(value) else None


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


def profile_image(prof: dict) -> str | None:
    """The person's Spotify photo: the smallest at least 160 px wide, else the largest there is."""
    images = sorted((i for i in (prof.get("images") or []) if i.get("url")), key=lambda i: i.get("width") or 0)
    if not images:
        return None
    pick = next((i for i in images if (i.get("width") or 0) >= 160), images[-1])
    return pick["url"][:500]


def refresh_photo(acc: SpotifyAccount) -> None:
    res = _call(acc, "GET", "/me")
    if res.status_code == 200:
        acc.image_url = profile_image(res.json())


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
    """What's on, with shuffle, the device and what it's playing from."""
    res = _call(acc, "GET", "/me/player", params={"additional_types": "track,episode"})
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
        "uri": item.get("uri"),
        "playing": bool(data.get("is_playing")),
        "ends_in": _ends_in(data, item),
        "duration_ms": item.get("duration_ms"),
        "progress_ms": data.get("progress_ms"),
        "shuffle": data.get("shuffle_state"),
        "device": ((data.get("device") or {}).get("name") or "")[:80] or None,
        "context": ((data.get("context") or {}).get("uri") or "")[:128] or None,
    }


def _ends_in(data: dict, item: dict) -> float | None:
    """Seconds until the playing song ends, or None if paused or unknown."""
    duration, progress = item.get("duration_ms"), data.get("progress_ms")
    if not data.get("is_playing") or not duration or progress is None:
        return None
    return max(0.0, (duration - progress) / 1000)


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


def _image(images: list[dict], min_width: int) -> str | None:
    """The smallest image at least min_width wide, else the largest there is."""
    images = sorted((i for i in images if i.get("url")), key=lambda i: i.get("width") or 0)
    if not images:
        return None
    return next((i for i in images if (i.get("width") or 0) >= min_width), images[-1])["url"]


def _track(t: dict | None) -> dict | None:
    if not t or not t.get("uri") or t.get("type", "track") != "track" or t.get("is_local"):
        return None
    if t.get("is_playable") is False:  # not available in this person's country
        return None
    album = t.get("album") or {}
    images = album.get("images") or []
    return {
        "uri": t["uri"],
        "title": (t.get("name") or "")[:200],
        "artist": ", ".join(a["name"] for a in t.get("artists", []) if a.get("name"))[:200],
        "album": (album.get("name") or "")[:200] or None,
        "art": _image(images, 600),
        "thumb": _image(images, 120),
        "url": (t.get("external_urls") or {}).get("spotify"),
        "duration_ms": t.get("duration_ms"),
    }


def _read(res: requests.Response) -> dict:
    """The body of a library or search answer, or a clear error."""
    if res.status_code == 200:
        return res.json() or {}
    message = ""
    if res.headers.get("content-type", "").startswith("application/json"):
        message = ((res.json() or {}).get("error") or {}).get("message", "")
    if res.status_code == 403 and "scope" in message.lower():
        raise ApiError(409, "spotify_scope", "Reconnect Spotify once so Hearby can use your playlists, liked songs and the browser player.")
    if res.status_code in (403, 404):
        raise ApiError(404, "not_found", "Spotify won't share that with Hearby.")
    if res.status_code == 429:
        raise ApiError(429, "rate_limited", "Spotify is busy. Try again in a minute.")
    raise ApiError(502, "spotify_error", "Spotify didn't answer. Try again.")


def _next(data: dict, offset: int, count: int) -> int | None:
    return offset + count if data.get("next") else None


def search(acc: SpotifyAccount, query: str, limit: int = 10) -> list[dict]:
    data = _read(_call(acc, "GET", "/search", params={"q": query, "type": "track", "limit": limit, "market": "from_token"}))
    return [t for t in map(_track, (data.get("tracks") or {}).get("items") or []) if t]


_BRACKETS = re.compile(r"\s*[\(\[].*?[\)\]]|\s+-\s+.*$")
_VERSIONS = ("remix", "live", "slowed", "reverb", "lofi", "lo-fi", "sped up", "acoustic", "instrumental", "karaoke", "cover", "unplugged")


def _norm(s: str) -> str:
    """Lowercase, without "(From …)", " - Remastered" and punctuation, so titles compare fairly."""
    return " ".join(re.sub(r"[^\w\s]", " ", _BRACKETS.sub("", s.lower())).split())


def split_request(text: str) -> tuple[str, str | None]:
    """Split "Lover by Diljit Dosanjh" into ("Lover", "Diljit Dosanjh"), on the last " by "."""
    m = re.match(r"^(.+)\s+by\s+(.+)$", text.strip(), flags=re.IGNORECASE)
    return (m.group(1).strip(), m.group(2).strip()) if m else (text.strip(), None)


def _title_score(got: str, want: str) -> int:
    if got == want:
        return 4
    if got.startswith(want) or want.startswith(got):
        return 2
    words = set(want.split())
    if want in got or (words and len(words & set(got.split())) * 2 >= len(words)):
        return 1
    return 0


def _artist_score(t: dict, artist: str | None) -> int:
    if not artist:
        return 0
    who = _norm(artist)
    names = [_norm(a) for a in t["artist"].split(",") if a.strip()]
    if who in names:
        return 3
    return 2 if any(who in n or n in who for n in names) else 0


def _scores(t: dict, title: str, artist: str | None) -> tuple[int, int, int]:
    """(title, artist, version) scores: a remix or live take nobody asked for counts against it."""
    asked = title.lower()
    version = -1 if any(v in t["title"].lower() and v not in asked for v in _VERSIONS) else 0
    return _title_score(_norm(t["title"]), _norm(title)), _artist_score(t, artist), version


def _is_the_song(title_s: int, artist_s: int, artist: str | None) -> bool:
    """Same title, or a close title by the right artist. Anything else is a different song."""
    return title_s >= 4 or (title_s >= 1 and artist_s >= 2) or (not artist and title_s >= 2)


def find_track(acc: SpotifyAccount, query: str) -> dict:
    """The song a request names, like "Lover by Diljit Dosanjh": the search result whose title and artist match it
    best, not just Spotify's first hit (which can be another song by the same artist)."""
    title, artist = split_request(query)
    found = search(acc, f"{title} {artist}" if artist else title)
    if not found and artist:
        found = search(acc, title)
    best: tuple[tuple[int, int], dict] | None = None
    for i, t in enumerate(found):
        title_s, artist_s, version_s = _scores(t, title, artist)
        if not _is_the_song(title_s, artist_s, artist):
            continue
        key = (title_s + artist_s + version_s, -i)  # ties go to Spotify's order
        if best is None or key > best[0]:
            best = (key, t)
    if best is None:
        raise ApiError(404, "no_match", f"Spotify has no song called “{query}”. Search for it in Your music instead.")
    return best[1]


def track(acc: SpotifyAccount, uri: str) -> dict | None:
    """One song, by its Spotify uri."""
    res = _call(acc, "GET", f"/tracks/{uri.rsplit(':', 1)[-1]}", params={"market": "from_token"})
    return _track(res.json()) if res.status_code == 200 else None


def liked(acc: SpotifyAccount, offset: int = 0, limit: int = 50) -> tuple[list[dict], int | None]:
    """Your Liked Songs, newest first."""
    data = _read(_call(acc, "GET", "/me/tracks", params={"limit": limit, "offset": offset, "market": "from_token"}))
    items = data.get("items") or []
    tracks = [t for t in (_track((i or {}).get("track") or (i or {}).get("item")) for i in items) if t]
    return tracks, _next(data, offset, len(items))


def top_tracks(acc: SpotifyAccount, limit: int = 50) -> list[dict]:
    """What you've played most lately."""
    for time_range in ("short_term", "medium_term", "long_term"):
        data = _read(_call(acc, "GET", "/me/top/tracks", params={"limit": limit, "time_range": time_range}))
        tracks = [t for t in map(_track, data.get("items") or []) if t]
        if tracks:
            return tracks
    return []


def playlists(acc: SpotifyAccount, offset: int = 0, limit: int = 50) -> tuple[list[dict], int | None]:
    """Playlists you made or follow."""
    data = _read(_call(acc, "GET", "/me/playlists", params={"limit": limit, "offset": offset}))
    items = data.get("items") or []
    out = []
    for p in items:
        if not p or not p.get("id"):
            continue
        out.append(
            {
                "id": p["id"],
                "name": (p.get("name") or "Untitled")[:200],
                "art": _image(p.get("images") or [], 120),
                "count": (p.get("items") or p.get("tracks") or {}).get("total"),
                "owner": ((p.get("owner") or {}).get("display_name") or "")[:120],
            }
        )
    return out, _next(data, offset, len(items))


def playlist_tracks(acc: SpotifyAccount, playlist_id: str, offset: int = 0, limit: int = 50) -> tuple[list[dict], int | None]:
    """A playlist's songs. Each keeps its place in the playlist, so playing one carries on from there."""
    params = {"limit": limit, "offset": offset, "additional_types": "track", "market": "from_token"}
    res = _call(acc, "GET", f"/playlists/{playlist_id}/items", params=params)
    if res.status_code in (404, 410):  # older name for the same list
        res = _call(acc, "GET", f"/playlists/{playlist_id}/tracks", params=params)
    data = _read(res)
    items = data.get("items") or []
    tracks = []
    for i, it in enumerate(items):
        t = _track((it or {}).get("item") or (it or {}).get("track"))
        if t:
            t["position"] = offset + i
            tracks.append(t)
    return tracks, _next(data, offset, len(items))


_FOLLOW_ON: dict[str, tuple[float, list[str]]] = {}


def follow_on(acc: SpotifyAccount, skip_uri: str | None = None, count: int = 60) -> list[str]:
    """Songs to keep the music going after a one-off pick, as Spotify does: your liked songs, else your top
    tracks, shuffled. Without them Spotify plays the one song and then stops."""
    cached = _FOLLOW_ON.get(acc.user_id)
    if cached and time.monotonic() - cached[0] < 600:
        uris = cached[1]
    else:
        tracks: list[dict] = []
        try:
            if "user-library-read" not in missing_scopes(acc):
                tracks = liked(acc)[0]
            if len(tracks) < 10:
                tracks += top_tracks(acc)
        except (ApiError, SpotifyError, OSError):
            pass
        uris = list(dict.fromkeys(t["uri"] for t in tracks))
        _FOLLOW_ON[acc.user_id] = (time.monotonic(), uris)
    picks = [u for u in uris if u != skip_uri]
    random.shuffle(picks)
    return picks[:count]


def label(track: dict) -> str:
    return f"{track['title']} by {track['artist']}"


# ---------- Playback (Premium only, a Spotify rule) ----------


def _player(res: requests.Response, quiet_if_already: bool = False) -> None:
    """Turn a player-endpoint answer into a clear error."""
    if res.status_code in (200, 202, 204):
        return
    message = ""
    if res.headers.get("content-type", "").startswith("application/json"):
        message = ((res.json() or {}).get("error") or {}).get("message", "") or ""
    if res.status_code == 404:
        raise ApiError(409, "no_device", "No Spotify device is on. Open Spotify on a phone, computer or speaker.")
    if res.status_code == 403 and "restriction" in message.lower():
        if quiet_if_already:  # pausing what's already paused, and the like
            return
        raise ApiError(409, "not_now", "Spotify can't do that right now.")
    if res.status_code == 403:
        raise ApiError(403, "premium_required", "Spotify only lets Premium accounts control what plays.")
    if res.status_code == 429:
        raise ApiError(429, "rate_limited", "Spotify is busy. Try again in a minute.")
    raise ApiError(502, "spotify_error", "Spotify didn't take that. Try again.")


def devices(acc: SpotifyAccount) -> list[dict]:
    """Phones, computers and speakers with Spotify open right now."""
    res = _call(acc, "GET", "/me/player/devices")
    if res.status_code != 200:
        raise ApiError(502, "spotify_error", "Spotify didn't list your devices. Try again.")
    return [
        {
            "id": d["id"],
            "name": (d.get("name") or "Speaker")[:80],
            "type": (d.get("type") or "").lower(),
            "active": bool(d.get("is_active")),
            "web": d.get("name") == WEB_PLAYER_NAME,
        }
        for d in res.json().get("devices") or []
        if d.get("id") and not d.get("is_restricted")
    ]


def _any_device(acc: SpotifyAccount) -> str | None:
    """With nothing active, a device that's on anyway: an open Hearby tab, then a phone, computer or speaker."""
    try:
        found = devices(acc)
    except ApiError:
        return None
    rank = {"smartphone": 0, "computer": 1, "speaker": 2}
    found.sort(key=lambda d: (not d["active"], not d["web"], rank.get(d["type"], 3)))
    return found[0]["id"] if found else None


def _control(acc: SpotifyAccount, method: str, path: str, device_id: str | None = None, quiet: bool = False, **kw) -> None:
    """A player command. If no device is active, it goes to one that's on, so nobody has to pick up a phone."""
    params = dict(kw.pop("params", None) or {})
    if device_id:
        params["device_id"] = device_id
    res = _call(acc, method, path, params=params or None, **kw)
    if res.status_code == 404 and not device_id:
        fallback = _any_device(acc)
        if fallback:
            params["device_id"] = fallback
            res = _call(acc, method, path, params=params, **kw)
    _player(res, quiet)


def play(
    acc: SpotifyAccount,
    *,
    uris: list[str] | None = None,
    context_uri: str | None = None,
    position: int | None = None,
    offset_uri: str | None = None,
    device_id: str | None = None,
) -> None:
    """Start playing. Nothing given: carry on with whatever was paused."""
    body: dict = {}
    if context_uri:
        body["context_uri"] = context_uri
    if uris:
        body["uris"] = uris[:100]
    if position is not None:
        body["offset"] = {"position": position}
    elif offset_uri:
        body["offset"] = {"uri": offset_uri}
    _control(acc, "PUT", "/me/player/play", device_id, quiet=not body, json=body or None)


def play_track(acc: SpotifyAccount, uri: str, device_id: str | None = None) -> None:
    """Play this song now, with more of your music after it so it doesn't stop at the end."""
    play(acc, uris=[uri, *follow_on(acc, uri)], device_id=device_id)


def _state(acc: SpotifyAccount) -> dict | None:
    res = _call(acc, "GET", "/me/player")
    if res.status_code == 204:
        return None
    if res.status_code != 200:
        raise ApiError(502, "spotify_error", "Spotify didn't say what's playing. Try again.")
    return res.json() or None


def _upcoming(acc: SpotifyAccount) -> list[str]:
    """Spotify's queue in play order: songs you queued first, then the rest of the playlist or album."""
    res = _call(acc, "GET", "/me/player/queue")
    if res.status_code != 200:
        return []
    return [i.get("uri") for i in (res.json() or {}).get("queue") or [] if i and i.get("uri")]


def upcoming_art(acc: SpotifyAccount, limit: int = 3) -> list[str]:
    """Covers of the next few songs, the same size the deck shows, so the page can fetch them before Next."""
    res = _call(acc, "GET", "/me/player/queue")
    if res.status_code != 200:
        return []
    art: list[str] = []
    for item in (res.json() or {}).get("queue") or []:
        images = ((item or {}).get("album") or {}).get("images") or (item or {}).get("images") or []
        url = images[0].get("url") if images else None
        if url and url not in art:
            art.append(url)
        if len(art) >= limit:
            break
    return art


JUMP_LIMIT = 10  # songs already queued that "play now" will hop over and put back


def play_now(acc: SpotifyAccount, uri: str, device_id: str | None = None) -> bool:
    """Play one song now, the way a DJ would: with music on, it jumps the queue, the songs already queued still
    come next, and then the playlist or album carries on. Spotify can't insert at the front of a queue, so this
    adds the song, skips to it, and puts back the songs it hopped over.

    With nothing on, it starts the song with more of your music after it. Returns False if there were too many
    songs queued to hop over: then it's only queued.
    """
    state = None if device_id else _state(acc)
    if not state or not state.get("item"):
        play_track(acc, uri, device_id)
        return True
    queue_track(acc, uri)
    ahead: list[str] | None = None
    for _ in range(3):  # the queue takes a moment to show a new song
        upcoming = _upcoming(acc)
        if uri in upcoming:
            ahead = upcoming[: upcoming.index(uri)]
            break
        time.sleep(0.3)
    if ahead is None or len(ahead) > JUMP_LIMIT:
        return False
    for _ in range(len(ahead) + 1):
        skip(acc)
    for queued in ahead:
        queue_track(acc, queued)
    if not state.get("is_playing"):
        play(acc)
    return True


def play_liked(acc: SpotifyAccount, uri: str, position: int, device_id: str | None = None) -> None:
    """Play from your Liked Songs, carrying on through them as Spotify does."""
    try:
        play(acc, context_uri=f"spotify:user:{acc.spotify_id}:collection", offset_uri=uri, device_id=device_id)
        return
    except ApiError as e:
        if e.code not in ("spotify_error", "not_now"):
            raise
    rest, _ = liked(acc, position)  # Spotify wouldn't take Liked Songs as a list: send the songs themselves
    uris = [t["uri"] for t in rest]
    if uris[:1] == [uri]:
        play(acc, uris=uris, device_id=device_id)
    else:  # the list changed since it was shown
        play_track(acc, uri, device_id)


def keep_going(acc: SpotifyAccount, after_uri: str | None = None, device_id: str | None = None) -> bool:
    """The music ran out (the playlist ended and Spotify didn't carry on): play more of your music."""
    uris = follow_on(acc, after_uri)
    if not uris:
        return False
    play(acc, uris=uris, device_id=device_id)
    return True


def shuffle(acc: SpotifyAccount, on: bool) -> None:
    """Shuffle within what's playing (the playlist or album), as in Spotify."""
    _control(acc, "PUT", "/me/player/shuffle", params={"state": "true" if on else "false"})


def queue_track(acc: SpotifyAccount, uri: str, device_id: str | None = None) -> None:
    _control(acc, "POST", "/me/player/queue", device_id, params={"uri": uri})


def pause(acc: SpotifyAccount) -> None:
    _control(acc, "PUT", "/me/player/pause", quiet=True)


def skip(acc: SpotifyAccount, device_id: str | None = None) -> None:
    """Play whatever is next in the queue."""
    _control(acc, "POST", "/me/player/next", device_id)


def previous(acc: SpotifyAccount, device_id: str | None = None) -> None:
    _control(acc, "POST", "/me/player/previous", device_id)


def seek(acc: SpotifyAccount, position_ms: int) -> None:
    """Jump to this point in the song that's playing."""
    _control(acc, "PUT", "/me/player/seek", params={"position_ms": position_ms})


def transfer(acc: SpotifyAccount, device_id: str) -> None:
    """Move playback to this device and keep playing."""
    _player(_call(acc, "PUT", "/me/player", json={"device_ids": [device_id], "play": True}))


def web_token(acc: SpotifyAccount) -> tuple[str, int]:
    """A fresh access token for Spotify's player in your own browser, and its seconds left."""
    if acc.needs_reauth:
        raise SpotifyError(401, "Spotify needs you to sign in again.")
    if utcnow() >= acc.expires_at - timedelta(minutes=5):
        _refresh(acc)
    return acc.access_token, max(60, int((acc.expires_at - utcnow()).total_seconds()))
