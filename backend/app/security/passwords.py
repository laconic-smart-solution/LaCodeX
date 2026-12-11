"""Password hashing with scrypt (standard library). Only the hash is ever stored."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets

_N, _R, _P, _LEN = 2**14, 8, 1, 32


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, dklen=_LEN)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    parts = ["scrypt", str(_N), str(_R), str(_P), base64.b64encode(salt).decode(),
             base64.b64encode(_derive(password, salt, _N, _R, _P)).decode()]
    return "$".join(parts)


# Verified against when there is no stored hash, so unknown users take as long as wrong passwords.
_DUMMY = hash_password(secrets.token_urlsafe(24))


def verify_password(password: str, stored: str | None) -> bool:
    """False for a wrong password, and always for an account with no password set."""
    try:
        scheme, n, r, p, salt, expected = (stored or _DUMMY).split("$")
        if scheme != "scrypt":
            return False
        actual = _derive(password, base64.b64decode(salt), int(n), int(r), int(p))
        return hmac.compare_digest(actual, base64.b64decode(expected)) and stored is not None
    except ValueError:
        return False
