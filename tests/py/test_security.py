import asyncio
import logging

import pytest
from fastapi import HTTPException

from services import rate_limit
from services.rate_limit import RateLimiter


class Request:
    client = None

    def __init__(self, ip):
        self.headers = {"x-real-ip": ip}


class DownRedis:
    async def set(self, *args, **kwargs):
        raise ConnectionError("down")


@pytest.mark.parametrize("redis", [None, DownRedis()])
def test_the_limit_still_holds_while_redis_is_down(monkeypatch, redis):
    monkeypatch.setattr(rate_limit, "get_limiter_client", lambda: redis)
    monkeypatch.setattr(rate_limit, "_local_counts", {})
    limiter = RateLimiter(requests=2, window=60, endpoint="t")

    async def visit(ip):
        await limiter(Request(ip))

    asyncio.run(visit("1.1.1.1"))
    asyncio.run(visit("1.1.1.1"))
    with pytest.raises(HTTPException) as refused:
        asyncio.run(visit("1.1.1.1"))
    assert refused.value.status_code == 429
    assert 0 < refused.value.detail["retry_after"] <= 60
    # Another visitor isn't affected.
    asyncio.run(visit("2.2.2.2"))


def test_paid_access_is_refused_while_redis_is_down(monkeypatch):
    monkeypatch.setattr(rate_limit, "get_limiter_client", lambda: None)
    with pytest.raises(HTTPException) as refused:
        asyncio.run(RateLimiter(requests=9, window=60, endpoint="t", fail_closed=True)(Request("1.1.1.1")))
    assert refused.value.status_code == 503


def test_the_local_count_starts_again_with_the_window(monkeypatch):
    now = [100.0]
    monkeypatch.setattr(rate_limit.time, "time", lambda: now[0])
    monkeypatch.setattr(rate_limit, "_local_counts", {})
    assert [rate_limit.count_locally("k", 60)[0] for _ in range(2)] == [1, 2]
    now[0] = 161.0
    assert rate_limit.count_locally("k", 60) == (1, 60)


def test_the_routes_are_not_listed():
    from api.index import app

    assert "/api/debug" not in {route.path for route in app.routes}


def test_a_visitors_words_stay_out_of_the_logs(monkeypatch, caplog):
    import flows.chat

    async def reply(*args):
        yield "content", "Hi."

    monkeypatch.setattr(flows.chat, "stream_completion", reply)
    flow = flows.chat.ChatFlow(None, None, {"overlay": "none"}, [], [])

    async def run():
        return [chunk async for chunk in flow.process_turn("my number is 555-0100")]

    with caplog.at_level(logging.INFO, logger="portfolio"):
        asyncio.run(run())
    assert "ChatFlow" in caplog.text
    assert "555-0100" not in caplog.text
