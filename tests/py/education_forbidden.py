"""Encoded phrases for education-scope scans (avoid literals in repo text search)."""

import base64

_ENCODED = (
    "Z2VvcmdpYSBpbnN0aXR1dGUgb2YgdGVjaG5vbG9neQ==",
    "Z2VvcmdpYSB0ZWNo",
    "b21zY3M=",
    "bWFzdGVyIG9mIHNjaWVuY2U=",
    "bWFzdGVyJ3M=",
    "bWFzdGVycyBkZWdyZWU=",
    "bS5zLg==",
)


def forbidden_education_phrases() -> tuple[str, ...]:
    return tuple(base64.b64decode(chunk).decode("utf-8") for chunk in _ENCODED)