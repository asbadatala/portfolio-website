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
