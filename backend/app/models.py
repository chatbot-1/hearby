"""Database tables. Portable between SQLite (now) and MySQL (later)."""

from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, text
from sqlalchemy.dialects import mysql
from sqlalchemy.orm import Mapped, mapped_column

from .crypto import EncryptedText
from .extensions import db
from .util import new_id, utcnow

USER_FK = "users.id"

# MySQL drops fractions of a second unless asked. Keep microseconds so Up next keeps the order songs were added in.
Stamp = DateTime().with_variant(mysql.DATETIME(fsp=6), "mysql", "mariadb")


class User(db.Model):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(40))
    tagline: Mapped[str] = mapped_column(String(80), default="")
    birth_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    age_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    consented_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    # Spotify photo for roommates and connections. Strangers, such as people on the radar, see the pattern.
    show_photo: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("1"))

    # What others see
    share_mode: Mapped[str] = mapped_column(String(8), default="vibe")  # live | vibe
    private_session: Mapped[bool] = mapped_column(Boolean, default=False)
    visible_until: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)

    # Taste profile used for overlap matching
    taste_artists: Mapped[list] = mapped_column(JSON, default=list)
    taste_genres: Mapped[list] = mapped_column(JSON, default=list)
    taste_source: Mapped[str | None] = mapped_column(String(10), nullable=True)
    taste_updated_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    hidden_artists: Mapped[list] = mapped_column(JSON, default=list)
    hidden_tracks: Mapped[list] = mapped_column(JSON, default=list)

    # Cached now-playing, refreshed only while someone is looking
    np_title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    np_artist: Mapped[str | None] = mapped_column(String(200), nullable=True)
    np_album: Mapped[str | None] = mapped_column(String(200), nullable=True)
    np_art: Mapped[str | None] = mapped_column(String(500), nullable=True)
    np_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    np_playing: Mapped[bool] = mapped_column(Boolean, default=False)
    np_source: Mapped[str | None] = mapped_column(String(10), nullable=True)
    np_checked_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    np_changed_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    np_unchanged: Mapped[int] = mapped_column(Integer, default=0)
    # When the playing song should end, so the next check lands right as the next song starts
    np_ends_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    # Song length, and how far in it was at np_progress_at, for the progress bar
    np_uri: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Your own player: shuffle, the device it's on, and what it's playing from (a playlist, liked songs…)
    np_shuffle: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    np_device: Mapped[str | None] = mapped_column(String(80), nullable=True)
    np_context: Mapped[str | None] = mapped_column(String(128), nullable=True)
    # Last time you played, paused or skipped from Hearby: while recent, Hearby keeps your music going when it ends
    np_controlled_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    np_kept_going_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    np_duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    np_progress_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    np_progress_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    # Covers of the next few songs in the queue, so a room's guests can fetch them before the host skips
    np_next_art: Mapped[list | None] = mapped_column(JSON, nullable=True)

    # Track shared by hand (no Spotify or Last.fm)
    manual_title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    manual_artist: Mapped[str | None] = mapped_column(String(200), nullable=True)
    manual_set_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)


class Session(db.Model):
    __tablename__ = "sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class SpotifyAccount(db.Model):
    __tablename__ = "spotify_accounts"

    user_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), primary_key=True)
    spotify_id: Mapped[str] = mapped_column(String(64), unique=True)
    display_name: Mapped[str] = mapped_column(String(120), default="")
    access_token: Mapped[str] = mapped_column(EncryptedText)
    refresh_token: Mapped[str | None] = mapped_column(EncryptedText, nullable=True)
    expires_at: Mapped[datetime] = mapped_column(Stamp)
    scope: Mapped[str] = mapped_column(Text, default="")
    needs_reauth: Mapped[bool] = mapped_column(Boolean, default=False)
    image_url: Mapped[str | None] = mapped_column(Text, nullable=True)


class LastfmAccount(db.Model):
    __tablename__ = "lastfm_accounts"

    user_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), primary_key=True)
    username: Mapped[str] = mapped_column(String(64), unique=True)
    session_key: Mapped[str] = mapped_column(EncryptedText)


class OAuthState(db.Model):
    __tablename__ = "oauth_states"

    state: Mapped[str] = mapped_column(String(64), primary_key=True)
    provider: Mapped[str] = mapped_column(String(10))
    mode: Mapped[str] = mapped_column(String(8))  # login | link
    verifier: Mapped[str | None] = mapped_column(String(128), nullable=True)
    user_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class Room(db.Model):
    __tablename__ = "rooms"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    code: Mapped[str] = mapped_column(String(6), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    host_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(Stamp)
    ended_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)
    # The host's geohash cell while the room is listed for people nearby. None: join by code only.
    cell: Mapped[str | None] = mapped_column(String(12), nullable=True, index=True)


class RoomMember(db.Model):
    __tablename__ = "room_members"
    __table_args__ = (UniqueConstraint("room_id", "user_id", name="uq_room_member"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    room_id: Mapped[str] = mapped_column(String(32), ForeignKey("rooms.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    joined_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)
    left_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)


class SongRequest(db.Model):
    __tablename__ = "song_requests"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    room_id: Mapped[str] = mapped_column(String(32), ForeignKey("rooms.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(10), default="open")  # open | queued | played | dismissed
    spotify_uri: Mapped[str | None] = mapped_column(String(64), nullable=True)  # the match, once found
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)
    queued_at: Mapped[datetime | None] = mapped_column(Stamp, nullable=True)  # Up next plays in this order


class Connect(db.Model):
    """One direction of a connect request. Two rows (A->B and B->A) make it mutual."""

    __tablename__ = "connects"
    __table_args__ = (UniqueConstraint("from_id", "to_id", name="uq_connect"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    from_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    to_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class Message(db.Model):
    __tablename__ = "messages"
    __table_args__ = (Index("ix_message_pair", "from_id", "to_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    from_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"))
    to_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"))
    text: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class Block(db.Model):
    __tablename__ = "blocks"
    __table_args__ = (UniqueConstraint("blocker_id", "blocked_id", name="uq_block"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    blocker_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    blocked_id: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class Report(db.Model):
    """Kept after either account is deleted, for moderation."""

    __tablename__ = "reports"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    reporter_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    reported_id: Mapped[str] = mapped_column(String(32), index=True)
    reason: Mapped[str] = mapped_column(String(80))
    details: Mapped[str] = mapped_column(Text, default="")
    context: Mapped[str] = mapped_column(String(60), default="")
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class Encounter(db.Model):
    """Two people shared a room or the radar on a given day ("crossed paths")."""

    __tablename__ = "encounters"
    __table_args__ = (UniqueConstraint("user_a", "user_b", "day", "context", name="uq_encounter"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_a: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    user_b: Mapped[str] = mapped_column(String(32), ForeignKey(USER_FK, ondelete="CASCADE"), index=True)
    context: Mapped[str] = mapped_column(String(80))
    day: Mapped[date] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(Stamp, default=utcnow)


class Meta(db.Model):
    """Small facts about this database, such as which schema it was last set up for."""

    __tablename__ = "hearby_meta"

    name: Mapped[str] = mapped_column(String(40), primary_key=True)
    value: Mapped[str] = mapped_column(String(255), default="")
