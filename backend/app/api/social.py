"""People you've crossed paths with, mutual connects, chat, and safety (block and report)."""

from datetime import date, timedelta

from flask import Blueprint, g, jsonify, request
from sqlalchemy import and_, or_

from .. import demo
from ..errors import ApiError, bad_request, forbidden, not_found
from ..extensions import db
from ..models import Block, Connect, Encounter, Message, Report, Room, RoomMember, User
from ..music.nowplaying import refresh_many
from ..security import auth_required, limiter
from ..textfilter import mask
from ..util import clean_text, iso, utcnow
from ..views import blocked_ids, connection_map, has_context, people_json, person_json

bp = Blueprint("social", __name__)

# Must match the choices in the app's report form
REPORT_REASONS = {
    "Harassment or unwanted contact",
    "Fake profile or spam",
    "Looks under 18",
    "Hateful or explicit content",
    "Something else",
}


# ---------------------------------------------------------------- helpers


def _other(user_id: str) -> User:
    """Someone the signed-in person may see: real, verified, not themselves, not blocked either way."""
    me = g.user
    other = db.session.get(User, user_id) if user_id and user_id != me.id else None
    if not other or not other.age_verified or other.id in blocked_ids(me.id):
        raise not_found("This person isn't available.")
    return other


def _pair(a: str, b: str):
    return or_(and_(Connect.from_id == a, Connect.to_id == b), and_(Connect.from_id == b, Connect.to_id == a))


def _messages_between(a: str, b: str):
    return or_(and_(Message.from_id == a, Message.to_id == b), and_(Message.from_id == b, Message.to_id == a))


def _sever(a: str, b: str) -> None:
    """Remove a connection and the conversation that came with it, both ways."""
    Connect.query.filter(_pair(a, b)).delete(synchronize_session=False)
    Message.query.filter(_messages_between(a, b)).delete(synchronize_session=False)


def _require_mutual(other: User) -> None:
    if connection_map(g.user.id).get(other.id) != "mutual":
        raise forbidden("You can message someone once you've both connected.", "not_connected")


def _message_json(m: Message, me_id: str) -> dict:
    return {"id": m.id, "fromMe": m.from_id == me_id, "text": m.text, "createdAt": iso(m.created_at)}


def _block(me: User, other_id: str) -> None:
    if not Block.query.filter_by(blocker_id=me.id, blocked_id=other_id).first():
        db.session.add(Block(blocker_id=me.id, blocked_id=other_id))
    _sever(me.id, other_id)
    # Neither stays in a room the other one hosts.
    now = utcnow()
    for host_id, guest_id in ((me.id, other_id), (other_id, me.id)):
        hosted = [r.id for r in Room.query.filter_by(host_id=host_id).all()]
        if hosted:
            RoomMember.query.filter(
                RoomMember.room_id.in_(hosted), RoomMember.user_id == guest_id, RoomMember.left_at.is_(None)
            ).update({"left_at": now}, synchronize_session=False)


# ---------------------------------------------------------------- people and connects


@bp.get("/people/<user_id>")
@auth_required()
def get_person(user_id: str):
    other = _other(user_id)
    if not has_context(g.user.id, other.id):
        raise not_found("This person isn't available.")
    refresh_many([other], budget=1)
    return jsonify(person=person_json(g.user, other))


@bp.get("/connects")
@auth_required()
def list_connects():
    me = g.user
    conns = connection_map(me.id)
    hidden = blocked_ids(me.id)
    ids = [i for i in conns if i not in hidden]
    users = User.query.filter(User.id.in_(ids)).all() if ids else []
    by_state: dict[str, list[User]] = {"mutual": [], "incoming": [], "outgoing": []}
    for u in sorted(users, key=lambda u: u.name.lower()):
        by_state[conns[u.id]].append(u)
    refresh_many(by_state["mutual"])
    return jsonify(
        mutual=people_json(me, by_state["mutual"]),
        incoming=people_json(me, by_state["incoming"]),
        outgoing=people_json(me, by_state["outgoing"]),
    )


@bp.post("/connects/<user_id>")
@auth_required()
def connect(user_id: str):
    me = g.user
    other = _other(user_id)
    if not has_context(me.id, other.id):
        raise forbidden("You can connect with people you've shared a room or the radar with.", "no_context")
    if not Connect.query.filter_by(from_id=me.id, to_id=other.id).first():
        limiter.hit(f"connect:{me.id}", 30, 3600, "That's a lot of connects for one hour. Try again later.")
        db.session.add(Connect(from_id=me.id, to_id=other.id))
        demo.on_connect(me, other)
        db.session.commit()
    return jsonify(person=person_json(me, other))


@bp.post("/connects/<user_id>/accept")
@auth_required()
def accept(user_id: str):
    me = g.user
    other = _other(user_id)
    if connection_map(me.id).get(other.id) not in ("incoming", "mutual"):
        raise ApiError(409, "no_request", "There's no request from this person to accept.")
    if not Connect.query.filter_by(from_id=me.id, to_id=other.id).first():
        db.session.add(Connect(from_id=me.id, to_id=other.id))
        db.session.commit()
    return jsonify(person=person_json(me, other))


@bp.post("/connects/<user_id>/decline")
@auth_required()
def decline(user_id: str):
    me = g.user
    other = _other(user_id)
    Connect.query.filter_by(from_id=other.id, to_id=me.id).delete()
    db.session.commit()
    return jsonify(person=person_json(me, other))


@bp.delete("/connects/<user_id>")
@auth_required()
def disconnect(user_id: str):
    """Withdraw a request or remove a connection. Messages between you are deleted too."""
    me = g.user
    other = _other(user_id)
    _sever(me.id, other.id)
    db.session.commit()
    return jsonify(person=person_json(me, other, "none"))


@bp.get("/encounters")
@auth_required()
def encounters():
    me = g.user
    since = date.today() - timedelta(days=30)
    rows = (
        Encounter.query.filter(or_(Encounter.user_a == me.id, Encounter.user_b == me.id), Encounter.day >= since)
        .order_by(Encounter.day.desc(), Encounter.created_at.desc())
        .limit(300)
        .all()
    )
    hidden = blocked_ids(me.id)
    latest = {}
    for r in rows:
        oid = r.user_b if r.user_a == me.id else r.user_a
        if oid not in hidden and oid not in latest:
            latest[oid] = r
    users = {u.id: u for u in User.query.filter(User.id.in_(list(latest))).all()} if latest else {}
    people = [users[i] for i in latest if i in users and users[i].age_verified][:60]
    conns = connection_map(me.id)
    return jsonify(
        encounters=[
            {
                "person": person_json(me, u, conns.get(u.id, "none")),
                "context": latest[u.id].context,
                "day": latest[u.id].day.isoformat(),
            }
            for u in people
        ]
    )


# ---------------------------------------------------------------- chat


@bp.get("/chats/<user_id>")
@auth_required()
def get_chat(user_id: str):
    me = g.user
    other = _other(user_id)
    _require_mutual(other)
    rows = (
        Message.query.filter(_messages_between(me.id, other.id), Message.created_at <= utcnow())
        .order_by(Message.created_at.desc())
        .limit(200)
        .all()
    )
    refresh_many([other], budget=1)
    return jsonify(
        person=person_json(me, other, "mutual"),
        messages=[_message_json(m, me.id) for m in reversed(rows)],
    )


@bp.post("/chats/<user_id>")
@auth_required()
def send_message(user_id: str):
    me = g.user
    other = _other(user_id)
    _require_mutual(other)
    text = clean_text((request.get_json(silent=True) or {}).get("text"), 500)
    if not text:
        raise bad_request("Type a message first.", "text")
    limiter.hit(f"msg:{me.id}", 30, 60, "You're sending messages fast. Wait a moment.")
    msg = Message(from_id=me.id, to_id=other.id, text=mask(text))
    db.session.add(msg)
    demo.on_message(me, other)
    db.session.commit()
    return jsonify(message=_message_json(msg, me.id)), 201


# ---------------------------------------------------------------- safety


@bp.get("/blocks")
@auth_required()
def list_blocks():
    rows = Block.query.filter_by(blocker_id=g.user.id).order_by(Block.created_at.desc()).all()
    users = {u.id: u for u in User.query.filter(User.id.in_([r.blocked_id for r in rows])).all()} if rows else {}
    return jsonify(
        blocks=[
            {"id": r.blocked_id, "name": users[r.blocked_id].name, "blockedAt": iso(r.created_at)}
            for r in rows
            if r.blocked_id in users
        ]
    )


@bp.post("/blocks/<user_id>")
@auth_required()
def block(user_id: str):
    me = g.user
    other = db.session.get(User, user_id)
    if not other or other.id == me.id:
        raise not_found("This person isn't available.")
    _block(me, other.id)
    db.session.commit()
    return jsonify(ok=True)


@bp.delete("/blocks/<user_id>")
@auth_required()
def unblock(user_id: str):
    Block.query.filter_by(blocker_id=g.user.id, blocked_id=user_id).delete()
    db.session.commit()
    return jsonify(ok=True)


@bp.post("/reports")
@auth_required()
def report():
    me = g.user
    body = request.get_json(silent=True) or {}
    user_id = body.get("userId")
    other = db.session.get(User, user_id) if isinstance(user_id, str) else None
    if not other or other.id == me.id:
        raise not_found("This person isn't available.")
    reason = clean_text(body.get("reason"), 80)
    if reason not in REPORT_REASONS:
        raise bad_request("Choose what happened.", "reason")
    limiter.hit(f"report:{me.id}", 10, 3600, "You've sent a lot of reports. Try again in an hour.")
    db.session.add(
        Report(
            reporter_id=me.id,
            reported_id=other.id,
            reason=reason,
            details=clean_text(body.get("details"), 1000),
            context=clean_text(body.get("context"), 60),
        )
    )
    if body.get("block") is True:
        _block(me, other.id)
    db.session.commit()
    return jsonify(ok=True)
