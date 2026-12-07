# Projects and extras

## AI-Powered Portfolio Website (ankitsdesk.vercel.app)

Ankit built this site with an AI chatbot and real-time voice AI so visitors can ask career questions grounded in his knowledge base. The chat model is OpenAI GPT-5.6 Terra; voice uses the same stack with Deepgram Flux (STT) and Aura (TTS). The site started with retrieval from Upstash Vector. The knowledge base turned out small enough (about 9,300 tokens) to send whole, so every prompt now carries all of it, ordered so OpenAI's prompt caching reuses the shared part across visitors; that answered more questions correctly and cut time to first token by about a third. He measures every change with an eval set in LangSmith: 23 golden questions scored by rule-based checks and an LLM judge. The agent can operate the page through browser-side tools (résumé, project grid, links) validated against `portfolio.json`.

He developed 15+ specialized agents and MCP tool-calling patterns in his enterprise work; this site is a focused public example of grounded answering, evals, prompt caching, session memory, and low-latency voice orchestration.

## How Close (howclose.vercel.app)

How Close is Ankit's map application for US addresses. Visitors search an address and see distance to nearby data center sites (3,415 in the merged registry) and related public EPA context layers. The live app and engineering notes are linked from the portfolio project card.

## Past Android work — MemoryLane

MemoryLane is a past Android project Ankit worked on. It is separate from the "Building a Mobile App" placeholder card on the portfolio grid, which is coming soon with no public details.

## Productivity and tooling notes

Ankit experiments with AI-assisted development workflows. For image and UI mock tasks he uses Google's **Nano Banana Pro** image model family (built on Gemini 3). He documents voice-pipeline and tooling choices on the portfolio blog posts.