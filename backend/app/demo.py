"""Demo listeners, so one person can try rooms, the radar, connects and chat alone.

Turned on with DEMO_MODE=1 (the default in development). Everything a demo
listener does is written with a timestamp slightly in the future; queries only
show rows whose time has come, which makes them "arrive" over a few seconds.
"""

import random
import time
from datetime import timedelta

from flask import current_app

from .extensions import db
from .models import Connect, Message, Room, RoomMember, SongRequest, User
from .presence import presence
from .util import utcnow

BOTS = [
    {
        "id": "demo_mira",
        "name": "Mira",
        "tagline": "Sunday crate digger",
        "share_mode": "live",
        "artists": ["Khruangbin", "Tame Impala", "Nujabes", "Bon Iver", "Frank Ocean", "Arooj Aftab", "Phoebe Bridgers",
                    "The Local Train", "Prateek Kuhad", "Mac DeMarco", "Men I Trust", "Cigarettes After Sex"],
        "genres": ["indie", "lo-fi", "soul", "folk"],
        "tracks": [("Time (You and I)", "Khruangbin"), ("Let It Happen", "Tame Impala"), ("Feather", "Nujabes"),
                   ("Show Me How", "Men I Trust"), ("Pink + White", "Frank Ocean")],
    },
    {
        "id": "demo_kabir",
        "name": "Kabir",
        "tagline": "Gigs every weekend",
        "share_mode": "live",
        "artists": ["Prateek Kuhad", "The Local Train", "Anuv Jain", "When Chai Met Toast", "Ritviz", "Arijit Singh",
                    "A.R. Rahman", "Lifafa", "Peter Cat Recording Co.", "Taba Chake"],
        "genres": ["indie", "bollywood", "folk", "pop"],
        "tracks": [("cold/mess", "Prateek Kuhad"), ("Choo Lo", "The Local Train"), ("Husn", "Anuv Jain"),
                   ("Floated By", "Peter Cat Recording Co."), ("Udd Gaye", "Ritviz")],
    },
    {
        "id": "demo_zoya",
        "name": "Zoya",
        "tagline": "Warehouse hours",
        "share_mode": "live",
        "artists": ["Fred again..", "Four Tet", "Jamie xx", "Ritviz", "Daft Punk", "Disclosure", "Bicep", "Caribou",
                    "Peggy Gou", "Kaytranada"],
        "genres": ["electronic", "house", "techno"],
        "tracks": [("Delilah (pull me out of this)", "Fred again.."), ("Baby", "Four Tet"), ("Gosh", "Jamie xx"),
                   ("Glue", "Bicep"), ("(It Goes Like) Nanana", "Peggy Gou")],
    },
    {
        "id": "demo_arjun",
        "name": "Arjun",
        "tagline": "Desi hip hop or nothing",
        "share_mode": "vibe",
        "artists": ["Seedhe Maut", "Divine", "Prabh Deep", "KR$NA", "Kendrick Lamar", "Travis Scott", "AP Dhillon",
                    "Diljit Dosanjh", "Raftaar", "Hanumankind"],
        "genres": ["desi hip hop", "hip hop", "punjabi"],
        "tracks": [("Nanchaku", "Seedhe Maut"), ("Big Dawgs", "Hanumankind"), ("Not Like Us", "Kendrick Lamar"),
                   ("Mirchi", "Divine"), ("Suno", "Prabh Deep")],
    },
    {
        "id": "demo_tara",
        "name": "Tara",
        "tagline": "Late-night jazz and ghazals",
        "share_mode": "live",
        "artists": ["Arooj Aftab", "Anoushka Shankar", "Norah Jones", "Nina Simone", "Kamasi Washington", "Bon Iver",
                    "A.R. Rahman", "Nujabes", "Khruangbin", "Esperanza Spalding"],
        "genres": ["jazz", "indian classical", "soul", "ambient"],
        "tracks": [("Mohabbat", "Arooj Aftab"), ("Traces of You", "Anoushka Shankar"), ("Feeling Good", "Nina Simone"),
                   ("Truth", "Kamasi Washington"), ("Don't Know Why", "Norah Jones")],
    },
    {
        "id": "demo_neel",
        "name": "Neel",
        "tagline": "Guitar music still matters",
        "share_mode": "live",
        "artists": ["Arctic Monkeys", "Radiohead", "Tame Impala", "The Strokes", "The Local Train", "Thermal and a Quarter",
                    "Phoebe Bridgers", "Mac DeMarco", "The Smiths", "Interpol"],
        "genres": ["alt rock", "indie", "rock"],
        "tracks": [("505", "Arctic Monkeys"), ("Weird Fishes/Arpeggi", "Radiohead"), ("Reptilia", "The Strokes"),
                   ("The Less I Know the Better", "Tame Impala"), ("There Is a Light That Never Goes Out", "The Smiths")],
    },
    {
        "id": "demo_ishaan",
        "name": "Ishaan",
        "tagline": "Pop, unapologetically",
        "share_mode": "vibe",
        "artists": ["Taylor Swift", "Billie Eilish", "SZA", "Dua Lipa", "The Weeknd", "Olivia Rodrigo", "Sabrina Carpenter",
                    "Arijit Singh", "Charli xcx", "Frank Ocean"],
        "genres": ["pop", "r&b"],
        "tracks": [("Espresso", "Sabrina Carpenter"), ("Saturn", "SZA"), ("360", "Charli xcx"),
                   ("Birds of a Feather", "Billie Eilish"), ("Cruel Summer", "Taylor Swift")],
    },
    {
        "id": "demo_riya",
        "name": "Riya",
        "tagline": "Bollywood on the aux",
        "share_mode": "live",
        "artists": ["Arijit Singh", "A.R. Rahman", "Shreya Ghoshal", "Diljit Dosanjh", "AP Dhillon", "Pritam", "Anuv Jain",
                    "Ritviz", "Amit Trivedi", "Sachin-Jigar"],
        "genres": ["bollywood", "punjabi", "pop"],
        "tracks": [("Lover", "Diljit Dosanjh"), ("Kesariya", "Arijit Singh"), ("Kun Faya Kun", "A.R. Rahman"),
                   ("With You", "AP Dhillon"), ("Iktara", "Amit Trivedi")],
    },
]
_BY_ID = {b["id"]: b for b in BOTS}

REPLIES = [
    "Hey! {shared} fan too? What's the one record you'd play to win the room?",
    "Ha, love that. I've had {track} on repeat all week.",
    "Are you around for the next one? Someone said there's a set later.",
    "Okay you have taste. Send me something I haven't heard.",
    "Saving that. What were you listening to before this?",
]


def enabled() -> bool:
    return bool(current_app.config.get("DEMO_MODE"))


def ensure_bots() -> None:
    for b in BOTS:
        u = db.session.get(User, b["id"])
        if not u:
            u = User(id=b["id"], name=b["name"], is_demo=True, age_verified=True, birth_year=1999)
            db.session.add(u)
        u.tagline = b["tagline"]
        u.share_mode = b["share_mode"]
        u.taste_artists = b["artists"]
        u.taste_genres = b["genres"]
        u.taste_source = "demo"
        u.taste_updated_at = utcnow()
    db.session.commit()


def demo_track(user: User) -> dict:
    bot = _BY_ID.get(user.id)
    tracks = bot["tracks"] if bot else [("Untitled", "Unknown")]
    offset = sum(map(ord, user.id))
    title, artist = tracks[(int(time.time() // 150) + offset) % len(tracks)]
    return {"title": title, "artist": artist, "playing": True, "source": "demo"}


def _bots(n: int, exclude: set[str] = frozenset()) -> list[User]:
    ids = [b["id"] for b in BOTS if b["id"] not in exclude]
    random.shuffle(ids)
    return [u for u in (db.session.get(User, i) for i in ids[:n]) if u]


def on_visible(cell: str, until_ts: float) -> None:
    """Scatter a few demo listeners into your cell and the cells around it."""
    if not enabled():
        return
    from .geohash import neighbours

    around = sorted(neighbours(cell))
    for i, bot in enumerate(_bots(5)):
        target = cell if i < 3 or not around else random.choice(around)
        presence.put(bot.id, target, until_ts)


def on_room_created(room: Room) -> None:
    if not enabled():
        return
    now = utcnow()
    bots = _bots(4, {room.host_id})
    for bot, delay in zip(bots, (4, 11, 23, 41)):
        db.session.add(RoomMember(room_id=room.id, user_id=bot.id, joined_at=now + timedelta(seconds=delay)))
    if bots:
        # Each guest asks for two of their songs, spread over the first few minutes
        by_id = {b["id"]: b for b in BOTS}
        delays = iter((20, 38, 55, 75, 100, 130, 165, 200))
        for round_ in range(2):
            for bot in bots:
                tracks = by_id[bot.id]["tracks"]
                title, artist = tracks[(hash(room.id) + round_ * 3) % len(tracks)]
                db.session.add(
                    SongRequest(
                        room_id=room.id,
                        user_id=bot.id,
                        text=f"{title} by {artist}",
                        created_at=now + timedelta(seconds=next(delays)),
                    )
                )
        # One of them wants to connect with the host after a little while
        if not Connect.query.filter_by(from_id=bots[-1].id, to_id=room.host_id).first():
            db.session.add(Connect(from_id=bots[-1].id, to_id=room.host_id, created_at=now + timedelta(seconds=50)))


NEARBY_NAMES = ["Rooftop sessions", "Chai & chill", "Courtyard jam", "Late night drive", "Sunday sangeet", "Terrace tunes"]


def on_nearby(cell: str, viewer_id: str) -> None:
    """Keep two demo rooms open around you, one in your area and one next to it, so there's something to join."""
    if not enabled():
        return
    from .api.rooms import _new_code
    from .geohash import neighbours

    now = utcnow()
    around = sorted(neighbours(cell))
    open_here = Room.query.filter(
        Room.cell.in_({cell, *around}),
        Room.host_id.like("demo_%"),
        Room.ended_at.is_(None),
        Room.expires_at > now,
    ).count()
    bots = _bots(len(BOTS), {viewer_id})
    if open_here or len(bots) < 8:
        return
    names = random.sample(NEARBY_NAMES, 2)
    for i, (host, guests) in enumerate(((bots[0], bots[1:5]), (bots[5], bots[6:8]))):
        started = now - timedelta(minutes=25 + i * 20)
        room = Room(
            code=_new_code(),
            name=names[i],
            host_id=host.id,
            cell=cell if i == 0 or not around else random.choice(around),
            created_at=started,
            expires_at=now + timedelta(hours=3 + i * 2),
        )
        db.session.add(room)
        db.session.flush()
        db.session.add(RoomMember(room_id=room.id, user_id=host.id, joined_at=started))
        for k, guest in enumerate(guests):
            db.session.add(RoomMember(room_id=room.id, user_id=guest.id, joined_at=now - timedelta(minutes=3 + k * 4)))
        for k, guest in enumerate(guests[:3]):
            title, artist = random.choice(_BY_ID[guest.id]["tracks"])
            db.session.add(
                SongRequest(room_id=room.id, user_id=guest.id, text=f"{title} by {artist}", created_at=now - timedelta(minutes=1 + k))
            )


def on_room_joined(room: Room, user: User) -> None:
    if not enabled():
        return
    members = RoomMember.query.filter(RoomMember.room_id == room.id, RoomMember.user_id.like("demo_%")).all()
    if not members:
        return
    bot_id = random.choice(members).user_id
    if not Connect.query.filter_by(from_id=bot_id, to_id=user.id).first():
        db.session.add(Connect(from_id=bot_id, to_id=user.id, created_at=utcnow() + timedelta(seconds=30)))


def on_connect(sender: User, target: User) -> None:
    """Demo listeners always connect back after a few seconds."""
    if not target.is_demo:
        return
    if not Connect.query.filter_by(from_id=target.id, to_id=sender.id).first():
        db.session.add(Connect(from_id=target.id, to_id=sender.id, created_at=utcnow() + timedelta(seconds=4)))


def on_message(sender: User, target: User) -> None:
    if not target.is_demo:
        return
    count = Message.query.filter_by(from_id=target.id, to_id=sender.id).count()
    bot = _BY_ID.get(target.id, BOTS[0])
    mine = {a.lower() for a in (sender.taste_artists or [])}
    shared = next((a for a in bot["artists"] if a.lower() in mine), bot["artists"][0])
    title, artist = random.choice(bot["tracks"])
    text = REPLIES[count % len(REPLIES)].format(shared=shared, track=f"{title} by {artist}")
    db.session.add(Message(from_id=target.id, to_id=sender.id, text=text, created_at=utcnow() + timedelta(seconds=3)))
