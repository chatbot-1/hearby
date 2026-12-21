"""Signing in with Spotify while the app is on Spotify's Personal tier.

Only accounts added under User Management in the Spotify dashboard get in; for everyone else Spotify answers
403 when Hearby asks who they are. The web app then offers the waitlist, so the redirect has to say why.
"""

from urllib.parse import parse_qs, urlsplit

import pytest

from app.music import spotify


def _start(client) -> str:
    res = client.post("/api/auth/spotify/start", json={"mode": "login"})
    assert res.status_code == 200
    return parse_qs(urlsplit(res.get_json()["url"]).query)["state"][0]


def _back_params(res) -> dict:
    """What the callback hands the web app: /auth/callback#key=value&..."""
    assert res.status_code == 302
    url = urlsplit(res.headers["Location"])
    assert url.path == "/auth/callback"
    return {k: v[0] for k, v in parse_qs(url.fragment).items()}


@pytest.fixture
def spotify_says(monkeypatch):
    """Token exchange works (Spotify allows it for anyone); the profile call answers with the given status."""

    def _set(status: int):
        monkeypatch.setattr(spotify, "exchange_code", lambda code, verifier: {"access_token": "at", "refresh_token": "rt", "expires_in": 3600})

        def profile(_token):
            raise spotify.SpotifyError(status)

        monkeypatch.setattr(spotify, "profile", profile)

    return _set


def test_an_account_spotify_has_not_admitted_is_sent_to_the_waitlist(client, spotify_says):
    spotify_says(403)
    params = _back_params(client.get(f"/api/auth/spotify/callback?state={_start(client)}&code=abc"))
    assert params["reason"] == "not_invited"
    assert "invite-only" in params["error"]
    assert "token" not in params


def test_other_spotify_failures_are_not_a_waitlist_case(client, spotify_says):
    spotify_says(500)
    params = _back_params(client.get(f"/api/auth/spotify/callback?state={_start(client)}&code=abc"))
    assert "reason" not in params
    assert params["error"] == "Spotify didn't finish the sign-in. Try again."


def test_cancelling_on_spotify_is_not_a_waitlist_case(client):
    params = _back_params(client.get(f"/api/auth/spotify/callback?state={_start(client)}&error=access_denied"))
    assert "reason" not in params
    assert params["error"] == "Spotify sign-in was cancelled."


def test_no_account_is_created_for_someone_not_admitted(app, client, spotify_says):
    from app.models import User

    spotify_says(403)
    client.get(f"/api/auth/spotify/callback?state={_start(client)}&code=abc")
    with app.app_context():
        assert User.query.count() == 0


# ---------------------------------------------------------------- finishing from the web app
# In production Spotify sends people back to the web app, which posts code and state to /auth/spotify/finish.
# People then never open the API's own address (Chrome flagged hearby-api.onrender.com as a "dangerous site").


@pytest.fixture
def spotify_admits(monkeypatch, fake_spotify):
    """Spotify knows this person: the token works, the profile answers, taste comes back empty."""
    monkeypatch.setattr(spotify, "exchange_code", lambda code, verifier: {"access_token": "at", "refresh_token": "rt", "expires_in": 3600})
    monkeypatch.setattr(spotify, "profile", lambda _token: {"id": "sp_mira", "display_name": "Mira", "images": []})
    fake_spotify.install(lambda acc, method, path, **kw: fake_spotify.Response(200, {"items": []}))


def _finish(client, **body):
    res = client.post("/api/auth/spotify/finish", json=body)
    assert res.status_code == 200
    return res.get_json()["back"]


def test_finishing_from_the_web_app_signs_in(client, spotify_admits):
    back = _finish(client, code="abc", state=_start(client))
    assert set(back) == {"token"}
    me = client.get("/api/me", headers={"Authorization": f"Bearer {back['token']}"})
    assert me.status_code == 200
    assert me.get_json()["me"]["name"] == "Mira"


def test_finishing_from_the_web_app_offers_the_waitlist(client, spotify_says):
    spotify_says(403)
    back = _finish(client, code="abc", state=_start(client))
    assert back["reason"] == "not_invited"
    assert "token" not in back


def test_a_sign_in_link_works_once(client, spotify_admits):
    state = _start(client)
    assert "token" in _finish(client, code="abc", state=state)
    assert _finish(client, code="abc", state=state) == {"error": "That sign-in link expired. Start again."}


def test_finishing_with_a_made_up_state_is_refused(client, spotify_admits):
    assert _finish(client, code="abc", state="not-a-real-state") == {"error": "That sign-in link expired. Start again."}


def test_cancelling_reaches_the_web_app_as_an_error(client):
    assert _finish(client, error="access_denied", state=_start(client)) == {"error": "Spotify sign-in was cancelled."}
