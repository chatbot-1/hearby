"""Encrypts music-service tokens before they reach the database.

A copied database file is useless without SECRET_KEY. Changing SECRET_KEY makes the stored
tokens unreadable, so people simply connect Spotify or Last.fm again.
"""

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken
from flask import current_app
from sqlalchemy.types import Text, TypeDecorator

PREFIX = "enc1:"


def _fernet() -> Fernet:
    secret = current_app.config["SECRET_KEY"]
    key = hashlib.sha256(f"hearby-token-key:{secret}".encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt(value: str) -> str:
    return PREFIX + _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    if not value.startswith(PREFIX):
        return value  # written before encryption existed; re-encrypted on start-up
    try:
        return _fernet().decrypt(value[len(PREFIX) :].encode()).decode()
    except InvalidToken:
        return ""  # SECRET_KEY changed: treated as no token, so the person reconnects


class EncryptedText(TypeDecorator):
    """A Text column whose values are encrypted at rest."""

    impl = Text
    cache_ok = True

    def process_bind_param(self, value, dialect):
        return encrypt(value) if value else value

    def process_result_value(self, value, dialect):
        return decrypt(value) if value else value
