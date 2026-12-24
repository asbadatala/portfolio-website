"""
Redis-backed rate limiter for FastAPI endpoints.
Uses Upstash Redis with fixed-window counting.
Works across Vercel serverless invocations (stateless).
"""
import asyncio
import time
from typing import Optional

from fastapi import Request, HTTPException
from upstash_redis.asyncio import Redis as AsyncRedis

from config import logger, UPSTASH_REDIS_URL, UPSTASH_REDIS_TOKEN

# The limiter keeps its own client, created lazily on first use. The shared
# session client in config is set to None for the whole life of a warm instance
# if its startup ping fails, which silently disabled rate limiting. The client
# wraps an httpx.AsyncClient bound to one event loop, so cache it per loop in
# case the runtime runs invocations on different loops.
_limiter_client: Optional[AsyncRedis] = None
_limiter_loop: Optional[asyncio.AbstractEventLoop] = None


def _get_limiter_client() -> Optional[AsyncRedis]:
    global _limiter_client, _limiter_loop
    if not (UPSTASH_REDIS_URL and UPSTASH_REDIS_TOKEN):
        return None
    loop = asyncio.get_running_loop()
    if _limiter_client is None or _limiter_loop is not loop:
        # No retries: a limiter check must stay fast, and the caller decides
        # whether a Redis failure lets the request through.
        _limiter_client = AsyncRedis(
            url=UPSTASH_REDIS_URL,
            token=UPSTASH_REDIS_TOKEN,
            rest_retries=0,
        )
        _limiter_loop = loop
    return _limiter_client


def get_client_ip(request: Request) -> str:
    """
    Extract the real client IP, accounting for Vercel's reverse proxy.
    
    Priority:
    1. x-real-ip (set by Vercel to the actual client IP)
    2. x-forwarded-for (first IP in the chain)
    3. request.client.host (direct connection, works for local dev)
    """
    # Vercel sets x-real-ip to the actual client IP
    real_ip = request.headers.get("x-real-ip")
    if real_ip:
        return real_ip.strip()
    
    # Fallback: x-forwarded-for (first entry is the client)
    forwarded_for = request.headers.get("x-forwarded-for")
    if forwarded_for:
        return forwarded_for.split(",")[0].strip()
    
    # Local dev fallback
    if request.client:
        return request.client.host
    
    return "unknown"


class RateLimiter:
    """
    FastAPI dependency that enforces per-IP rate limits using Redis.
    
    Usage:
        @router.get("/endpoint")
        async def my_endpoint(_rate_limit=Depends(RateLimiter(requests=5, window=60, endpoint="my-endpoint"))):
            ...
    
    fail_closed: when True, requests are rejected with 503 if Redis is
    unavailable. Use it for endpoints that cost money per call.
    """
    
    def __init__(self, requests: int, window: int, endpoint: str, fail_closed: bool = False, shared: bool = False):
        """
        Args:
            requests: Maximum number of requests allowed in the window.
            window: Time window in seconds.
            endpoint: Identifier for the endpoint (used in Redis key).
            fail_closed: Reject requests when Redis is unavailable.
            shared: Count every visitor together instead of per IP, as a cap on total spend.
        """
        self.requests = requests
        self.window = window
        self.endpoint = endpoint
        self.fail_closed = fail_closed
        self.shared = shared

    def _unavailable(self, reason: str):
        if self.fail_closed:
            logger.error(f"Rate limiter unavailable for {self.endpoint}, rejecting: {reason}")
            raise HTTPException(
                status_code=503,
                detail={"error": "Service temporarily unavailable"},
                headers={"Retry-After": "30"},
            )
        logger.error(f"Rate limiter unavailable for {self.endpoint}, allowing: {reason}")
    
    async def __call__(self, request: Request):
        client = _get_limiter_client()
        if not client:
            self._unavailable("Redis credentials not configured")
            return
        
        ip = "all" if self.shared else get_client_ip(request)
        key = f"rl:{self.endpoint}:{ip}"
        
        try:
            # Create the window key with its expiry first, then increment.
            # Doing INCR then EXPIRE could leave a key with no TTL if the
            # second call failed, blocking that IP permanently.
            await client.set(key, 0, ex=self.window, nx=True)
            count = await client.incr(key)
        except Exception as e:
            self._unavailable(f"{type(e).__name__}: {e}")
            return

        if count > self.requests:
            try:
                ttl = await client.ttl(key)
            except Exception:
                ttl = -1
            retry_after = ttl if ttl > 0 else self.window
            logger.warning(
                f"Rate limit exceeded for {ip} on {self.endpoint}: "
                f"{count}/{self.requests} (resets in {retry_after}s)"
            )
            raise HTTPException(
                status_code=429,
                detail={
                    "error": "Rate limit exceeded",
                    "retry_after": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )


class MinuteMeter:
    """Counts something across all visitors, and estimates how many there were in the last 60 seconds."""

    def __init__(self, name: str):
        self.name = name

    def _key(self, minute: int) -> str:
        return f"meter:{self.name}:{minute}"

    async def add(self, count: int):
        client = _get_limiter_client()
        if not client or count <= 0:
            return
        key = self._key(int(time.time() // 60))
        try:
            await client.set(key, 0, ex=180, nx=True)
            await client.incrby(key, count)
        except Exception as e:
            logger.error(f"Could not count {self.name}: {type(e).__name__}: {e}")

    async def recent(self) -> float:
        """This minute's count plus the share of the last minute's still inside the window; 0 if Redis is down."""
        client = _get_limiter_client()
        if not client:
            return 0
        minute, into = divmod(time.time(), 60)
        try:
            current, previous = await client.mget(self._key(int(minute)), self._key(int(minute) - 1))
        except Exception as e:
            logger.error(f"Could not read {self.name}: {type(e).__name__}: {e}")
            return 0
        return int(current or 0) + int(previous or 0) * (1 - into / 60)
