"""API-key wire format and hashing (engineering spec §3)."""

import hashlib
import re
import secrets
import string

_PREFIX_ALPHABET = string.ascii_lowercase + string.digits
_KEY = re.compile(r"ume_([a-z0-9]{8})_[A-Za-z0-9_-]{43}")


def generate_api_key() -> tuple[str, str]:
    prefix = "".join(secrets.choice(_PREFIX_ALPHABET) for _ in range(8))
    return prefix, f"ume_{prefix}_{secrets.token_urlsafe(32)}"


def key_prefix(presented: str) -> str | None:
    match = _KEY.fullmatch(presented)
    return match.group(1) if match else None


def hash_key(key: str) -> str:
    return hashlib.sha256(key.encode("ascii")).hexdigest()
