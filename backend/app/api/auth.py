"""Sign-up with an 18+ check, and sign-in or linking through Spotify (PKCE) or Last.fm."""

import secrets
from datetime import date, datetime, timedelta
from urllib.parse import quote, urlencode

from flask import Blueprint, current_app, g, jsonify, redirect, request

from ..errors import ApiError, bad_request
from ..extensions import db
from ..models import LastfmAccount, OAuthState, SpotifyAccount, User
from ..music import lastfm, spotify
from ..music.nowplaying import paused, sync_taste
from ..security import auth_required, client_ip, current_user, end_session, issue_token, limiter
from ..textfilter import has_abuse
from ..util import clean_text, utcnow
from ..views import me_json

bp = Blueprint("auth", __name__)
STATE_TTL = timedelta(minutes=15)
SIGNUP_LIMIT, SIGNUP_WINDOW_S = 60, 600  # new accounts per address per 10 minutes


@bp.get("/config")
def config():
    return jsonify(
        spotify=spotify.configured(),
        lastfm=lastfm.configured(),
        demo=bool(current_app.config.get("DEMO_MODE")),
    )


def _profile_input(body: dict) -> tuple[str, int]:
    name = clean_text(body.get("name"), 40)
    if len(name) < 2:
        raise bad_request("Enter a name of at least 2 characters.", "name")
    if has_abuse(name):
        raise bad_request("Pick a different name.", "name")
    try:
        born = datetime.strptime(str(body.get("birthdate", "")), "%Y-%m-%d").date()
    except ValueError:
        raise bad_request("Enter your date of birth.", "birthdate")
    today = date.today()
    age = today.year - born.year - ((today.month, today.day) < (born.month, born.day))
    if age > 120 or born > today:
        raise bad_request("Enter a real date of birth.", "birthdate")
    if age < 18:
        raise ApiError(403, "underage", "Hearby is for people 18 and over.")
    if body.get("consent") is not True:
        raise bad_request("Agree to how Hearby shows your music to continue.", "consent")
    return name, born.year


@bp.post("/auth/signup")
def signup():
    # One Wi-Fi can hold a whole party, so this only stops a script, not a crowd joining a room.
    limiter.hit(f"signup:{client_ip()}", SIGNUP_LIMIT, SIGNUP_WINDOW_S, "Too many new accounts from here. Try again in a few minutes.")
    name, birth_year = _profile_input(request.get_json(silent=True) or {})
    user = User(name=name, birth_year=birth_year, age_verified=True, consented_at=utcnow())
    db.session.add(user)
    db.session.flush()
    token = issue_token(user)
    db.session.commit()
    return jsonify(token=token, me=me_json(user)), 201


@bp.post("/auth/verify-age")
@auth_required(verified=False)
def verify_age():
    name, birth_year = _profile_input(request.get_json(silent=True) or {})
    g.user.name = name
    g.user.birth_year = birth_year
    g.user.age_verified = True
    g.user.consented_at = utcnow()
    db.session.commit()
    return jsonify(me=me_json(g.user))


@bp.post("/auth/logout")
def logout():
    stop_music(current_user())
    end_session()
    return jsonify(ok=True)


def stop_music(user: User | None) -> None:
    """Signing out stops your music, on whichever device it's playing. Best effort: never blocks signing out."""
    acc = db.session.get(SpotifyAccount, user.id) if user else None
    if not acc or acc.needs_reauth or not spotify.configured():
        return
    try:
        spotify.pause(acc)
    except (ApiError, spotify.SpotifyError, OSError) as e:
        current_app.logger.info("couldn't pause on sign-out for %s: %s", user.id, e)
        return
    paused(user)
    db.session.commit()


# ---------- OAuth helpers ----------


def _new_state(provider: str, mode: str, verifier: str | None = None) -> str:
    if mode not in ("login", "link"):
        raise bad_request("Unknown sign-in mode.")
    user = current_user()
    if mode == "link" and not user:
        raise ApiError(401, "unauthorized", "Sign in first, then connect your music.")
    cutoff = utcnow() - STATE_TTL
    OAuthState.query.filter(OAuthState.created_at < cutoff).delete()
    state = secrets.token_urlsafe(24)
    db.session.add(OAuthState(state=state, provider=provider, mode=mode, verifier=verifier, user_id=user.id if user else None))
    db.session.commit()
    return state


def _take_state(provider: str, state: str | None) -> OAuthState:
    row = db.session.get(OAuthState, state) if state else None
    if not row or row.provider != provider or utcnow() - row.created_at > STATE_TTL:
        raise ApiError(400, "bad_state", "That sign-in link expired. Start again.")
    db.session.delete(row)
    return row


def _back(**params) -> "redirect":
    frontend = current_app.config["FRONTEND_URL"]
    return redirect(f"{frontend}/auth/callback#" + urlencode(params, quote_via=quote))


def _finish(st: OAuthState, existing_owner_id: str | None, attach, display_name: str) -> dict:
    """Shared end of both OAuth flows: link to the signed-in user, or sign in / create an account.
    Returns what the web app gets back: token, linked, or error (and maybe a reason)."""
    if st.mode == "link":
        user = db.session.get(User, st.user_id) if st.user_id else None
        if not user:
            return {"error": "Your session ended. Sign in again, then connect."}
        if existing_owner_id and existing_owner_id != user.id:
            return {"error": "That music account is already linked to another Hearby account."}
        attach(user)
        sync_taste(user)
        db.session.commit()
        return {"linked": "1"}

    user = db.session.get(User, existing_owner_id) if existing_owner_id else None
    if not user:
        user = User(name=(display_name or "Listener")[:40], age_verified=False)
        db.session.add(user)
        db.session.flush()
    attach(user)
    sync_taste(user)
    token = issue_token(user)
    db.session.commit()
    return {"token": token}


# ---------- Spotify ----------


@bp.post("/auth/spotify/start")
def spotify_start():
    if not spotify.configured():
        raise ApiError(400, "not_configured", "Spotify isn't set up on this server. Add SPOTIFY_CLIENT_ID to backend/.env.")
    verifier, challenge = spotify.new_verifier()
    state = _new_state("spotify", (request.get_json(silent=True) or {}).get("mode", "login"), verifier)
    return jsonify(url=spotify.authorize_url(state, challenge))


@bp.get("/auth/spotify/callback")
def spotify_callback():
    """Spotify sends people here when SPOTIFY_REDIRECT_URI points at the API (local development)."""
    return _back(**_spotify_result(request.args))


@bp.post("/auth/spotify/finish")
def spotify_finish():
    """In production Spotify sends people back to the web app, which posts what it got here.
    People then never open the API's own address, which browsers' safe-browsing lists treat with suspicion."""
    body = request.get_json(silent=True) or {}
    return jsonify(back=_spotify_result({k: str(body.get(k) or "") for k in ("code", "state", "error")}))


def _spotify_result(args) -> dict:
    """Finishes a Spotify sign-in from what Spotify sent back (code and state, or error)."""
    if args.get("error"):
        return {"error": "Spotify sign-in was cancelled."}
    try:
        st = _take_state("spotify", args.get("state"))
        tok = spotify.exchange_code(args.get("code", ""), st.verifier or "")
        prof = spotify.profile(tok["access_token"])
    except ApiError as e:
        return {"error": e.message}
    except spotify.SpotifyError as e:
        current_app.logger.warning("Spotify callback failed: %s", e)
        if e.status == 403:
            # Personal-tier apps only admit accounts added under User Management in the Spotify dashboard.
            # reason=not_invited makes the page offer the waitlist (an email with the details filled in).
            return {
                "error": "Spotify is invite-only on Hearby for now, and this account isn't on the list yet.",
                "reason": "not_invited",
            }
        return {"error": "Spotify didn't finish the sign-in. Try again."}

    spotify_id = prof["id"]
    existing = SpotifyAccount.query.filter_by(spotify_id=spotify_id).first()

    def attach(user: User):
        acc = db.session.get(SpotifyAccount, user.id) or existing
        if acc is None or acc.user_id != user.id:
            acc = SpotifyAccount(user_id=user.id, spotify_id=spotify_id, access_token="", expires_at=utcnow())
            db.session.add(acc)
        acc.spotify_id = spotify_id
        acc.display_name = (prof.get("display_name") or spotify_id)[:120]
        acc.image_url = spotify.profile_image(prof)
        spotify.store_tokens(acc, tok)

    return _finish(st, existing.user_id if existing else None, attach, prof.get("display_name") or "")


# ---------- Last.fm ----------


@bp.post("/auth/lastfm/start")
def lastfm_start():
    if not lastfm.configured():
        raise ApiError(400, "not_configured", "Last.fm isn't set up on this server. Add LASTFM_API_KEY and LASTFM_SHARED_SECRET.")
    state = _new_state("lastfm", (request.get_json(silent=True) or {}).get("mode", "login"))
    cb = current_app.config["LASTFM_CALLBACK_URL"] + "?" + urlencode({"state": state})
    return jsonify(url=lastfm.auth_url(cb))


@bp.get("/auth/lastfm/callback")
def lastfm_callback():
    try:
        st = _take_state("lastfm", request.args.get("state"))
        username, key = lastfm.get_session(request.args.get("token", ""))
    except ApiError as e:
        return _back(error=e.message)
    except (lastfm.LastfmError, OSError) as e:
        current_app.logger.warning("Last.fm callback failed: %s", e)
        return _back(error="Last.fm didn't finish the sign-in. Try again.")

    existing = LastfmAccount.query.filter_by(username=username).first()

    def attach(user: User):
        acc = db.session.get(LastfmAccount, user.id)
        if existing and existing.user_id == user.id:
            acc = existing
        if acc is None:
            acc = LastfmAccount(user_id=user.id, username=username, session_key=key)
            db.session.add(acc)
        acc.username = username
        acc.session_key = key

    return _back(**_finish(st, existing.user_id if existing else None, attach, username))
