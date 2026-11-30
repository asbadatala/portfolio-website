"""
Chat API routes.
Handles text-based chat endpoints.
"""
import uuid
from fastapi import APIRouter, Request, Depends, HTTPException
from fastapi.responses import StreamingResponse

from config import logger, MAX_CHAT_MESSAGE_CHARS
from flows.chat import ChatFlow
from services.rate_limit import RateLimiter

router = APIRouter(tags=["chat"])


@router.post("/session")
async def create_session():
    """Create a new chat session and return session ID."""
    session_id = str(uuid.uuid4())
    logger.info(f"Created new session: {session_id}")
    return {"session_id": session_id}


@router.post("/chat")
async def chat(
    request: Request,
    _rate_limit=Depends(RateLimiter(requests=20, window=60, endpoint="chat")),
):
    """
    Process a chat message and stream the response.
    
    Rate limited to 20 requests/minute per IP. Messages are capped at
    MAX_CHAT_MESSAGE_CHARS characters.
    
    Request body:
        - message: str - The user's message
        - session_id: str (optional) - Session ID for history
        
    Returns:
        StreamingResponse with SSE-formatted data
    """
    try:
        body = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON body")
    if not isinstance(body, dict):
        raise HTTPException(status_code=400, detail="Invalid JSON body")

    message = body.get("message")
    session_id = body.get("session_id")
    
    if not isinstance(message, str) or not message.strip():
        raise HTTPException(status_code=400, detail="Message is required")
    if len(message) > MAX_CHAT_MESSAGE_CHARS:
        raise HTTPException(
            status_code=413,
            detail=f"Message too long (max {MAX_CHAT_MESSAGE_CHARS} characters)",
        )
    if session_id is not None and (not isinstance(session_id, str) or len(session_id) > 64):
        raise HTTPException(status_code=400, detail="Invalid session_id")
    
    # Use single-agent flow
    flow = ChatFlow(session_id=session_id)
    
    return StreamingResponse(
        flow.process_message(message),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive"
        }
    )
