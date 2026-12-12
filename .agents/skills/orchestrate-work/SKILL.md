---
name: orchestrate-work
description: Use when deciding execution routing or running any planned task (docs/plans/active/<slug>.md), multi-stage workflow, or novel engineering audit.
---

# Orchestrate Work (`guess-image`)

## Core Decision Principles (Applies to Any Stage — Not Restrictive)

1. **Noise Isolation (Context Hygiene):** Delegate stages involving broad multi-file scanning, heavy code/asset production, verbose build/test logs, or specialized tooling to isolated subagents so intermediate noise is discarded on exit.
2. **Producer != Reviewer (Zero Bias):** Every non-trivial implementation **and every remediation fix pass** (even 1–2 files triggered by a review finding) is audited by an independent `read-only` Blind Reviewer (`EnableWriteTools: false`). On `VERDICT: BLOCKED (FAIL)`, loop **`Fix (Implementer subagent) -> Re-Review (Blind Reviewer)`** until `VERDICT: PASS`.
3. **Coordination & Cost Balance:** Keep planning, architectural judgment, task decomposition, synthesis, release execution, and user alignment in the **Orchestrator**. Execute standalone tiny, unambiguous `1–2` file fixes or quick lookups directly without `4x–15x` subagent token overhead.

## Lifecycle & Execution Routing

1. **Research & Planning:**
   - Quick `1–2` file checks directly; broad codebase/web exploration via `read-only` research subagent, briefed by decision state — for open questions, named options are starting points (not boundaries): demand current, dated sources and best practices, invite challenges to assumptions, and require an "unexpected findings" section; for locked decisions, scope research narrowly to them. Planning and approval stay in the Orchestrator.

2. **Dev (Work Packages):**
   - Parallelize independent WPs with disjoint files (e.g. `src/engine/`, `src/storage/`, `src/audio/`); sequence dependent WPs sharing state or contracts (`src/render/`, `src/state/` + `src/ui/`, `src/export/`).
   - Give each scoped Implementer explicit file ownership, zero-history plan contracts, Windows PowerShell 5.1 command rules (`;` and `$LASTEXITCODE`, never `&&` or `||`), and exact return/proof contracts. Track progress in a durable review log.

3. **Blind Review & `Fix -> Re-Review`:**
   - Run a `read-only` Blind Reviewer after each WP (`VERDICT: PASS` / `VERDICT: BLOCKED`).
   - For UI/render/E2E WPs, Blind Reviewer must audit against [`design-system/guess-image/MASTER.md`](../../../design-system/guess-image/MASTER.md) (`tokens.css` variables, zero hardcoded hex, `phosphor-svelte/lib/*` subpath icons only, `tabular-nums`, zero AI slop) and `web-design-guidelines`, and inspect Playwright `1440x900` + `375x812` screenshots via `read_file`.
   - Route findings to a Fix Implementer subagent (immediately for blockers plus same-WP minors when convenient, or batched in a Consolidated Fix Pass), then re-verify with Blind Reviewer until `VERDICT: PASS`.

4. **Final Audit & Atomic Live Ship:**
   - Pass full Tier 1 + Tier 2 deterministic and integration gates (`pnpm verify`, `pnpm test:e2e`, `pnpm exec cf build`) and a Final Release Audit (`VERDICT: PASS`).
   - Isolate local verification from production, apply production deploy atomically (`pnpm exec cf deploy`), and verify via live post-deploy E2E / smoke checks (`0` console/page/HTTP `>=400` errors).
