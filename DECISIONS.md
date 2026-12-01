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
- **Chat and voice moved out of the inline script into modules, unchanged in behaviour (PR 2).** `main.js` wires `chat.js`, `voice.js`, `desk.js`, `sheet.js` and `notice.js`; `index.html` has no inline script. The voice engine's logic is a line-for-line port with three small fixes: downsampling no longer reads one sample past the end (which produced a `NaN` sample), the "microphone blocked" pre-check now shows its message (its own `try` used to swallow it), and the `testConnectionManagement` console helper is gone (`checkVoiceConnections` stays). Voice still streams plain text until PR 10.
- **The floating toast became an in-panel notice (PR 2).** The panel is always on screen now, so rate-limit and call messages show in a `role="status"` line above the input; the rate-limit badge moved onto the "Talk to the agent" pill.

## Layout and tokens

- **Panel geometry is measured from the frames, not the brief's estimates (PR 2).** At 1440×810: desk 960px, panel 480px including its 1px left border, header 80px plus a 1px border, 38px avatar, 166×44px pill with a 26px icon disc, a 54px input with a 40px send button inset 6px, and an 11px mono footer. The brief's "≈56px header", "≈42px input" and "≈32px suggestions" were rough; the frame wins. Every edge was compared with pixel bounding boxes on a 2× screenshot and matches within 1px, apart from the font note below.
- **Fonts load from Google Fonts with `preconnect` and `display=swap` (PR 2):** Instrument Serif 400, Manrope 500/600/700, JetBrains Mono 400/500. The mocks rendered UI text in a fallback sans, so Manrope glyphs differ slightly (the pill label starts 2px later at the same pill size).
- **Three sampled colours joined the tokens (PR 2).** `--border-input: #D8CDB7` is the input and footer-kbd border in every frame, though it isn't in the brief's table. `--placeholder: #7D715F` is the frames' placeholder at 4.77:1 on white, so the "darken `#8A7F70`" ruling is met by the frame's own value. `--floor: #E9E0CA` is the video floor's average, used where the desk shows past the scene.
- **The desk scene is placed by template-matching frame 01 against the video (PR 2).** The match (correlation 0.993) puts the scene 1042px wide at (−94, −39) in the 960×810 desk. CSS keeps that as `width: max(108.54cqw, 128.64cqh)`, anchored so the desk's centre sits at 55.09% × 56.27% of the scene; the box keeps the scene's 1.3214 aspect ratio, so the videos' black bars stay cropped. Frame 01 shows floor below (60px) and right (12px) of the video, so blurred mirrors of the poster continue the floor there.
- **Below 1024px (PR 2; no mobile frame exists):** the desk is full screen with the scene centred above the collapsed sheet. On portrait screens the scene is width-fitted and fades into the marble texture, because cover-cropping would cut the desk. The sheet's 44px grip taps or drags between a collapsed input bar and full height (flicks over 0.4px/ms settle in their direction). Focusing the input or sending expands it, and Back collapses it, as Back used to close the old chat.
- **Until voice mode lands (PR 10), a call swaps the input row for frame 04's controls (PR 2):** the waveform pill, a 64px taupe mute and a 64px red end button, plus the voice footer line. The "Talk to the agent" pill and the input's mic both start a call, and both stay visible but `aria-disabled` while it runs. The rest of voice mode (dividers, transcripts, "Try saying", "Type instead", timer) is PR 10.
- **The old welcome message and example questions are kept, restyled as an agent bubble and 44px suggestion rows (PR 2).** The new greeting and "Try asking" list are PR 3.
- **Home-only rules left `styles.css` (PR 2):** the nav bar, social-link overrides for the homepage, the old chat panel, waveform, toast and scene frame, about 1,040 lines. `blogs.html`, `projects.html` and a blog post render pixel-identically before and after, at 1280×800 and 390×844.

## Design rulings (from the approved plan)

- **Projects grid is 3/2/1 columns** by desk width (≥900px, ≥560px, below), following frame 05 rather than the brief's "two columns". Approved by Ankit.
- **Frame 04's `open_document("projects")` chip becomes `show_projects`**, matching the registry.
- **The projects overlay shows over the phone scene in voice mode**, following the brief's behaviour rather than frame 04's bare desk.
- **The footer's `/` is boxed everywhere**, following frames 02–05 rather than frame 01.
- **Résumé text comes from the PDF**, not frame 02: separate $120K and $72K savings, no How Close entry, and no phone or email in the links line.
- **The faded interim bubble (`#88847E`) and placeholder (`#8A7F70`) are darkened** to reach 4.5:1 contrast.
- **44px hit areas extend with `::after`** at the frame's visual size. Where the frame's row pitch is under 44px, the shortfall is logged instead of changing the visuals.
- **Spotify uses the static playlist link**; the mobile-app card stays frame 05's placeholder with no invented content; the Demo pill stays hidden until the demo video exists.
