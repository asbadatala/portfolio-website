# AI-Powered Portfolio with Chatbot + Voice Assistant
A portfolio website with two AI interfaces: a **streaming chatbot** and a **real-time voice assistant** with ultra low latency. Both answer questions about my experience using only a personally curated knowledge base, sent whole in every prompt and prompt-cached, to avoid hallucinations. An eval set in LangSmith measures every change to the agent.

Learn about me through natural conversation, not skimming a PDF.

**Live:** [badatala.com](https://badatala.com/)
Demo (2/6/2026):


## Tech Stack

| Layer | Technology |
|---|---|
| Backend | FastAPI, deployed as Vercel serverless functions |
| LLM | OpenAI `gpt-5.6-terra` for chat and voice (streaming chat completions; both call page tools, voice also hangs up) |
| Knowledge | `data_ingestion/documents/*.md`, the whole set in every prompt (no retrieval), with OpenAI prompt caching |
| Evals | LangSmith: golden set, rule-based checks and an LLM judge (`evals/`) |
| Sessions | Upstash Redis (shared between chat and voice) |
| Voice STT | Deepgram Flux v1.5 (WebSocket, client-side) |
| Voice TTS | Deepgram Aura (WebSocket, client-side) |
| Voice, speech-to-speech (behind `VOICE_ENGINE=realtime`) | OpenAI `gpt-realtime-2.1` (WebRTC, client-side) in place of the STT, LLM and TTS chain |
| Frontend | Vanilla HTML/CSS/JS, Web Audio API, AnalyserNode |

## Architecture

```
Browser                          Vercel (Serverless)              External APIs
┌──────────────────┐             ┌──────────────────┐             ┌─────────────────┐
│                  │   POST      │                  │   Stream    │                 │
│  Chat UI ────────┼────────────>│  /api/chat       │────────────>│  OpenAI GPT-5.6 │
│  (SSE stream)    │<────────────│  (prompt + KB    │  (cached    │  (completions)  │
│                  │   SSE       │   + LLM)         │   prefix)   │                 │
│                  │             │                  │             │                 │
├──────────────────┤             ├──────────────────┤             ├─────────────────┤
│                  │   GET       │                  │   Mint key  │                 │
│  Voice UI ───────┼────────────>│  /api/token      │────────────>│  Deepgram API   │
│  (Web Audio API) │<────────────│  (60s TTL key)   │             │  (key creation) │
│                  │             ├──────────────────┤             ├─────────────────┤
│       ┌──────────┤   WSS       │                  │             │                 │
│       │ Mic ─────┼─────────────┼──────────────────┼────────────>│  Deepgram Flux  │
│       │          │<────────────┼──────────────────┼─────────────│  (STT)          │
│       └──────────┤  transcript │                  │             ├─────────────────┤
│       ┌──────────┤   POST      │                  │             │                 │
│       │ Speaker──┼─────────────┤  /api/voice/chat │────────────>│  OpenAI GPT-5.6 │
│       │          │<────────────┤  (prompt + LLM)  │   SSE       │  (completions)  │
│       └──────────┤   WSS       │                  │             ├─────────────────┤
│       ┌──────────┼─────────────┼──────────────────┼────────────>│  Deepgram Aura  │
│       │ Audio out│<────────────┼──────────────────┼─────────────│  (TTS)          │
│       └──────────┤             │                  │             │                 │
│  Waveform visual │             │  Rate Limiter    │             │  Upstash Redis  │
│  (AnalyserNode)  │             │  (per-IP, Redis) │<───────────>│  (sessions +    │
│                  │             │                  │             │   rate limits)  │
└──────────────────┘             └──────────────────┘             └─────────────────┘
```

**Key constraint**: Vercel serverless functions don't support WebSockets. The browser connects directly to Deepgram's WebSocket APIs using short-lived keys minted by the server. Vercel only handles stateless HTTP (token minting, LLM streaming).

## Engineering Decisions

The full decision log, including options considered and deferred (such as a fast classifier for routing or checking tool calls), is in [DECISIONS.md](DECISIONS.md#chat-and-streaming).

### Agent: Tool Calls Run in the Browser

The chat model operates the page through six tools (open the résumé, show or outline projects, open a link, download, clear the desk). Voice uses those six plus `end_voice`. `/api/chat` and `/api/voice/chat` stream a validated `tool_call` and stop; the browser runs it through the same action registry the buttons use, shows a chip with the latency it measured, and sends the result back in a continuation request. The server never reports an action itself, so the agent can only say something is open after the browser confirms it. Each request also carries the desk state and the clicks made since the last message, worded server-side from validated actions. A voice failure is a short spoken sentence, then `[DONE]`, never a bracketed error string.

### Slash Commands: No LLM Round Trip

Typing `/` in the chat input opens a command list (`/resume`, `/work`, `/github`, `/linkedin`, `/spotify`, `/call`, `/download`, `/reset`). A command runs straight through the action registry with source `slash`: it shows the same tool-step chip an LLM call would, and the next chat request reports it as a quiet event. No model is involved, so the commands keep working when the LLM is slow or down. The list is an ARIA combobox and listbox: focus stays in the input, ↑/↓ move, Enter runs and Esc closes. During a call, "All commands" opens the same list and moves focus onto it.

### Knowledge: The Whole Knowledge Base in Every Prompt, Prompt-Cached

The knowledge base is about 11,500 tokens, small enough to send whole, so there is no retrieval step. Every chat and voice prompt carries every file in `data_ingestion/documents/`, plus `portfolio.json` and, when one is open, the full résumé or blog post. Editing a doc reaches the agent on the next deploy, with no re-index and no stale chunks, and the model always sees the section it needs.

The site used to retrieve the top 4 chunks from Upstash Vector. On the golden set that missed the internships in every run (65/69 runs passing); sending everything passes 69/69, and the median time to the first token fell from 1,234ms to 833ms.

The prompt is ordered for **prompt caching**: the rules, site content, knowledge base and tool rules are identical for every visitor and come first, about 14,000 tokens. What is on screen and the chat history come last. The two halves are separate Jinja blocks (`shared` and `request`) and go out as separate system messages, because GPT-5.6 only reuses a prompt up to a marked boundary (`prompt_cache_breakpoint`) at the end of a message. Repeat requests then read the shared half at a tenth of the input price. Anything that changes per request has to stay in `request`, or the cache stops matching; every reply logs its cached tokens so that shows.

### Evals: A Golden Set in LangSmith

`evals/golden_set.json` holds 55 questions: facts, "summarize this" on each page, tool calls (for example "Open up his LinkedIn" must call `open_link("linkedin")`) guardrails, and who the agent says it is (asked in both chat and voice, so a full run is 75 turns). `evals/run.py` sends each one through the real agent and scores it with rule-based checks (required and banned phrases, the right tool and arguments) and, for the cases a phrase can't settle, an LLM judge with a rubric. Each run is a LangSmith experiment, so two versions of a prompt or setup compare side by side. Run it before and after a change to the prompt, content or model; see [evals/README.md](evals/README.md).

### Voice: Client-Side WebSocket Architecture

Since Vercel can't hold WebSocket connections, the browser owns the Deepgram connections directly. The server mints 60-second ephemeral Deepgram keys, and the client refreshes them every ~50 seconds during an active call so new TTS connections never hit an expired token. This keeps the architecture serverless-compatible while maintaining low-latency audio streaming.

### Security: Defense in Depth

| Protection | Implementation |
|---|---|
| API key exposure | Server mints 60s TTL Deepgram keys and the client refreshes them during active calls; the real key never reaches the browser |
| Abuse prevention | Redis-backed per-IP rate limiting (token: 20/min; chat and voice: 40/min and 1,000/day each) |
| Cross-origin | CORS locked to production domain (`badatala.com`) |
| Vercel proxy | IP extraction reads `x-real-ip` so rate limits apply to the real client, not Vercel's internal proxy |
| Redis outage | Chat and voice turns are counted in memory instead; routes that hand out paid access refuse |

### Voice: Speech-to-Speech (`VOICE_ENGINE=realtime`)

With the flag set, a call skips Deepgram and the chat model: `gpt-realtime-2.1` hears the microphone and answers in audio over WebRTC. The browser sends its WebRTC offer to `/api/voice/realtime`, and the server sets the call up with OpenAI using the same voice prompt, knowledge base and tools, so no key reaches the browser. The model's tool calls arrive on the data channel, run through the same action registry as everything else, and their results go back the same way. Between turns the browser posts to `/api/voice/realtime/sync`, which saves what was said to the shared session and returns a description of the screen for the model. A call realtime can't take (at capacity, over the daily cap, or OpenAI down) runs on the Deepgram pipeline instead, as every call does without the flag (the default).

### Voice: Interruption and State Management

Users can interrupt the AI mid-sentence. When speech is detected during playback, the audio queue is flushed, TTS is stopped, and the new transcript is processed immediately. A waveform visualizer driven by `AnalyserNode` reflects the actual pipeline state (listening, processing, speaking). The processing state waits 35 seconds, past the voice route's 30-second model timeout, before it gives up and listens again.

## API Endpoints

All endpoints are rate-limited per IP via Upstash Redis.

| Endpoint | Method | Description | Rate Limit |
|---|---|---|---|
| `/api/session` | POST | Create a new chat session | -- |
| `/api/chat` | POST | Stream an LLM response grounded in the knowledge base (SSE: `content`, `tool_call`, `error`, `[DONE]`); continuations carry `tool_results` | 40/min, 1,000/day |
| `/api/deepgram-token` | GET | Mint a short-lived Deepgram key (60s TTL) | 20/min |
| `/api/voice/chat` | POST | Stream a voice turn (SSE: `content`, `tool_call`, `error`, `[DONE]`), including `end_voice` | 40/min, 1,000/day |
| `/api/voice/config` | GET | Which voice engine calls use | none |
| `/api/voice/realtime` | POST | Start a speech-to-speech call: WebRTC offer in, answer out | 5/min and 20/day, and 100/day across all visitors |
| `/api/voice/realtime/sync` | POST | Save a realtime call's turns; describe the screen for the model | 60/min |
| `/api/health` | GET | Health check | -- |

## Project Structure

```
website/
├── api/index.py                 # Vercel serverless entry point
├── server.py                    # Local dev server (static files + API)
├── config.py                    # Environment, clients, one model config per route
├── routes/
│   ├── chat.py                  # POST /api/chat — streaming chat
│   ├── voice_chat.py            # POST /api/voice/chat — voice turns on the shared chat flow
│   ├── realtime.py              # /api/voice/realtime — speech-to-speech calls
│   └── token.py                 # GET /api/deepgram-token — ephemeral keys
├── flows/
│   └── chat.py                  # Chat turns: prompt, tools, continuations, session history
├── services/
│   ├── retrieval.py             # Upstash Vector search (unused since the knowledge base went into the prompt)
│   ├── session.py               # Redis session read/write
│   ├── rate_limit.py            # Per-IP rate limiter (Redis-backed)
│   ├── content.py               # portfolio.json, the résumé as text, and the knowledge base for the prompt
│   ├── tools.py                 # Page-tool schemas; validates desk state, quiet events and tool results
│   └── llm.py                   # stream_completion(): one streaming OpenAI call for both routes
├── prompts/
│   ├── speaker_prompt.j2        # Chat system prompt (Jinja2)
│   ├── voice_prompt.j2          # Voice system prompt (short and spoken)
│   ├── _identity.j2             # Who the agent is and how it speaks; both prompts include it
│   └── _site_content.j2         # Project, document and link list both prompts include
├── public/                      # Static frontend
│   ├── index.html               # Homepage shell: desk scene + chat panel
│   ├── content/portfolio.json   # Projects, résumé text and profile links (browser and API)
│   ├── css/home.css             # Homepage tokens, layout and bottom sheet
│   ├── js/                      # Homepage ES modules (no build step)
│   │   ├── main.js              # Boot and wiring
│   │   ├── views.js             # ?view= and &project= deep links
│   │   ├── store.js             # UI state and its one reducer
│   │   ├── actions.js           # Action registry and runAction()
│   │   ├── overlays/resume.js   # Résumé sheet on the desk
│   │   ├── overlays/projects.js # Projects grid on the desk
│   │   ├── overlays/modality.js # aria-modal and chat inert below 1024px
│   │   ├── overlays/settle.js   # Waits for an overlay's transition
│   │   ├── chat.js              # Text chat, tool-call turns and continuations, error bubbles
│   │   ├── suggestions.js       # Try asking: suggestions per desk state, with fallback actions
│   │   ├── slash.js             # Slash commands: table, parser and the listbox above the input
│   │   ├── sse.js               # SSE line parser
│   │   ├── voice.js             # Deepgram voice engine
│   │   ├── realtime.js          # Speech-to-speech voice engine
│   │   ├── call.js              # Microphone and call limits, shared by both engines
│   │   ├── sheet.js             # Bottom sheet below 1024px
│   │   └── notice.js            # In-panel status line
│   ├── blogs.html               # Blog listing
│   ├── blog/                    # Blog posts
│   ├── styles.css               # Blog page styles
│   └── components/              # Reusable JS (social links, back button)
├── data_ingestion/
│   └── documents/               # The knowledge base: every file goes into every prompt
├── evals/
│   ├── golden_set.json          # The eval set: questions, screen state and expected behaviour
│   ├── run.py                   # Runs the agent on it and records a LangSmith experiment
│   └── README.md                # How evals work here, and how to add a case
├── scripts/prepare-vercel-api-bundle.mjs  # Build: copies content, blog and knowledge base for the API
├── requirements.txt
└── vercel.json                  # Function config, /projects.html redirect, cron
```

## Development

Vercel serves `public/` as-is and runs `api/index.py` as a Python function. The one build step copies `public/content`, `public/blog` and the knowledge base into `api_bundle/` so the function can read them. Otherwise Node is only used for checks.

After changing `public/content/portfolio.json`, `public/index.html` or a project post's title or subtitle, run `npm run build:static` and commit the result. It writes the text that crawlers and AI agents read without JavaScript: the static résumé, projects and JSON-LD in `index.html`, `/resume`, `/resume.pdf`, `/llms.txt`, each blog post's canonical and metadata, and a desk page per project post (`public/desk/`) that carries the article and names it as canonical. A new post needs an empty `<!-- static:meta --><!-- /static:meta -->` in its `<head>`. `npm test` fails when it is stale.

```bash
# Python 3.12
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python server.py       # http://localhost:3001, reads .env

# Node 22
npm ci
```

`.env` needs `OPENAI_API_KEY`, `DEEPGRAM_API_KEY`, `DEEPGRAM_PROJECT_ID`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Set `ALLOWED_ORIGINS=http://localhost:3001` for local CORS. `LANGSMITH_API_KEY` is only needed to upload eval runs. `VOICE_ENGINE=realtime` switches calls to speech-to-speech; leave it out for the Deepgram pipeline. `UPSTASH_VECTOR_REST_URL` and `UPSTASH_VECTOR_REST_TOKEN` are still read at startup and by the keep-alive cron until the vector index is removed.

### Checks

CI (`.github/workflows/ci.yml`) runs these on every pull request; run them locally before pushing.

| Command | What it checks |
|---|---|
| `npm run lint` | eslint over `public/js/`, `scripts/` and `tests/` |
| `npm run typecheck` | `tsc --checkJs` against the JSDoc types |
| `npm test` | `node --test` over `tests/js/**/*.test.js`, including the browser's tool-call turn loop against scripted SSE responses, each suggestion's fallback through the real registry, slash-command parsing, token contrast, and which paths `check-site` treats as files |
| `npm run check:site` | every local `src`, `href` and CSS `url()` under `public/` resolves, including relative HTML and CSS paths, JS `/…` and `./…` imports resolve, every JSON file there parses, and `public/content/portfolio.json` passes `scripts/content-rules.mjs` with every site path it names resolving |
| `npm run check` | all four above |
| `npm run test:e2e` | Playwright against `public/` with `/api` and the Deepgram sockets mocked: the acceptance checklist, contrast of the rendered text, reduced motion and 44px hit areas. Install the browser once with `npx playwright install chromium` |
| `ruff check .` | Python lint |
| `pytest` | `tests/py/`: an `api.index` import smoke test and respx-mocked tests of the chat and voice streams (including `tool_call` events and continuations), the tool validators, the content loader and prompt rendering (the knowledge base in every prompt, ahead of the per-request part), the API bundle, and the `/projects.html` redirect; no network or secrets needed |
| `python -m evals.run` | Not in CI: the golden set against the real model, recorded in LangSmith (needs `OPENAI_API_KEY`, and `LANGSMITH_API_KEY` to upload). See [evals/README.md](evals/README.md) |

Product behaviour is specified in [SPEC.md](SPEC.md), design decisions are in [DECISIONS.md](DECISIONS.md), and review feedback is in [FEEDBACK.md](FEEDBACK.md).

## Author

Ankit Badatala
