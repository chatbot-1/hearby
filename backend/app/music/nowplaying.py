"""Now-playing cache.

There are no push events from Spotify or Last.fm, so Hearby polls, but only
for people someone is looking at right now, and backs off when nothing changes.
"""

from datetime import timedelta

from flask import current_app

from ..extensions import db
from ..models import LastfmAccount, SpotifyAccount, User
from ..util import iso, utcnow
from . import lastfm, spotify

FRESH = timedelta(seconds=20)  # while the track keeps changing
BACKOFF = timedelta(seconds=60)  # after a few identical checks
MANUAL_TTL = timedelta(minutes=45)
STALE_PAUSED = timedelta(minutes=30)  # hide a paused track after this long


def _apply(user: User, track: dict | None) -> None:
    now = utcnow()
    before = (user.np_title, user.np_artist, user.np_playing)
    if track:
        user.np_title = track["title"]
        user.np_artist = track["artist"]
        user.np_album = track.get("album")
        user.np_art = track.get("art")
        user.np_url = track.get("url")
        user.np_playing = bool(track.get("playing"))
        user.np_source = track.get("source")
    else:
        user.np_title = user.np_artist = user.np_album = user.np_art = user.np_url = None
        user.np_playing = False
        user.np_source = None
    after = (user.np_title, user.np_artist, user.np_playing)
    if after != before:
        user.np_unchanged = 0
        user.np_changed_at = now
    else:
        user.np_unchanged = (user.np_unchanged or 0) + 1
    user.np_checked_at = now


def _manual_track(user: User) -> dict | None:
    if user.manual_title and user.manual_set_at and utcnow() - user.manual_set_at < MANUAL_TTL:
        return {"title": user.manual_title, "artist": user.manual_artist or "", "playing": True, "source": "manual"}
    return None


def refresh(user: User, force: bool = False) -> bool:
    """Refresh the cached track if it's due. Returns True if a provider was called."""
    if user.is_demo:
        from ..demo import demo_track

        _apply(user, demo_track(user))
        return False
    if user.private_session:
        if user.np_title:
            _apply(user, None)
        return False

    now = utcnow()
    interval = FRESH if (user.np_unchanged or 0) < 3 else BACKOFF
    if not force and user.np_checked_at and now - user.np_checked_at < interval:
        return False

    track = None
    called = False
    sp = db.session.get(SpotifyAccount, user.id)
    lf = db.session.get(LastfmAccount, user.id)
    try:
        if sp and not sp.needs_reauth and spotify.configured():
            called = True
            track = spotify.current_track(sp)
            if track:
                track["source"] = "spotify"
        elif lf and lastfm.configured():
            called = True
            track = lastfm.current_track(lf.username)
            if track:
                track["source"] = "lastfm"
    except (spotify.SpotifyError, lastfm.LastfmError, OSError) as e:
        current_app.logger.info("now-playing check failed for %s: %s", user.id, e)
        user.np_checked_at = now  # don't hammer a failing provider
        return called

    if not track and not (sp or lf):
        track = _manual_track(user)
    _apply(user, track)
    return called


def refresh_many(users: list[User], budget: int = 6) -> None:
    """Refresh people whose track others can actually see, with a cap on provider calls per request."""
    calls = 0
    for u in users:
        if u.is_demo:
            refresh(u)
            continue
        if u.private_session or u.share_mode != "live":
            continue
        if calls >= budget:
            break
        if refresh(u):
            calls += 1
    db.session.commit()


def track_json(user: User, for_self: bool) -> dict | None:
    """The cached track, or None if it shouldn't be shown."""
    if user.is_demo:
        from ..demo import demo_track

        if not for_self and user.share_mode != "live":
            return None
        t = demo_track(user)
        return {**t, "album": None, "art": None, "url": None, "hidden": False, "updatedAt": iso(utcnow())}
    if not user.np_title or user.private_session:
        return None
    if not user.np_playing and user.np_changed_at and utcnow() - user.np_changed_at > STALE_PAUSED:
        return None
    hidden = is_hidden(user, user.np_title, user.np_artist or "")
    if not for_self and (hidden or user.share_mode != "live"):
        return None
    return {
        "title": user.np_title,
        "artist": user.np_artist or "",
        "album": user.np_album,
        "art": user.np_art,
        "url": user.np_url,
        "playing": bool(user.np_playing),
        "source": user.np_source or "manual",
        "hidden": hidden,
        "updatedAt": iso(user.np_changed_at or user.np_checked_at),
    }


def is_hidden(user: User, title: str, artist: str) -> bool:
    hidden_artists = {a.lower() for a in (user.hidden_artists or [])}
    names = {a.strip().lower() for a in artist.split(",")}
    if names & hidden_artists:
        return True
    key = f"{title} — {artist}".lower()
    return key in {t.lower() for t in (user.hidden_tracks or [])}


def sync_taste(user: User) -> bool:
    """Pull top artists and genres from the connected provider. Returns True on success."""
    sp = db.session.get(SpotifyAccount, user.id)
    lf = db.session.get(LastfmAccount, user.id)
    try:
        if sp and not sp.needs_reauth and spotify.configured():
            artists, genres = spotify.top_taste(sp)
            source = "spotify"
        elif lf and lastfm.configured():
            artists, genres = lastfm.top_taste(lf.username)
            source = "lastfm"
        else:
            return False
    except (spotify.SpotifyError, lastfm.LastfmError, OSError) as e:
        current_app.logger.info("taste sync failed for %s: %s", user.id, e)
        return False
    user.taste_artists = artists
    user.taste_genres = genres
    user.taste_source = source
    user.taste_updated_at = utcnow()
    return True
