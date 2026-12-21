"""Room guests get the host's next covers ahead of time; the radar works on fine (~150 m) cells, rooms on ~1 km."""

import pytest

from app.geohash import PRECISION, RADAR_PRECISION, encode, neighbours


def cover(n: int) -> str:
    return f"https://i.scdn.co/image/cover{n}"


class HostPhone:
    """A host's Spotify: song `now` is playing and the queue holds the next four."""

    def __init__(self, respond):
        self.respond = respond
        self.now = 1
        self.queue_calls = 0

    @staticmethod
    def track(n: int) -> dict:
        return {
            "type": "track",
            "uri": "spotify:track:" + str(n).rjust(22, "0"),
            "name": f"Song {n}",
            "duration_ms": 200000,
            "artists": [{"name": "A"}],
            "album": {"name": "Alb", "images": [{"url": cover(n), "width": 640}]},
            "external_urls": {},
        }

    def __call__(self, acc, method, path, **kwargs):
        if path == "/me/player" and method == "GET":
            body = {
                "is_playing": True,
                "progress_ms": 1000,
                "item": self.track(self.now),
                "shuffle_state": False,
                "device": {"name": "Phone"},
                "context": None,
            }
            return self.respond(200, body)
        if path == "/me/player/queue":
            self.queue_calls += 1
            return self.respond(200, {"queue": [self.track(self.now + k) for k in range(1, 5)]})
        return self.respond(204)


@pytest.fixture
def phone(fake_spotify):
    return fake_spotify.install(HostPhone(fake_spotify.Response))


@pytest.fixture
def room(client, phone, signup, connect_spotify):
    """A host with Spotify and a guest in the host's room: (host headers, guest headers, code)."""
    H, hid = signup("Host")
    connect_spotify(hid, "Host")
    G, _ = signup("Guest")
    code = client.post("/api/rooms", json={"name": "Deck", "hours": 2}, headers=H).get_json()["room"]["code"]
    client.post(f"/api/rooms/{code}/join", headers=G)
    return H, G, code


# ---------------------------------------------------------------- the host's next covers


def test_guests_get_the_next_three_covers_once_per_song(client, phone, room):
    H, G, code = room
    data = client.get(f"/api/rooms/{code}", headers=G).get_json()["room"]
    assert data["host"]["nowPlaying"]["title"] == "Song 1", "guest sees the host's song"
    assert data["nextArt"] == [cover(n) for n in (2, 3, 4)], f"guest gets the next three covers ({data['nextArt']})"

    calls = phone.queue_calls
    for _ in range(3):
        client.get(f"/api/rooms/{code}", headers=G)
    assert phone.queue_calls == calls, "no extra queue calls while the song stays the same"

    client.post("/api/player/next", headers=H)
    phone.now = 2
    client.post("/api/player/next", headers=H)  # settling after this one sees song 2
    data = client.get(f"/api/rooms/{code}", headers=G).get_json()["room"]
    assert data["host"]["nowPlaying"]["title"] == "Song 2" and data["nextArt"][0].endswith("cover3"), (
        f"after a skip the covers move on ({data['nextArt']})"
    )


def test_no_covers_while_the_host_is_in_a_private_session(client, phone, room):
    H, G, code = room
    assert client.get(f"/api/rooms/{code}", headers=G).get_json()["room"]["nextArt"]  # covers before going private

    client.patch("/api/me", json={"privateSession": True}, headers=H)
    data = client.get(f"/api/rooms/{code}", headers=G).get_json()["room"]
    assert data["nextArt"] == [], "host in a private session: no covers"

    client.patch("/api/me", json={"privateSession": False}, headers=H)
    up = client.get("/api/player/up-next", headers=H).get_json()
    assert len(up["art"]) == 3, "host's up-next still answers"


# ---------------------------------------------------------------- the radar on ~150 m cells

HERE = encode(28.6139, 77.2090, RADAR_PRECISION)
NEXT = sorted(neighbours(HERE))[0]
FAR = encode(28.6139, 77.2140, RADAR_PRECISION)  # ~500 m east: the same ~1 km area, not a neighbour at 150 m


def test_the_test_cells_share_an_area_but_are_not_adjacent():
    assert FAR not in neighbours(HERE) and FAR != HERE and FAR[:PRECISION] in ({HERE[:PRECISION]} | neighbours(HERE[:PRECISION])), (
        f"test cells: same 1 km area, not adjacent at 150 m ({HERE} {FAR})"
    )


def test_the_radar_refuses_a_coarse_cell(client, signup):
    A, _ = signup("Ana")
    bad = client.post("/api/visibility", json={"minutes": 30, "cell": HERE[:PRECISION]}, headers=A)
    assert bad.status_code == 400, "radar refuses a 1 km cell now"


def test_the_radar_shows_the_next_cell_as_around_and_not_500_m_away(client, signup):
    A, _ = signup("Ana")
    B, _ = signup("Ben")
    C, _ = signup("Cy")
    for name, h, cell in (("Ana", A, HERE), ("Ben", B, NEXT), ("Cy", C, FAR)):
        res = client.post("/api/visibility", json={"minutes": 30, "cell": cell}, headers=h)
        assert res.status_code == 200, f"go visible with a 150 m cell ({name})"

    people = client.get(f"/api/radar?cell={HERE}", headers=A).get_json()["people"]
    zones = {p["name"]: p.get("zone") for p in people}
    assert zones.get("Ben") == "around" and "Cy" not in zones, f"neighbour shows as around, 500 m away doesn't show ({zones})"


def test_rooms_nearby_still_reach_about_1_km_from_a_fine_cell(client, signup):
    A, _ = signup("Ana")
    C, _ = signup("Cy")
    room = client.post("/api/rooms", json={"name": "Corner", "hours": 2, "cell": FAR}, headers=C).get_json()["room"]
    assert room["listed"], "room listed from a 150 m cell"

    near = client.get(f"/api/rooms/nearby?cell={HERE}", headers=A).get_json()["rooms"]
    assert any(x["name"] == "Corner" for x in near), "rooms nearby still reach ~1 km"
