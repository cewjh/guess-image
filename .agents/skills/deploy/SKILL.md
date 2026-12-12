---
name: deploy
description: Use when building, dry-running, or deploying guess-image to Cloudflare Workers Static Assets, or verifying a live deployment.
---

# Deploy & Release Gate (`guess-image`)

This skill defines the repo-specific Cloudflare Workers Static Assets release flow (`cf` CLI + `cloudflare.config.ts`). For general `cf` syntax, use the global `cf-cli` skill or `cf cli search`.

## 1. Pre-Deploy Gates (Required)
1. Run `pnpm verify` and `pnpm test:e2e` — never deploy on failed or unverified checks.
2. Build once and validate the Cloudflare output without credentials:
   - `pnpm exec cf build`
   - `pnpm exec cf deploy --prebuilt --mode production --dry-run`

## 2. Auth Boundary (Never Bypass)
- **Local deploys:** Confirm session with `pnpm exec cf auth whoami`. If unauthenticated, ask the user to run `pnpm exec cf auth login` (never fabricate or bypass credentials).
- **CI deploys (`.github/workflows/ci.yml`):** Auto-deploys `main` pushes using `--prebuilt --mode production` when repository secrets `CLOUDFLARE_API_TOKEN` (least-privilege *Edit Cloudflare Workers* template) and `CLOUDFLARE_ACCOUNT_ID` are set.

## 3. Deploy & Live Smoke Verification
1. Deploy prebuilt assets: `pnpm exec cf deploy --prebuilt --mode production`
2. Verify the live `https://*.workers.dev` URL with Playwright / browser smoke:
   - `0` HTTP `>= 400` responses, `0` console errors, `0` page errors.
   - Sample image loads, quantizes in Web Worker, and renders on the 9:16 canvas.
3. Record the live URL in [`docs/NOW.md`](../../../docs/NOW.md) (`< 60` lines).
