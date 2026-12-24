"""
Voice Chat API routes.
Handles a spoken turn: the transcript in, the agent's reply out as SSE for text-to-speech.
"""
from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse

from config import CHAT_REQUESTS_PER_DAY, CHAT_REQUESTS_PER_MINUTE, MAX_VOICE_MESSAGE_CHARS
from routes.chat import SSE_HEADERS, read_turn
from services.rate_limit import RateLimiter

router = APIRouter(tags=["voice"])


@router.post("/voice/chat")
async def voice_chat(
    request: Request,
    _rate_limit=Depends(RateLimiter(requests=CHAT_REQUESTS_PER_MINUTE, window=60, endpoint="voice-chat")),
    _daily_limit=Depends(RateLimiter(requests=CHAT_REQUESTS_PER_DAY, window=86400, endpoint="voice-chat-daily")),
):
    """
    Process a voice transcript and stream the reply.

    Rate limited per IP, by the minute and the day. Takes the same body as /api/chat
    (see read_turn) and streams the same SSE: `content` chunks, at most one `tool_call`,
    `error`, then `[DONE]`. It differs in the prompt (voice_prompt.j2, short and spoken),
    the model config, the `end_voice` tool, and errors, which are one short sentence
    the browser can speak.
    """
    flow, message = await read_turn(request, MAX_VOICE_MESSAGE_CHARS, "voice")
    return StreamingResponse(flow.process_turn(message), media_type="text/event-stream", headers=SSE_HEADERS)
