"""Your own Spotify, from Hearby: browse your music, play it, and control it, on any device or in the browser.

Spotify only lets Premium accounts control playback. Browsing works for everyone.
"""

from functools import wraps

from flask import Blueprint, g, jsonify, request

from ..errors import ApiError, bad_request
from ..extensions import db
from ..models import Room, SongRequest, SpotifyAccount
from ..music import spotify
from ..music.nowplaying import controlled, seeked, settle
from ..security import auth_required, limiter
from ..util import clean_text, utcnow
from ..views import me_json

bp = Blueprint("player", __name__)


def _reauth() -> ApiError:
    return ApiError(409, "spotify_reauth", "Spotify needs you to connect again. Reconnect it in You.")


def _account() -> SpotifyAccount:
    acc = db.session.get(SpotifyAccount, g.user.id)
    if not acc or not spotify.configured():
        raise ApiError(409, "no_spotify", "Connect Spotify in You to play music from Hearby.")
    if acc.needs_reauth:
        raise _reauth()
    return acc


def _needs(acc: SpotifyAccount, scope: str) -> None:
    if scope in spotify.missing_scopes(acc):
        raise ApiError(409, "spotify_scope", "Reconnect Spotify once so Hearby can use your playlists, liked songs and the browser player.")


def spotify_call(fn):
    """Signed-in Spotify endpoints: an expired login asks to reconnect, a network failure asks to retry."""

    @wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except spotify.SpotifyError:
            raise _reauth()
        except OSError:
            raise ApiError(502, "spotify_error", "Couldn't reach Spotify. Try again.")

    return wrapper


def _browse() -> SpotifyAccount:
    acc = _account()
    limiter.hit(f"browse:{g.user.id}", 150, 600, "That's a lot of browsing. Give it a minute.")
    return acc


def _control() -> SpotifyAccount:
    acc = _account()
    limiter.hit(f"player:{g.user.id}", 60, 600, "Slow down a little. Spotify limits how fast songs can change.")
    controlled(g.user)
    return acc


def _offset() -> int:
    try:
        return max(0, min(int(request.args.get("offset", 0)), 10000))
    except ValueError:
        return 0


def _body() -> dict:
    body = request.get_json(silent=True)
    return body if isinstance(body, dict) else {}


def _uri(value) -> str:
    if not isinstance(value, str) or not spotify.TRACK_URI.fullmatch(value):
        raise bad_request("Pick a song.")
    return value


def _position(value) -> int:
    if not isinstance(value, int) or isinstance(value, bool) or value < 0 or value > 10000:
        raise bad_request("Pick a song.")
    return value


def _out(t: dict) -> dict:
    out = {
        "uri": t["uri"],
        "title": t["title"],
        "artist": t["artist"],
        "album": t["album"],
        "art": t["thumb"],
        "cover": t["art"],
        "durationMs": t["duration_ms"],
    }
    if "position" in t:
        out["position"] = t["position"]
    return out


def _done():
    """After a command: what's playing now."""
    settle(g.user)
    db.session.commit()
    return jsonify(me=me_json(g.user))


# ---------- Your music ----------


@bp.get("/player/liked")
@auth_required()
@spotify_call
def liked():
    """Liked Songs. A login from before Hearby asked for them gets your top tracks, and a nudge to reconnect."""
    acc = _browse()
    if "user-library-read" in spotify.missing_scopes(acc):
        tracks = spotify.top_tracks(acc) if _offset() == 0 else []
        return jsonify(tracks=[_out(t) for t in tracks], next=None, source="top")
    tracks, nxt = spotify.liked(acc, _offset())
    return jsonify(tracks=[_out(t) for t in tracks], next=nxt, source="liked")


@bp.get("/player/playlists")
@auth_required()
@spotify_call
def playlists():
    acc = _browse()
    _needs(acc, "playlist-read-private")
    items, nxt = spotify.playlists(acc, _offset())
    return jsonify(playlists=items, next=nxt)


@bp.get("/player/playlists/<playlist_id>")
@auth_required()
@spotify_call
def playlist(playlist_id: str):
    acc = _browse()
    _needs(acc, "playlist-read-private")
    if not spotify.PLAYLIST_ID.fullmatch(playlist_id):
        raise bad_request("That isn't a Spotify playlist.")
    tracks, nxt = spotify.playlist_tracks(acc, playlist_id, _offset())
    return jsonify(tracks=[_out(t) for t in tracks], next=nxt)


@bp.get("/player/search")
@auth_required()
@spotify_call
def search():
    acc = _account()
    q = clean_text(request.args.get("q"), 100)
    if len(q) < 2:
        return jsonify(tracks=[])
    limiter.hit(f"search:{g.user.id}", 90, 600, "That's a lot of searching. Give it a minute.")
    return jsonify(tracks=[_out(t) for t in spotify.search(acc, q)])


@bp.get("/player/devices")
@auth_required()
@spotify_call
def devices():
    return jsonify(devices=spotify.devices(_browse()))


# ---------- Control ----------


@bp.post("/player/play")
@auth_required()
@spotify_call
def play():
    """Play a song.

    From a playlist or Liked Songs it plays that list from the song, as Spotify does, and only that list (shuffle
    stays inside it). A single song from search jumps the queue: songs already queued come next, then whatever was
    playing carries on. With shuffle: true, Spotify shuffle is turned on for the list.
    """
    acc = _control()
    body = _body()
    uri = _uri(body.get("uri"))
    src = body.get("from") if isinstance(body.get("from"), dict) else {}
    device = spotify.clean_device_id(body.get("deviceId"))
    kind = src.get("kind")
    queued = False
    if kind == "playlist":
        pid = src.get("id")
        if not isinstance(pid, str) or not spotify.PLAYLIST_ID.fullmatch(pid):
            raise bad_request("That isn't a Spotify playlist.")
        spotify.play(acc, context_uri=f"spotify:playlist:{pid}", position=_position(src.get("position")), device_id=device)
    elif kind == "liked" and "user-library-read" not in spotify.missing_scopes(acc):
        spotify.play_liked(acc, uri, _position(src.get("position")), device)
    else:
        queued = not spotify.play_now(acc, uri, device)
    if src.get("shuffle") is True and kind in ("playlist", "liked"):
        spotify.shuffle(acc, True)
    settle(g.user)
    db.session.commit()
    return jsonify(me=me_json(g.user), queued=queued)


@bp.post("/player/shuffle")
@auth_required()
@spotify_call
def shuffle():
    """Shuffle on or off, within what's playing."""
    on = _body().get("on")
    if not isinstance(on, bool):
        raise bad_request("Say whether shuffle is on.")
    spotify.shuffle(_control(), on)
    return _done()


@bp.post("/player/keep-going")
@auth_required()
@spotify_call
def keep_going():
    """The music ran out in the browser player: carry on with more of your music."""
    acc = _control()
    spotify.keep_going(acc, g.user.np_uri, spotify.clean_device_id(_body().get("deviceId")))
    return _done()


@bp.post("/player/queue")
@auth_required()
@spotify_call
def queue():
    """Add a song to the queue. With nothing playing, it starts straight away instead."""
    acc = _control()
    body = _body()
    uri = _uri(body.get("uri"))
    device = spotify.clean_device_id(body.get("deviceId"))
    if g.user.np_playing:
        spotify.queue_track(acc, uri, device)
        _show_in_up_next(acc, uri)
        db.session.commit()
        return jsonify(me=me_json(g.user), started=False)
    spotify.play_track(acc, uri, device)
    settle(g.user)
    db.session.commit()
    return jsonify(me=me_json(g.user), started=True)


def _show_in_up_next(acc: SpotifyAccount, uri: str) -> None:
    """A song the host queues themselves shows in Up next in their live room, alongside queued requests, so the
    room sees the real queue. Playing a playlist never adds anything here: the queue is only what was queued."""
    now = utcnow()
    rooms = Room.query.filter(Room.host_id == g.user.id, Room.ended_at.is_(None), Room.expires_at > now).all()
    if not rooms:
        return
    found = spotify.track(acc, uri)
    if not found:
        return
    for room in rooms:
        db.session.add(
            SongRequest(
                room_id=room.id,
                user_id=g.user.id,
                text=clean_text(spotify.label(found), 120),
                status="queued",
                spotify_uri=uri,
                queued_at=now,
            )
        )


@bp.post("/player/pause")
@auth_required()
@spotify_call
def pause():
    spotify.pause(_control())
    return _done()


@bp.post("/player/resume")
@auth_required()
@spotify_call
def resume():
    acc = _control()
    spotify.play(acc, device_id=spotify.clean_device_id(_body().get("deviceId")))
    return _done()


@bp.get("/player/up-next")
@auth_required()
@spotify_call
def up_next():
    """Covers of what plays next, to fetch ahead so Next swaps the picture at once."""
    art = spotify.upcoming_art(_browse())
    g.user.np_next_art = art  # the room's guests fetch these too
    db.session.commit()
    res = jsonify(art=art)
    res.headers["Cache-Control"] = "no-store"
    return res


@bp.post("/player/next")
@auth_required()
@spotify_call
def next_song():
    acc = _control()
    spotify.skip(acc, spotify.clean_device_id(_body().get("deviceId")))
    return _done()


@bp.post("/player/previous")
@auth_required()
@spotify_call
def previous_song():
    acc = _control()
    spotify.previous(acc, spotify.clean_device_id(_body().get("deviceId")))
    return _done()


@bp.post("/player/seek")
@auth_required()
@spotify_call
def seek():
    """Jump to a point in the song that's playing."""
    pos = _body().get("positionMs")
    if not isinstance(pos, int) or isinstance(pos, bool) or pos < 0:
        raise bad_request("Pick a point in the song.")
    acc = _account()
    limiter.hit(f"seek:{g.user.id}", 60, 600, "Slow down a little. Spotify limits how fast you can jump around.")
    u = g.user
    if u.np_duration_ms:
        pos = min(pos, max(0, u.np_duration_ms - 1000))
    spotify.seek(acc, pos)
    seeked(u, pos)
    db.session.commit()
    return jsonify(me=me_json(u))


@bp.post("/player/transfer")
@auth_required()
@spotify_call
def transfer():
    """Move what's playing to another device, such as this browser."""
    acc = _control()
    device = spotify.clean_device_id(_body().get("deviceId"))
    if not device:
        raise bad_request("Pick a device.")
    spotify.transfer(acc, device)
    return _done()


@bp.get("/player/token")
@auth_required()
@spotify_call
def token():
    """Your own Spotify token, for Spotify's player in your browser. Never anyone else's."""
    acc = _account()
    _needs(acc, "streaming")
    limiter.hit(f"webtoken:{g.user.id}", 40, 600, "Spotify's browser player asked too often. Reload the page.")
    access, expires_in = spotify.web_token(acc)
    res = jsonify(accessToken=access, expiresIn=expires_in)
    res.headers["Cache-Control"] = "no-store"
    return res
