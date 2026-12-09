# Projects and extras

## AI-Powered Portfolio Website (ankitsdesk.vercel.app)

Ankit built this site with a RAG-powered chatbot and real-time voice AI so visitors can ask career questions grounded in his knowledge base. The chat model is OpenAI GPT-5.6 Terra; voice uses the same stack with Deepgram Flux (STT) and Aura (TTS). Retrieval uses Upstash Vector with header-aware chunking so project details do not bleed across chunks. The agent can operate the page through browser-side tools (résumé, project grid, links) validated against `portfolio.json`.

He developed 15+ specialized agents and MCP tool-calling patterns in his enterprise work; this site is a focused public example of RAG, session memory, and low-latency voice orchestration.

## How Close (howclose.vercel.app)

How Close is Ankit's map application for US addresses. Visitors search an address and see distance to nearby data center sites (3,415 in the merged registry) and related public EPA context layers. The live app and engineering notes are linked from the portfolio project card.

## Living DC (github.com/asbadatala/living-dc)

Living DC is Ankit's Washington, DC port of the open-source Living Boston engine (MIT; Philip Anderson). It is a WebGL miniature city fed by real public data: baked OpenStreetMap and landmark tiles, city layers, and live Metro rail positions when WMATA credentials are configured. One Node.js process serves the page, keeps SQLite history, polls feed adapters, and streams updates over SSE. The repo credits Living Boston; there is no public deployment yet—the portfolio card links to GitHub only.

Tech stack: Node.js, TypeScript, Vite, WebGL, SQLite, SSE; city plug-in under `cities/dc/`.

## Past Android work — MemoryLane

MemoryLane is a past Android project Ankit worked on. It is separate from the "Building a Mobile App" placeholder card on the portfolio grid, which is coming soon with no public details.

## Productivity and tooling notes

Ankit experiments with AI-assisted development workflows. For image and UI mock tasks he uses Google's **Nano Banana Pro** image model family (built on Gemini 3). He documents voice-pipeline and tooling choices on the portfolio blog posts.