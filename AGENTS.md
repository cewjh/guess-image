# Repository Guidelines for AI Agents

> Read [`docs/NOW.md`](./docs/NOW.md) before starting non-trivial work.

## 1. Commands (Source of Truth)
- **Install:** `pnpm install`
- **Dev:** `pnpm dev`
- **Lint:** `pnpm lint`
- **Format Check:** `pnpm format:check`
- **Typecheck:** `pnpm typecheck`
- **Unit Tests (Tier 1 fast):** `pnpm test:unit`
- **E2E Tests (Tier 2 Playwright):** `pnpm test:e2e`
- **Build:** `pnpm build`
- **Full Verify (required before commit/PR):** `pnpm verify`
- **Cloudflare Build / Deploy:** `pnpm exec cf build` / `pnpm exec cf deploy`

## 2. Repository Map & Hard Boundaries
- `src/engine/`: Pure TS OKLab quantization, ordering, timeline, and Worker (`sample-image.ts`, `worker.ts`, and `worker-client.ts` are browser-only helpers). Core math files must never import DOM, UI, storage, or render APIs.
- `src/render/`: WebGL2 + Canvas 2D `StageComposer` (`1080×1920`, universal safe-zone `X: 120..780, Y: 288..1248`, `safeZone === 'none'` for export).
- `src/audio/`: Procedural Web Audio (`AudioContext` live + `OfflineAudioContext` export).
- `src/export/`: `WebCodecs` + `mediabunny` (`latencyMode: 'realtime'`, lazy `@mediabunny/aac-encoder`, `MediaRecorder` fallback).
- `src/storage/`: IndexedDB (`idb`) + `.guessgame` ZIP (`fflate`) + UI prefs (`localStorage` prefs ONLY — NEVER store images in `localStorage`).
- `src/state/` & `src/ui/`: Svelte 5 runes (`$state`/`$derived`) + UI strictly adhering to [`design-system/guess-image/MASTER.md`](./design-system/guess-image/MASTER.md) (`phosphor-svelte/lib/*` subpath imports ONLY, zero hardcoded hex, zero emoji icons, zero `transition: all`, zero AI slop).
- `public/_headers` & `cloudflare.config.ts`: Cloudflare Workers Static Assets via `cf` CLI (`wrangler.jsonc` forbidden; `COOP`/`COEP` headers forbidden).
- `tests/unit/` & `tests/e2e/`: Vitest deterministic unit tests and Playwright E2E smoke/visual checks.

## 3. Two-Stage Planning & Subagent Protocol
- **Tiny fixes (1–2 files, clear scope):** Implement directly and verify.
- **Non-trivial tasks (features, refactors, multi-file changes):**
  1. Investigate target files first; never guess paths, schemas, or tooling.
  2. Present a concise **Summary Plan + WHY** in chat and wait for explicit approval.
  3. Write a self-contained, zero-history plan to `docs/plans/active/<slug>.md` (use `.agents/skills/plan-feature/SKILL.md`).
  4. Execute via Orchestrator + isolated subagents + read-only Blind Reviewer (`.agents/skills/orchestrate-work/SKILL.md`), staying strictly within the plan's file scope.
  5. When finished, move the plan to `docs/plans/archive/`, update `docs/NOW.md`, and reserve `handoff` for milestone completion or context reset.

## 4. Git, Testing & Guardrails
- Use **Conventional Commits** (`feat(scope): ...`, `fix(scope): ...`, `chore(scope): ...`). One logical change per commit.
- Never pass `--no-verify` to `git commit` or `git push`.
- Run `pnpm verify` after the final edit; never claim tests pass without observed post-edit output or relax assertions/thresholds.
- On Windows PowerShell 5.1, use `;` and `$LASTEXITCODE` (never `&&` or `||`).
- Keep secrets, generated media renders, and build artifacts in `.gitignore` paths only.

## 5. On-Demand Documentation & Skills (Load Only When Needed)
- Current state: [`docs/NOW.md`](./docs/NOW.md)
- Architecture & invariants: [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
- Design system: [`design-system/guess-image/MASTER.md`](./design-system/guess-image/MASTER.md)
- Skills under `.agents/skills/`: `plan-feature`, `orchestrate-work`, `git-workflow`, `handoff`, `testing-qa`, `deploy`.
