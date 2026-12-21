"""Hearby API. create_app() wires config, the database, error handling and every route under /api."""

import sqlite3

from flask import Flask
from sqlalchemy import event, text
from sqlalchemy.engine import Engine

from .config import Config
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


def create_app(config: type = Config) -> Flask:
    app = Flask(__name__)
    app.config.from_object(config)
    app.json.sort_keys = False

    db.init_app(app)
    register_error_handlers(app)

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
        return {"ok": True}

    with app.app_context():
        db.create_all()
        _add_missing_columns()
        _encrypt_stored_tokens()
        if app.config.get("DEMO_MODE"):
            from . import demo

            demo.ensure_bots()

    return app
