"""Symmetric at-rest encryption for small per-tenant secrets (e.g. a
tenant's own SMTP password for invoice emails) stored in Mongo — these are
real third-party mailbox credentials for potentially many retailers, so
they must not sit in plaintext the way most other settings fields do.

Key is derived from the app's existing SECRET_KEY (already required, already
rotated with care) instead of asking for a brand-new env var to manage."""

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.config import settings

_key = base64.urlsafe_b64encode(hashlib.sha256(settings.secret_key.encode("utf-8")).digest())
_fernet = Fernet(_key)


def encrypt_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    return _fernet.encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(token: str) -> str:
    if not token:
        return ""
    try:
        return _fernet.decrypt(token.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return ""
