# ankitsdesk: product spec

What the homepage at [ankitsdesk.vercel.app](https://ankitsdesk.vercel.app) does, and what it is being redesigned to do. The redesign is chat-first: an AI agent in a right-hand panel operates the page, and every opened thing also has normal buttons.

Sources of truth: Ankit's redesign brief for behaviour, the five design frames for visuals. Rulings on conflicts between them are in [DECISIONS.md](DECISIONS.md); Ankit's answers are in [FEEDBACK.md](FEEDBACK.md). Each redesign PR updates the status column below.

## Status

| § | Area | Status |
|---|---|---|
| 0 | CI, tests and docs | Done (PR 1) |
| 1 | Layout: desk left, proportional panel right, bottom sheet below 1024px | Done (PR 2); `clamp(480px, 38vw)` panel 2026-12-01 |
| 2 | Visual tokens and fonts | Done (PR 2) |
| 3 | Chat panel anatomy | Done (PR 3); tool-step chips show for LLM tool calls since PR 7, and for slash commands since PR 9 |
| 4 | One action registry and UI store | Done (PR 5); `show_projects` and `focus_project` joined with the grid (PR 6); LLM tool calls, the desk state and quiet events reach `/api/chat` (PR 7) |
| 5 | Overlays: résumé sheet and projects grid | Done: résumé (PR 5), projects grid (PR 6) |
| 5a | Content as data (`public/content/portfolio.json`) | Done (PR 4); the browser reads it from PR 5 |
| 6 | State-aware suggestions | Done (PR 8); voice mode quotes the same lines as "Try saying" |
| 7 | Slash commands | Done (PR 9); voice mode's "All commands" opens the same list |
| 8 | Voice mode in the same thread | Done |
| 9 | Accessibility and quality | Done (PR 11): token contrast, reduced motion and 44px hit areas are audited |
| 10 | Acceptance checklist, encoded as e2e tests | Done (PR 11): Playwright, `/api` mocked, run in CI |

## Current site

- **Homepage (since PR 2):** the desk-scene video on the left and a chat panel on the right sized with `clamp(480px, 38vw)`, which becomes a bottom sheet below 1024px. The top icon bar and title are gone. Since PR 3 the panel opens with frame 01's greeting and "Try asking" list; suggestions send their text as the visitor's message, finished replies are announced through a polite live region, and failures show a friendly error bubble with "Try again". Chat and voice behave as before: "Talk to the agent" (or the input's mic) starts the existing voice call, and the call controls replace the input while it runs. Before PR 2 the homepage had a top icon bar (chat, call, files, résumé, download, GitHub, LinkedIn, Spotify) and a floating chat panel.
- **Try asking (since PR 8):** the list under the newest reply follows the desk. On the bare desk: "Open your résumé", "Show me the AI projects", "Take me to LinkedIn", "Why should we hire Ankit?". With the résumé open: "Summarize it in 3 lines", "Show the projects behind it", "Take me to LinkedIn". With the grid open: "How was this site built?", "Tell me about How Close", "Open the résumé". Clicking one sends its text as the visitor's message. If that turn fails (server error, offline, rate limit or the 30-second stall) and no action ran during it, the suggestion's fallback runs through the registry instead: it shows its chip after the error bubble, and the next request reports it as a quiet event. "Summarize it in 3 lines" has no fallback. Tool steps are announced through the polite live region too. In a call, the same lines sit under "Try saying", wrapped in quotes, and a tap is spoken as the visitor's turn.
- **Slash commands (since PR 9):** typing `/` in the input opens frame 03's list above it. Open: Résumé `/resume`, Projects `/work`, GitHub `/github`, LinkedIn `/linkedin`, Spotify `/spotify`. Do: Talk to the agent `/call` (sound-wave icon), Download résumé PDF `/download`, Clear the desk `/reset`. Typing after the slash filters by command name or any word of the label ("/proj" finds `/work`, "/talk" finds `/call`). ↑/↓ move and wrap, Enter or a click runs the highlighted row, and Esc closes the list without touching an open overlay; the hint row shows these keys. A command runs `open_document`, `show_projects`, `open_link`, `start_voice`, `download` or `close_overlay` through the registry with source `slash`, with no chat request: it shows its tool-step chip, announces it, and the next request reports it as a quiet event. A typed exact command (`/reset`) runs from Enter or the send button even after Esc; anything else starting with a slash, or with a space in it, is sent to the agent as a normal message. The input is an ARIA combobox pointing at the highlighted option with `aria-activedescendant`; rows are 44px. In a call, "All commands" opens the same list as a focused listbox, because the input is hidden.
- **Chat (tools since PR 7):** `POST /api/chat` streams SSE (`{"content"}`, `{"tool_call"}`, `{"error"}`, `[DONE]`) from `gpt-5.6-terra` (gpt-4.1 before PR 7) with Upstash Vector retrieval. Each request carries the desk (`ui_state`) and the quiet events queued since the last one. The model can call six page tools (`open_document`, `show_projects`, `focus_project`, `open_link`, `download`, `close_overlay`); the browser runs each call through the registry, shows its chip with the measured latency, and sends the result back in a continuation request (`tool_results`), at most twice per turn. If the browser blocks a new tab, the reply offers an "Open LinkedIn ↗" link instead. The browser parses the stream with `public/js/sse.js`. Since PR 9 an answer about a project with a live site ends with its link (e.g. "Live at howclose.vercel.app"), taken from `portfolio.json`, and links in replies open in a new tab.
- **Voice:** the browser talks to Deepgram Flux (speech-to-text) and Aura (text-to-speech) directly, using 60-second keys from `GET /api/deepgram-token`. `POST /api/voice/chat` streams the same SSE as chat (`{"content"}`, `{"tool_call"}`, `{"error"}`, `[DONE]`) from `gpt-5.6-terra` (gpt-4o-mini before PR 7) with a 30-second timeout. The model gets the six page tools plus `end_voice`; text chat does not. A failure is the spoken line "Sorry, I lost my train of thought there. Could you ask me that again?", and the stream ends with that error and then `[DONE]`. The call stays in the same thread: a "VOICE MODE ON" divider, the greeting "You're on voice now. Ask me anything — I can still open things on the desk while we talk.", interim speech as a faded bubble, and tool chips. The header shows "Voice call · mm:ss" and "Type instead". The desk plays the pickup clip once, loops the frames where the phone stays at his ear under two rings, and plays the hang-up clip when the call ends. The clips stay unloaded until a call (`preload=none`).
- **Sessions:** Upstash Redis keeps the last 20 entries per session for 1 hour, shared by chat and voice: visitor and agent messages, quiet events (`[user clicked: Blog on project "portfolio"]`) and the agent's actions (since PR 7; 10 messages before).
- **Rate limits:** per IP, Redis-backed. Chat and voice 20/min, token 5/min.
- **Content (since PR 4):** `public/content/portfolio.json` holds the profile links, the résumé text (transcribed from the PDF) and the three project cards. `services/content.py` loads and validates it, and both system prompts list its projects, documents and links. Since PR 5 the browser fetches it too, for the résumé sheet and the registry's enums.
- **Résumé (since PR 5):** `/?view=resume` opens frame 02's paper sheet over a faded desk, with the PDF's full text in a scrolling body, the LinkedIn and GitHub links, Download PDF and Put it back. Opening it moves focus into it; Esc, Put it back (or × below 1024px) closes it and returns focus. Since PR 7 the agent opens it when asked, and since PR 8 the "Open your résumé" suggestion opens it even when the agent can't answer, and since PR 9 `/resume` opens it with no LLM call at all. The "Talk to the agent" pill, the mic and End call now run `start_voice` / `end_voice` through the registry.
- **Projects (since PR 6):** `/?view=projects` opens frame 05's grid over the blurred desk: "Projects" with its count, Back to desk, and one card per project in `portfolio.json`, at 3, 2 or 1 columns by desk width. Pills are real links, and only the ones a project has appear (Visit, Blog and Code on the portfolio card, Visit on How Close, none on the mobile app, which says "Coming soon"). A plain click on a pill runs `open_link` and queues a quiet event such as `Blog on project "portfolio"`. `&project=<id>` outlines that card through `focus_project`. Opening moves focus into the grid; Esc or Back to desk closes it and returns focus. Below 1024px it is full screen with a sticky header. Below 1024px both overlays are `aria-modal`, and the chat is inert while one is open. As with the résumé, the agent opens the grid and outlines cards since PR 7, and the suggestions' fallbacks do the same without it since PR 8, and `/work` opens it since PR 9.
- **Other pages:** `blogs.html` and two blog posts, each with the AB favicon (`favicon.svg`, `favicon.ico`, `apple-touch-icon.png`). `/projects.html` (the old 3D carousel) redirects to `/?view=projects`, and the three unlinked `projects/*.html` pages are gone (PR 6).
- **Quality (PR 11):** Playwright runs the acceptance list against the page with `/api` and the Deepgram sockets mocked. The desk nav opens the résumé and the grid and links GitHub, LinkedIn and Spotify, and the greeting names Ankit. Typing "open your résumé", `/resume` and the "Open your résumé" suggestion each open the sheet and show an `open_document("resume")` chip. The projects grid opens on a blurred desk; Visit, Blog and Code are real links (Demo stays hidden until the video exists), and Back to desk closes it. Clicking Blog, then asking "tell me more about this one", sends that click and the answer names the project. A call keeps the text thread, shows "Voice mode on", and turns a transcript into bubbles. Mute, End call and the voice footer stay on screen with a long history. Below 1024px the chat is a bottom sheet and both overlays are full screen. The keyboard reaches the input, opens `/`, runs a command and closes the overlay with Esc. Every color token is checked for contrast, reduced motion collapses transitions, and every control is at least 44px except the résumé links line, which keeps the frame's height. The send button stays 40px with a 44px hit area.

## Target behaviour

### Layout and look
- **≥1024px:** the desk scene fills the left to the bottom of the viewport; the chat panel is `clamp(480px, 38vw)` wide, full height, with a 1px left border.
- **<1024px:** the desk is full screen and the chat is a bottom sheet, draggable between a collapsed input bar and full height. Overlays open full screen with a close button.
- A quick-links pill over the desk's top-left corner: Résumé, Projects, then GitHub, LinkedIn and Spotify icons. Résumé and Projects run the same registry actions as the slash commands and show the same tool-step chip; the icons open in a new tab. It stays visible while an overlay is open. No top-left title.
- Tokens: ink `#2B261F`, taupe `#7B6A54`, secondary `#5D5142`, muted `#6E6150`, panel `#FBF8F1`, card `#FFFFFF` / `#FDFBF7`, borders `#E2D9C6` / `#E9E1D1`, chip `#F1EBDE`, end-call red `#B8432F`. Fonts: Instrument Serif (display), Manrope 500/600/700 (UI), JetBrains Mono (labels, tool steps, hints).
- Touch targets ≥44px, extended with `::after` where the drawing is smaller. The résumé links line keeps the frame's 14px pitch. Hover and press motion is 150ms, off under `prefers-reduced-motion`. All text ≥4.5:1 contrast. The tool-step check is a mark at 3.61:1, above the 3:1 graphic threshold.

### Chat panel
- Header: "A" avatar, "Ankit's agent", and a dark "Talk to the agent" pill with a sound-wave icon.
- Greeting on load: "Hi — I'm Ankit's agent. He's a senior AI engineer, and he built me to answer any questions you have about his portfolio or résumé. Ask me about his work, or tell me what you'd like to see — projects, résumé, anything."
- Agent bubbles white, left; visitor bubbles ink, right; 16px radius with a 4px corner on the speaker's side.
- Tool steps are mono chips with a check, the call and the browser-measured latency, e.g. `open_document("resume") · 140ms`. Only real, successful actions produce a chip.
- "Try asking" suggestions change with UI state (bare desk, résumé open, grid open). Clicking one sends it as the visitor's message; if the LLM fails, its fallback action runs instead.
- Input with mic and send, placeholder "Ask anything, or type / for commands" in every state; centred footer "AI can make mistakes. Check the résumé for details.", in voice mode too

### Action registry
One registry serves LLM tool calls, slash commands, suggestion fallbacks and overlay buttons: `open_document`, `show_projects`, `focus_project`, `open_link`, `download`, `close_overlay`, `start_voice`, `end_voice`. One reducer owns UI state. Direct clicks add quiet events to the conversation so "tell me more about this one" works.

### Overlays
- **Résumé:** a ~470px paper sheet rotated −1.5° over a lightly faded desk, with the PDF's content, Download PDF and Put it back.
- **Projects:** a grid over a 22px-blurred desk with a 72% cream scrim; 3/2/1 columns by desk width; "Projects" with a count and Back to desk. Cards show picture, status, title, description and only the Visit / Demo / Blog / Code pills that exist. The focused card has a 2px taupe outline.
- Opening an overlay moves focus into it; Esc closes it.

### Slash commands
`/resume`, `/work`, `/github`, `/linkedin`, `/spotify`, `/call`, `/download`, `/reset`. ARIA listbox, filtered by typing, ↑/↓/Enter/Esc with a hint row. Commands run without an LLM call and still show a chip.

### Voice mode
Same thread with "VOICE MODE ON/OFF" dividers; first line "You're on voice now. Ask me anything — I can still open things on the desk while we talk." Interim speech shows as a faded bubble; tool calls keep working. Header shows "Voice call · mm:ss" and "Type instead". Waveform pill, 64px mute and end-call buttons, and the footer stay visible at any history length. The desk swaps to the on-the-phone scene with a pulsing ring.

### Without the LLM
Slash commands, suggestion fallbacks and overlay buttons keep working; failures show a friendly error bubble.

## Engineering constraints

- No bundler or build step: native ES modules from `public/js/`, hand-written CSS. Node tooling is dev-only.
- CI (`.github/workflows/ci.yml`) must pass on every PR: eslint, `tsc --checkJs`, `node --test`, `check-site`, the Playwright acceptance and audit suite, ruff, pytest, and an `import api.index` smoke test.
- Existing chat and voice backends are extended in place, not replaced. OpenAI only; each route's model is one `ModelConfig` in `config.py` (`gpt-5.6-terra` for both since PR 7, chosen in DECISIONS.md).
