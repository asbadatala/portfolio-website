---
doc_type: experience_deepdive
audience: recruiters
topics: [strategy, ai_engineering, rag, agents, voice_ai, tts, sagemaker, streaming, computer_vision, leadership, evaluation, latency, cost_optimization, onnx, tradeoffs, ambiguity, customer_focus, impact]
company: Strategy
role: Senior AI Engineer (Core AI)
timeline: May 2025 – Present
---

# Strategy — Senior AI Engineer (Core AI) (May 2025 – Present)

## Summary
I’m a Senior AI Engineer on Strategy’s Core AI team. My work centers on building **production-grade AI systems**—RAG + multi agentic workflows, low-latency voice inference, and computer vision pipelines—while optimizing for **quality, latency, cost, and enterprise readiness**.

**Headline impact:**
- Built an **AI-powered GTM platform** that replaced **6 SaaS tools** (Marketo, Salesloft, Cvent), saving **$5M annually**; its trigger-based sales agents drove **3× more prospect meetings** and the **highest prospect registration quarter in company history**, adopted by **500+ employees**.
- Co-engineered an enterprise AI platform that lets businesses query **200GB+** of structured data in natural language; helped drive adoption from **0 → 25 Fortune 500 companies** (e.g., Cisco, Pfizer) in ~**3 quarters**.
- Shipped a **Voice AI** feature for Strategy’s mobile app serving **~4,000 DAU**, achieving **< 500ms Time to First Audio (TTFA)** and **8× cost reduction (−87.5%)** through GPU utilization improvements.
- Led a **global team of 15** to deliver a sketch-to-dashboard computer vision pipeline that cut build time from **40 minutes to 2 (20× faster)**, now **U.S. Patent Application No. 19/561,107 (patent pending)**; trained **RF-DETR** detection (COCO **mAP@0.50:0.95 = 0.55**), built a lightweight **feature extractor + RBF-SVM** classifier (**ROC-AUC 1.0**, **F1 0.984**), and migrated inference from **PyTorch → ONNX Runtime** for deployability.

---

## Project 0 — AI-Powered GTM Platform

What is documented about it (no further detail is in this knowledge base):
- Replaced **6 SaaS tools** (including Marketo, Salesloft and Cvent), saving **$5M annually**.
- **Trigger-based sales AI agents** drawing on **25+ live data sources** with CRM integrations; drove **3× more prospect meetings** and the **highest prospect registration quarter in company history**.
- A **human-in-the-loop** system learns each sales rep’s writing preferences from the edits they make, so the agents keep improving **without fine-tuning**.
- Ankit led adoption across **500+ employees**, migrating sales and marketing workflows onto the platform.

---

## Project 1 — Enterprise AI Platform (200GB+ structured data, natural-language insights)

### Problem / Users
Enterprise customers wanted to **query large internal datasets (200GB+)** and quickly derive **product / customer insights** through natural language—without needing a data team to manually run queries or build dashboards.

### What I Owned
- Designed and implemented **ReAct** + **ReWOO** workflows to improve accuracy across complex tasks.
- Built and maintained **15+ specialized agents** with clear boundaries and routing logic.
- Integrated **MCP tool-calling** to standardize how agents invoke tools and access structured capabilities.
- Drove **RAG quality improvements** (retrieval + prompting + guardrails), including evaluation workflows.
- Partnered with stakeholders to translate enterprise needs into shippable iterations and measurable success.

### Architecture (High Level)
**Ingestion → Indexing → Retrieval → Agent Orchestration → Answer**
- **Ingestion:** validate and parse large customer uploads; normalize formats and extract text/structured signals.
- **Indexing:** create searchable representations (chunked documents + metadata) for retrieval.
- **Retrieval:** fetch the most relevant chunks at question time, prioritizing precision and freshness.
- **Orchestration:** route the request through agent workflows (ReAct/ReWOO) when multi-step reasoning or tools are needed.
- **Answering:** synthesize a grounded response that cites retrieved context and avoids unsupported claims.

### Agent System (ReAct + ReWOO + MCP)
- **Why ReAct:** best for interactive tasks where the model needs to **think → act → observe** iteratively (e.g., tool lookups, multi-step decomposition).
- **Why ReWOO:** useful for **planning first** and then executing steps with fewer loops, reducing tool-spam and improving determinism.
- **Specialized agents:** agents were scoped to specific jobs (Can't get into the specifics of the specialized agents because this is proprietary knowledge).
- **MCP tool-calling:** enforced a consistent interface for tools and helped standardize tool metadata, routing, and guardrails.

### Quality + Evaluation (Hallucinations −25%)
We treated “hallucination” as any claim presented as fact that **is not supported by retrieved context** or approved system knowledge.

Approach:
- Built a repeatable evaluation workflow (test questions + expected evidence).
- Improved retrieval precision (chunking structure, metadata, and query shaping).
- Made architecture changes and prompt engineering which reduced hallucinations by **~25%** (measured against a consistent internal evaluation set).

### Latency + Performance (TTFT +20%)
- Improved **Time to First Token (TTFT)** by **~20%** by targeting end-to-end latency contributors (retrieval efficiency, prompt size discipline, caching opportunities, and orchestration overhead).
- Focused on “fast first response” while preserving correctness and grounding.

### Impact (0 → 25 companies)
- Helped drive adoption from **0 → 25 companies** in ~**3 quarters** by shipping improvements that increased trust (quality), responsiveness (latency), and usability (agent workflows that solved real enterprise tasks).

### Tradeoffs / Lessons
- Agentic power increases capability, but requires strong **guardrails** to prevent loops and tool misuse.
- Retrieval quality often matters more than model choice; small improvements in chunk structure and metadata can have outsized impact.
- Latency optimizations should prioritize **end-user perceived speed** (TTFT) without sacrificing grounding.

---

## Project 2 — Voice AI (Mobile App, ~4,000 DAU, Streaming TTS)

### User Experience
Users can speak or type and receive **spoken responses** from the app with **real-time streaming audio**—optimized so audio starts quickly rather than waiting for the full response.

### What I Owned
- Built the **production hosting stack** for a custom TTS model on **AWS SageMaker**.
- Implemented **streaming inference** so audio returns incrementally.
- Tuned the system for low latency (**< 500ms TTFA**) while maintaining reliability at scale.
- Led optimization efforst of GPU utilization which reduced cost **8× (−87.5%)**.

### Streaming Architecture (High Level)
**Client → Streaming Gateway → TTS Inference → Audio Stream Back**
- The client sends text (or partial text) and receives audio frames as they’re generated.
- The server maintains a session so users can **interrupt, cancel, or continue**.
- Audio is emitted in chunks to reduce perceived latency and keep the UI responsive.

### Latency (TTFA < 500ms)
**Time to First Audio (TTFA)**: the time from a user request (or “final” input signal) to the first playable audio bytes returned.

We optimized TTFA by:
- Minimizing preprocessing overhead before synthesis begins.
- Streaming early frames as soon as available.
- Keeping inference hot and avoiding unnecessary cold starts.

### Scaling + Cost (8× cost reduction)
The key problem: **low latency** tends to reduce batching opportunities and can lead to underutilized GPUs.

We improved utilization by:
- Profiling where GPU time and VRAM were being wasted (e.g., cache settings, concurrency, model residency).
- Adjusting configuration to preserve user experience (p95 latency, TTFA) while increasing effective throughput.
- Leveraging SageMaker deployment patterns (including Inference Components, Multi Model Endpoints, Model Pooling and multiple workers) to better allocate model resources.

Result:
- Achieved **8× cost reduction (−87.5%)** while maintaining the Voice AI experience for **~4,000 DAU**.

### Reliability + Failure Modes
We designed for real-world usage patterns:
- Very short inputs (should respond instantly).
- Long responses (must stream smoothly without timeouts).
- User interruptions (cancel/reset).
- Bursty traffic (avoid queue blowups and degraded p95).

---

## Project 3 — Computer Vision: Hand-Drawn Sketch → Presentation-Ready Dashboard

### Goal / Output
Customers wanted to upload **hand-drawn dashboard sketches** and receive a **presentation-ready dashboard**. This required reliably detecting layout elements, chart regions, and high-level structure from messy real-world drawings.

### What I Owned
- Led execution across a **global team of 15** (planning, milestones, handoffs, quality bar).
- Built key technical components hands-on:
  - Object detection model training and evaluation (RF-DETR).
  - Lightweight binary classification (feature extractor + RBF-SVM).
  - 10+ specialized agents to help with style and data extraction
  - Automated color extraction from brand logos using MiniBatchKMeans to improve customer personalization.
  - Migration from PyTorch to ONNX Runtime for efficient production deployability.

### Data + Labeling (High Level)
- Collected 1000's of images for model training.
- Worked with the team to define label schema (what objects mattered for dashboard reconstruction).
- Ensured evaluation reflected real inputs (varied handwriting styles, messy sketches, mixed fidelity).

### Models + Metrics
**1) Object Detection — RF-DETR**
- Purpose: detect dashboard components (regions of interest) needed to reconstruct layout.
- Result: **COCO mAP@0.50:0.95 = 0.55**  
  - Interpreted as strong multi-threshold detection performance for a challenging, noisy visual domain.

**2) Hand-Drawn vs Digital — Feature Extractor + RBF-SVM**
- Purpose: a fast early-stage classifier to route images through the correct pipeline.
- Reasoning: avoid over-engineering with heavy models for a binary routing decision.
- Result: **ROC-AUC 1.0**, **F1 = 0.984**, and extremely small footprint (~KB scale), making it easy to deploy and fast to run.

### Deployment (PyTorch → ONNX Runtime)
- Migrated inference to **ONNX Runtime** to improve deployability and production consistency.
- Benefits: easier integration into production serving stacks, improved portability, and better runtime characteristics.

### Leadership Execution Notes
- Maintained momentum across time zones (team spread across China, India, US) via structured handoffs and recurring check-ins.
- Set a clear “definition of done” (accuracy, robustness, deployability) so execution stayed aligned under high visibility.

---

## Metrics & Definitions (How I Measure Claims)

### TTFT (Time to First Token)
Time from user request submission to the first token returned by the LLM response stream.
- Why it matters: drives perceived responsiveness and user trust.

### TTFA (Time to First Audio)
Time from user request (or “final” signal) to the first playable audio bytes returned.
- Why it matters: the most important perceived latency metric for voice UX.

### “Hallucination Rate”
Any answer content presented as factual that is not supported by retrieved context (or sanctioned system knowledge).
- Measured using a consistent eval set and review criteria; improvements came from retrieval/prompting/guardrails.

### “8× Cost Reduction”
Cost to serve the same workload before vs after GPU utilization improvements.
- Achieved by increasing effective throughput per GPU while preserving latency targets.

---

## Boundaries (What I Can Share)
I can discuss architecture, design decisions, and my contributions at a high level. I don’t share customer-private data, internal code, proprietary prompts, or confidential implementation details.