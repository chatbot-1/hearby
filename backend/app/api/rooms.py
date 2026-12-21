"""Party rooms: start one, join by its code, see who's in, request songs."""

import re
import secrets
from datetime import timedelta

from flask import Blueprint, g, jsonify, request

from .. import demo
from ..errors import ApiError, bad_request, forbidden, not_found
from ..extensions import db
from ..geohash import PRECISION, is_valid, neighbours
from ..models import Room, RoomMember, SongRequest, SpotifyAccount, User
from ..music import spotify
from ..music.nowplaying import controlled, refresh_many, settle, show_started, track_json
from ..security import auth_required, limiter
from ..textfilter import has_abuse, mask
from ..util import clean_text, iso, utcnow
from ..views import blocked_ids, people_json, person_json, record_encounters

bp = Blueprint("rooms", __name__)

CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
CODE_RE = re.compile(r"^[A-Z2-9]{6}$")
HOURS = (2, 4, 6, 12)
MAX_HOSTED = 3
MAX_MEMBERS = 300
MAX_OPEN_REQUESTS = 3
MAX_NEARBY = 20


# ---------------------------------------------------------------- helpers


def _new_code() -> str:
    for _ in range(20):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(6))
        if not Room.query.filter_by(code=code).first():
            return code
    raise ApiError(503, "busy", "Couldn't make a room code. Try again.")


def _cell(value) -> str:
    """A coarse area from the browser, as the radar takes it. Never a precise spot."""
    if not isinstance(value, str) or not is_valid(value) or len(value) < PRECISION:
        raise bad_request("Location wasn't readable. Try again.", "cell")
    return value.lower()[:PRECISION]


def _room(code: str) -> Room:
    code = (code or "").strip().upper()
    if not CODE_RE.match(code):
        raise not_found("That code isn't a room. Codes are 6 letters and numbers.")
    room = Room.query.filter_by(code=code).first()
    if not room:
        raise not_found("No room has that code. Check it with the host.")
    return room


def _active(room: Room) -> bool:
    return room.ended_at is None and room.expires_at > utcnow()


def _membership(room: Room, user_id: str) -> RoomMember | None:
    return RoomMember.query.filter_by(room_id=room.id, user_id=user_id).first()


def _is_member(room: Room, user_id: str) -> bool:
    m = _membership(room, user_id)
    return bool(m and m.left_at is None and m.joined_at <= utcnow())


def _member_ids(room: Room, hidden: set[str]) -> list[str]:
    rows = (
        RoomMember.query.filter(
            RoomMember.room_id == room.id, RoomMember.left_at.is_(None), RoomMember.joined_at <= utcnow()
        )
        .order_by(RoomMember.joined_at)
        .all()
    )
    return [r.user_id for r in rows if r.user_id not in hidden]


def _host_can_queue(room: Room) -> bool:
    acc = db.session.get(SpotifyAccount, room.host_id)
    return bool(acc and not acc.needs_reauth and spotify.configured())


def _summary(room: Room, me: User, hidden: set[str]) -> dict:
    host = db.session.get(User, room.host_id)
    return {
        "code": room.code,
        "name": room.name,
        "hostName": host.name if host else "Someone",
        "isHost": room.host_id == me.id,
        "memberCount": len(_member_ids(room, hidden)),
        "expiresAt": iso(room.expires_at),
        "endedAt": iso(room.ended_at),
        "listed": room.cell is not None,
    }


def _room_song(host: User) -> dict | None:
    """The song a room's guests hear, for people deciding whether to walk in."""
    t = track_json(host, for_self=False, hosting=True)
    if not t:
        return None
    return {"title": t["title"], "artist": t["artist"], "art": t.get("art"), "playing": bool(t.get("playing"))}


def _requests_json(room: Room, hidden: set[str], now_uri: str | None = None) -> list[dict]:
    rows = (
        SongRequest.query.filter(
            SongRequest.room_id == room.id,
            SongRequest.status != "dismissed",
            SongRequest.created_at <= utcnow(),
        )
        .order_by(SongRequest.created_at.desc())
        .limit(30)
        .all()
    )
    users = {u.id: u for u in User.query.filter(User.id.in_({r.user_id for r in rows})).all()} if rows else {}
    out = []
    for r in rows:
        if r.user_id in hidden or r.user_id not in users:
            continue
        out.append(
            {
                "id": r.id,
                "text": r.text,
                "status": r.status,
                # the host's song right now: shown as "Playing now", not as already played
                "playing": bool(now_uri and r.spotify_uri == now_uri and r.status in ("played", "queued")),
                "by": {"id": r.user_id, "name": users[r.user_id].name},
                "createdAt": iso(r.created_at),
                # to the millisecond, so songs queued in the same second keep their order
                "queuedAt": r.queued_at.isoformat(timespec="milliseconds") + "Z" if r.queued_at else None,
            }
        )
    return out


def _room_json(room: Room, me: User) -> dict:
    hidden = blocked_ids(me.id)
    ids = _member_ids(room, hidden)
    users = {u.id: u for u in User.query.filter(User.id.in_(ids)).all()} if ids else {}
    members = [users[i] for i in ids if i in users]
    host = db.session.get(User, room.host_id)
    active = _active(room)
    if active:
        refresh_many(members, hosts={room.host_id})
        record_encounters(me.id, [m.id for m in members], room.name)
        if host and host.np_uri:
            SongRequest.query.filter_by(room_id=room.id, status="queued", spotify_uri=host.np_uri).update(
                {"status": "played"}
            )
    data = _summary(room, me, hidden)
    data.update(
        {
            "isMember": True,
            "active": active,
            "host": person_json(me, host),
            "members": people_json(me, members),
            "requests": _requests_json(room, hidden, host.np_uri if host and host.np_playing and active else None),
            "hostCanQueue": room.host_id == me.id and _host_can_queue(room),
            # Covers of the host's next songs, so guests' screens can swap the picture as soon as the song changes
            "nextArt": (host.np_next_art or [])[:3] if active and host and not host.private_session else [],
        }
    )
    return data


def _member_room(code: str) -> Room:
    room = _room(code)
    if room.host_id in blocked_ids(g.user.id):
        raise not_found("No room has that code. Check it with the host.")
    if not _is_member(room, g.user.id):
        raise forbidden("Join this room to see who's in.", "not_member")
    return room


def _hosted_room(code: str) -> Room:
    room = _room(code)
    if room.host_id != g.user.id:
        raise forbidden("Only the host can do that.", "not_host")
    return room


def _live_room(room: Room) -> None:
    if not _active(room):
        raise ApiError(409, "room_ended", "This room has ended.")


# ---------------------------------------------------------------- routes


@bp.get("/rooms")
@auth_required()
def list_rooms():
    me = g.user
    now = utcnow()
    rows = (
        db.session.query(Room)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .filter(
            RoomMember.user_id == me.id,
            RoomMember.left_at.is_(None),
            Room.ended_at.is_(None),
            Room.expires_at > now,
        )
        .order_by(Room.created_at.desc())
        .all()
    )
    hidden = blocked_ids(me.id)
    return jsonify(rooms=[_summary(r, me, hidden) for r in rows if r.host_id not in hidden])


@bp.post("/rooms")
@auth_required()
def create_room():
    me = g.user
    limiter.hit(f"room:new:{me.id}", 10, 3600, "You've started a lot of rooms. Try again in an hour.")
    body = request.get_json(silent=True) or {}
    name = clean_text(body.get("name"), 60)
    if len(name) < 2:
        raise bad_request("Give the room a name of at least 2 characters.", "name")
    if has_abuse(name):
        raise bad_request("Pick a different room name.", "name")
    cell = _cell(body["cell"]) if body.get("cell") is not None else None
    hours = body.get("hours")
    if hours not in HOURS:
        raise bad_request("Choose how long the room stays open: 2, 4, 6 or 12 hours.", "hours")

    now = utcnow()
    hosting = Room.query.filter(Room.host_id == me.id, Room.ended_at.is_(None), Room.expires_at > now).count()
    if hosting >= MAX_HOSTED:
        raise ApiError(409, "too_many_rooms", f"You can host {MAX_HOSTED} rooms at once. End one to start another.")

    room = Room(code=_new_code(), name=name, host_id=me.id, expires_at=now + timedelta(hours=hours), cell=cell)
    db.session.add(room)
    db.session.flush()
    db.session.add(RoomMember(room_id=room.id, user_id=me.id, joined_at=now))
    demo.on_room_created(room)
    db.session.commit()
    return jsonify(room=_room_json(room, me)), 201


@bp.get("/rooms/nearby")
@auth_required()
def nearby_rooms():
    """Open rooms their hosts listed in your area or the one next to it. Rooms you're in are on your list already."""
    me = g.user
    limiter.hit(f"rooms:nearby:{me.id}", 120, 600, "That's a lot of looking. Give it a minute.")
    my_cell = _cell(request.args.get("cell"))
    demo.on_nearby(my_cell, me.id)
    now = utcnow()
    rooms = Room.query.filter(
        Room.cell.in_({my_cell} | neighbours(my_cell)),
        Room.ended_at.is_(None),
        Room.expires_at > now,
        Room.host_id != me.id,
    ).all()
    hidden = blocked_ids(me.id)
    inside = (
        {
            m.room_id
            for m in RoomMember.query.filter(
                RoomMember.user_id == me.id,
                RoomMember.left_at.is_(None),
                RoomMember.room_id.in_([r.id for r in rooms]),
            )
        }
        if rooms
        else set()
    )
    hosts = {u.id: u for u in User.query.filter(User.id.in_({r.host_id for r in rooms}))} if rooms else {}
    rooms = [
        r
        for r in rooms
        if r.id not in inside and r.host_id not in hidden and r.host_id in hosts and hosts[r.host_id].age_verified
    ]
    counts = {r.id: len(_member_ids(r, hidden)) for r in rooms}
    rooms.sort(key=lambda r: (r.cell != my_cell, -counts[r.id], -r.created_at.timestamp()))
    rooms = rooms[:MAX_NEARBY]

    refresh_many([hosts[r.host_id] for r in rooms], budget=3, hosts={r.host_id for r in rooms})
    people = {p["id"]: p for p in people_json(me, list({r.host_id: hosts[r.host_id] for r in rooms}.values()))}
    out = [
        {
            "code": r.code,
            "name": r.name,
            "hostName": hosts[r.host_id].name,
            "host": people[r.host_id],
            "memberCount": counts[r.id],
            "expiresAt": iso(r.expires_at),
            "zone": "here" if r.cell == my_cell else "around",
            "nowPlaying": _room_song(hosts[r.host_id]),
        }
        for r in rooms
    ]
    db.session.commit()
    return jsonify(rooms=out)


@bp.get("/rooms/<code>/preview")
@auth_required()
def preview_room(code: str):
    me = g.user
    room = _room(code)
    hidden = blocked_ids(me.id)
    if room.host_id in hidden:
        raise not_found("No room has that code. Check it with the host.")
    host = db.session.get(User, room.host_id)
    return jsonify(
        room={
            "code": room.code,
            "name": room.name,
            "hostName": host.name if host else "Someone",
            "memberCount": len(_member_ids(room, hidden)),
            "expiresAt": iso(room.expires_at),
            "active": _active(room),
            "isMember": _is_member(room, me.id),
        }
    )


@bp.get("/rooms/<code>")
@auth_required()
def get_room(code: str):
    room = _member_room(code)
    data = _room_json(room, g.user)
    db.session.commit()
    return jsonify(room=data)


@bp.post("/rooms/<code>/join")
@auth_required()
def join_room(code: str):
    me = g.user
    limiter.hit(f"room:join:{me.id}", 30, 3600, "You've joined a lot of rooms. Try again in a while.")
    room = _room(code)
    if room.host_id in blocked_ids(me.id):
        raise not_found("No room has that code. Check it with the host.")
    _live_room(room)

    m = _membership(room, me.id)
    if m and m.left_at is None and m.joined_at <= utcnow():
        return jsonify(room=_room_json(room, me))
    if len(_member_ids(room, set())) >= MAX_MEMBERS:
        raise ApiError(409, "room_full", "This room is full.")
    if m:
        m.left_at = None
        m.joined_at = utcnow()
    else:
        db.session.add(RoomMember(room_id=room.id, user_id=me.id, joined_at=utcnow()))
    db.session.flush()
    demo.on_room_joined(room, me)
    data = _room_json(room, me)
    db.session.commit()
    return jsonify(room=data)


@bp.post("/rooms/<code>/leave")
@auth_required()
def leave_room(code: str):
    room = _room(code)
    if room.host_id == g.user.id:
        raise ApiError(409, "host_cannot_leave", "You're the host. End the room instead.")
    m = _membership(room, g.user.id)
    if m and m.left_at is None:
        m.left_at = utcnow()
        db.session.commit()
    return jsonify(ok=True)


@bp.post("/rooms/<code>/end")
@auth_required()
def end_room(code: str):
    room = _hosted_room(code)
    if room.ended_at is None:
        room.ended_at = utcnow()
        db.session.commit()
    return jsonify(ok=True)


@bp.post("/rooms/<code>/listing")
@auth_required()
def set_listing(code: str):
    """List the room for people nearby (at the host's area now), or take it off and go back to code only."""
    room = _hosted_room(code)
    _live_room(room)
    cell = (request.get_json(silent=True) or {}).get("cell")
    room.cell = _cell(cell) if cell is not None else None
    data = _room_json(room, g.user)
    db.session.commit()
    return jsonify(room=data)


@bp.post("/rooms/<code>/requests")
@auth_required()
def request_song(code: str):
    me = g.user
    room = _member_room(code)
    _live_room(room)
    limiter.hit(f"room:req:{me.id}", 12, 600, "That's a lot of requests. Give the host a few minutes.")
    text = clean_text((request.get_json(silent=True) or {}).get("text"), 120)
    if len(text) < 2:
        raise bad_request("Type a song and artist.", "text")
    open_count = SongRequest.query.filter_by(room_id=room.id, user_id=me.id, status="open").count()
    if open_count >= MAX_OPEN_REQUESTS:
        raise ApiError(409, "too_many_requests", f"You have {MAX_OPEN_REQUESTS} requests waiting. Wait for the host to get to them.")
    db.session.add(SongRequest(room_id=room.id, user_id=me.id, text=mask(text)))
    db.session.flush()
    data = _room_json(room, me)
    db.session.commit()
    return jsonify(room=data), 201


def _request_in(room: Room, req_id: str) -> SongRequest:
    req = db.session.get(SongRequest, req_id)
    if not req or req.room_id != room.id:
        raise not_found("That request is gone.")
    return req


def _host_spotify() -> SpotifyAccount:
    acc = db.session.get(SpotifyAccount, g.user.id)
    if not acc or not spotify.configured():
        raise ApiError(409, "no_spotify", "Connect Spotify in You to play requests.")
    limiter.hit(f"room:player:{g.user.id}", 30, 600, "Slow down a little. Spotify limits how fast songs can change.")
    controlled(g.user)
    return acc


def _spotify_reauth() -> ApiError:
    return ApiError(409, "spotify_reauth", "Spotify needs you to connect again. Reconnect it in You.")


def _device() -> str | None:
    """The device to play on, when the app picked one (this browser, say)."""
    body = request.get_json(silent=True)
    return spotify.clean_device_id(body.get("deviceId")) if isinstance(body, dict) else None


def _matched(acc: SpotifyAccount, req: SongRequest) -> dict:
    """The Spotify track for a request: found once, then remembered."""
    track = spotify.find_track(acc, req.text)
    req.spotify_uri = track["uri"]
    return track


@bp.post("/rooms/<code>/requests/<req_id>/queue")
@auth_required()
def queue_request(code: str, req_id: str):
    room = _hosted_room(code)
    _live_room(room)
    req = _request_in(room, req_id)
    acc = _host_spotify()
    started = not g.user.np_playing
    try:
        track = _matched(acc, req)
        if started:  # nothing on: start it rather than leave it waiting in a silent queue
            spotify.play_track(acc, track["uri"], _device())
        else:
            spotify.queue_track(acc, track["uri"], _device())
    except spotify.SpotifyError:
        raise _spotify_reauth()
    req.status = "played" if started else "queued"
    req.queued_at = None if started else utcnow()
    if started:
        show_started(g.user, track)
    db.session.flush()
    data = _room_json(room, g.user)
    db.session.commit()
    if started:
        return jsonify(room=data, playing=spotify.label(track))
    return jsonify(room=data, queued=spotify.label(track))


@bp.post("/rooms/<code>/requests/<req_id>/play")
@auth_required()
def play_request(code: str, req_id: str):
    """Play a request right now on the host's Spotify. It jumps the queue: songs already queued come next, then the
    host's playlist carries on. With nothing playing, it starts with more of the host's music after it."""
    room = _hosted_room(code)
    _live_room(room)
    req = _request_in(room, req_id)
    acc = _host_spotify()
    try:
        track = _matched(acc, req)
        now = spotify.play_now(acc, track["uri"], _device())
    except spotify.SpotifyError:
        raise _spotify_reauth()
    if now:
        req.status = "played"
        settle(g.user)
    else:  # too many songs queued to hop over: it waits its turn
        req.status = "queued"
        req.queued_at = utcnow()
    db.session.flush()
    data = _room_json(room, g.user)
    db.session.commit()
    if not now:
        return jsonify(room=data, queued=spotify.label(track))
    return jsonify(room=data, playing=spotify.label(track))


@bp.post("/rooms/<code>/requests/<req_id>/dismiss")
@auth_required()
def dismiss_request(code: str, req_id: str):
    room = _hosted_room(code)
    req = _request_in(room, req_id)
    req.status = "dismissed"
    db.session.flush()
    data = _room_json(room, g.user)
    db.session.commit()
    return jsonify(room=data)
