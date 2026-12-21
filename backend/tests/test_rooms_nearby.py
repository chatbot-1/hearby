"""Rooms nearby: hosts list a room in their ~1 km area, people in that area or the next one find and join it."""

from datetime import timedelta
from types import SimpleNamespace

import pytest

from app.extensions import db
from app.geohash import PRECISION, bbox, encode, neighbours
from app.models import Room, RoomMember
from app.util import utcnow


def cell_inside(area: str, precision: int = 7) -> str:
    """A finer cell in the middle of an area, as a browser inside it would send."""
    lat0, lat1, lon0, lon1 = bbox(area)
    return encode((lat0 + lat1) / 2, (lon0 + lon1) / 2, precision)


# Browsers send fine (7-character) cells; rooms work on the coarser PRECISION area they fall in.
HERE = encode(28.6139, 77.2090, 7)
HERE_AREA = HERE[:PRECISION]
NEXT_AREA = sorted(neighbours(HERE_AREA))[0]
NEXT = cell_inside(NEXT_AREA)
FAR = encode(19.0760, 72.8777, 7)
FAR_AREA = FAR[:PRECISION]


def kesariya(respond):
    """A Spotify where every connected host is playing the same song."""

    def handler(acc, method, path, **kwargs):
        if path == "/me/player" and method == "GET":
            item = {
                "type": "track",
                "uri": "spotify:track:" + "1" * 22,
                "name": "Kesariya",
                "duration_ms": 200000,
                "artists": [{"name": "Arijit Singh"}],
                "album": {"name": "Brahmastra", "images": [{"url": "https://i.scdn.co/image/x", "width": 640}]},
                "external_urls": {},
            }
            body = {
                "is_playing": True,
                "progress_ms": 1000,
                "item": item,
                "shuffle_state": False,
                "device": {"name": "Phone"},
                "context": None,
            }
            return respond(200, body)
        return respond(204)

    return handler


class Api:
    """The test client, keeping every response body to check that no cell ever goes back out."""

    def __init__(self, client):
        self.client = client
        self.bodies: list[str] = []

    def __call__(self, method: str, path: str, headers: dict, **kwargs):
        res = getattr(self.client, method)(path, headers=headers, **kwargs)
        self.bodies.append(res.get_data(as_text=True))
        return res

    def nearby(self, headers: dict, cell: str = HERE):
        res = self("get", f"/api/rooms/nearby?cell={cell}", headers)
        return res, (res.get_json() or {}).get("rooms", [])

    def assert_no_cell_sent(self) -> None:
        leaked = [b for b in self.bodies if any(area in b for area in (HERE_AREA, NEXT_AREA, FAR_AREA))]
        assert not leaked, f"the cell never appears in a response ({leaked[:1]})"


def codes(rooms: list[dict]) -> set[str]:
    return {x["code"] for x in rooms}


@pytest.fixture
def api(client, fake_spotify):
    fake_spotify.install(kesariya(fake_spotify.Response))
    return Api(client)


@pytest.fixture
def people(api, signup, connect_spotify):
    """A host with Spotify, a host in the next area, a guest here and someone in another city."""
    H, hid = signup("Host")
    connect_spotify(hid, "Host")
    H2, h2id = signup("Neighbour host")
    G, gid = signup("Guest")
    F, fid = signup("Far away")
    return SimpleNamespace(H=H, hid=hid, H2=H2, h2id=h2id, G=G, gid=gid, F=F, fid=fid)


@pytest.fixture
def town(api, people):
    """people plus three rooms: listed here (L), code-only (U) and listed next door (N)."""
    listed = api("post", "/api/rooms", people.H, json={"name": "Rooftop", "hours": 4, "cell": HERE.upper() + "zz"})
    unlisted = api("post", "/api/rooms", people.H, json={"name": "Private one", "hours": 2})
    next_door = api("post", "/api/rooms", people.H2, json={"name": "Next door", "hours": 2, "cell": NEXT})
    assert listed.status_code == unlisted.status_code == next_door.status_code == 201
    people.L = listed.get_json()["room"]["code"]
    people.U = unlisted.get_json()["room"]["code"]
    people.N = next_door.get_json()["room"]["code"]
    return people


# ---------------------------------------------------------------- creating


def test_create_with_a_cell_lists_the_room_and_without_one_keeps_it_code_only(api, people):
    listed = api("post", "/api/rooms", people.H, json={"name": "Rooftop", "hours": 4, "cell": HERE.upper() + "zz"})
    assert listed.status_code == 201 and listed.get_json()["room"]["listed"] is True, "create with a cell: listed"

    unlisted = api("post", "/api/rooms", people.H, json={"name": "Private one", "hours": 2})
    assert unlisted.status_code == 201 and unlisted.get_json()["room"]["listed"] is False, "create without a cell: code only"

    bad = api("post", "/api/rooms", people.H, json={"name": "Bad", "hours": 2, "cell": "ai!!"})
    assert bad.status_code == 400 and bad.get_json()["error"]["code"] == "cell", "bad cell on create: 400"
    api.assert_no_cell_sent()


# ---------------------------------------------------------------- what the list shows


def test_guest_sees_listed_rooms_here_and_next_door(api, town):
    r, rooms = api.nearby(town.G)
    assert r.status_code == 200, "nearby answers (not taken as a room code)"
    assert codes(rooms) == {town.L, town.N}, (
        f"guest sees the listed rooms here and next door, not the code-only one ({codes(rooms)})"
    )

    by_code = {x["code"]: x for x in rooms}
    L, N = by_code[town.L], by_code[town.N]
    assert L["zone"] == "here" and N["zone"] == "around", "zones: here / around"
    assert rooms[0]["code"] == town.L, "here comes first"
    assert set(L) == {"code", "name", "hostName", "host", "memberCount", "expiresAt", "zone", "nowPlaying"}, f"shape ({sorted(L)})"
    assert L["nowPlaying"] and L["nowPlaying"]["title"] == "Kesariya" and L["nowPlaying"]["playing"] is True, (
        f"host's song shows ({L['nowPlaying']})"
    )
    assert N["nowPlaying"] is None, "no song for a host with nothing playing"
    assert L["host"]["name"] == "Host" and L["memberCount"] == 1, "host and count"
    api.assert_no_cell_sent()


def test_far_away_sees_nothing_and_hosts_dont_see_their_own_rooms(api, town):
    _, far = api.nearby(town.F, FAR)
    assert not far, "far away: nothing"

    _, host_view = api.nearby(town.H)
    assert town.L not in codes(host_view) and town.U not in codes(host_view) and town.N in codes(host_view), (
        "host doesn't see their own rooms"
    )
    api.assert_no_cell_sent()


def test_a_joined_room_leaves_the_list_until_you_leave(api, town):
    api("post", f"/api/rooms/{town.L}/join", town.G)
    _, rooms = api.nearby(town.G)
    assert town.L not in codes(rooms), "after joining, it's on your own list instead"

    api("post", f"/api/rooms/{town.L}/leave", town.G)
    _, rooms = api.nearby(town.G)
    assert town.L in codes(rooms), "after leaving, it shows again"
    api.assert_no_cell_sent()


# ---------------------------------------------------------------- listing on and off


def test_only_the_host_lists_and_unlists_a_room(api, town):
    assert api("post", f"/api/rooms/{town.L}/listing", town.G, json={"cell": None}).status_code == 403, (
        "only the host can change listing"
    )

    r = api("post", f"/api/rooms/{town.L}/listing", town.H, json={"cell": None})
    assert r.status_code == 200 and r.get_json()["room"]["listed"] is False, "unlist"
    _, rooms = api.nearby(town.G)
    assert town.L not in codes(rooms), "unlisted room gone from nearby"

    r = api("post", f"/api/rooms/{town.L}/listing", town.H, json={"cell": HERE})
    assert r.status_code == 200 and r.get_json()["room"]["listed"] is True, "list again"
    assert api("post", f"/api/rooms/{town.L}/listing", town.H, json={"cell": "!!"}).status_code == 400, (
        "listing with a bad cell: 400"
    )
    api.assert_no_cell_sent()


def test_nearby_needs_a_cell(api, people):
    assert api("get", "/api/rooms/nearby", people.G).status_code == 400, "nearby without a cell: 400"


# ---------------------------------------------------------------- privacy and safety


def test_host_in_a_private_session_shows_no_song(api, town):
    api("patch", "/api/me", town.H, json={"privateSession": True})
    _, rooms = api.nearby(town.G)
    assert {x["code"]: x for x in rooms}[town.L]["nowPlaying"] is None, "host in a private session: no song"
    api.assert_no_cell_sent()


def test_blocked_hosts_rooms_are_hidden(api, town):
    api("post", f"/api/blocks/{town.hid}", town.G)
    _, rooms = api.nearby(town.G)
    assert town.L not in codes(rooms) and town.N in codes(rooms), "blocked host's rooms hidden"
    api.assert_no_cell_sent()


def test_ended_and_expired_rooms_are_gone(app, api, town):
    api("post", f"/api/rooms/{town.N}/end", town.H2)
    _, rooms = api.nearby(town.G)
    assert town.N not in codes(rooms), "ended room gone"

    with app.app_context():
        room = Room.query.filter_by(code=town.L).first()
        room.expires_at = utcnow() - timedelta(minutes=1)
        db.session.commit()
    _, rooms = api.nearby(town.G)
    assert town.L not in codes(rooms), "expired room gone"
    api.assert_no_cell_sent()


def test_the_cell_never_appears_in_a_response(api, town):
    """Every route that takes or stores a cell, end to end."""
    api.nearby(town.G)
    api.nearby(town.G, NEXT)
    api.nearby(town.F, FAR)
    api("post", f"/api/rooms/{town.L}/join", town.G)
    api("get", f"/api/rooms/{town.L}", town.G)
    api("get", f"/api/rooms/{town.L}/preview", town.F)
    api("get", "/api/rooms", town.G)
    api("get", "/api/rooms", town.H)
    api("post", f"/api/rooms/{town.L}/leave", town.G)
    api("post", f"/api/rooms/{town.L}/listing", town.H, json={"cell": None})
    api("post", f"/api/rooms/{town.L}/listing", town.H, json={"cell": HERE})
    api("post", f"/api/rooms/{town.N}/end", town.H2)
    api.nearby(town.G)
    assert len(api.bodies) >= 16
    api.assert_no_cell_sent()


def test_your_room_list_says_which_rooms_are_listed(api, town):
    r = api("get", "/api/rooms", town.H)
    assert r.get_json()["rooms"] and all("listed" in x for x in r.get_json()["rooms"]), "listed flag on your room list"


# ---------------------------------------------------------------- demo rooms


def test_demo_rooms_fill_the_list(app, api, signup):
    from app import demo

    app.config["DEMO_MODE"] = True
    with app.app_context():
        demo.ensure_bots()
    D, _ = signup("Demo viewer")
    G, _ = signup("Guest")

    def demo_only(rooms):
        return [x for x in rooms if x["host"]["id"].startswith("demo_")]

    _, rooms = api.nearby(D)
    demo_rooms = demo_only(rooms)
    assert len(demo_rooms) == 2 and {x["zone"] for x in demo_rooms} == {"here", "around"}, (
        f"demo: two rooms, here and next door ({[(x['name'], x['zone'], x['memberCount']) for x in demo_rooms]})"
    )
    assert all(x["nowPlaying"] for x in demo_rooms), "demo rooms have a song"
    assert all(x["memberCount"] >= 3 for x in demo_rooms), "demo rooms have people"

    with app.app_context():
        ids = [Room.query.filter_by(code=x["code"]).first().id for x in demo_rooms]
        members = [m.user_id for m in RoomMember.query.filter(RoomMember.room_id.in_(ids))]
    assert len(members) == len(set(members)), "no bot in two demo rooms at once"

    _, again = api.nearby(D)
    assert len(demo_only(again)) == 2, "no duplicates on repeat"
    _, other = api.nearby(G)
    assert len(demo_only(other)) == 2, "another viewer in the area sees the same two"

    r = api("post", f"/api/rooms/{demo_rooms[0]['code']}/join", D)
    assert r.status_code == 200, "join a demo room straight from the list"
    api.assert_no_cell_sent()
