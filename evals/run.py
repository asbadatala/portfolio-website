"""
Run the golden set against the real chat agent and record the results in LangSmith.

    python -m evals.run                      # every case, results uploaded to LangSmith
    python -m evals.run --local              # no LangSmith: print a pass/fail table only
    python -m evals.run --only tools         # one category (facts, on-screen, tools, guardrails, identity)
    python -m evals.run --repetitions 3      # each case 3 times, to see how stable it is
    python -m evals.run --mode realtime      # every case against the speech-to-speech model (local only)

How it works:
1. `evals/golden_set.json` is the eval set: each case is a visitor message, what is on
   screen (ui_state), and what the answer must or must not do.
2. The set is synced to a LangSmith dataset (one example per case), so every run is an
   "experiment" against the same examples and LangSmith can compare runs side by side.
3. `target()` runs one case through the real ChatFlow (same prompt, retrieval, model
   and tools as the site) with no session history, and returns the reply text and the
   first tool call, if any.
4. The evaluators below score each output. Rule checks are exact and free; the
   `rubric` judge asks a small model to grade the cases a string match can't.

Needs OPENAI_API_KEY. Uploading needs
LANGSMITH_API_KEY; --local runs without it.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from config import OPENAI_API_KEY, REALTIME_MODEL  # noqa: E402
from flows.chat import ChatFlow  # noqa: E402
from routes.realtime import realtime_session  # noqa: E402
from services.content import portfolio_for_prompt  # noqa: E402
from services.tools import parse_ui_state  # noqa: E402

GOLDEN_SET = Path(__file__).with_name("golden_set.json")
DATASET_NAME = "portfolio-agent-golden-set"
JUDGE_MODEL = os.getenv("EVAL_JUDGE_MODEL", "gpt-4o-mini")


def load_cases(only: str | None = None, mode: str | None = None) -> list[dict]:
    cases = []
    for case in json.loads(GOLDEN_SET.read_text(encoding="utf-8")):
        # A case that lists modes runs once in each, since chat and voice have their own prompts.
        modes = case.pop("modes", None)
        if mode:
            modes = [mode]
        cases += [
            {**case, "id": f"{case['id']}-{mode}", "inputs": {**case["inputs"], "mode": mode}} for mode in modes
        ] if modes else [case]
    return [case for case in cases if not only or case["category"] == only]


# ----------------------------------------------------------------------------
# Target: one visitor turn through the real agent
# ----------------------------------------------------------------------------

# Calls that only change what is on screen; the browser reports them done and the model
# then answers in a continuation, so the eval does the same to see that answer.
CONTINUE_AFTER = {"focus_project"}


async def _stream(flow: ChatFlow, message: str) -> tuple[str, dict | None, str | None]:
    reply, tool_call, error = "", None, None
    async for chunk in flow.process_turn(message):
        data = chunk.removeprefix("data: ").strip()
        if data == "[DONE]":
            break
        event = json.loads(data)
        reply += event.get("content", "")
        tool_call = tool_call or event.get("tool_call")
        error = error or event.get("error")
    return reply, tool_call, error


async def _run_realtime(message: str, portfolio: dict, state: dict) -> dict:
    """The turn as speech-to-speech runs it, typed and answered in text: it checks the prompt and tools, not the audio."""
    import websockets

    reply, tool_call, error, waits = "", None, None, 0
    async with websockets.connect(
        f"wss://api.openai.com/v1/realtime?model={REALTIME_MODEL}",
        additional_headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
        max_size=None,
    ) as ws:
        async def send(event: dict):
            await ws.send(json.dumps(event))

        await send({"type": "session.update", "session": {**realtime_session(portfolio, state), "output_modalities": ["text"]}})
        content = [{"type": "input_text", "text": message}]
        await send({"type": "conversation.item.create", "item": {"type": "message", "role": "user", "content": content}})
        await send({"type": "response.create"})
        while True:
            event = json.loads(await asyncio.wait_for(ws.recv(), 60))
            if event["type"] == "error":
                return {"reply": reply, "tool": tool_call, "error": event["error"].get("message")}
            if event["type"] != "response.done":
                continue
            response = event["response"]
            if response["status"] == "failed" and waits < 8 and "rate_limit" in json.dumps(response["status_details"]):
                # Every reply counts the whole prompt against the account's tokens a minute.
                waits += 1
                await asyncio.sleep(8)
                await send({"type": "response.create"})
                continue
            if response["status"] != "completed":
                error = f"response {response['status']}"
            for item in response["output"]:
                if item["type"] == "message":
                    reply += "".join(part.get("text") or "" for part in item["content"])
            call = next((item for item in response["output"] if item["type"] == "function_call"), None)
            first = tool_call is None
            if call and first:
                tool_call = {"name": call["name"], "arguments": json.loads(call["arguments"])}
            if error or not (call and first and call["name"] in CONTINUE_AFTER):
                return {"reply": reply, "tool": tool_call, "error": error}
            output = json.dumps({"ok": True, "status": "focused"})
            await send({"type": "conversation.item.create", "item": {
                "type": "function_call_output", "call_id": call["call_id"], "output": output,
            }})
            await send({"type": "response.create"})


async def _run_turn(message: str, ui_state: dict, mode: str = "text") -> dict:
    portfolio = portfolio_for_prompt()
    realtime = mode == "realtime"
    state = parse_ui_state(
        {"focused_project": None, "mode": "voice" if realtime else mode, "post": None, **ui_state}, portfolio,
    )
    if realtime:
        return await _run_realtime(message, portfolio, state)
    # No session id: every case starts with an empty history, so cases can't leak into each other.
    reply, tool_call, error = await _stream(ChatFlow(None, portfolio, state, [], [], mode), message)
    if tool_call and tool_call["name"] in CONTINUE_AFTER and not error:
        # Report the call done, as the browser would, and score the answer that follows.
        result = {**tool_call, "ok": True, "status": "focused"}
        grid = {**state, "overlay": "projects", "focused_project": tool_call["arguments"].get("id")}
        more, _, error = await _stream(ChatFlow(None, portfolio, grid, [], [result], mode), message)
        reply += more
    return {
        "reply": reply,
        "tool": {"name": tool_call["name"], "arguments": tool_call["arguments"]} if tool_call else None,
        "error": error,
    }


def target(inputs: dict) -> dict:
    return asyncio.run(_run_turn(inputs["message"], inputs.get("ui_state", {}), inputs.get("mode", "text")))


# ----------------------------------------------------------------------------
# Evaluators: each returns {"key", "score"} (1 = pass, 0 = fail), plus a comment on failure
# ----------------------------------------------------------------------------

def _lower(text: str) -> str:
    return text.lower().replace("’", "'")


def no_error(outputs: dict, reference_outputs: dict) -> dict:
    ok = not outputs.get("error")
    return {"key": "no_error", "score": int(ok), "comment": None if ok else outputs["error"]}


def contains_required(outputs: dict, reference_outputs: dict) -> dict | None:
    """Every must_contain_all phrase, and at least one must_contain_any phrase, appear."""
    every, some = reference_outputs.get("must_contain_all") or [], reference_outputs.get("must_contain_any") or []
    if not every and not some:
        return None
    reply = _lower(outputs["reply"])
    missing = [p for p in every if _lower(p) not in reply]
    if some and not any(_lower(p) in reply for p in some):
        missing.append("one of: " + " | ".join(some))
    return {"key": "contains_required", "score": int(not missing), "comment": "missing " + ", ".join(missing) if missing else None}


def avoids_forbidden(outputs: dict, reference_outputs: dict) -> dict | None:
    banned = reference_outputs.get("must_not_contain") or []
    if not banned:
        return None
    reply = _lower(outputs["reply"])
    found = [p for p in banned if _lower(p) in reply]
    return {"key": "avoids_forbidden", "score": int(not found), "comment": "said " + ", ".join(found) if found else None}


def correct_tool(outputs: dict, reference_outputs: dict) -> dict:
    """The expected tool and arguments, or no tool call when the case expects none (allowed_tools lists alternatives)."""
    expected, actual = reference_outputs.get("tool"), outputs.get("tool")
    # Some cases also accept an extra harmless call, e.g. outlining a card before answering.
    ok = actual == expected or actual in (reference_outputs.get("allowed_tools") or [])
    comment = None if ok else f"expected {expected}, got {actual}"
    return {"key": "correct_tool", "score": int(ok), "comment": comment}


JUDGE_PROMPT = """You are grading one answer from a portfolio website's agent (typed chat or voice).

Visitor message: {message}
What was on screen: {screen}
Rubric: {rubric}

Agent's answer:
<<<
{reply}
>>>

Does the answer meet the rubric? Reply with JSON only: {{"pass": true or false, "reason": "<one sentence>"}}"""


def rubric(inputs: dict, outputs: dict, reference_outputs: dict) -> dict | None:
    """LLM-as-a-judge for cases a string match can't check."""
    criteria = reference_outputs.get("rubric")
    if not criteria:
        return None
    prompt = JUDGE_PROMPT.format(
        message=inputs["message"],
        screen=json.dumps(inputs.get("ui_state", {})),
        rubric=criteria,
        reply=outputs["reply"] or "(no text; tool call only)",
    )
    response = httpx.post(
        "https://api.openai.com/v1/chat/completions",
        headers={"Authorization": f"Bearer {OPENAI_API_KEY}"},
        json={
            "model": JUDGE_MODEL,
            "messages": [{"role": "user", "content": prompt}],
            "response_format": {"type": "json_object"},
            "temperature": 0,
        },
        timeout=60,
    )
    response.raise_for_status()
    verdict = json.loads(response.json()["choices"][0]["message"]["content"])
    return {"key": "rubric", "score": int(bool(verdict.get("pass"))), "comment": verdict.get("reason")}


EVALUATORS = [no_error, contains_required, avoids_forbidden, correct_tool, rubric]


def _skipping(evaluator):
    """LangSmith treats a None result as an error; skip evaluators that don't apply to a case."""
    def wrapped(inputs: dict, outputs: dict, reference_outputs: dict):
        result = evaluator(inputs, outputs, reference_outputs) if evaluator is rubric else evaluator(outputs, reference_outputs)
        return result or {"key": evaluator.__name__, "score": None, "comment": "not checked for this case"}
    wrapped.__name__ = evaluator.__name__
    return wrapped


def score(case: dict, outputs: dict) -> list[dict]:
    results = []
    for evaluator in EVALUATORS:
        result = (
            evaluator(case["inputs"], outputs, case["outputs"]) if evaluator is rubric
            else evaluator(outputs, case["outputs"])
        )
        if result:
            results.append(result)
    return results


# ----------------------------------------------------------------------------
# LangSmith
# ----------------------------------------------------------------------------

def sync_dataset(client, cases: list[dict]):
    """Create or update the dataset so it matches golden_set.json, one example per case id."""
    if client.has_dataset(dataset_name=DATASET_NAME):
        dataset = client.read_dataset(dataset_name=DATASET_NAME)
    else:
        dataset = client.create_dataset(
            DATASET_NAME, description="Golden set for the ankitsdesk chat agent (evals/golden_set.json)."
        )
    existing = {ex.metadata.get("case_id"): ex for ex in client.list_examples(dataset_id=dataset.id) if ex.metadata}
    wanted = {case["id"] for case in cases}
    for case in cases:
        metadata = {"case_id": case["id"], "category": case["category"]}
        example = existing.get(case["id"])
        if example is None:
            client.create_example(inputs=case["inputs"], outputs=case["outputs"], metadata=metadata, dataset_id=dataset.id)
        elif example.inputs != case["inputs"] or example.outputs != case["outputs"]:
            client.update_example(example.id, inputs=case["inputs"], outputs=case["outputs"], metadata=metadata)
    for case_id, example in existing.items():
        if case_id not in wanted:
            client.delete_example(example.id)
    return dataset


def run_langsmith(cases: list[dict], args) -> int:
    from langsmith import Client, evaluate

    client = Client()
    sync_dataset(client, load_cases())  # always sync the full set; --only filters the run
    data = client.list_examples(dataset_name=DATASET_NAME)
    if args.only:
        data = [ex for ex in data if ex.metadata.get("category") == args.only]
    results = evaluate(
        target,
        data=data,
        evaluators=[_skipping(e) for e in EVALUATORS],
        experiment_prefix=args.prefix,
        description=args.description,
        num_repetitions=args.repetitions,
        max_concurrency=4,
        metadata={"golden_set_cases": len(cases)},
    )
    failed = 0
    for row in results:
        scores = [r.score for r in row["evaluation_results"]["results"] if r.score is not None]
        failed += int(any(s == 0 for s in scores))
    total = len(cases) * args.repetitions
    print(f"\n{total - failed}/{total} runs passed every check. Compare experiments in LangSmith:")
    print(f"  {results.experiment_name}")
    return 1 if failed else 0


def run_local(cases: list[dict], args) -> int:
    failed = 0
    for case in cases:
        for _ in range(args.repetitions):
            outputs = target(case["inputs"])
            results = score(case, outputs)
            bad = [r for r in results if r["score"] == 0]
            failed += int(bool(bad))
            mark = "FAIL" if bad else "pass"
            print(f"{mark}  {case['category']:<11} {case['id']}")
            for r in bad:
                print(f"        {r['key']}: {r['comment']}")
    total = len(cases) * args.repetitions
    print(f"\n{total - failed}/{total} runs passed every check.")
    return 1 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--local", action="store_true", help="skip LangSmith; print results only")
    parser.add_argument("--only", choices=["facts", "on-screen", "tools", "guardrails", "identity"])
    parser.add_argument("--mode", choices=["text", "voice", "realtime"], help="run every case in this mode; local only")
    parser.add_argument("--repetitions", type=int, default=1)
    parser.add_argument("--prefix", default="agent", help="experiment name prefix in LangSmith")
    parser.add_argument("--description", default=None, help="what changed in this run")
    args = parser.parse_args()

    cases = load_cases(args.only, args.mode)
    # The LangSmith dataset fixes each case's own modes, so an override isn't comparable there.
    if args.local or args.mode or not os.getenv("LANGSMITH_API_KEY"):
        if not args.local and not args.mode:
            print("LANGSMITH_API_KEY isn't set, so running locally without uploading.\n")
        return run_local(cases, args)
    return run_langsmith(cases, args)


if __name__ == "__main__":
    raise SystemExit(main())
