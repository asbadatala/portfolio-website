"""
Chat flow - handles text-based conversation logic.
Orchestrates retrieval, the LLM call with page tools, and session history for chat.
"""
import json
import asyncio
from typing import Optional

from config import logger, jinja_env, CHAT_MODEL
from services.llm import LLMError, stream_completion
from services.retrieval import retrieve_context
from services.session import get_session_history, save_session_messages, format_chat_history
from services.tools import MAX_TOOL_ROUNDS, describe_call, describe_event, tool_schemas, validate_call


def sse(payload) -> str:
    return f"data: {payload if isinstance(payload, str) else json.dumps(payload)}\n\n"


class ChatFlow:
    """
    One visitor turn, over one or more requests.

    The first request carries the visitor's message, the desk state and any quiet events.
    When the model calls a page tool, the stream emits a `tool_call` event and ends; the
    browser runs the action and sends a continuation with the same message plus every
    call and result so far (`tool_results`). The server never sends a tool result itself,
    so the agent can only describe an action the browser reports as done.
    """

    def __init__(
        self,
        session_id: Optional[str],
        portfolio: Optional[dict],
        ui_state: dict,
        events: list[dict],
        tool_results: list[dict],
    ):
        self.session_id = session_id
        self.portfolio = portfolio
        self.ui_state = ui_state
        self.events = events
        self.tool_results = tool_results

    async def _history(self, message: str) -> list:
        history = await get_session_history(self.session_id) if self.session_id else []
        # The first request saved this turn's message; it goes to the model as the user message.
        if self.tool_results and history and history[-1] == {"role": "user", "content": message}:
            history = history[:-1]
        return history

    def _messages(self, system: str, message: str) -> list[dict]:
        messages = [{"role": "system", "content": system}, {"role": "user", "content": message}]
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
        error = validate_call(call.name, args, self.portfolio) if self.portfolio else "no site content"
        if error or not call.id:
            logger.warning(f"Dropped invalid tool call {call.name}({call.arguments}): {error}")
            return None
        return {"id": call.id, "name": call.name, "arguments": args}

    async def process_turn(self, message: str):
        """Yields SSE: `content` chunks, at most one `tool_call`, `error`, then `[DONE]`."""
        logger.info(
            f"ChatFlow (session: {self.session_id}, round {len(self.tool_results) + 1}): {message[:100]}..."
        )
        history_task = asyncio.create_task(self._history(message))
        context_task = asyncio.create_task(retrieve_context(message, k=4))

        event_entries = [{"role": "event", "content": describe_event(e)} for e in self.events]
        if self.session_id and not self.tool_results:
            asyncio.create_task(
                save_session_messages(self.session_id, event_entries + [{"role": "user", "content": message}])
            )

        history = await history_task
        context, _ = await context_task
        tools_left = self.portfolio is not None and len(self.tool_results) < MAX_TOOL_ROUNDS
        system = jinja_env.get_template("speaker_prompt.j2").render(
            context=context,
            chat_history=format_chat_history(history + event_entries),
            portfolio=self.portfolio,
            desk=self.ui_state,
            tools=tools_left,
        )

        reply = ""
        tool_call = None
        try:
            async for kind, value in stream_completion(
                CHAT_MODEL,
                self._messages(system, message),
                tool_schemas(self.portfolio) if tools_left else None,
            ):
                if kind == "content":
                    reply += value
                    yield sse({"content": value})
                elif tool_call is None:
                    tool_call = self._checked_call(value)
                    if tool_call:
                        yield sse({"tool_call": tool_call})
        except LLMError:
            yield sse({"error": "The model is unavailable right now."})
            yield sse("[DONE]")
            return
        except Exception as e:
            logger.error(f"Chat stream failed: {e}", exc_info=True)
            yield sse({"error": "The reply failed part-way."})
            yield sse("[DONE]")
            return

        if not reply and not tool_call:
            yield sse({"error": "The model sent an empty reply."})
        yield sse("[DONE]")

        # A turn ends when no tool call is pending; only then is it saved, actions first.
        if self.session_id and not tool_call:
            entries = [
                {"role": "tool", "content": f"{describe_call(r['name'], r['arguments'])} → {r['status']}"}
                for r in self.tool_results
            ]
            if reply:
                entries.append({"role": "assistant", "content": reply})
            asyncio.create_task(save_session_messages(self.session_id, entries))
