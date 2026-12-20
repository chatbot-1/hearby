"""Your own profile, taste, sharing settings, and full deletion."""

from flask import Blueprint, g, jsonify, request

from ..errors import bad_request
from ..extensions import db
from ..models import (
    Block,
    Connect,
    Encounter,
    LastfmAccount,
    Message,
    OAuthState,
    Report,
    Room,
    RoomMember,
    Session,
    SongRequest,
    SpotifyAccount,
    User,
)
from ..music import spotify
from ..music.nowplaying import _apply, refresh, sync_taste
from ..presence import presence
from ..security import auth_required, limiter
from ..textfilter import has_abuse, mask
from ..util import clean_text, utcnow
from ..views import me_json
from .auth import stop_music

bp = Blueprint("me", __name__)


@bp.get("/me")
@auth_required(verified=False)
def get_me():
    if g.user.age_verified:
        refresh(g.user, fast=True)
        db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.patch("/me")
@auth_required()
def update_me():
    body = request.get_json(silent=True) or {}
    u = g.user
    if "name" in body:
        name = clean_text(body["name"], 40)
        if len(name) < 2:
            raise bad_request("Enter a name of at least 2 characters.", "name")
        if has_abuse(name):
            raise bad_request("Pick a different name.", "name")
        u.name = name
    if "tagline" in body:
        u.tagline = mask(clean_text(body["tagline"], 80))
    if "shareMode" in body:
        if body["shareMode"] not in ("live", "vibe"):
            raise bad_request("Choose live or vibe.")
        u.share_mode = body["shareMode"]
    if "showPhoto" in body:
        u.show_photo = bool(body["showPhoto"])
    if "privateSession" in body:
        u.private_session = bool(body["privateSession"])
        if u.private_session:
            _apply(u, None)
        else:
            u.np_checked_at = None
            refresh(u, force=True)
    db.session.commit()
    return jsonify(me=me_json(u))


def _clean_list(values, max_items: int, max_len: int) -> list[str]:
    if not isinstance(values, list):
        return []
    seen, out = set(), []
    for v in values:
        item = clean_text(v, max_len)
        if item and item.lower() not in seen:
            seen.add(item.lower())
            out.append(item)
        if len(out) >= max_items:
            break
    return out


@bp.put("/me/taste")
@auth_required()
def set_taste():
    body = request.get_json(silent=True) or {}
    artists = _clean_list(body.get("artists"), 30, 80)
    genres = [g_.lower() for g_ in _clean_list(body.get("genres"), 10, 40)]
    if len(artists) < 3:
        raise bad_request("Add at least 3 artists so matching has something to compare.", "artists")
    g.user.taste_artists = artists
    g.user.taste_genres = genres
    g.user.taste_source = "manual"
    g.user.taste_updated_at = utcnow()
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.post("/me/now-playing")
@auth_required()
def set_now_playing():
    body = request.get_json(silent=True) or {}
    title = mask(clean_text(body.get("title"), 200))
    artist = mask(clean_text(body.get("artist"), 200))
    if not title or not artist:
        raise bad_request("Enter both the song and the artist.")
    limiter.hit(f"np:{g.user.id}", 30, 3600, "That's a lot of track changes. Try again in a bit.")
    u = g.user
    u.manual_title, u.manual_artist, u.manual_set_at = title, artist, utcnow()
    refresh(u, force=True)
    db.session.commit()
    return jsonify(me=me_json(u))


@bp.delete("/me/now-playing")
@auth_required()
def clear_now_playing():
    u = g.user
    u.manual_title = u.manual_artist = u.manual_set_at = None
    if u.np_source == "manual":
        _apply(u, None)
    db.session.commit()
    return jsonify(me=me_json(u))


@bp.post("/me/sync")
@auth_required()
def sync():
    limiter.hit(f"sync:{g.user.id}", 10, 3600, "You synced a lot just now. Try again in a while.")
    if not sync_taste(g.user):
        raise bad_request("Couldn't reach your music account. Check it's connected, then try again.", "sync_failed")
    sp = db.session.get(SpotifyAccount, g.user.id)
    if sp and not sp.needs_reauth:
        try:
            spotify.refresh_photo(sp)
        except spotify.SpotifyError:
            pass  # the photo is a nicety; taste already synced
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.delete("/me/sources/<provider>")
@auth_required()
def disconnect(provider: str):
    """Disconnect a music account and delete everything Hearby pulled from it (Spotify policy I.1.2)."""
    u = g.user
    if provider == "spotify":
        SpotifyAccount.query.filter_by(user_id=u.id).delete()
    elif provider == "lastfm":
        LastfmAccount.query.filter_by(user_id=u.id).delete()
    else:
        raise bad_request("Unknown music account.")
    if u.taste_source == provider:
        u.taste_artists, u.taste_genres, u.taste_source, u.taste_updated_at = [], [], None, None
        sync_taste(u)  # fall back to the other account, if any
    if u.np_source == provider:
        _apply(u, None)
    db.session.commit()
    return jsonify(me=me_json(u))


@bp.post("/me/hidden")
@auth_required()
def hide():
    body = request.get_json(silent=True) or {}
    kind, value = body.get("kind"), clean_text(body.get("value"), 200)
    if kind not in ("artist", "track") or not value:
        raise bad_request("Say what to hide.")
    field = "hidden_artists" if kind == "artist" else "hidden_tracks"
    current = list(getattr(g.user, field) or [])
    if value.lower() not in {v.lower() for v in current}:
        setattr(g.user, field, (current + [value])[-100:])
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.delete("/me/hidden")
@auth_required()
def unhide():
    body = request.get_json(silent=True) or {}
    kind, value = body.get("kind"), clean_text(body.get("value"), 200)
    field = "hidden_artists" if kind == "artist" else "hidden_tracks"
    setattr(g.user, field, [v for v in (getattr(g.user, field) or []) if v.lower() != value.lower()])
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.delete("/me")
@auth_required(verified=False)
def delete_me():
    stop_music(g.user)
    delete_account(g.user)
    return jsonify(ok=True)


def delete_account(user: User) -> None:
    """Remove a person and everything about them, straight away."""
    uid = user.id
    presence.remove(uid)
    hosted = [r.id for r in Room.query.filter_by(host_id=uid).all()]
    if hosted:
        SongRequest.query.filter(SongRequest.room_id.in_(hosted)).delete(synchronize_session=False)
        RoomMember.query.filter(RoomMember.room_id.in_(hosted)).delete(synchronize_session=False)
        Room.query.filter(Room.id.in_(hosted)).delete(synchronize_session=False)
    SongRequest.query.filter_by(user_id=uid).delete()
    RoomMember.query.filter_by(user_id=uid).delete()
    Connect.query.filter((Connect.from_id == uid) | (Connect.to_id == uid)).delete(synchronize_session=False)
    Message.query.filter((Message.from_id == uid) | (Message.to_id == uid)).delete(synchronize_session=False)
    Block.query.filter((Block.blocker_id == uid) | (Block.blocked_id == uid)).delete(synchronize_session=False)
    Encounter.query.filter((Encounter.user_a == uid) | (Encounter.user_b == uid)).delete(synchronize_session=False)
    Report.query.filter_by(reporter_id=uid).update({"reporter_id": None})
    OAuthState.query.filter_by(user_id=uid).delete()
    SpotifyAccount.query.filter_by(user_id=uid).delete()
    LastfmAccount.query.filter_by(user_id=uid).delete()
    Session.query.filter_by(user_id=uid).delete()
    db.session.delete(user)
    db.session.commit()
