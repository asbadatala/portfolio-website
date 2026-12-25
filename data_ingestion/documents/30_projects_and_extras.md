# Projects and extras

## AI-Powered Portfolio Website (badatala.com)

Card copy: Portfolio site with AI chat and streaming voice. Open the résumé, projects, and blog from one page.

**What it is:** Ankit's public portfolio website with text chat and real-time voice so visitors can ask career, project, and behavioral questions grounded in his materials.

**Problem:** Résumés and project lists are hard to explore interactively; he wanted recruiters and collaborators to get accurate answers without reading every page.

**How it works:** The seven files under `data_ingestion/documents/` go whole into every chat and voice prompt through `knowledge_base()` (no vector retrieval). OpenAI GPT-5.6 Terra answers text chat. Voice calls run on speech-to-speech by default (OpenAI `gpt-realtime-2.1` over WebRTC). If that is full or down when a call starts, the call runs on the fallback, a pipeline of Deepgram Flux v1.5 (speech to text), GPT-5.6 Terra and Deepgram Aura (text to speech). The browser holds the live audio connections, so the Vercel serverless functions only handle short requests. Upstash Redis stores per-session chat history. Browser-side tools open pages, projects, posts and links, and are validated against `public/content/portfolio.json`.

**Stack:** Python (FastAPI on Vercel), static front end, OpenAI, Deepgram, Upstash Redis; content in JSON and HTML blog posts.

**Notable decisions:** The site started with retrieval from Upstash Vector. The knowledge base (about 11,500 tokens) is small enough to send whole, which answered more questions correctly (65/69 to 69/69 eval runs) and cut median time to first token by about a third (1,234ms to 833ms in text chat). With prompt caching the cost per answer is about the same as retrieval. Marking the shared part of the prompt for caching cut a reply from $0.040 to about $0.007. On the same six-question call, speech-to-speech answered in about 1.6 seconds and the Deepgram pipeline in about 2.0, at about $0.25 and $0.09. Both gave the right response to 48 of 48 spoken requests in quiet, and to 39 and 35 of 48 over loud chatter. Ankit chose speech-to-speech because this site gets few calls, so speed matters more than cost; at thousands of calls a month he would choose the pipeline.

**Evals:** Ankit measures changes to the agent with an eval set of 55 questions covering facts, on-screen summaries, tool calls, guardrails and identity, scored by rule-based checks and an LLM judge, and reads the failures by hand because the judge makes mistakes.

**Links:** Live https://badatala.com · Code https://github.com/asbadatala/portfolio-website

He developed 15+ specialized agents and MCP tool-calling patterns in his enterprise work; this site is a focused public example of grounded answering, evals, prompt caching, session memory, and low-latency voice orchestration.

## How Close (howclose.vercel.app)

Card copy: US map: enter an address, see the nearest of 3,415 data center sites from public registry data.

**What it is:** A US map app where you search an address (or use device location) and see straight-line distance to the nearest data center sites in public registries, plus nearby EPA air-monitor context and impaired-water layers.

**Problem:** Several public data-center maps exist with different datasets; he wanted one address-driven view that merges registries honestly (precision labels, no invented distances) and survives slow third-party APIs.

**How it works:** The merged registry (3,415 sites in 55 states and territories) ships as static JSON on the CDN (~1 MB pin file); the browser runs haversine distance math for the fast headline answer. API routes handle geocoding (U.S. Census geocoder and Photon suggest), EPA ATTAINS water tiles, and optional AirNow AQI when keys are set. Monthly GitHub Actions refresh refetches sources and opens a PR rather than auto-merging.

**Stack:** Next.js 16, MapLibre GL, OpenFreeMap, Vitest, Playwright; deployed on Vercel. Repo name `data-center-proximity`.

**Notable decisions:** No database—the git-backed JSON is the dataset; registry changes monthly, addresses change every request; withheld commercial coordinates are guarded in tests; MapLibre on community tiles avoids map API billing.

**Links:** Live https://howclose.vercel.app · Code https://github.com/asbadatala/data-center-proximity · Portfolio blog `/projects/how-close/blog`

## Living DC (dc.badatala.com)

Card copy (portfolio grid): A 3D model of DC with live planes, Metro trains, buses, weather and radar, plus 63 live data sources layered onto it. Living DC uses **63 live data sources**, plus 13 static datasets baked into its map tiles.

**What it is:** A WebGL miniature of Washington, DC driven by real public feeds—aircraft, boats, Metrorail, Metrobus, bikeshare, traffic, weather, and more—over baked OpenStreetMap, Overture, and landmark tiles.

**Problem:** He wanted a DC port of the Living Boston / Living World idea: one persistent city scene that feels alive without paid 3D tile APIs.

**How it works:** `server/src/main.ts` is one Node process (default port 8787): serves the built page, keeps SQLite history in `data/living.db`, polls feed adapters, and pushes updates over SSE (`/api/stream`). Vite dev proxies `/api` to that server. Tiles are downloaded via `tools/get-city.sh` from a pinned pack in `cities/dc/tiles.env` (not in git). Optional API keys (WMATA, TomTom, NPS, Ticketmaster) unlock more feeds; the map runs with no keys. DC config lives under `cities/dc/` (bake pipeline, `DATA_SOURCES.md`, landmark meshes). Built on Living Boston (MIT) with upstream credit; this repo tracks Ankit's DC port.

**Stack:** Node.js 22+, TypeScript, Vite, WebGL, SQLite, SSE. Deployed at https://dc.badatala.com (not on Vercel).

**Notable decisions:** Hard constraints include no paid data, no Google 3D Tiles, crime as day-old aggregates only, and MIT license with Living Boston notice; landmarks mix OSM and CyberCity3D sources per `SPEC.md`.

**Links:** Live https://dc.badatala.com · Code https://github.com/asbadatala/living-dc

## OSU Campus Simulator (osu.badatala.com)

Card copy: A playable 3D Ohio State campus game. Walk, jetpack, and glide across campus in live Columbus weather, tour real dorm rooms, dance inside bars, and watch OSU beat Michigan in Ohio Stadium.

**What it is:** A playable 3D Ohio State campus game in Three.js—you walk, jetpack, and glide across a full-scale campus with roughly 3,000 OpenStreetMap buildings and 16 hand-built landmarks (including Ohio Stadium and Thompson Library), live Columbus weather, tours of real dorm rooms, bar interiors where you can dance, and a game-day replay of OSU beating Michigan in Ohio Stadium.

**Problem:** Ankit wanted a public, playable campus experience with recognizable landmarks, live local context, and fun set pieces—not just a static flythrough.

**How it works:** The browser runs the game in WebGL/Three.js with OSM massing plus detailed landmark meshes. Movement modes include walking, jetpack, and gliding; weather feeds match Columbus; dorm tours, bar dance spots, and the Michigan-game replay are scripted experiences inside the same world.

**Stack:** TypeScript, Three.js, WebGL; deployed at https://osu.badatala.com.

**Links:** Live https://osu.badatala.com · Portfolio blog `/projects/osu-campus-simulator/blog`

## Enjoy the Show (seatmap-3d-viewer.vercel.app)

**What it is:** "Enjoy the Show" (working name in `packages/brand/brand.json`)—a Chrome extension plus companion website that shows a scored 3D sightline from your seat. On AMC Theatres seat-picker pages it adds a read-only chip and modal; on the site, a sample hall demo lets you pick a seat and see tier and view. Not affiliated with AMC.

**Problem:** Moviegoers cannot easily see what the screen looks like from a specific seat before booking; existing tools differ on UX and trust.

**How it works:** Monorepo: `packages/core` (seat map types, validation, scoring), `packages/viewer` (vanilla three.js hall renderer), `packages/ui` (shared React UI), `apps/extension` (MV3 content script, Vite IIFE bundle), `apps/site` (Next.js marketing and demo). AMC seat data is read from the page the user already opened (no AMC API key, no server-side AMC calls). Share links encode state in the URL fragment; no database.

**Stack:** Node 22+, TypeScript, three.js, React, Next.js (site), Vite (extension).

**Notable decisions:** Read-only DOM overlay instead of server scraping; in-page modal rather than Chrome side panel; vanilla three.js in the viewer package for a smaller extension bundle; format-default screen sizes show `≈` and source labels when precision is limited (see repo `DECISIONS.md`).

**Links:** Live https://seatmap-3d-viewer.vercel.app

This project is not on the portfolio project grid; the chatbot can still describe it from this knowledge base.

## Past Android work — MemoryLane

MemoryLane is a past Android project Ankit worked on. It is not shown as a project card on the portfolio grid.

## Productivity and tooling notes

Ankit experiments with AI-assisted development workflows. For image and UI mock tasks he uses Google's **Nano Banana Pro** image model family (built on Gemini 3). He documents voice-pipeline and tooling choices on the portfolio blog posts.