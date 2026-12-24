import asyncio
import json
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent.parent


def test_vercel_redirects_the_old_projects_page_to_the_grid():
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    redirects = config["redirects"]
    assert {"source": "/projects.html", "destination": "/?view=projects", "permanent": True} in redirects
    assert {
        "source": "/blog/streaming-voice-ai-pipeline",
        "destination": "/projects/portfolio/blog",
        "permanent": True,
    } in redirects
    assert {
        "source": "/blog/streaming-voice-ai-pipeline.html",
        "destination": "/projects/portfolio/blog",
        "permanent": True,
    } in redirects
    assert not (ROOT / "public" / "projects.html").exists()
    assert not (ROOT / "public" / "projects").exists()
    assert not (ROOT / "public" / "blog" / "streaming-voice-ai-pipeline.html").exists()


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
    # api_bundle/ holds public/content, public/blog and the knowledge base (api_bundle/kb).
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


def test_local_server_serves_the_resume_page(monkeypatch):
    monkeypatch.chdir(ROOT)
    from server import app

    async def get():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.get("/resume")

    response = asyncio.run(get())
    assert response.status_code == 200
    assert "JPMorgan Chase" in response.text


def test_local_server_redirects_the_old_voice_post(monkeypatch):
    monkeypatch.chdir(ROOT)
    from server import app

    async def run():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            html = await client.get("/blog/streaming-voice-ai-pipeline.html")
            bare = await client.get("/blog/streaming-voice-ai-pipeline")
            return html, bare

    html, bare = asyncio.run(run())
    assert html.status_code == 308
    assert html.headers["location"] == "/projects/portfolio/blog"
    assert bare.status_code == 308
    assert bare.headers["location"] == "/projects/portfolio/blog"


def test_local_server_mirrors_the_redirect(monkeypatch):
    monkeypatch.chdir(ROOT)
    from server import app

    async def get():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.get("/projects.html")

    response = asyncio.run(get())
    assert response.status_code == 308
    assert response.headers["location"] == "/?view=projects"
