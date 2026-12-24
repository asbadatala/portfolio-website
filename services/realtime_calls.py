"""
Ends realtime calls that run past the limit.

The page ends its own calls, but the browser talks to OpenAI directly, so a tampered page could
keep one open, with its own instructions, for the hour OpenAI allows. Calls are recorded when
they start, and overdue ones are hung up from here. There is no scheduler: the page loads,
calls and syncs of any visitor trigger the check.
"""
import asyncio
import time

import httpx

from config import MAX_REALTIME_CALL_SECONDS, OPENAI_API_KEY, logger
from services.rate_limit import get_limiter_client

CALLS_KEY = "realtime:calls"
HANGUP_URL = "https://api.openai.com/v1/realtime/calls/{call_id}/hangup"
# OpenAI ends a call itself after an hour, so an older record is only litter.
FORGET_SECONDS = 2 * 3600


async def hang_up(call_id: str) -> bool:
    """Whether the call is over: hung up now, or already gone."""
    try:
        async with httpx.AsyncClient() as client:
            response = await client.post(
                HANGUP_URL.format(call_id=call_id), headers={"Authorization": f"Bearer {OPENAI_API_KEY}"}, timeout=5.0,
            )
    except httpx.RequestError as e:
        logger.error(f"Could not hang up a realtime call: {e}")
        return False
    if response.is_success or response.status_code == 404:
        return True
    logger.error(f"OpenAI refused to hang up a realtime call ({response.status_code}): {response.text}")
    return False


async def record_call(call_id: str) -> bool:
    """Whether the call was recorded. One that wasn't can't be ended later, so it shouldn't go ahead."""
    client = get_limiter_client()
    if not client or not call_id:
        return False
    try:
        await client.zadd(CALLS_KEY, {call_id: time.time()})
        return True
    except Exception as e:
        logger.error(f"Could not record a realtime call: {type(e).__name__}: {e}")
        return False


async def end_overdue_calls():
    client = get_limiter_client()
    if not client:
        return
    now = time.time()
    try:
        overdue = await client.zrangebyscore(CALLS_KEY, 0, now - MAX_REALTIME_CALL_SECONDS, offset=0, count=20)
        if not overdue:
            return
        ended = await asyncio.gather(*[hang_up(call_id) for call_id in overdue])
        done = [call_id for call_id, over in zip(overdue, ended) if over]
        if done:
            await client.zrem(CALLS_KEY, *done)
        await client.zremrangebyscore(CALLS_KEY, 0, now - FORGET_SECONDS)
    except Exception as e:
        logger.error(f"Could not end overdue realtime calls: {type(e).__name__}: {e}")
