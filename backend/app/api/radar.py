"""Time-boxed visibility and the coarse-location radar. Only geohash cells reach the server."""

import time
from datetime import timedelta

from flask import Blueprint, g, jsonify, request

from .. import demo
from ..errors import bad_request, forbidden
from ..extensions import db
from ..geohash import RADAR_PRECISION, is_valid, neighbours
from ..models import User
from ..music.nowplaying import refresh_many
from ..presence import presence
from ..security import auth_required
from ..util import iso, utcnow
from ..views import blocked_ids, me_json, people_json, record_encounters

bp = Blueprint("radar", __name__)


def _cell(value) -> str:
    if not isinstance(value, str) or not is_valid(value) or len(value) < RADAR_PRECISION:
        raise bad_request("Location wasn't readable. Try again.", "cell")
    return value.lower()[:RADAR_PRECISION]


@bp.post("/visibility")
@auth_required()
def go_visible():
    body = request.get_json(silent=True) or {}
    minutes = body.get("minutes")
    if not isinstance(minutes, int) or not 15 <= minutes <= 180:
        raise bad_request("Choose between 15 minutes and 3 hours.")
    cell = _cell(body.get("cell"))
    until = utcnow() + timedelta(minutes=minutes)
    g.user.visible_until = until
    until_ts = time.time() + minutes * 60
    presence.put(g.user.id, cell, until_ts)
    demo.on_visible(cell, until_ts)
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.delete("/visibility")
@auth_required()
def go_hidden():
    g.user.visible_until = None
    presence.remove(g.user.id)
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.get("/radar")
@auth_required()
def radar():
    me = g.user
    now = utcnow()
    if not me.visible_until or me.visible_until <= now:
        raise forbidden("Go visible to see who's around. You only see people while they can see you.", "not_visible")
    until_ts = time.time() + (me.visible_until - now).total_seconds()
    my_cell = presence.put(me.id, _cell(request.args.get("cell")), until_ts)

    cells = {my_cell} | neighbours(my_cell)
    hidden = blocked_ids(me.id)
    entries = [(uid, c) for uid, c in presence.in_cells(cells) if uid != me.id and uid not in hidden]
    if demo.enabled() and not any(uid.startswith("demo_") for uid, _ in entries):
        # Demo listeners are placed when someone goes visible, so a restart (in-memory presence) or a new cell can leave the demo radar empty.
        demo.on_visible(my_cell, until_ts)
        entries = [(uid, c) for uid, c in presence.in_cells(cells) if uid != me.id and uid not in hidden]
    users = {u.id: u for u in User.query.filter(User.id.in_([uid for uid, _ in entries])).all()} if entries else {}

    people = []
    zones = {}
    for uid, c in entries:
        u = users.get(uid)
        if not u or not u.age_verified:
            continue
        if not u.is_demo and (not u.visible_until or u.visible_until <= now):
            presence.remove(uid)
            continue
        people.append(u)
        zones[uid] = "here" if c == my_cell else "around"

    refresh_many(people)
    record_encounters(me.id, [p.id for p in people], "On the radar")
    db.session.commit()
    return jsonify(people=people_json(me, people, zones), cell=my_cell, visibleUntil=iso(me.visible_until))
