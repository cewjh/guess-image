---
name: testing-qa
description: Use when writing tests, running verification gates, or performing E2E, Cloudflare build, or visual QA in guess-image.
---

# Testing & QA (`guess-image`)

Never relax assertions, skip failing tests, or lower thresholds inside the same change to force green checks. On Windows PowerShell 5.1, use `;` and `$LASTEXITCODE` (never `&&` or `||`).

## Tier 1 — Deterministic Fast Gates (Always First; Runs in `pre-commit`)

1. `pnpm lint` — ESLint (`eslint .`, includes `eslint-plugin-svelte` + `typescript-eslint`).
2. `pnpm format:check` — Prettier (`prettier --check .`, including `prettier-plugin-svelte`).
3. `pnpm typecheck` — Svelte & TypeScript check (`svelte-check --tsconfig ./tsconfig.json`).
4. `pnpm test:unit` — Vitest (`vitest run`) covering pure OKLab math, Wu+KMeans quantization, anti-aliased edge suppression, reveal ordering curves, deterministic `evaluateTimeline(tSec)`, `.guessgame` bundle codec, and Web Audio synthesis (`tests/unit/*.test.ts`).
5. `pnpm verify` — Full Tier 1 gate plus production Vite bundle (`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test:unit`, `pnpm build`).

## Tier 2 — E2E, Cloudflare Build & UI/Anti-Slop Compliance

1. **Playwright E2E (`pnpm test:e2e`):**
   - Runs `tests/e2e/studio-smoke.spec.ts` against `vite preview` in headless Chromium.
   - Assert **`0` console errors, `0` uncaught `pageerror` events, and `0` HTTP `>=400` responses**.
   - Verify responsive layout and interactive flows across both **`1440x900` desktop** and **`375x812` mobile** viewports (including keyboard swatch reorder, safe-zone toggle, Clean Presentation mode, `.guessgame` round-trip, and export capability flow).
   - Inspect captured desktop and mobile screenshots directly via `read_file` for visual defects.

2. **Cloudflare Workers Static Assets Build (`pnpm exec cf build`):**
   - Verify clean static asset bundling via `cloudflare.config.ts` (`notFoundHandling: 'single-page-application'`) and `public/_headers` (confirming zero `COOP`/`COEP` headers and zero `wrangler.jsonc`).

3. **UI & Anti-Slop Compliance:**
   - Audit against [`design-system/guess-image/MASTER.md`](../../../design-system/guess-image/MASTER.md) and `web-design-guidelines`:
     - `src/styles/tokens.css` variables only (zero hardcoded hex colors in components).
     - `phosphor-svelte/lib/*` subpath icon imports only (zero barrel imports, zero emoji icons).
     - `tabular-nums` on step counters and timers, `:focus-visible` outlines, `prefers-reduced-motion`, zero `transition: all`, and no AI slop layouts/copy.

## Regression Rule

- Convert every escaped bug, edge case, or visual regression into a permanent deterministic unit test (`tests/unit/`) or Playwright E2E test (`tests/e2e/`).
