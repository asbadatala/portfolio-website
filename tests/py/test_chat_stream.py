import asyncio
import json

import httpx
import pytest
import respx

OPENAI_URL = "https://api.openai.com/v1/chat/completions"


def openai_stream(*parts: str) -> str:
    chunks = [{"choices": [{"delta": {"role": "assistant"}}]}]
    chunks += [{"choices": [{"delta": {"content": part}}]} for part in parts]
    chunks.append({"choices": [{"delta": {}, "finish_reason": "stop"}]})
    return "".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks) + "data: [DONE]\n\n"


def sse_events(body: str) -> list:
    events = []
    for line in body.splitlines():
        if line.startswith("data: "):
            data = line[6:]
            events.append(data if data == "[DONE]" else json.loads(data))
    return events


async def collect(stream) -> list[str]:
    return [chunk async for chunk in stream]


class Client:
    """Calls the app in-process over ASGI, so respx only sees the OpenAI request."""

    def __init__(self, app):
        self.app = app

    def post(self, path: str, json: dict) -> httpx.Response:
        async def send():
            transport = httpx.ASGITransport(app=self.app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
                return await http.post(path, json=json)

        return asyncio.run(send())


@pytest.fixture
def client(monkeypatch):
    import flows.chat
    import routes.voice_chat
    from api.index import app

    async def fake_retrieve_context(query, k=6):
        return "Ankit built this portfolio.", []

    monkeypatch.setattr(flows.chat, "retrieve_context", fake_retrieve_context)
    monkeypatch.setattr(routes.voice_chat, "retrieve_context", fake_retrieve_context)
    return Client(app)


@respx.mock
def test_llm_stream_relays_content_then_done():
    from services.llm import stream_unified_agent

    route = respx.post(OPENAI_URL).mock(
        return_value=httpx.Response(200, text=openai_stream("Hello", " there"))
    )

    chunks = asyncio.run(collect(stream_unified_agent("hi", context="ctx")))

    assert chunks == [
        'data: {"content": "Hello"}\n\n',
        'data: {"content": " there"}\n\n',
        "data: [DONE]\n\n",
    ]
    sent = json.loads(route.calls.last.request.content)
    assert sent["model"] == "gpt-4.1"
    assert sent["stream"] is True
    assert sent["messages"][-1] == {"role": "user", "content": "hi"}
    assert "ctx" in sent["messages"][0]["content"]


@respx.mock
def test_llm_stream_reports_upstream_error():
    from services.llm import stream_unified_agent

    respx.post(OPENAI_URL).mock(return_value=httpx.Response(500, text="upstream down"))

    chunks = asyncio.run(collect(stream_unified_agent("hi")))

    assert len(chunks) == 1
    assert "error" in json.loads(chunks[0][6:])


@respx.mock
def test_chat_route_streams_sse(client):
    respx.post(OPENAI_URL).mock(
        return_value=httpx.Response(200, text=openai_stream("Hi, ", "I'm Ankit's agent."))
    )

    response = client.post("/api/chat", json={"message": "who are you?", "session_id": "s1"})

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert sse_events(response.text) == [
        {"content": "Hi, "},
        {"content": "I'm Ankit's agent."},
        "[DONE]",
    ]


@pytest.mark.parametrize(
    ("body", "status"),
    [({}, 400), ({"message": "   "}, 400), ({"message": "x" * 1001}, 413)],
)
def test_chat_route_rejects_bad_messages(client, body, status):
    assert client.post("/api/chat", json=body).status_code == status


@respx.mock
def test_voice_route_streams_plain_text(client):
    route = respx.post(OPENAI_URL).mock(
        return_value=httpx.Response(200, text=openai_stream("Sure. ", "He builds agents."))
    )

    response = client.post("/api/voice/chat", json={"message": "what does he do?"})

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    assert response.text == "Sure. He builds agents."
    assert json.loads(route.calls.last.request.content)["model"] == "gpt-4o-mini"


@respx.mock
@pytest.mark.parametrize("path", ["/api/chat", "/api/voice/chat"])
def test_both_routes_send_the_site_content(client, path):
    route = respx.post(OPENAI_URL).mock(return_value=httpx.Response(200, text=openai_stream("Ok.")))

    assert client.post(path, json={"message": "what projects are on the site?"}).status_code == 200

    system = json.loads(route.calls.last.request.content)["messages"][0]["content"]
    assert "SITE CONTENT (" in system
    assert "nearest of 3,415 data center sites" in system
    assert "visit https://howclose.vercel.app" in system
