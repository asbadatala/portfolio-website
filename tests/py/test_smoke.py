def test_vercel_entrypoint_imports_and_mounts_routes():
    from api.index import app

    paths = {route.path for route in app.routes}
    assert {
        "/api/chat",
        "/api/session",
        "/api/voice/chat",
        "/api/deepgram-token",
        "/api/cron/keep-alive",
        "/api/health",
    } <= paths


def test_health_reports_loaded_site_content(monkeypatch):
    import asyncio

    monkeypatch.chdir(__import__("pathlib").Path(__file__).resolve().parent.parent.parent)
    from server import app
    import httpx

    async def get():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.get("/api/health")

    response = asyncio.run(get())
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["site_content"]["projects"] == 3
    assert body["site_content"]["profile"] == "Ankit Badatala"
