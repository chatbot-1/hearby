"""Who sees someone's Spotify photo: themselves, people in a live room with them and mutual connections.

Everyone else, such as a stranger on the radar, gets the generated pattern (photo None).
"""

from types import SimpleNamespace

import pytest

from app.geohash import RADAR_PRECISION, encode

RADAR_CELL = encode(12.9716, 77.5946, RADAR_PRECISION)


def photo_url(name: str) -> str:
    return f"https://img.test/{name}.jpg"


@pytest.fixture
def app_config():
    return {"SPOTIFY_CLIENT_ID": ""}  # photos only; nobody's music is checked


@pytest.fixture
def person(client, signup, connect_spotify):
    """person(name) -> (headers, id) for someone with a taste and a Spotify photo."""

    def _person(name: str):
        headers, user_id = signup(name)
        client.put("/api/me/taste", json={"artists": ["Prateek Kuhad", "The 1975", "Pritam"], "genres": []}, headers=headers)
        connect_spotify(
            user_id, name, access_token="x", display_name="", scope="", needs_reauth=True, image_url=photo_url(name)
        )
        return headers, user_id

    return _person


@pytest.fixture
def party(client, person):
    """A host and a guest in a live room, and a stranger who isn't in it."""
    A, a = person("Host")
    B, b = person("Guest")
    C, c = person("Stranger")
    code = client.post("/api/rooms", json={"name": "Party", "hours": 2}, headers=A).get_json()["room"]["code"]
    client.post(f"/api/rooms/{code}/join", headers=B)
    return SimpleNamespace(A=A, a=a, B=B, b=b, C=C, c=c, code=code)


def photo(p: dict) -> str | None:
    return p.get("photo")


def test_you_and_the_people_in_your_room_see_your_photo(client, party):
    assert client.get("/api/me", headers=party.A).get_json()["me"]["photo"] == photo_url("Host"), "you see your own photo"

    room = client.get(f"/api/rooms/{party.code}", headers=party.B).get_json()["room"]
    assert photo(room["host"]) == photo_url("Host"), "a guest sees the host's photo in the room"

    room = client.get(f"/api/rooms/{party.code}", headers=party.A).get_json()["room"]
    assert [photo(m) for m in room["members"] if m["id"] == party.b] == [photo_url("Guest")], (
        "the host sees the guest's photo in the room"
    )


def test_a_stranger_on_the_radar_sees_patterns_not_photos(client, party):
    for h in (party.A, party.B, party.C):
        assert client.post("/api/visibility", json={"minutes": 30, "cell": RADAR_CELL}, headers=h).status_code == 200
    people = client.get(f"/api/radar?cell={RADAR_CELL}", headers=party.C).get_json()["people"]
    seen = {p["name"]: photo(p) for p in people}
    assert seen == {"Host": None, "Guest": None}, f"a stranger on the radar sees patterns, not photos ({seen})"


def test_after_the_room_ends_only_mutual_connections_see_photos(client, party):
    def guest_sees_host():
        return photo(client.get(f"/api/people/{party.a}", headers=party.B).get_json()["person"])

    client.post(f"/api/rooms/{party.code}/end", headers=party.A)
    assert guest_sees_host() is None, "after the room ends, the guest no longer sees the host's photo"

    client.post(f"/api/connects/{party.a}", json={"context": f"room:{party.code}"}, headers=party.B)
    r = client.post(f"/api/connects/{party.b}/accept", headers=party.A).get_json()
    assert photo(r["person"]) == photo_url("Guest"), "mutual connection: the host sees the guest's photo"
    assert guest_sees_host() == photo_url("Host"), "mutual connection: the guest sees the host's photo"

    client.patch("/api/me", json={"showPhoto": False}, headers=party.A)
    assert guest_sees_host() is None, "photo turned off: the guest sees the pattern"
    assert client.get("/api/me", headers=party.A).get_json()["me"]["showPhoto"] is False, "and your settings say it's off"
