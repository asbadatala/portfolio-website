"""
Speech-to-speech voice (VOICE_ENGINE=realtime).

The browser talks to OpenAI's realtime model over WebRTC. This route sets the call up, so
the API key and the session settings stay on the server, and then only hears from the
browser between turns: what was said (for the shared history) and what is on screen.
"""
import json

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

import config
from config import MAX_VOICE_MESSAGE_CHARS, OPENAI_API_KEY, REALTIME_MODEL, REALTIME_VOICE, jinja_env, logger
from flows.chat import desk_context
from routes.chat import read_body, read_desk
from services.content import knowledge_base, portfolio_for_prompt
from services.rate_limit import MinuteMeter, RateLimiter
from services.realtime_calls import end_overdue_calls, hang_up, record_call
from services.session import format_chat_history, get_session_history, save_session_messages
from services.tools import OK_STATUSES, VOICE_TOOLS, describe_call, describe_event, tool_schemas, validate_call

router = APIRouter(tags=["voice"])

OPENAI_CALLS_URL = "https://api.openai.com/v1/realtime/calls"
MAX_SDP_CHARS = 20000
MAX_SYNC_TURNS = 20


def require_realtime():
    if config.VOICE_ENGINE != "realtime":
        raise HTTPException(status_code=404, detail="Not found")


replies = MinuteMeter("realtime-replies")


async def require_capacity():
    """Refuses a call the account has no room for; the page then runs it on the cascade."""
    if await replies.recent() >= config.REALTIME_BUSY_REPLIES:
        logger.warning("Realtime voice is at capacity; refusing a new call")
        raise HTTPException(status_code=503, detail={"error": "At capacity"}, headers={"Retry-After": "60"})


def count_replies(entries: list[dict]) -> int:
    """How many model replies these history entries came from. One reply can both speak and call a tool."""
    roles = [entry["role"] for entry in entries]
    return max(roles.count("assistant"), roles.count("tool"))


def render_desk(portfolio: dict | None, ui_state: dict) -> str:
    return jinja_env.get_template("_desk.j2").render(**desk_context(portfolio, ui_state)).strip()


def realtime_session(portfolio: dict | None, ui_state: dict, chat_history: str = "") -> dict:
    """The session OpenAI runs: the same prompt and tools as the cascade, plus its audio settings."""
    instructions = jinja_env.get_template("voice_prompt.j2").render(
        knowledge=knowledge_base(),
        chat_history=chat_history,
        portfolio=portfolio,
        tools=portfolio is not None,
        live=True,
        **desk_context(portfolio, ui_state),
    )
    # Realtime tools are flat, and have no `strict`; the browser's registry validates every call.
    tools = [
        {"type": "function", **{key: value for key, value in tool["function"].items() if key != "strict"}}
        for tool in (tool_schemas(portfolio, VOICE_TOOLS) if portfolio else [])
    ]
    return {
        "type": "realtime",
        "model": REALTIME_MODEL,
        "instructions": instructions,
        "tools": tools,
        "tool_choice": "auto",
        "parallel_tool_calls": False,
        "reasoning": {"effort": "low"},
        "output_modalities": ["audio"],
        "max_output_tokens": 2048,
        "audio": {
            "input": {
                # Only for the visitor's bubble and the history; the model hears the audio itself.
                "transcription": {"model": "gpt-transcribe", "languages": ["en"], "keywords": ["Ankit", "Badatala"]},
                "turn_detection": {"type": "semantic_vad"},
                "noise_reduction": {"type": "far_field"},
            },
            "output": {"voice": REALTIME_VOICE},
        },
    }


def parse_turns(raw, portfolio: dict | None) -> list[dict]:
    """
    What was said and done since the last sync, as history entries. Raises ValueError.
    The words come from the browser, as a typed message does, and only reach that visitor's own session.
    """
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_SYNC_TURNS:
        raise ValueError(f"turns must be a list of at most {MAX_SYNC_TURNS}")
    entries = []
    for turn in raw:
        role = turn.get("role") if isinstance(turn, dict) else None
        if role in ("user", "assistant"):
            content = turn.get("content")
            if not isinstance(content, str) or not content.strip():
                raise ValueError("turn content must be text")
            entries.append({"role": role, "content": content[:MAX_VOICE_MESSAGE_CHARS]})
        elif role == "tool" and portfolio:
            name, args, status = turn.get("name"), turn.get("arguments"), turn.get("status")
            error = validate_call(name, args, portfolio, VOICE_TOOLS)
            if error or status not in (*OK_STATUSES, "failed", "requested"):
                raise ValueError(f"turn tool call is invalid: {error or 'unknown status'}")
            entries.append({"role": "tool", "content": f"{describe_call(name, args)} → {status}"})
        else:
            raise ValueError("turn role must be user, assistant or tool")
    return entries


@router.get("/voice/config")
async def voice_config():
    """Which engine the page should use for a call. Every page load asks, so it also ends calls that overran."""
    if config.VOICE_ENGINE == "realtime":
        await end_overdue_calls()
    return {"engine": config.VOICE_ENGINE}


@router.post("/voice/realtime", dependencies=[
    Depends(require_realtime),
    # Before the counters, so a refused call doesn't use one up.
    Depends(require_capacity),
    Depends(RateLimiter(requests=5, window=60, endpoint="realtime-call", fail_closed=True)),
    Depends(RateLimiter(requests=20, window=86400, endpoint="realtime-call-daily", fail_closed=True)),
    # Realtime audio costs far more than the cascade, so there is a ceiling on calls a day.
    Depends(RateLimiter(requests=100, window=86400, endpoint="realtime-daily", fail_closed=True, shared=True)),
])
async def start_realtime_call(request: Request):
    """
    Start a call: the browser's WebRTC offer in, OpenAI's answer out.

    Body: {sdp, session_id, ui_state, events}. Returns {sdp, desk}, where `desk` is the
    screen description the prompt already holds, so the browser only sends it again on a change.
    """
    await end_overdue_calls()
    body, session_id = await read_body(request)
    offer = body.get("sdp")
    if not isinstance(offer, str) or not offer.startswith("v=0") or len(offer) > MAX_SDP_CHARS:
        raise HTTPException(status_code=400, detail="Invalid sdp")
    portfolio = portfolio_for_prompt()
    ui_state, events = read_desk(body, portfolio)

    event_entries = [{"role": "event", "content": describe_event(event)} for event in events]
    history = (await get_session_history(session_id) if session_id else []) + event_entries
    session = realtime_session(portfolio, ui_state, format_chat_history(history))
    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(
                OPENAI_CALLS_URL,
                headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
                files={
                    "sdp": (None, offer, "application/sdp"),
                    "session": (None, json.dumps(session), "application/json"),
                },
                timeout=15.0,
            )
    except httpx.RequestError as e:
        logger.error(f"Could not reach OpenAI to start a realtime call: {e}")
        raise HTTPException(status_code=502, detail="Could not start the call")
    if not response.is_success:
        logger.error(f"OpenAI refused a realtime call ({response.status_code}): {response.text}")
        raise HTTPException(status_code=502, detail="Could not start the call")

    call_id = response.headers.get("location", "").rstrip("/").rsplit("/", 1)[-1]
    if not await record_call(call_id):
        logger.error("Dropping a realtime call that could not be recorded")
        if call_id:
            await hang_up(call_id)
        raise HTTPException(status_code=502, detail="Could not start the call")

    # The first reply, counted early so calls that start together see each other.
    await replies.add(1)
    if session_id:
        await save_session_messages(session_id, event_entries)
    return {"sdp": response.text, "desk": render_desk(portfolio, ui_state)}


@router.post("/voice/realtime/sync", dependencies=[
    Depends(require_realtime),
    Depends(RateLimiter(requests=60, window=60, endpoint="realtime-sync")),
])
async def sync_realtime_call(request: Request):
    """
    Between turns: save what was said, and describe the screen and any clicks for the model.

    Body: {session_id, ui_state, events, turns}. Returns {desk, events}, worded here from
    validated state, as in the text chat.
    """
    body, session_id = await read_body(request)
    portfolio = portfolio_for_prompt()
    ui_state, events = read_desk(body, portfolio)
    try:
        turns = parse_turns(body.get("turns"), portfolio)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await replies.add(count_replies(turns))
    await end_overdue_calls()
    described = [describe_event(event) for event in events]
    if session_id:
        await save_session_messages(session_id, turns + [{"role": "event", "content": text} for text in described])
    return {"desk": render_desk(portfolio, ui_state), "events": described}
