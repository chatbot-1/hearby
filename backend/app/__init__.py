"""Hearby API. create_app() wires config, the database, error handling and every route under /api."""

import hashlib
import sqlite3

from flask import Flask, request
from sqlalchemy import event, text
from sqlalchemy.engine import Engine

from .config import DEV_SECRET_KEYS, Config
from .errors import register_error_handlers
from .extensions import db


@event.listens_for(Engine, "connect")
def _sqlite_foreign_keys(dbapi_conn, _record):
    """SQLite ignores foreign keys unless asked. MySQL enforces them on its own."""
    if isinstance(dbapi_conn, sqlite3.Connection):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()


def _add_missing_columns() -> None:
    """create_all() makes new tables but never changes existing ones, so add columns that came later."""
    from sqlalchemy import inspect

    engine = db.engine
    insp = inspect(engine)
    tables = set(insp.get_table_names())
    with engine.begin() as conn:
        for table in db.metadata.sorted_tables:
            if table.name not in tables:
                continue
            have = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in have:
                    continue
                default = getattr(col.server_default, "arg", None)
                if not col.nullable and default is None:
                    raise RuntimeError(f"New column {table.name}.{col.name} needs nullable=True or a server_default.")
                ddl = f"ALTER TABLE {table.name} ADD COLUMN {col.name} {col.type.compile(dialect=engine.dialect)}"
                if default is not None:
                    ddl += f" NOT NULL DEFAULT {getattr(default, 'text', default)}"
                conn.execute(text(ddl))


def _encrypt_stored_tokens() -> None:
    """Encrypt music tokens saved before encryption existed. Runs once per row, then finds nothing."""
    from .crypto import PREFIX
    from .models import LastfmAccount, SpotifyAccount
    from sqlalchemy.orm.attributes import flag_modified

    for model, table, columns in (
        (SpotifyAccount, "spotify_accounts", ("access_token", "refresh_token")),
        (LastfmAccount, "lastfm_accounts", ("session_key",)),
    ):
        where = " OR ".join(f"({c} IS NOT NULL AND {c} != '' AND {c} NOT LIKE :p)" for c in columns)
        ids = db.session.execute(text(f"SELECT user_id FROM {table} WHERE {where}"), {"p": PREFIX + "%"}).scalars().all()
        for user_id in ids:
            row = db.session.get(model, user_id)
            for c in columns:
                flag_modified(row, c)
    db.session.commit()


# Bump when a start-up step below changes what it does to existing data, so every database runs it once more.
SETUP_STEPS = 1


def _schema_fingerprint(dialect) -> str:
    """A hash of every table, column, type and index the code expects."""
    parts = [f"steps={SETUP_STEPS}", dialect.name]
    for table in sorted(db.metadata.sorted_tables, key=lambda t: t.name):
        cols = ",".join(f"{c.name}:{c.type.compile(dialect=dialect)}:{int(bool(c.nullable))}" for c in table.columns)
        indexes = ",".join(sorted(i.name or "" for i in table.indexes))
        parts.append(f"{table.name}({cols})[{indexes}]")
    return hashlib.sha256("\n".join(parts).encode()).hexdigest()


def _prepare_database() -> bool:
    """Create tables, add new columns and encrypt old tokens, but only when the code's schema changed.

    A restart with nothing new costs one small query instead of dozens, which matters on a hosted database
    when a sleeping server is waking up for its first visitor. Returns True when the full setup ran.
    """
    from sqlalchemy.exc import DBAPIError, IntegrityError

    from .models import Meta

    fingerprint = _schema_fingerprint(db.engine.dialect)
    try:
        row = db.session.get(Meta, "schema")
        if row is not None and row.value == fingerprint:
            return False
    except DBAPIError:  # a new database, or one from before this table existed
        db.session.rollback()

    db.create_all()
    _add_missing_columns()
    _encrypt_stored_tokens()
    db.session.merge(Meta(name="schema", value=fingerprint))
    try:
        db.session.commit()
    except IntegrityError:  # another copy of the server starting at the same moment wrote it first
        db.session.rollback()
    return True


def _check_production(app: Flask) -> None:
    """Stop a production start that would lose data or leak tokens, and warn about settings that look local."""
    if not app.config.get("PRODUCTION"):
        return
    problems = []
    key = app.config.get("SECRET_KEY") or ""
    if key in DEV_SECRET_KEYS or len(key) < 32:
        problems.append("SECRET_KEY must be a long random value (32+ characters). On Render, let it generate one.")
    if str(app.config.get("SQLALCHEMY_DATABASE_URI", "")).startswith("sqlite"):
        problems.append(
            "DATABASE_URL must point at your MySQL or TiDB database. The server's own disk is wiped on every "
            "restart, so SQLite would lose every account."
        )
    if problems:
        raise RuntimeError("Hearby won't start in production:\n- " + "\n- ".join(problems))

    looks_local = ("localhost", "127.0.0.1")
    names = ["FRONTEND_URL", "SPOTIFY_REDIRECT_URI"] + (["LASTFM_CALLBACK_URL"] if app.config.get("LASTFM_API_KEY") else [])
    for name in names:
        value = str(app.config.get(name, ""))
        if any(host in value for host in looks_local):
            app.logger.warning("%s still points at this computer (%s). Set it to the live address.", name, value)
    if app.config.get("DEMO_MODE"):
        app.logger.warning("DEMO_MODE is on in production: demo listeners will appear in rooms and the radar.")


def _allow_browser_origins(app: Flask) -> None:
    """Let the web app call the API from its own address (CORS). Sign-in uses a bearer token, never cookies."""
    allowed = {app.config.get("FRONTEND_URL", ""), *app.config.get("EXTRA_ORIGINS", [])}
    allowed = {origin.rstrip("/") for origin in allowed if origin}

    @app.after_request
    def cors(response):
        origin = request.headers.get("Origin")
        if not origin or not request.path.startswith("/api/"):
            return response
        response.vary.add("Origin")
        if origin.rstrip("/") in allowed:
            response.headers["Access-Control-Allow-Origin"] = origin
            if request.method == "OPTIONS":
                response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
                response.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
                response.headers["Access-Control-Max-Age"] = "7200"
        return response


def create_app(config: type = Config) -> Flask:
    app = Flask(__name__)
    app.config.from_object(config)
    app.json.sort_keys = False
    _check_production(app)

    db.init_app(app)
    register_error_handlers(app)
    _allow_browser_origins(app)

    from .presence import presence
    from .security import limiter

    presence.init_app(app)
    limiter.init_app(app)

    from . import models  # noqa: F401  (register tables before create_all)
    from .api import auth, me, player, radar, rooms, social

    for module in (auth, me, player, radar, rooms, social):
        app.register_blueprint(module.bp, url_prefix="/api")

    @app.get("/api/health")
    def health():
        """Never touches the database: the web app pings it to wake a sleeping server early.
        On Render it also names the commit it runs, which the GitHub deploy check waits for."""
        body = {"ok": True}
        if app.config.get("COMMIT"):
            body["commit"] = app.config["COMMIT"]
        return body, 200, {"Cache-Control": "no-store"}

    with app.app_context():
        _prepare_database()
        if app.config.get("DEMO_MODE"):
            from . import demo

            demo.ensure_bots()

    return app
