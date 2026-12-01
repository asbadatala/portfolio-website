"""
Session management using Upstash Redis.
Handles per-session chat history storage and retrieval.
"""
import json
from config import (
    logger,
    redis_client,
    SESSION_HISTORY_KEY_PREFIX,
    SESSION_TTL_SECONDS,
    MAX_HISTORY_MESSAGES,
)


async def get_session_history(session_id: str) -> list:
    """
    Retrieve chat history for a session from Redis.
    Returns list of {"role": "user"|"assistant"|"event"|"tool", "content": "..."} dicts.
    """
    if not redis_client or not session_id:
        return []
    
    try:
        key = f"{SESSION_HISTORY_KEY_PREFIX}{session_id}"
        history_json = await redis_client.get(key)
        if history_json:
            return json.loads(history_json)
        return []
    except Exception as e:
        logger.error(f"Error retrieving session history: {e}")
        return []


async def save_session_messages(session_id: str, entries: list[dict]):
    """
    Append entries ({"role", "content"}) to the session history in Redis in one write,
    so entries saved together can't overwrite each other. Keeps the last MAX_HISTORY_MESSAGES.
    """
    if not redis_client or not session_id or not entries:
        return

    try:
        key = f"{SESSION_HISTORY_KEY_PREFIX}{session_id}"
        history = (await get_session_history(session_id)) + entries
        history = history[-MAX_HISTORY_MESSAGES:]
        await redis_client.setex(key, SESSION_TTL_SECONDS, json.dumps(history))
        logger.info(f"Redis: Saved {len(entries)} entries to session {session_id}, total: {len(history)}")
    except Exception as e:
        logger.error(f"Error saving session messages: {e}")


HISTORY_LABELS = {"user": "User", "assistant": "Assistant", "event": "Event", "tool": "Tool"}


def format_chat_history(history: list, max_entries: int = MAX_HISTORY_MESSAGES) -> str:
    """
    Format chat history for inclusion in the prompt: the last max_entries entries, one per line.
    Event entries are quiet events ("[user clicked: ...]"); tool entries are the page actions the agent ran.
    """
    if not history:
        return ""

    formatted_parts = []
    for msg in history[-max_entries:]:
        role = HISTORY_LABELS.get(msg["role"], "Assistant")
        # Truncate long messages for context
        content = msg["content"][:500] + "..." if len(msg["content"]) > 500 else msg["content"]
        formatted_parts.append(f"{role}: {content}")

    return "\n".join(formatted_parts)
