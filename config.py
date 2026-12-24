"""
Configuration and shared resources for the portfolio chatbot.
"""
import os
import logging
from dataclasses import dataclass
from pathlib import Path
from dotenv import load_dotenv
from jinja2 import Environment, FileSystemLoader
from langchain_openai import OpenAIEmbeddings
from langchain_community.vectorstores.upstash import UpstashVectorStore
from upstash_redis import Redis as SyncRedis
from upstash_redis.asyncio import Redis as AsyncRedis

# Load environment variables
load_dotenv()

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger("portfolio")

# Disable httpx HTTP request logging
logging.getLogger("httpx").setLevel(logging.WARNING)

# --------------------------
# Environment Variables
# --------------------------
OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")
_raw_deepgram_key = os.getenv("DEEPGRAM_API_KEY", "")
# Strip quotes that might be accidentally included in .env file
DEEPGRAM_API_KEY = _raw_deepgram_key.strip().strip('"').strip("'")
DEEPGRAM_PROJECT_ID = os.getenv("DEEPGRAM_PROJECT_ID", "")
UPSTASH_NAMESPACE = os.getenv("UPSTASH_NAMESPACE", "portfolio_rag_v2")
UPSTASH_REDIS_URL = os.getenv("UPSTASH_REDIS_REST_URL")
UPSTASH_REDIS_TOKEN = os.getenv("UPSTASH_REDIS_REST_TOKEN")
ALLOWED_ORIGINS = os.getenv("ALLOWED_ORIGINS", "https://badatala.com").split(",")

# --------------------------
# Jinja2 Templates
# --------------------------
template_dir = Path(__file__).parent / "prompts"
jinja_env = Environment(loader=FileSystemLoader(str(template_dir)))

# --------------------------
# Vector Store (RAG)
# --------------------------
embeddings = OpenAIEmbeddings(
    model="text-embedding-3-small",
    dimensions=1536,
)

vector_store = UpstashVectorStore(
    embedding=embeddings,
    namespace=UPSTASH_NAMESPACE
)

# --------------------------
# Redis (Session History)
# --------------------------
redis_client = None
if UPSTASH_REDIS_URL and UPSTASH_REDIS_TOKEN:
    try:
        _health_check = SyncRedis(url=UPSTASH_REDIS_URL, token=UPSTASH_REDIS_TOKEN)
        _health_check.ping()
        redis_client = AsyncRedis(url=UPSTASH_REDIS_URL, token=UPSTASH_REDIS_TOKEN)
        logger.info("Redis client initialized for session history")
    except Exception as e:
        logger.warning(f"Redis unavailable at startup - session history disabled: {e}")
else:
    logger.warning("Redis credentials not found - session history disabled")

# --------------------------
# Models (one per route; DECISIONS.md has the evaluation behind each pick)
# --------------------------
@dataclass(frozen=True)
class ModelConfig:
    model: str
    max_completion_tokens: int
    # Only for reasoning models; None leaves the parameter out of the request.
    reasoning_effort: str | None = None
    # Seconds httpx waits to connect, or between two streamed chunks.
    timeout: float = 60.0


# Chat Completions only accepts function tools from this model with reasoning off.
CHAT_MODEL = ModelConfig(model="gpt-5.6-terra", max_completion_tokens=575, reasoning_effort="none", timeout=60.0)
# A caller is waiting on the line, so a stalled request gives up sooner.
VOICE_MODEL = ModelConfig(model="gpt-5.6-terra", max_completion_tokens=150, reasoning_effort="none", timeout=30.0)

# Speech-to-speech: the browser talks to this model directly over WebRTC (routes/realtime.py).
REALTIME_MODEL = "gpt-realtime-2.1"
REALTIME_VOICE = "cedar"
# New calls go to the cascade once realtime calls have made this many replies in the last minute.
# OpenAI allows the account 200,000 realtime tokens a minute and a reply counts about 14,500, so
# about 14 fit; the rest is room for the calls already going.
REALTIME_BUSY_REPLIES = 10
# The page hangs up at 15 minutes (MAX_CALL_MS in call.js); past this the server does it.
MAX_REALTIME_CALL_SECONDS = 16 * 60

# Which engine a voice call uses: "realtime", or "cascade" (Deepgram, VOICE_MODEL, Deepgram).
# Under "realtime", a call it can't take still falls back to the cascade.
VOICE_ENGINES = ("cascade", "realtime")
VOICE_ENGINE = os.getenv("VOICE_ENGINE", "").strip().lower() or "realtime"
if VOICE_ENGINE not in VOICE_ENGINES:
    logger.warning(f"Unknown VOICE_ENGINE {VOICE_ENGINE!r}; using realtime")
    VOICE_ENGINE = "realtime"

# Input limits (characters)
# Room for a pasted job description
MAX_CHAT_MESSAGE_CHARS = 8000
MAX_VOICE_MESSAGE_CHARS = 2000

# Requests per IP. A turn is one request, or up to three when it opens something, and an
# office can share one IP, so these sit far above what people do and only stop scripts.
CHAT_REQUESTS_PER_MINUTE = 40
CHAT_REQUESTS_PER_DAY = 1000
# A call takes one Deepgram key to start and one every 50 seconds after that.
DEEPGRAM_KEYS_PER_MINUTE = 20

# Session constants
SESSION_HISTORY_KEY_PREFIX = "chat_session:"
SESSION_TTL_SECONDS = 3600  # 1 hour session expiry
MAX_HISTORY_MESSAGES = 20  # Visitor, agent, quiet-event and tool entries
