import asyncio
import json
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent.parent


REDIRECTS = {
    rule["source"]: rule["destination"]
    for rule in json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))["redirects"]
}


def test_every_page_of_the_old_design_redirects_into_the_new_one():
    assert REDIRECTS["/projects.html"] == "/?view=projects"
    assert REDIRECTS["/blogs.html"] == "/?view=projects"
    assert REDIRECTS["/resume"] == "/?view=resume"
    assert REDIRECTS["/content/blog/streaming-voice-ai-pipeline.html"] == "/projects/portfolio/blog"
    assert REDIRECTS["/blog/living-dc-many-public-data-feeds-one-3d-map.html"] == "/projects/living-dc/blog"
    assert REDIRECTS["/blog/how-close-data-center-proximity.html"] == "/projects/how-close/blog"
    for source in REDIRECTS:
        assert not (ROOT / "public" / source.strip("/")).exists(), source


def test_a_post_url_is_the_desk_and_the_function_can_read_the_articles():
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    sources = [rewrite["source"] for rewrite in config["rewrites"]]
    fallback = sources.index("/projects/:slug/blog")
    assert config["rewrites"][fallback]["destination"] == "/index.html"
    # Each post has its own copy of the desk, matched before the fallback.
    portfolio = json.loads((ROOT / "public" / "content" / "portfolio.json").read_text(encoding="utf-8"))
    for project in portfolio["projects"]:
        if project["links"].get("blog", "").startswith("/"):
            slug = project["id"]
            index = sources.index(f"/projects/{slug}/blog")
            assert index < fallback
            assert config["rewrites"][index]["destination"] == f"/desk/{slug}.html"
            assert (ROOT / "public" / "desk" / f"{slug}.html").exists()
    # api_bundle/ holds public/content and the knowledge base (api_bundle/kb).
    assert config["functions"]["api/index.py"]["includeFiles"] == "api_bundle/**"
    assert config.get("buildCommand") == "node scripts/prepare-vercel-api-bundle.mjs"


def test_local_server_serves_the_desk_at_a_post_url(monkeypatch):
    monkeypatch.chdir(ROOT)
    from server import app

    async def get():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            how_close = await client.get("/projects/how-close/blog")
            living_dc = await client.get("/projects/living-dc/blog")
            return how_close, living_dc

    how_close, living_dc = asyncio.run(get())
    assert how_close.status_code == 200
    assert 'id="chat-input"' in how_close.text
    assert living_dc.status_code == 200
    assert 'id="chat-input"' in living_dc.text


def test_local_server_mirrors_the_redirects(monkeypatch):
    monkeypatch.chdir(ROOT)
    from server import app

    async def get():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return {source: await client.get(source) for source in REDIRECTS}

    for source, response in asyncio.run(get()).items():
        assert response.status_code == 308, source
        assert response.headers["location"] == REDIRECTS[source]
