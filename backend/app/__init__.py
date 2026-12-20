"""Hearby API. create_app() wires config, the database, error handling and every route under /api."""

import sqlite3

from flask import Flask
from sqlalchemy import event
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


def create_app(config: type = Config) -> Flask:
    app = Flask(__name__)
    app.config.from_object(config)
    app.json.sort_keys = False

    db.init_app(app)
    register_error_handlers(app)

    from . import models  # noqa: F401  (register tables before create_all)
    from .api import auth, me, radar, rooms, social

    for module in (auth, me, radar, rooms, social):
        app.register_blueprint(module.bp, url_prefix="/api")

    @app.get("/api/health")
    def health():
        return {"ok": True}

    with app.app_context():
        db.create_all()
        if app.config.get("DEMO_MODE"):
            from . import demo

            demo.ensure_bots()

    return app
