"""Resolve repo paths for local dev and Vercel serverless bundles."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def public_root() -> Path:
    """
    Where the API reads public/content and public/blog.

    Vercel serves public/ from the CDN but does not ship it inside the Python
    function unless copied elsewhere. prepare-vercel-api-bundle.mjs writes
    api_bundle/public/ at build time; local dev uses public/ directly.
    """
    bundled = ROOT / "api_bundle" / "public"
    if (bundled / "content" / "portfolio.json").is_file():
        return bundled
    return ROOT / "public"