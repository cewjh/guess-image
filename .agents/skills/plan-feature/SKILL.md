---
name: plan-feature
description: Use when planning any non-trivial feature, module, or refactor in guess-image.
---

# Plan Feature (`guess-image`)

Use this skill before implementing any non-trivial feature, cross-module change, or refactor.

## Workflow

1. **Investigate First (Zero Assumptions):**
   - Read [`docs/NOW.md`](../../../docs/NOW.md) and [`docs/ARCHITECTURE.md`](../../../docs/ARCHITECTURE.md) for current state and hard module boundaries.
   - Handle `1–2` targeted file lookups directly; delegate broad multi-file or external documentation exploration to a `read-only` research subagent so the Orchestrator context stays clean.
   - Keep planning and user alignment in the Orchestrator.

2. **Present Summary Plan in Chat & Wait for Approval:**
   - Output a concise **Summary Plan** covering **Diagnosis**, **WHY**, **Scope**, and **Options** (naming affected modules such as `src/engine/`, `src/render/`, `src/audio/`, `src/export/`, `src/storage/`, `src/ui/`, or `design-system/guess-image/MASTER.md`).
   - Wait for explicit user approval before creating the plan file or editing code.

3. **Write Self-Contained Plan to `docs/plans/active/<slug>.md`:**
   - **Goal & Non-Goals / Ruled Out:** Explicitly bound scope and preserve invariants (no images in `localStorage`, no `COOP`/`COEP`, pure `src/engine/` math, `phosphor-svelte/lib/*` icons only).
   - **Strict File Scope:** Enumerate exact files to create, edit, reference, and leave untouched.
   - **Contracts & Schemas:** Pin TypeScript interfaces, shader/render contracts, or storage formats upfront.
   - **Atomic Commits with Proof Commands:** Break work into Conventional Commits with exact proof commands (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:e2e`, `pnpm verify`, `pnpm exec cf build`).
   - **Orchestration & Verification Checkpoints:** Define parallel vs. sequential Work Packages and mandatory Blind Reviewer gates.

4. **Execute & Archive:**
   - Execute detailed plans via [`.agents/skills/orchestrate-work/SKILL.md`](../orchestrate-work/SKILL.md).
   - When all commits and checks pass, move the completed plan verbatim from `docs/plans/active/<slug>.md` to `docs/plans/archive/<slug>.md` and update `docs/NOW.md`.
