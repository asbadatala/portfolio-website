# Decisions

Why the redesign is built the way it is. Newest entries at the bottom of each section; each names the PR that made it.

## Stack and tooling

- **No framework, no bundler (PR 1).** One page, about ten small modules and a reducer. A framework would add a build pipeline and dependencies without removing real complexity; the voice engine is imperative Web Audio and WebSocket code either way. The site ships `public/` as-is.
- **Dev-only Node tooling (PR 1).** `package.json` holds eslint, TypeScript (`tsc --checkJs` over JSDoc types) and `@types/node`. It has no `build` script, so Vercel (framework preset "Other") still serves `public/` untouched. Playwright is added with the e2e suite in PR 11.
- **Python dev tooling in `requirements-dev.txt`, config in `ruff.toml` and `pytest.ini` (PR 1).** No `pyproject.toml`, so Vercel's Python runtime keeps installing from `requirements.txt` only.
- **Ruff runs the error-level rules only (`E4`, `E7`, `E9`, `F`) (PR 1).** Newer ruff defaults flag about 40 style issues in untouched code. Fixing them would bloat every PR's diff; the one real finding (an unused import) was fixed.
- **Python route tests use `httpx.ASGITransport`, not FastAPI's `TestClient` (PR 1).** FastAPI 0.109's `TestClient` is incompatible with current httpx, and pinning httpx down would change production dependencies.
- **`check-site.mjs` is the build check (PR 1).** It resolves every local `src`, `href`, CSS `url()` and module import under `public/`, and parses every JSON file there. `/objects/videos/portfolio-demo.mp4` is allow-listed because it already 404s in production; it goes away when `projects.html` is deleted in PR 6.
- **Test cases land with their modules (PR 1).** CI already runs every `tests/js/**/*.test.js` and `tests/py/test_*.py`, so the registry (PR 5), tool-event stream (PR 7) and slash parser (PR 9) suites join CI by existing. Writing them now would mean tests for code that doesn't exist.

## Chat and streaming

- **SSE parsing moved into `public/js/sse.js` (PR 1).** The old inline loop split each network read on newlines, so a `data:` line split across two reads was dropped. `parseSse` returns the unterminated tail, and the caller carries it into the next read; the decoder now runs with `stream: true` so multi-byte characters split across reads also survive. The homepage's classic script loads the module with `import()`, and a `modulepreload` link fetches it with the page. Voice keeps its plain-text stream until PR 10 switches it to SSE.
- **Considered and deferred: a fast classifier as a router or tool-call checker (PR 1).** The option was TypeSafe AI's Jev, a "System One" model built for classification and routing rather than text generation. The vendor states 70–500ms typed decisions at $0.042 per 1M input tokens with free output; these are vendor claims we have not measured. It could fit in two places:
  - **(a) A pre-router** that classifies each turn as an action or a question. This is deferred because every turn still needs the main model to reply, so routing saves no call; it only adds a hop, a vendor and an API key. Many turns are both: "what's How Close?" should focus the card and explain it. Obvious intents already skip the LLM through slash commands, suggestion chips and buttons.
  - **(b) A second-pass check on tool calls** before the browser runs them. This is deferred because tool calls are already validated against the `portfolio.json` enums (server-side from PR 7, and again by the registry), the browser only runs registry actions, and every action is harmless and reversible.

  Revisit if PR 7's voice time-to-first-token numbers show real lag: a fast classifier could then fire the page action immediately while the voice model speaks.

## Design rulings (from the approved plan)

- **Projects grid is 3/2/1 columns** by desk width (≥900px, ≥560px, below), following frame 05 rather than the brief's "two columns". Approved by Ankit.
- **Frame 04's `open_document("projects")` chip becomes `show_projects`**, matching the registry.
- **The projects overlay shows over the phone scene in voice mode**, following the brief's behaviour rather than frame 04's bare desk.
- **The footer's `/` is boxed everywhere**, following frames 02–05 rather than frame 01.
- **Résumé text comes from the PDF**, not frame 02: separate $120K and $72K savings, no How Close entry, and no phone or email in the links line.
- **The faded interim bubble (`#88847E`) and placeholder (`#8A7F70`) are darkened** to reach 4.5:1 contrast.
- **44px hit areas extend with `::after`** at the frame's visual size. Where the frame's row pitch is under 44px, the shortfall is logged instead of changing the visuals.
- **Spotify uses the static playlist link**; the mobile-app card stays frame 05's placeholder with no invented content; the Demo pill stays hidden until the demo video exists.
