"""Now-playing cache.

There are no push events from Spotify or Last.fm, so Hearby polls, but only
for people someone is looking at right now, and backs off when nothing changes.
"""

import time
from datetime import timedelta

from flask import current_app

from ..errors import ApiError
from ..extensions import db
from ..models import LastfmAccount, SpotifyAccount, User
from ..util import iso, utcnow
from . import lastfm, spotify

FAST = timedelta(seconds=4)  # room hosts, and you on your own Now screen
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
        ends_in = track.get("ends_in") if track.get("playing") else None
        user.np_ends_at = now + timedelta(seconds=ends_in) if ends_in is not None else None
        user.np_uri = track.get("uri")
        user.np_shuffle = track.get("shuffle")
        user.np_device = track.get("device")
        user.np_context = track.get("context")
        user.np_duration_ms = track.get("duration_ms")
        user.np_progress_ms = track.get("progress_ms")
        user.np_progress_at = now
    else:
        user.np_ends_at = None
        user.np_next_art = None
        user.np_uri = user.np_duration_ms = user.np_progress_ms = user.np_progress_at = None
        user.np_shuffle = user.np_device = user.np_context = None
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


def show_started(user: User, track: dict) -> None:
    """Show a song the host just started from Hearby, without waiting for the next check."""
    duration = track.get("duration_ms")
    _apply(
        user,
        {**track, "playing": True, "source": "spotify", "ends_in": duration / 1000 if duration else None, "progress_ms": 0},
    )


KEEP_GOING_FOR = timedelta(hours=6)  # after you last controlled your music from Hearby


def controlled(user: User) -> None:
    """You played, paused or skipped from Hearby: for a while, Hearby keeps your music going if it runs out."""
    user.np_controlled_at = utcnow()


def _ran_out(user: User, track: dict | None) -> bool:
    """The song that was playing reached its end and nothing came after it. A pause mid-song never counts."""
    now = utcnow()
    if not user.np_playing or not user.np_ends_at or now < user.np_ends_at - timedelta(seconds=2):
        return False
    if not user.np_controlled_at or now - user.np_controlled_at > KEEP_GOING_FOR:
        return False
    if user.np_kept_going_at and now - user.np_kept_going_at < timedelta(seconds=60):
        return False
    if track is None:
        return True
    if track.get("playing"):
        return False
    progress, duration = track.get("progress_ms") or 0, track.get("duration_ms") or 0
    return progress < 1500 or (duration and progress >= duration - 1500)


def settle(user: User) -> None:
    """After a play, pause or skip, give Spotify a moment, then read what's on now."""
    time.sleep(0.6)
    refresh(user, force=True)


def seeked(user: User, position_ms: int) -> None:
    """Record a jump within the song, so the bar and the next check line up straight away."""
    now = utcnow()
    user.np_progress_ms = position_ms
    user.np_progress_at = now
    if user.np_playing and user.np_duration_ms:
        user.np_ends_at = now + timedelta(milliseconds=max(0, user.np_duration_ms - position_ms))


def paused(user: User) -> None:
    """Record a pause sent from here (signing out), so guests and friends see it at once, not at the next check."""
    if not user.np_playing:
        return
    pos = position_ms(user)
    now = utcnow()
    user.np_playing = False
    user.np_ends_at = None
    if pos is not None:
        user.np_progress_ms, user.np_progress_at = pos, now
    user.np_changed_at = now
    user.np_unchanged = 0


def position_ms(user: User) -> int | None:
    """How far into the song it is right now: the last known point, plus time played since."""
    if user.np_progress_ms is None or not user.np_progress_at:
        return None
    pos = user.np_progress_ms
    if user.np_playing:
        pos += int((utcnow() - user.np_progress_at).total_seconds() * 1000)
    return min(pos, user.np_duration_ms) if user.np_duration_ms else pos


def refresh(user: User, force: bool = False, fast: bool = False) -> bool:
    """Refresh the cached track if it's due. Returns True if a provider was called.

    fast: check every few seconds (room hosts, and you looking at your own Now screen). Whatever the pace, a
    check is due as soon as the playing song should have ended.
    """
    if user.is_demo:
        from ..demo import demo_track

        _apply(user, demo_track(user))
        return False
    if user.private_session:
        if user.np_title:
            _apply(user, None)
        return False

    now = utcnow()
    interval = FAST if fast else FRESH if (user.np_unchanged or 0) < 3 else BACKOFF
    song_over = bool(user.np_ends_at and now >= user.np_ends_at + timedelta(seconds=1))
    if not force and not song_over and user.np_checked_at and now - user.np_checked_at < interval:
        return False

    track = None
    called = False
    sp = db.session.get(SpotifyAccount, user.id)
    lf = db.session.get(LastfmAccount, user.id)
    try:
        if sp and not sp.needs_reauth and spotify.configured():
            called = True
            track = spotify.current_track(sp)
            if _ran_out(user, track):
                user.np_kept_going_at = now
                try:
                    if spotify.keep_going(sp, user.np_uri):
                        time.sleep(0.6)
                        track = spotify.current_track(sp)
                except ApiError as e:  # no Premium, no device: leave it be
                    current_app.logger.info("keep-going failed for %s: %s", user.id, e.message)
            if track:
                track["source"] = "spotify"
                if track.get("uri") != user.np_uri:
                    user.np_next_art = _next_art(sp, user) if fast or force else None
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


def _next_art(sp: SpotifyAccount, user: User) -> list[str] | None:
    """The next covers in the queue, checked once per song for room hosts (and you on your Now screen)."""
    try:
        return spotify.upcoming_art(sp)
    except (ApiError, spotify.SpotifyError, OSError) as e:
        current_app.logger.info("up-next covers failed for %s: %s", user.id, e)
        return None


def refresh_many(users: list[User], budget: int = 6, hosts: set[str] | None = None) -> None:
    """Refresh people whose track others can actually see, with a cap on provider calls per request.

    hosts: room hosts, whose song shows to their guests in any share mode. They go first, so the budget never
    skips the room's music.
    """
    hosts = hosts or set()
    calls = 0
    for u in sorted(users, key=lambda u: u.id not in hosts):
        if u.is_demo:
            refresh(u)
            continue
        if u.private_session or (u.share_mode != "live" and u.id not in hosts):
            continue
        if calls >= budget:
            break
        if refresh(u, fast=u.id in hosts):
            calls += 1
    db.session.commit()


def track_json(user: User, for_self: bool, hosting: bool = False) -> dict | None:
    """The cached track, or None if it shouldn't be shown.

    hosting: the viewer is a guest in a live room this person hosts. A host's song is the room's music, so it
    shows to guests even in vibe mode. Private session and hidden artists or tracks still hide it.
    """
    shared = for_self or hosting or user.share_mode == "live"
    if user.is_demo:
        from ..demo import demo_track

        if not shared:
            return None
        t = demo_track(user)
        return {**t, "album": None, "art": None, "url": None, "hidden": False, "updatedAt": iso(utcnow())}
    if not user.np_title or user.private_session:
        return None
    if not user.np_playing and user.np_changed_at and utcnow() - user.np_changed_at > STALE_PAUSED:
        return None
    hidden = is_hidden(user, user.np_title, user.np_artist or "")
    if not for_self and (hidden or not shared):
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
        "durationMs": user.np_duration_ms,
        "progressMs": position_ms(user),  # as of this response; the app counts on from here
        # your own player only
        **({"shuffle": user.np_shuffle, "device": user.np_device} if for_self else {}),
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
