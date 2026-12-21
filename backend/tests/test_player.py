"""Spotify-like playback: playlists and Liked Songs as the context, the queue first, play now, rooms, never stopping."""

import re
from datetime import timedelta

import pytest

from app.util import utcnow


def uri(n: int) -> str:
    return "spotify:track:" + str(n).rjust(22, "0")


def track(n: int) -> dict:
    return {
        "type": "track",
        "uri": uri(n),
        "name": f"Song {n}",
        "duration_ms": 200000,
        "artists": [{"name": f"Artist {n}"}],
        "album": {"name": "A", "images": []},
        "external_urls": {},
    }


PLAYLIST_ID = "pl12345678"
PLAYLIST_URI = f"spotify:playlist:{PLAYLIST_ID}"
PLAYLIST = [uri(n) for n in range(500, 520)]
LIKED = [uri(n) for n in range(0, 120)]


class SpotifyPlayer:
    """A phone running Spotify: a context list being played, a queue that plays first, shuffle, pause."""

    def __init__(self, respond):
        self.respond = respond
        self.reset()

    def reset(self, **state) -> None:
        self.active = True
        self.playing = None
        self.is_playing = False
        self.progress = 0
        self.context = None
        self.list = []
        self.idx = 0
        self.queue = []
        self.shuffle = False
        self.collection_ok = True
        self.calls = []
        for name, value in state.items():
            setattr(self, name, value)

    def calls_to(self, path: str, method: str | None = None) -> list[tuple]:
        return [c for c in self.calls if c[1] == path and (method is None or c[0] == method)]

    def __call__(self, acc, method, path, **kwargs):
        R = self.respond
        params = dict(kwargs.get("params") or {})
        body = kwargs.get("json")
        self.calls.append((method, path, params, body))

        if path == "/me/player/queue" and method == "POST":
            if not self.active and "device_id" not in params:
                return R(404, {"error": {"message": "No active device"}})
            self.queue.append(params["uri"])
            return R(204)
        if path == "/me/tracks":
            off = params.get("offset", 0)
            page = LIKED[off : off + 50]
            return R(200, {"items": [{"track": track(int(u[-3:]))} for u in page], "next": "x" if off + 50 < len(LIKED) else None})
        if path == "/me/top/tracks":
            return R(200, {"items": [track(900 + i) for i in range(5)]})
        if path.startswith("/tracks/"):
            return R(200, track(int(path[-3:])))
        if path == "/search":
            m = re.search(r"Song (\d+)", params.get("q", ""))
            items = ([track(int(m.group(1)))] if m else []) + [track(700 + i) for i in range(9)]
            return R(200, {"tracks": {"items": items}})
        if path == "/me/player/devices":
            return R(200, {"devices": [{"id": "phone1", "name": "SM-S942B", "type": "Smartphone", "is_active": self.active}]})
        if path == "/me/player" and method == "GET":
            if not self.playing:
                return R(204)
            return R(
                200,
                {
                    "is_playing": self.is_playing,
                    "progress_ms": self.progress,
                    "item": track(int(self.playing[-3:])),
                    "shuffle_state": self.shuffle,
                    "device": {"name": "SM-S942B", "id": "phone1"},
                    "context": {"uri": self.context} if self.context else None,
                },
            )
        if path == "/me/player/queue":
            upcoming = self.queue + self.list[self.idx + 1 : self.idx + 6]
            return R(200, {"queue": [{"uri": u} for u in upcoming]})
        if not self.active and "device_id" not in params and path != "/me/player":
            return R(404, {"error": {"message": "No active device"}})
        if path == "/me/player/play":
            if body and body.get("context_uri"):
                ctx = body["context_uri"]
                if ctx.endswith(":collection"):
                    if not self.collection_ok:
                        return R(400, {"error": {"message": "bad context"}})
                    songs = LIKED
                else:
                    songs = PLAYLIST
                off = body.get("offset") or {}
                idx = off.get("position", songs.index(off["uri"]) if "uri" in off else 0)
                self.context, self.list, self.idx, self.playing = ctx, songs, idx, songs[idx]
            elif body and body.get("uris"):
                self.context, self.list, self.idx, self.playing = None, body["uris"], 0, body["uris"][0]
            self.is_playing = True
            if body:
                self.progress = 0
            return R(204)
        if path == "/me/player/next":
            if self.queue:
                self.playing = self.queue.pop(0)
            else:
                self.idx += 1
                self.playing = self.list[self.idx] if self.idx < len(self.list) else None
            self.is_playing = True
            self.progress = 0
            return R(204)
        if path == "/me/player/pause":
            self.is_playing = False
            return R(204)
        if path == "/me/player/shuffle":
            self.shuffle = params["state"] == "true"
            return R(204)
        if path == "/me/player/seek":
            self.progress = int(params["position_ms"])
            return R(204)
        if path == "/me/player":  # transfer playback
            return R(204)
        return R(500, {"error": {"message": "unexpected " + path}})


@pytest.fixture
def phone(fake_spotify):
    return fake_spotify.install(SpotifyPlayer(fake_spotify.Response))


@pytest.fixture
def listener(signup, connect_spotify):
    """listener(name) -> (headers, id) for someone signed up with Spotify connected."""

    def _listener(name: str):
        headers, user_id = signup(name)
        connect_spotify(user_id, name)
        return headers, user_id

    return _listener


@pytest.fixture
def host(listener):
    return listener("Host")


@pytest.fixture
def guest(listener):
    return listener("Guest")


def now_playing(client, headers) -> dict | None:
    return client.get("/api/me", headers=headers).get_json()["me"]["nowPlaying"]


def play_playlist(client, headers, position: int = 0, **extra):
    src = {"kind": "playlist", "id": PLAYLIST_ID, "position": position, **extra}
    return client.post("/api/player/play", json={"uri": PLAYLIST[position], "from": src}, headers=headers)


def play_now(client, headers, n: int):
    return client.post("/api/player/play", json={"uri": uri(n), "from": {"kind": "search"}}, headers=headers)


# ---------------------------------------------------------------- 1. playlists and shuffle


def test_playlist_song_plays_inside_its_playlist_and_shuffle_stays_in_it(client, phone, host):
    H, _ = host
    r = play_playlist(client, H, 3).get_json()
    assert phone.context == PLAYLIST_URI and phone.playing == PLAYLIST[3] and r["queued"] is False, (
        "playlist song plays inside its playlist"
    )

    src = {"kind": "playlist", "id": PLAYLIST_ID, "position": 7, "shuffle": True}
    client.post("/api/player/play", json={"uri": PLAYLIST[0], "from": src}, headers=H)
    assert phone.shuffle is True and phone.context.startswith("spotify:playlist:"), "shuffle play: shuffle on, still the playlist"

    me = now_playing(client, H)
    assert me["shuffle"] is True and me["device"] == "SM-S942B", "your bar knows shuffle and the device"

    r = client.post("/api/player/shuffle", json={"on": False}, headers=H).get_json()
    assert phone.shuffle is False and r["me"]["nowPlaying"]["shuffle"] is False, "shuffle off"

    assert client.post("/api/player/shuffle", json={"on": "yes"}, headers=H).status_code == 400, "bad shuffle value refused"


# ---------------------------------------------------------------- 2. the queue


def test_queued_songs_play_first_then_the_playlist_carries_on(client, phone, host):
    H, _ = host
    play_playlist(client, H, 0)
    client.post("/api/player/queue", json={"uri": uri(701)}, headers=H)
    client.post("/api/player/queue", json={"uri": uri(702)}, headers=H)
    order = []
    for _ in range(4):
        client.post("/api/player/next", headers=H)
        order.append(phone.playing)
    assert order == [uri(701), uri(702), PLAYLIST[1], PLAYLIST[2]], "queued songs play first, then the playlist carries on"


# ---------------------------------------------------------------- 3. play now


def test_play_now_jumps_the_queue_keeps_it_next_then_the_playlist(client, phone, host):
    H, _ = host
    play_playlist(client, H, 0)
    client.post("/api/player/queue", json={"uri": uri(701)}, headers=H)
    client.post("/api/player/queue", json={"uri": uri(702)}, headers=H)
    r = play_now(client, H, 705).get_json()
    after = [phone.playing]
    for _ in range(3):
        client.post("/api/player/next", headers=H)
        after.append(phone.playing)
    assert r["queued"] is False and after == [uri(705), uri(701), uri(702), PLAYLIST[1]], (
        f"play now: plays now, queue next, playlist after ({[a[-3:] for a in after]})"
    )
    assert phone.context == PLAYLIST_URI, "the playlist is still what's playing underneath"


def test_play_now_with_an_empty_queue_adds_once_and_skips_once(client, phone, host):
    H, _ = host
    play_playlist(client, H, 0)
    phone.calls.clear()
    play_now(client, H, 706)
    assert (
        phone.playing == uri(706)
        and len(phone.calls_to("/me/player/next")) == 1
        and len(phone.calls_to("/me/player/queue", "POST")) == 1
    ), "play now with an empty queue: one add, one skip"

    client.post("/api/player/next", headers=H)
    assert phone.playing == PLAYLIST[1], "…and the playlist picks up where it was"


def test_play_now_with_a_queue_too_long_to_hop_just_queues(client, phone, host):
    H, _ = host
    phone.reset(
        queue=[uri(800 + i) for i in range(12)], playing=PLAYLIST[0], context=PLAYLIST_URI, list=PLAYLIST, is_playing=True
    )
    r = play_now(client, H, 707).get_json()
    assert r["queued"] is True and phone.playing == PLAYLIST[0], "queue too long to hop: it's queued, nothing skipped"


def test_play_now_with_nothing_playing_starts_with_more_after(client, phone, host):
    H, _ = host
    play_now(client, H, 708)
    assert phone.playing == uri(708) and len(phone.list) > 1 and phone.context is None, (
        "nothing playing: starts, with more of your music after"
    )


# ---------------------------------------------------------------- 4. Liked Songs


def test_liked_song_plays_inside_liked_songs(client, phone, host):
    H, _ = host
    client.post("/api/player/play", json={"uri": LIKED[5], "from": {"kind": "liked", "position": 5}}, headers=H)
    assert phone.context == "spotify:user:sp_Host:collection" and phone.playing == LIKED[5], "liked song plays inside Liked Songs"


def test_liked_songs_are_sent_in_order_when_spotify_refuses_the_collection(client, phone, host):
    H, _ = host
    phone.reset(collection_ok=False)
    client.post("/api/player/play", json={"uri": LIKED[5], "from": {"kind": "liked", "position": 5}}, headers=H)
    assert phone.playing == LIKED[5] and phone.list[1] == LIKED[6], (
        "if Spotify refuses Liked Songs as a list, the songs are sent in order"
    )


# ---------------------------------------------------------------- 5. rooms


def test_room_play_now_and_queue_with_playing_now_flags(client, phone, host, guest):
    H, _ = host
    G, _ = guest
    play_playlist(client, H, 0)
    code = client.post("/api/rooms", json={"name": "Party", "hours": 2}, headers=H).get_json()["room"]["code"]
    client.post(f"/api/rooms/{code}/join", headers=G)
    client.post(f"/api/rooms/{code}/requests", json={"text": "Song 703 by Artist 703"}, headers=G)
    client.post(f"/api/rooms/{code}/requests", json={"text": "Song 704 by Artist 704"}, headers=G)
    reqs = {r["text"]: r["id"] for r in client.get(f"/api/rooms/{code}", headers=H).get_json()["room"]["requests"]}

    r = client.post(f"/api/rooms/{code}/requests/{reqs['Song 703 by Artist 703']}/queue", headers=H).get_json()
    assert r.get("queued"), "room queue while playing: queued"

    r = client.post(f"/api/rooms/{code}/requests/{reqs['Song 704 by Artist 704']}/play", headers=H).get_json()
    assert r.get("playing") and phone.playing == uri(704), "room play now plays that exact song"
    rq = {x["text"]: x for x in r["room"]["requests"]}
    assert rq["Song 704 by Artist 704"]["playing"] is True and rq["Song 704 by Artist 704"]["status"] == "played", (
        "it shows as Playing now"
    )
    assert rq["Song 703 by Artist 703"]["status"] == "queued" and phone.queue[:1] == [uri(703)], "the queued request is still next"

    client.post("/api/player/next", headers=H)
    room = client.get(f"/api/rooms/{code}", headers=H).get_json()["room"]
    rq = {x["text"]: x for x in room["requests"]}
    assert phone.playing == uri(703) and rq["Song 703 by Artist 703"]["playing"] and not rq["Song 704 by Artist 704"]["playing"], (
        "next: the queued request plays and is Playing now"
    )

    client.post("/api/player/next", headers=H)
    assert phone.playing == PLAYLIST[1], "then the host's playlist again"

    guest_view = client.get(f"/api/rooms/{code}", headers=G).get_json()["room"]
    assert "device" not in (guest_view["host"]["nowPlaying"] or {}), "guests don't see the host's device name"


def test_up_next_is_the_real_queue_in_play_order(client, phone, host, guest):
    H, _ = host
    G, _ = guest
    play_playlist(client, H, 0)
    code = client.post("/api/rooms", json={"name": "Two", "hours": 2}, headers=H).get_json()["room"]["code"]
    client.post(f"/api/rooms/{code}/join", headers=G)
    room = client.get(f"/api/rooms/{code}", headers=H).get_json()["room"]
    assert not [r for r in room["requests"] if r["status"] == "queued"], "playing a playlist puts nothing in Up next"

    client.post(f"/api/rooms/{code}/requests", json={"text": "Song 711 by Artist 711"}, headers=G)
    rid = client.get(f"/api/rooms/{code}", headers=H).get_json()["room"]["requests"][0]["id"]
    client.post(f"/api/rooms/{code}/requests/{rid}/queue", headers=H)
    client.post("/api/player/queue", json={"uri": uri(712)}, headers=H)
    room = client.get(f"/api/rooms/{code}", headers=H).get_json()["room"]
    up = sorted([r for r in room["requests"] if r["status"] == "queued"], key=lambda r: r["queuedAt"])
    assert [r["text"] for r in up] == ["Song 711 by Artist 711", "Song 712 by Artist 712"], (
        f"Up next: the request, then the host's own pick, in order ({[r['text'] for r in up]})"
    )
    assert phone.queue == [uri(711), uri(712)], "…which is exactly Spotify's queue"

    client.post("/api/player/next", headers=H)
    room = client.get(f"/api/rooms/{code}", headers=H).get_json()["room"]
    assert [r["text"] for r in room["requests"] if r.get("playing")] == ["Song 711 by Artist 711"], "first one up is Playing now"


# ---------------------------------------------------------------- 6. the music never stops on its own


def song_should_have_ended(update_user, user_id: str, **columns) -> None:
    update_user(user_id, np_ends_at=utcnow() - timedelta(seconds=3), np_checked_at=None, **columns)


def test_when_the_playlist_runs_out_hearby_keeps_the_music_going(client, phone, host, update_user):
    H, hid = host
    play_playlist(client, H, 19)
    song_should_have_ended(update_user, hid, np_playing=True)
    phone.is_playing, phone.progress = False, 0  # the playlist ended
    n = now_playing(client, H)
    assert n and n["playing"] and phone.context is None and phone.playing != PLAYLIST[19], (
        "playlist ran out: Hearby keeps the music going"
    )


def test_a_pause_in_hearby_stays_paused(client, phone, host, update_user):
    H, hid = host
    play_playlist(client, H, 2)
    client.post("/api/player/pause", headers=H)
    song_should_have_ended(update_user, hid)
    n = now_playing(client, H)
    assert n and not n["playing"] and phone.playing == PLAYLIST[2], "you paused: it stays paused"


def test_a_pause_on_the_phone_mid_song_is_left_alone(client, phone, host, update_user):
    H, hid = host
    play_playlist(client, H, 2)  # Hearby's player was used before
    client.post("/api/player/pause", headers=H)
    phone.reset(playing=PLAYLIST[4], is_playing=True, progress=100000, context=PLAYLIST_URI, list=PLAYLIST, idx=4)
    song_should_have_ended(update_user, hid, np_playing=True)
    phone.is_playing, phone.progress = False, 100000  # paused mid-song from the phone
    n = now_playing(client, H)
    assert not n["playing"] and phone.playing == PLAYLIST[4], "paused mid-song on the phone: left alone"


def test_hearby_never_touches_music_it_never_played(client, phone, guest, update_user):
    G, gid = guest
    song_should_have_ended(update_user, gid, np_controlled_at=None, np_playing=True)
    phone.reset(playing=PLAYLIST[1], is_playing=False, progress=0)
    now_playing(client, G)
    assert not phone.calls_to("/me/player/play"), "someone who never used Hearby's player: Hearby doesn't touch their music"


def test_browser_player_ran_out_keeps_going_on_it(client, phone, host):
    H, _ = host
    phone.reset(playing=PLAYLIST[1], is_playing=False, progress=0)
    r = client.post("/api/player/keep-going", json={"deviceId": "web-1"}, headers=H)
    assert r.status_code == 200 and phone.calls_to("/me/player/play")[-1][2].get("device_id") == "web-1", (
        "browser player ran out: keep going on it"
    )


# ---------------------------------------------------------------- 7. signing out


def test_signing_out_pauses_spotify_and_ends_the_session(client, phone, host):
    H, _ = host
    play_playlist(client, H, 0)
    assert phone.is_playing, "playing before sign-out"
    client.post("/api/auth/logout", headers=H)
    assert phone.is_playing is False and phone.calls_to("/me/player/pause"), "sign-out pauses Spotify"
    assert client.get("/api/me", headers=H).status_code == 401, "and the session is gone"
