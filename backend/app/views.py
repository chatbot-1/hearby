"""JSON shapes sent to the app, and the privacy rules on what one person may see of another."""

from datetime import date, timedelta

from sqlalchemy import or_

from .extensions import db
from .matching import match
from .models import Block, Connect, Encounter, LastfmAccount, Room, RoomMember, SpotifyAccount, User
from .music import spotify
from .music.nowplaying import is_hidden, track_json
from .util import iso, utcnow


def blocked_ids(user_id: str) -> set[str]:
    """Everyone this person blocked, or who blocked them. Both directions hide."""
    rows = Block.query.filter(or_(Block.blocker_id == user_id, Block.blocked_id == user_id)).all()
    return {r.blocked_id if r.blocker_id == user_id else r.blocker_id for r in rows}


def connection_map(user_id: str) -> dict[str, str]:
    """other_id -> outgoing | incoming | mutual, counting only rows whose time has come."""
    now = utcnow()
    rows = Connect.query.filter(
        or_(Connect.from_id == user_id, Connect.to_id == user_id), Connect.created_at <= now
    ).all()
    out_ids = {r.to_id for r in rows if r.from_id == user_id}
    in_ids = {r.from_id for r in rows if r.to_id == user_id}
    result = {}
    for oid in out_ids | in_ids:
        result[oid] = "mutual" if (oid in out_ids and oid in in_ids) else ("outgoing" if oid in out_ids else "incoming")
    return result


def vibe(user: User) -> dict:
    hidden = {a.lower() for a in (user.hidden_artists or [])}
    if user.private_session:
        return {"artists": [], "genres": []}
    artists = [a for a in (user.taste_artists or []) if a.lower() not in hidden][:8]
    return {"artists": artists, "genres": list(user.taste_genres or [])[:4]}


def hosts_of_rooms_with(viewer_id: str, user_ids: list[str]) -> set[str]:
    """Which of these people host a live room the viewer is currently in."""
    ids = [u for u in user_ids if u != viewer_id]
    if not ids:
        return set()
    now = utcnow()
    rows = (
        db.session.query(Room.host_id)
        .join(RoomMember, RoomMember.room_id == Room.id)
        .filter(
            Room.host_id.in_(ids),
            Room.ended_at.is_(None),
            Room.expires_at > now,
            RoomMember.user_id == viewer_id,
            RoomMember.left_at.is_(None),
            RoomMember.joined_at <= now,
        )
        .distinct()
    )
    return {r[0] for r in rows}


def roommates(viewer_id: str) -> set[str]:
    """Everyone in a live room with the viewer right now."""
    now = utcnow()
    my_rooms = (
        db.session.query(RoomMember.room_id)
        .join(Room, Room.id == RoomMember.room_id)
        .filter(
            RoomMember.user_id == viewer_id,
            RoomMember.left_at.is_(None),
            RoomMember.joined_at <= now,
            Room.ended_at.is_(None),
            Room.expires_at > now,
        )
    )
    rows = (
        db.session.query(RoomMember.user_id)
        .filter(RoomMember.room_id.in_(my_rooms), RoomMember.left_at.is_(None), RoomMember.joined_at <= now)
        .distinct()
    )
    return {r[0] for r in rows}


def photos_for(viewer_id: str, others: list[User], conns: dict[str, str]) -> dict[str, str]:
    """Spotify photos the viewer may see: their own, mutual connections' and people in a live room with them.

    Everyone else, such as strangers on the radar, sees the generated pattern, so a face can't be used to find
    someone nearby.
    """
    ids = {o.id for o in others if o.show_photo}
    allowed = {i for i in ids if i == viewer_id or conns.get(i) == "mutual"}
    if ids - allowed:
        allowed |= roommates(viewer_id) & ids
    if not allowed:
        return {}
    rows = db.session.query(SpotifyAccount.user_id, SpotifyAccount.image_url).filter(
        SpotifyAccount.user_id.in_(allowed), SpotifyAccount.image_url.isnot(None)
    )
    return {uid: url for uid, url in rows if url}


def person_json(
    viewer: User,
    other: User,
    connection: str | None = None,
    zone: str | None = None,
    hosting: bool | None = None,
    photos: dict[str, str] | None = None,
) -> dict:
    if connection is None:
        connection = connection_map(viewer.id).get(other.id, "none")
    if photos is None:
        photos = photos_for(viewer.id, [other], {other.id: connection})
    if hosting is None:
        hosting = other.id in hosts_of_rooms_with(viewer.id, [other.id])
    hidden = {a.lower() for a in (other.hidden_artists or [])}
    their_artists = [] if other.private_session else [a for a in (other.taste_artists or []) if a.lower() not in hidden]
    m = None
    if viewer.id != other.id and viewer.taste_artists and their_artists:
        m = match(viewer.taste_artists or [], viewer.taste_genres or [], their_artists, other.taste_genres or [])
    data = {
        "id": other.id,
        "name": other.name,
        "tagline": other.tagline or "",
        "photo": photos.get(other.id),
        "isDemo": bool(other.is_demo),
        "shareMode": other.share_mode,
        "nowPlaying": track_json(other, for_self=viewer.id == other.id, hosting=hosting),
        "vibe": vibe(other),
        "match": m,
        "connection": connection,
    }
    if zone:
        data["zone"] = zone
    return data


def people_json(viewer: User, others: list[User], zones: dict[str, str] | None = None) -> list[dict]:
    conns = connection_map(viewer.id)
    hosts = hosts_of_rooms_with(viewer.id, [o.id for o in others])
    photos = photos_for(viewer.id, others, conns)
    return [
        person_json(viewer, o, conns.get(o.id, "none"), (zones or {}).get(o.id), o.id in hosts, photos) for o in others
    ]


def me_json(user: User) -> dict:
    sp = db.session.get(SpotifyAccount, user.id)
    lf = db.session.get(LastfmAccount, user.id)
    visible_until = user.visible_until if user.visible_until and user.visible_until > utcnow() else None
    return {
        "id": user.id,
        "name": user.name,
        "tagline": user.tagline or "",
        "ageVerified": bool(user.age_verified),
        "shareMode": user.share_mode,
        "privateSession": bool(user.private_session),
        "photo": sp.image_url if sp else None,
        "showPhoto": bool(user.show_photo),
        "visibleUntil": iso(visible_until),
        "sources": {
            "spotify": {
                "connected": bool(sp),
                "name": sp.display_name if sp else None,
                "needsReauth": bool(sp and sp.needs_reauth),
                # Connected before playlists, liked songs and the browser player were added: reconnect once.
                "needsUpgrade": bool(sp and not sp.needs_reauth and spotify.missing_scopes(sp)),
            },
            "lastfm": {"connected": bool(lf), "name": lf.username if lf else None},
        },
        "taste": {
            "artists": list(user.taste_artists or []),
            "genres": list(user.taste_genres or []),
            "source": user.taste_source,
            "updatedAt": iso(user.taste_updated_at),
        },
        "hidden": {"artists": list(user.hidden_artists or []), "tracks": list(user.hidden_tracks or [])},
        "nowPlaying": track_json(user, for_self=True),
        "createdAt": iso(user.created_at),
    }


def record_encounters(user_id: str, other_ids: list[str], context: str) -> None:
    """Remember that two people crossed paths today (for the Crossed paths list)."""
    today = date.today()
    for oid in other_ids:
        if oid == user_id:
            continue
        a, b = sorted((user_id, oid))
        exists = Encounter.query.filter_by(user_a=a, user_b=b, day=today, context=context).first()
        if not exists:
            db.session.add(Encounter(user_a=a, user_b=b, day=today, context=context[:80]))


def has_context(viewer_id: str, other_id: str) -> bool:
    """May the viewer see or contact this person? Only if they've actually crossed paths."""
    from .models import RoomMember

    if Connect.query.filter(
        or_(
            (Connect.from_id == viewer_id) & (Connect.to_id == other_id),
            (Connect.from_id == other_id) & (Connect.to_id == viewer_id),
        )
    ).first():
        return True
    a, b = sorted((viewer_id, other_id))
    since = date.today() - timedelta(days=30)
    if Encounter.query.filter(Encounter.user_a == a, Encounter.user_b == b, Encounter.day >= since).first():
        return True
    mine = {r.room_id for r in RoomMember.query.filter_by(user_id=viewer_id).all()}
    if mine and RoomMember.query.filter(RoomMember.user_id == other_id, RoomMember.room_id.in_(mine)).first():
        return True
    return False


__all__ = [
    "blocked_ids",
    "connection_map",
    "person_json",
    "people_json",
    "me_json",
    "record_encounters",
    "has_context",
    "is_hidden",
]
