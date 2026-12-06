import asyncio
import json
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent.parent


def test_vercel_redirects_the_old_projects_page_to_the_grid():
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    assert {"source": "/projects.html", "destination": "/?view=projects", "permanent": True} in config["redirects"]
    assert not (ROOT / "public" / "projects.html").exists()
    assert not (ROOT / "public" / "projects").exists()


def test_a_post_url_is_the_desk_and_the_function_can_read_the_articles():
    config = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
    assert config["rewrites"][0] == {"source": "/projects/:slug/blog", "destination": "/index.html"}
    assert "public/blog/**" in config["functions"]["api/index.py"]["includeFiles"]


def test_local_server_serves_the_desk_at_a_post_url(monkeypatch):
    monkeypatch.chdir(ROOT)
    from server import app

    async def get():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.get("/projects/how-close/blog")

    response = asyncio.run(get())
    assert response.status_code == 200
    assert 'id="chat-input"' in response.text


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
