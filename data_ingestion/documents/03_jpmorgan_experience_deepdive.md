---
doc_type: experience_deepdive
audience: recruiters
topics: [jpmorgan, backend, data_engineering, aws, emr, s3, terraform, python, spinnaker, controlm, etl, cost_optimization, governance, reliability, scale, ownership, impact]
company: JPMorgan Chase
role: Software Engineer (Personalization & Insights)
timeline: Aug 2023 – May 2025
---

# JPMorgan Chase — Software Engineer (Personalization & Insights) (Aug 2023 – May 2025)

## Summary
I was a Software Engineer on JPMorgan Chase’s Personalization & Insights team, working on **backend + data engineering** systems that power data-driven personalization and insights at enterprise scale.

**Headline impact:**
- Engineered **20+ distributed data pipelines** that process **terabytes of data daily**, serving **85M+ end users**.
- Enforced a large-scale **data retention policy** impacting **100,000+ customers** using **Terraform, Python, AWS, Spinnaker**.
- Built a Python application to optimize **EMR** cluster runtimes and detect over-fitted instance types, saving **~$120K/year**.
- Built a Python application to identify and clean **400+ TB** of **noncurrent S3 versioned data**, saving **~$72K/year**.
- Orchestrated **20+ ETL pipelines** in **Control-M** processing **petabytes** of data.

---

## Project 1 — Data Retention Policy Enforcement (100,000+ customers)

### Problem / Users
JPMorgan needed to enforce a data retention policy to reduce risk and ensure compliance, while keeping customer-impacting systems reliable. The policy affected datasets and flows tied to **100,000+ customers**, so mistakes could cause data loss or downstream failures.

### What I Owned
- Implemented policy enforcement changes across infrastructure and pipelines using **Terraform** and **AWS**.
- Built and maintained automation scripts in **Python** to support safe rollout and validation.
- Integrated deployments into existing release processes using **Spinnaker**.
- Coordinated with stakeholders to ensure rollout met compliance requirements and operational standards.

### Architecture (High Level)
**Policy definition → Infrastructure enforcement → Pipeline alignment → Validation + rollout**
- Encoded retention constraints in infrastructure and pipeline configurations.
- Ensured downstream ETL jobs and consumers aligned with new retention windows.
- Added safeguards and checks so changes could be rolled out progressively without breaking dependencies.

### Reliability + Risk Management
- Treated it as a high-risk change due to customer impact.
- Used incremental rollout patterns (environment-by-environment / staged changes) and validation checks to prevent regressions.
- Ensured rollback paths existed if downstream systems showed unexpected behavior.

### Impact
- Successfully enforced retention requirements at scale while keeping data workflows stable for **100,000+ customers**.

### Tradeoffs / Lessons
- Compliance-driven projects demand “correctness first,” but must still be engineered for safe rollout and operational resilience.
- The most important work often happens in validation, coordination, and rollout design—not just coding the change.

---

## Project 2 — EMR Runtime & Instance Optimization (~$120K/year savings)

### Problem / Users
EMR workloads were expensive and sometimes inefficient due to:
- over-fitted instance types,
- avoidable runtime overhead,
- and recurring cluster configuration patterns that weren’t periodically revisited.

### What I Owned
- Built a **Python application** to analyze EMR cluster runtimes and identify inefficiencies.
- Detected **over-fitted instance types** and recommended right-sizing opportunities.
- Designed the tool to be repeatable so teams could continuously find and fix inefficiencies (not a one-off analysis).

### Approach (High Level)
**Collect runtime data → analyze inefficiencies → generate recommendations → track savings**
- Ingested cluster metadata and runtime signals.
- Flagged clusters that were consistently underutilized or mis-sized relative to workload needs.
- Produced actionable outputs that teams could validate and apply safely.

### Impact
- Reduced processing costs by approximately **~$120K/year** through repeatable optimization and right-sizing.

### Tradeoffs / Lessons
- The best cost wins come from building repeatable “visibility” tools that prevent regressions over time.
- Cost optimization must be paired with guardrails so performance and reliability don’t degrade.

---

## Project 3 — S3 Noncurrent Version Cleanup (400+ TB, ~$72K/year savings)

### Problem / Users
While investigating storage, I noticed unusually large data accumulation caused by **noncurrent object versions** in versioned S3 buckets. This “quiet” storage growth inflated costs over time and was easy to miss because production data still looked healthy.

### What I Owned
- Investigated S3 storage patterns and identified noncurrent version data as a major driver.
- Built a **Python application** to safely identify and delete eligible noncurrent versions at scale.
- Implemented guardrails (validation, reporting, controlled execution) so deletions were safe and auditable.

### Approach (High Level)
**Inventory → eligibility rules → safe delete plan → execution + reporting**
- Enumerated candidate buckets / prefixes and quantified impact.
- Applied safety rules to ensure only eligible noncurrent versions were targeted.
- Generated reports and staged deletion to minimize risk.

### Impact
- Cleaned **400+ TB** of noncurrent version data and reduced costs by **~$72K/year**.

### Tradeoffs / Lessons
- High-impact engineering sometimes comes from noticing “quiet failures” (like cost leaks) and taking initiative.
- Safe deletion at scale requires careful validation and clear reporting to build stakeholder trust.

---

## Project 4 — ETL Orchestration at Petabyte Scale (Control-M, 20+ pipelines)

### Problem / Users
The team operated data pipelines that powered personalization/insights use cases, requiring strong reliability and operational discipline due to large scale and numerous dependencies.

### What I Owned
- Orchestrated and maintained **20+ ETL pipelines** in **Control-M**.
- Monitored pipeline health, investigated failures, and improved operational reliability.
- Ensured pipelines processed and delivered data on time with correct dependencies and handoffs.

### Scale + Operational Notes
- Pipelines processed **petabytes** of data.
- Work emphasized production readiness: reliability, dependency management, observability, and incident response.

### Impact
- Kept critical ETL workflows stable and reliable across a complex, large-scale data environment.

---

## Metrics & Definitions (How I Measure Claims)

### “~$120K/year savings” (EMR)
Annualized compute cost reduction based on repeatable detection of inefficient cluster configurations and right-sizing opportunities.

### “400+ TB cleaned” and “~$72K/year savings” (S3)
Storage reclaimed by removing eligible noncurrent versions; annualized savings based on S3 storage cost rates and sustained reduction.

---

## Boundaries (What I Can Share)
I can discuss architecture, scale, and my contributions at a high level. I don’t share proprietary JPMorgan internal data, customer-specific details, or confidential implementation artifacts.