import json

import pytest

import services.content
from services.content import CONTENT_PATH, ContentError, require_site_content
from services.paths import ROOT, public_root


def test_public_root_falls_back_to_public_without_bundle():
    bundle = ROOT / "api_bundle" / "public" / "content" / "portfolio.json"
    if bundle.is_file():
        pytest.skip("api_bundle present locally")
    assert public_root() == ROOT / "public"
    assert CONTENT_PATH == ROOT / "public" / "content" / "portfolio.json"
    require_site_content()


def test_require_site_content_raises_when_missing(tmp_path, monkeypatch):
    services.content.get_portfolio.cache_clear()
    monkeypatch.setattr(services.content, "CONTENT_PATH", tmp_path / "missing.json")
    try:
        with pytest.raises(ContentError):
            require_site_content()
    finally:
        services.content.get_portfolio.cache_clear()


def test_bundle_layout_matches_shipped_content(tmp_path, monkeypatch):
    """After prepare-vercel-api-bundle, the API must read the same JSON as public/."""
    import shutil

    import services.paths

    src = ROOT / "public"
    dest_root = tmp_path / "api_bundle" / "public"
    shutil.copytree(src / "content", dest_root / "content")
    shutil.copytree(src / "blog", dest_root / "blog")

    services.content.get_portfolio.cache_clear()
    monkeypatch.setattr(services.paths, "ROOT", tmp_path)
    monkeypatch.setattr(
        services.content,
        "CONTENT_PATH",
        tmp_path / "api_bundle" / "public" / "content" / "portfolio.json",
    )
    try:
        shipped = json.loads((ROOT / "public" / "content" / "portfolio.json").read_text(encoding="utf-8"))
        assert require_site_content() == shipped
    finally:
        services.content.get_portfolio.cache_clear()
        monkeypatch.setattr(services.paths, "ROOT", ROOT)
        services.content.get_portfolio.cache_clear()
        monkeypatch.setattr(
            services.content,
            "CONTENT_PATH",
            public_root() / "content" / "portfolio.json",
        )

def test_the_build_bundles_the_knowledge_base_and_the_api_reads_it(tmp_path):
    """Option A reads every KB document per turn, so the Vercel function must ship them."""
    import shutil
    import subprocess

    from services.content import knowledge_base

    root = ROOT
    subprocess.run(["node", "scripts/prepare-vercel-api-bundle.mjs"], cwd=root, check=True, capture_output=True)
    try:
        bundled = sorted(p.name for p in (root / "api_bundle" / "kb").glob("*.md"))
        assert bundled == sorted(p.name for p in (root / "data_ingestion" / "documents").glob("*.md"))
        assert bundled and all(f"=== {name} ===" in knowledge_base() for name in bundled)
    finally:
        shutil.rmtree(root / "api_bundle", ignore_errors=True)
