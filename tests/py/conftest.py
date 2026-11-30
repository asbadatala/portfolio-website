import os

# config.py builds its clients at import time. Dummy values keep the tests offline,
# and empty Redis credentials stop it pinging Redis or loading real ones from .env.
os.environ.update(
    OPENAI_API_KEY="test-openai-key",
    UPSTASH_VECTOR_REST_URL="https://vector.invalid",
    UPSTASH_VECTOR_REST_TOKEN="test-vector-token",
    UPSTASH_REDIS_REST_URL="",
    UPSTASH_REDIS_REST_TOKEN="",
)
