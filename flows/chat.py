"""
Chat flow - one conversation turn for text chat and for voice.
Builds the prompt (the whole knowledge base, site content and what is on screen),
runs the LLM call with page tools, and keeps session history.
"""
import json
import asyncio
import re
from dataclasses import dataclass
from typing import Literal, Optional

from config import logger, jinja_env, CHAT_MODEL, VOICE_MODEL, ModelConfig
from services.llm import LLMError, stream_completion
from services.content import knowledge_base, resume_text
from services.posts import article_for_slug
from services.session import get_session_history, save_session_messages, format_chat_history
from services.tools import (
    MAX_TOOL_ROUNDS, TEXT_TOOLS, VOICE_TOOLS, describe_call, describe_event, tool_schemas, validate_call,
)

# Text-to-speech reads a voice error aloud, so it is one short sentence a person would say.
VOICE_FALLBACK = "Sorry, I lost my train of thought there. Could you ask me that again?"

# "Let me open it" is only words unless a tool call comes with it. An offer ("I can open…", "If you
# like, I'll open…", "Shall I…?") is not a promise.
PROMISE = re.compile(
    r"\b(?:let me|i'll|i will|i'm going to)\s+(?:\w+\s+){0,2}?(?:open|show|pull|bring|put|take you|download|close)\b",
    re.IGNORECASE,
)


def promises_action(reply: str) -> bool:
    return any(
        PROMISE.search(sentence) and not sentence.endswith("?") and not re.search(r"\bif\b", sentence, re.IGNORECASE)
        for sentence in re.split(r"(?<=[.!?])\s+", reply.replace("’", "'").strip())
    )


@dataclass(frozen=True)
class Mode:
    template: str
    model: ModelConfig
    tools: tuple[str, ...]
    # Calls that end the turn in the browser, so no continuation follows them.
    terminal_tools: tuple[str, ...]
    unavailable: str
    failed: str
    empty: str
    # Ask once more for the tool call when a reply promises an action without one.
    keeps_promises: bool = False


MODES = {
    "text": Mode(
        template="speaker_prompt.j2",
        model=CHAT_MODEL,
        tools=TEXT_TOOLS,
        terminal_tools=(),
        unavailable="The model is unavailable right now.",
        failed="The reply failed part-way.",
        empty="The model sent an empty reply.",
    ),
    "voice": Mode(
        template="voice_prompt.j2",
        model=VOICE_MODEL,
        tools=VOICE_TOOLS,
        terminal_tools=("end_voice",),
        unavailable=VOICE_FALLBACK,
        failed=VOICE_FALLBACK,
        empty=VOICE_FALLBACK,
        keeps_promises=True,
    ),
}


def sse(payload) -> str:
    return f"data: {payload if isinstance(payload, str) else json.dumps(payload)}\n\n"


def desk_context(portfolio: Optional[dict], ui_state: dict) -> dict:
    """What the prompts need to describe the screen: the desk state, and the full text of the page that is open."""
    overlay = ui_state.get("overlay")
    return {
        "desk": ui_state,
        "post": article_for_slug(portfolio, ui_state.get("post")) if overlay == "post" and portfolio else None,
        # The open résumé goes in whole, as the open post does, so "summarize this" reads the sheet.
        "resume": resume_text(portfolio) if overlay == "resume" and portfolio else None,
    }


def render_prompt(template: str, **context) -> tuple[str, str]:
    """The prompt's two blocks: `shared`, the same for every visitor, and `request`, what this turn adds."""
    parsed = jinja_env.get_template(template)
    shared, request = ("".join(parsed.blocks[name](parsed.new_context(context))).strip() for name in ("shared", "request"))
    return shared, request


class ChatFlow:
    """
    One visitor turn, over one or more requests, typed (`text`) or spoken (`voice`).

    The first request carries the visitor's message, the desk state and any quiet events.
    When the model calls a page tool, the stream emits a `tool_call` event and ends; the
    browser runs the action and sends a continuation with the same message plus every
    call and result so far (`tool_results`). The server never sends a tool result itself,
    so the agent can only describe an action the browser reports as done. A terminal
    call (voice's `end_voice`) hangs up, so it ends the turn with no continuation.
    """

    def __init__(
        self,
        session_id: Optional[str],
        portfolio: Optional[dict],
        ui_state: dict,
        events: list[dict],
        tool_results: list[dict],
        mode: Literal["text", "voice"] = "text",
    ):
        self.session_id = session_id
        self.portfolio = portfolio
        self.ui_state = ui_state
        self.events = events
        self.tool_results = tool_results
        self.mode = MODES[mode]

    async def _history(self, message: str) -> list:
        history = await get_session_history(self.session_id) if self.session_id else []
        # The first request saved this turn's message; it goes to the model as the user message.
        if self.tool_results and history and history[-1] == {"role": "user", "content": message}:
            history = history[:-1]
        return history

    def _messages(self, shared: str, request: str, message: str) -> list[dict]:
        # GPT-5.6 only reuses a cached prompt up to a marked boundary at the end of a message, so
        # the shared part is a message of its own. In one message with the rest it never matched.
        shared_part = {"type": "text", "text": shared, "prompt_cache_breakpoint": {"mode": "explicit"}}
        messages = [{"role": "system", "content": [shared_part]}]
        if request:
            messages.append({"role": "system", "content": request})
        messages.append({"role": "user", "content": message})
        for result in self.tool_results:
            messages.append({
                "role": "assistant",
                "content": None,
                "tool_calls": [{
                    "id": result["id"],
                    "type": "function",
                    "function": {"name": result["name"], "arguments": json.dumps(result["arguments"])},
                }],
            })
            messages.append({
                "role": "tool",
                "tool_call_id": result["id"],
                "content": json.dumps({"ok": result["ok"], "status": result["status"]}),
            })
        return messages

    def _checked_call(self, call) -> dict | None:
        """The call as the browser should run it, or None when the model broke the schema."""
        try:
            args = json.loads(call.arguments or "{}")
        except json.JSONDecodeError:
            args = None
        error = validate_call(call.name, args, self.portfolio, self.mode.tools) if self.portfolio else "no site content"
        if error or not call.id:
            logger.warning(f"Dropped invalid tool call {call.name}: {error}")
            return None
        return {"id": call.id, "name": call.name, "arguments": args}

    async def _promised_call(self, messages: list[dict], reply: str) -> dict | None:
        """The tool call a reply promised but left out. The visitor has already heard the reply, so a failure adds nothing."""
        messages = messages + [
            {"role": "assistant", "content": reply},
            {"role": "system", "content": "You said you would do that but called no tool. Call the tool now."},
        ]
        tools = tool_schemas(self.portfolio, self.mode.tools)
        try:
            async for kind, value in stream_completion(self.mode.model, messages, tools, tool_choice="required"):
                if kind != "content" and (call := self._checked_call(value)):
                    logger.info(f"Recovered a promised tool call: {call['name']}")
                    return call
        except Exception as e:
            logger.error(f"Could not recover a promised tool call: {e}")
        return None

    async def process_turn(self, message: str):
        """Yields SSE: `content` chunks, at most one `tool_call`, `error`, then `[DONE]`."""
        # The words stay out of the logs: visitors paste job descriptions and contact details.
        logger.info(f"ChatFlow (session: {self.session_id}, round {len(self.tool_results) + 1}, {len(message)} characters)")
        history_task = asyncio.create_task(self._history(message))

        event_entries = [{"role": "event", "content": describe_event(e)} for e in self.events]
        if self.session_id and not self.tool_results:
            asyncio.create_task(
                save_session_messages(self.session_id, event_entries + [{"role": "user", "content": message}])
            )

        history = await history_task
        tools_left = self.portfolio is not None and len(self.tool_results) < MAX_TOOL_ROUNDS
        shared, request = render_prompt(
            self.mode.template,
            knowledge=knowledge_base(),
            chat_history=format_chat_history(history + event_entries),
            portfolio=self.portfolio,
            tools=tools_left,
            **desk_context(self.portfolio, self.ui_state),
        )

        messages = self._messages(shared, request, message)
        reply = ""
        tool_call = None
        try:
            async for kind, value in stream_completion(
                self.mode.model,
                messages,
                tool_schemas(self.portfolio, self.mode.tools) if tools_left else None,
            ):
                if kind == "content":
                    reply += value
                    yield sse({"content": value})
                elif tool_call is None:
                    tool_call = self._checked_call(value)
                    if tool_call:
                        yield sse({"tool_call": tool_call})
        except LLMError:
            yield sse({"error": self.mode.unavailable})
            yield sse("[DONE]")
            return
        except Exception as e:
            logger.error(f"Chat stream failed: {e}", exc_info=True)
            yield sse({"error": self.mode.failed})
            yield sse("[DONE]")
            return

        # Not after a tool result: "I'll open it" there usually describes what was just done.
        if self.mode.keeps_promises and tools_left and not tool_call and not self.tool_results and promises_action(reply):
            tool_call = await self._promised_call(messages, reply)
            if tool_call:
                yield sse({"tool_call": tool_call})

        if not reply and not tool_call:
            yield sse({"error": self.mode.empty})
        yield sse("[DONE]")

        # A turn ends when no continuation will follow; only then is it saved, actions first.
        terminal = tool_call is not None and tool_call["name"] in self.mode.terminal_tools
        if self.session_id and (not tool_call or terminal):
            entries = [
                {"role": "tool", "content": f"{describe_call(r['name'], r['arguments'])} → {r['status']}"}
                for r in self.tool_results
            ]
            if reply:
                entries.append({"role": "assistant", "content": reply})
            if terminal:
                entries.append({"role": "tool", "content": f"{describe_call(tool_call['name'], tool_call['arguments'])} → requested"})
            asyncio.create_task(save_session_messages(self.session_id, entries))
