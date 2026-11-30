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
