# AI-Powered Portfolio with Chatbot + Voice Assistant
A portfolio website with two AI interfaces: a **streaming RAG chatbot** and a **real-time voice assistant** with ultra low latency. Both can answer questions about my experience using only a personally curated knowledge base to avoid hallucinations.

Learn about me through natural conversation, not skimming a PDF.

**Live:** [ankitsdesk.vercel.app](https://ankitsdesk.vercel.app/)
Demo (2/6/2026):


## Tech Stack

| Layer | Technology |
|---|---|
| Backend | FastAPI, deployed as Vercel serverless functions |
| LLM | OpenAI `gpt-5.6-terra` for chat and voice (streaming chat completions; both call page tools, voice also hangs up) |
| Embeddings | OpenAI `text-embedding-3-small` (1536 dims) |
| Vector DB | Upstash Vector via LangChain |
| Sessions | Upstash Redis (shared between chat and voice) |
| Voice STT | Deepgram Flux (WebSocket, client-side) |
| Voice TTS | Deepgram Aura (WebSocket, client-side) |
| Frontend | Vanilla HTML/CSS/JS, Web Audio API, AnalyserNode |

## Architecture

```
Browser                          Vercel (Serverless)              External APIs
┌──────────────────┐             ┌──────────────────┐             ┌─────────────────┐
│                  │   POST      │                  │   Embed +   │                 │
│  Chat UI ────────┼────────────>│  /api/chat       │───Query────>│  Upstash Vector │
│  (SSE stream)    │<────────────│  (RAG + LLM)     │             │                 │
│                  │   SSE       │                  │   Stream    │  OpenAI GPT-5.6 │
│                  │             │                  │────────────>│  (completions)  │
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
│       │          │<────────────┤  (RAG + LLM)     │   SSE       │  (completions)  │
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

### RAG: Chunking for Accuracy

Documents are split at `#` and `##` header boundaries only (not `###`), keeping entire project descriptions in single chunks. This prevents the LLM from conflating details across projects — e.g., attributing one project's team size to another.

### Voice: Client-Side WebSocket Architecture

Since Vercel can't hold WebSocket connections, the browser owns the Deepgram connections directly. The server mints 60-second ephemeral Deepgram keys, and the client refreshes them every ~50 seconds during an active call so new TTS connections never hit an expired token. This keeps the architecture serverless-compatible while maintaining low-latency audio streaming.

### Security: Defense in Depth

| Protection | Implementation |
|---|---|
| API key exposure | Server mints 60s TTL Deepgram keys and the client refreshes them during active calls; the real key never reaches the browser |
| Abuse prevention | Redis-backed per-IP rate limiting (token: 5/min, chat: 20/min, voice: 20/min) |
| Cross-origin | CORS locked to production domain (`ankitsdesk.vercel.app`) |
| Vercel proxy | IP extraction reads `x-real-ip` so rate limits apply to the real client, not Vercel's internal proxy |
| Fail-open | If Redis is unavailable, rate limiter degrades gracefully (allows requests) |

### Voice: Interruption and State Management

Users can interrupt the AI mid-sentence. When speech is detected during playback, the audio queue is flushed, TTS is stopped, and the new transcript is processed immediately. A waveform visualizer driven by `AnalyserNode` reflects the actual pipeline state (listening, processing, speaking). The processing state waits 35 seconds, past the voice route's 30-second model timeout, before it gives up and listens again.

## API Endpoints

All endpoints are rate-limited per IP via Upstash Redis.

| Endpoint | Method | Description | Rate Limit |
|---|---|---|---|
| `/api/session` | POST | Create a new chat session | -- |
| `/api/chat` | POST | Stream a RAG-augmented LLM response (SSE: `content`, `tool_call`, `error`, `[DONE]`); continuations carry `tool_results` | 20/min |
| `/api/deepgram-token` | GET | Mint a short-lived Deepgram key (60s TTL) | 5/min |
| `/api/voice/chat` | POST | Stream a voice turn (SSE: `content`, `tool_call`, `error`, `[DONE]`), including `end_voice` | 20/min |
| `/api/health` | GET | Health check | -- |

## Project Structure

```
website/
├── api/index.py                 # Vercel serverless entry point
├── server.py                    # Local dev server (static files + API)
├── config.py                    # Environment, clients, one model config per route
├── routes/
│   ├── chat.py                  # POST /api/chat — streaming RAG chat
│   ├── voice_chat.py            # POST /api/voice/chat — voice turns on the shared chat flow
│   └── token.py                 # GET /api/deepgram-token — ephemeral keys
├── flows/
│   └── chat.py                  # Chat turns: retrieval, tools, continuations, session history
├── services/
│   ├── retrieval.py             # Upstash Vector similarity search
│   ├── session.py               # Redis session read/write
│   ├── rate_limit.py            # Per-IP rate limiter (Redis-backed)
│   ├── content.py               # Loads and validates public/content/portfolio.json
│   ├── tools.py                 # Page-tool schemas; validates desk state, quiet events and tool results
│   └── llm.py                   # stream_completion(): one streaming OpenAI call for both routes
├── prompts/
│   ├── speaker_prompt.j2        # Chat system prompt (Jinja2)
│   ├── voice_prompt.j2          # Voice system prompt (Ankit's agent, third person)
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
│   │   ├── desk.js              # Desk videos: typing, pickup, phone-hold loop, hang-up, call rings
│   │   ├── sheet.js             # Bottom sheet below 1024px
│   │   └── notice.js            # In-panel status line
│   ├── blogs.html               # Blog listing
│   ├── blog/                    # Blog posts
│   ├── styles.css               # Blog page styles
│   └── components/              # Reusable JS (social links, back button)
├── data_ingestion/
│   ├── build_embeddings_upstash.py  # Markdown chunking + embedding pipeline
│   └── documents/               # Source markdown files
├── requirements.txt
└── vercel.json                  # Function config, /projects.html redirect, cron
```

## Development

The site has no build step: Vercel serves `public/` as-is and runs `api/index.py` as a Python function. Node is only used for checks.

```bash
# Python 3.12
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python server.py       # http://localhost:3001, reads .env

# Node 22
npm ci
```

`.env` needs `OPENAI_API_KEY`, `DEEPGRAM_API_KEY`, `DEEPGRAM_PROJECT_ID`, `UPSTASH_VECTOR_REST_URL`, `UPSTASH_VECTOR_REST_TOKEN`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Set `ALLOWED_ORIGINS=http://localhost:3001` for local CORS.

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
| `pytest` | `tests/py/`: an `api.index` import smoke test and respx-mocked tests of the chat and voice streams (including `tool_call` events and continuations), the tool validators, the content loader and prompt rendering, and the `/projects.html` redirect; no network or secrets needed |

Product behaviour is specified in [SPEC.md](SPEC.md), design decisions are in [DECISIONS.md](DECISIONS.md), and review feedback is in [FEEDBACK.md](FEEDBACK.md).

## Author

Ankit Badatala
