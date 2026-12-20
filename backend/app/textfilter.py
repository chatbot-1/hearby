"""Masks common abuse in chat, requests and profile text (App Store guideline 1.2)."""

import re

_WORDS = [
    "fuck", "fucking", "fucker", "motherfucker", "shit", "bitch", "cunt", "asshole", "dick", "bastard",
    "slut", "whore", "retard", "faggot", "fag", "nigger", "nigga", "chutiya", "chutiye", "madarchod",
    "behenchod", "bhenchod", "bhosdike", "bhosdi", "randi", "gaandu", "gandu", "harami", "lauda", "lavde",
]
_PATTERN = re.compile(r"\b(" + "|".join(sorted(map(re.escape, _WORDS), key=len, reverse=True)) + r")\b", re.IGNORECASE)


def mask(text: str) -> str:
    return _PATTERN.sub(lambda m: m.group(0)[0] + "*" * (len(m.group(0)) - 1), text)


def has_abuse(text: str) -> bool:
    return bool(_PATTERN.search(text))
