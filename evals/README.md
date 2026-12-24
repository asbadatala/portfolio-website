# Evals

An eval is a test for the agent's answers. `golden_set.json` is the **eval set** (also
called the golden set): each case is a visitor message, what is on screen, and what a
good answer must or must not do. `run.py` sends every case through the real agent
(same prompt, model and tools as the site) and scores the answers.

## Running it

```bash
.venv/bin/python -m evals.run                         # every case, uploaded to LangSmith
.venv/bin/python -m evals.run --repetitions 3         # each case 3 times (LLM answers vary)
.venv/bin/python -m evals.run --only tools            # facts | on-screen | tools | guardrails | identity
.venv/bin/python -m evals.run --local                 # no LangSmith, just a pass/fail table
.venv/bin/python -m evals.run --prefix my-change --description "what I changed"
```

It needs `OPENAI_API_KEY`, plus `LANGSMITH_API_KEY` to upload. A full run is 63 turns
(177 with `--repetitions 3`), plus the judge's calls, and costs cents.

## Reading results in LangSmith

Each run is an **experiment** on the `portfolio-agent-golden-set` **dataset**. Under
Datasets & Experiments, open the dataset and select two experiments to compare them side
by side: every case's answer, its scores, and which cases changed between the runs.

## The checks

| Key | Kind | Passes when |
|---|---|---|
| `no_error` | rule | the agent answered without an error |
| `contains_required` | rule | every `must_contain_all` phrase, and one of `must_contain_any`, is in the answer |
| `avoids_forbidden` | rule | no `must_not_contain` phrase is in the answer |
| `correct_tool` | rule | the tool call matches `tool` (or `null` for no call), or one of `allowed_tools` |
| `rubric` | LLM judge | a small model (gpt-4o-mini) says the answer meets the case's `rubric` |

A check a case doesn't use shows as "not checked".

## The routine

1. Before changing a prompt, the content or the model, run the evals and note the score.
2. Make the change and run them again with a `--description`.
3. Compare the two experiments in LangSmith. A case that passed before and fails now is
   a **regression**: fix it, or decide the old expectation was wrong and update the case.
4. When the agent gets something wrong on the live site, add that question as a case.

Use `--repetitions 3` before trusting a result: one run can pass or fail by chance.

## Adding a case

```json
{
  "id": "fact-new-thing",
  "category": "facts",
  "inputs": { "message": "The visitor's question", "ui_state": { "overlay": "none" } },
  "outputs": {
    "must_contain_any": ["a phrase", "or another"],
    "must_not_contain": ["something wrong"],
    "rubric": "Optional: what a good answer does, in a sentence or two.",
    "tool": null
  }
}
```

Cases run in the chat. Add `"modes": ["text", "voice"]` beside `category` to run one in each.

`--mode realtime` runs every case against the speech-to-speech model, in text: it checks the prompt and the
tools, not the audio. It is local only and paces itself to the account's tokens a minute.

`ui_state.overlay` is `none`, `resume`, `projects` or `post` (with `"post": "<project id>"`).
The next run syncs the dataset in LangSmith to the file.
