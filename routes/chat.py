"""
Chat API routes.
Handles text-based chat endpoints.
"""
import uuid
from fastapi import APIRouter, Request, Depends, HTTPException
from fastapi.responses import StreamingResponse

from config import CHAT_REQUESTS_PER_DAY, CHAT_REQUESTS_PER_MINUTE, MAX_CHAT_MESSAGE_CHARS, logger
from flows.chat import ChatFlow
from services.content import portfolio_for_prompt
from services.rate_limit import RateLimiter
from services.tools import parse_events, parse_tool_results, parse_ui_state

router = APIRouter(tags=["chat"])

SSE_HEADERS = {"Cache-Control": "no-cache", "Connection": "keep-alive"}


async def read_body(request: Request) -> tuple[dict, str | None]:
    """The JSON object a voice or chat request carries, and its session id. Raises HTTPException."""
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid JSON body")
    session_id = body.get("session_id")
    if session_id is not None and (not isinstance(session_id, str) or len(session_id) > 64):
        raise HTTPException(status_code=400, detail="Invalid session_id")
    return body, session_id


def read_desk(body: dict, portfolio: dict | None) -> tuple[dict, list[dict]]:
    """The desk state and quiet events in a request body. Raises HTTPException."""
    if portfolio is None:
        # Without the content file nothing can be validated, so the turn runs without tools.
        return parse_ui_state(None, {}), []
    try:
        return parse_ui_state(body.get("ui_state"), portfolio), parse_events(body.get("events"), portfolio)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


async def read_turn(request: Request, max_chars: int, mode: str) -> tuple[ChatFlow, str]:
    """
    Validates a chat or voice request body into its message and the flow for its turn. Raises HTTPException.

    Request body:
        - message: str - The visitor's message or transcript (repeated on a continuation)
        - session_id: str (optional) - Session ID for history
        - ui_state: {overlay, focused_project, mode} (optional) - The desk right now
        - events: list (optional) - Quiet events since the last request: {source, action, args}
        - tool_results: list (optional) - Continuation only: this turn's calls with the
          browser's results, {id, name, arguments, ok, status}
    """
    body, session_id = await read_body(request)
    message = body.get("message")
    if not isinstance(message, str) or not message.strip():
        raise HTTPException(status_code=400, detail="Message is required")
    if len(message) > max_chars:
        raise HTTPException(status_code=413, detail=f"Message too long (max {max_chars} characters)")

    portfolio = portfolio_for_prompt()
    ui_state, events = read_desk(body, portfolio)
    try:
        tool_results = parse_tool_results(body.get("tool_results"), portfolio) if portfolio else []
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return ChatFlow(session_id, portfolio, ui_state, events, tool_results, mode), message


@router.post("/session")
async def create_session():
    """Create a new chat session and return session ID."""
    session_id = str(uuid.uuid4())
    logger.info(f"Created new session: {session_id}")
    return {"session_id": session_id}


@router.post("/chat")
async def chat(
    request: Request,
    _rate_limit=Depends(RateLimiter(requests=CHAT_REQUESTS_PER_MINUTE, window=60, endpoint="chat")),
    _daily_limit=Depends(RateLimiter(requests=CHAT_REQUESTS_PER_DAY, window=86400, endpoint="chat-daily")),
):
    """
    Process a chat message and stream the response as SSE (see read_turn for the body).

    Rate limited per IP, by the minute and the day. Messages are capped at
    MAX_CHAT_MESSAGE_CHARS characters.
    """
    flow, message = await read_turn(request, MAX_CHAT_MESSAGE_CHARS, "text")
    return StreamingResponse(flow.process_turn(message), media_type="text/event-stream", headers=SSE_HEADERS)
