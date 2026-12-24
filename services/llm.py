"""
LLM service: one streaming call to OpenAI's chat completions, shared by chat and voice.
"""
import json
from dataclasses import dataclass

import httpx

from config import logger, OPENAI_API_KEY, ModelConfig

OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions"


class LLMError(Exception):
    pass


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: str


async def stream_completion(config: ModelConfig, messages: list[dict], tools: list[dict] | None = None, tool_choice: str = "auto"):
    """
    Yields ("content", text) as text streams, then ("tool_call", ToolCall) for each call the
    model made, once the stream ends. Raises LLMError when OpenAI refuses the request.
    """
    body = {
        "model": config.model,
        "messages": messages,
        "max_completion_tokens": config.max_completion_tokens,
        "stream": True,
    }
    if config.reasoning_effort:
        body["reasoning_effort"] = config.reasoning_effort
    if tools:
        body.update(tools=tools, tool_choice=tool_choice, parallel_tool_calls=False)

    calls: dict[int, dict] = {}
    async with httpx.AsyncClient() as client:
        async with client.stream(
            "POST",
            OPENAI_CHAT_URL,
            headers={"Authorization": f"Bearer {OPENAI_API_KEY}", "Content-Type": "application/json"},
            json=body,
            timeout=config.timeout,
        ) as response:
            if response.status_code != 200:
                detail = (await response.aread()).decode("utf-8", "replace")
                logger.error(f"OpenAI API error ({response.status_code}) for {config.model}: {detail}")
                raise LLMError(f"OpenAI returned {response.status_code}")

            async for line in response.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[6:].strip()
                if data == "[DONE]":
                    break
                try:
                    choices = json.loads(data).get("choices") or [{}]
                except json.JSONDecodeError:
                    continue
                delta = choices[0].get("delta") or {}
                if delta.get("content"):
                    yield "content", delta["content"]
                for part in delta.get("tool_calls") or []:
                    call = calls.setdefault(part.get("index", 0), {"id": "", "name": "", "arguments": ""})
                    function = part.get("function") or {}
                    call["id"] = part.get("id") or call["id"]
                    call["name"] += function.get("name") or ""
                    call["arguments"] += function.get("arguments") or ""

    for index in sorted(calls):
        yield "tool_call", ToolCall(**calls[index])
