# NOW — Current Workspace State

- **Last updated:** 2026-12-17
- **Current milestone:** IndexedDB v2 resilience, anti-bloat metadata/asset split, and typed storage error guidance complete & verified

## Next, in Order
1. Live Cloudflare deploy verification (`pnpm exec cf deploy` + live smoke E2E) when requested.
2. Future v2 shareable puzzle links (`R2 + D1 + Turnstile + Workers AI clef-flash`) when requested.

## Locked Decisions
- Vite 8 + Svelte 5 (runes) + TypeScript 6.0.x (strict) + Tailwind CSS v4 + GSAP 3.15 + `phosphor-svelte/lib/*`.
- Perceptual OKLab Wu + Edge-Weighted K-Means quantizer in serialized Web Worker (`src/engine/`).
- `StageComposer` (`1080×1920`, centered organic full-screen layout `X: 60..1020`, `Y: 200..1520`, WebGL2 shader + Canvas 2D fallback, zero safe-zone chrome) + procedural Web Audio (`AudioContext` / `OfflineAudioContext`).
- `WebCodecs` + `mediabunny` (`latencyMode: 'realtime'`, lazy `@mediabunny/aac-encoder`, `MediaRecorder` fallback).
- IndexedDB v2 (`idb`, split `sessions` + `session-assets` `ArrayBuffer` store, typed `StorageError` recovery, `pagehide`/`visibilitychange` flush) + `.guessgame` ZIP (`fflate`) + `localStorage` tiny UI prefs only.
- Cloudflare Workers Static Assets (`cf` CLI + `cloudflare.config.ts`, no `wrangler.jsonc`, no `COOP`/`COEP`).

## Open Questions
- None.

## Standing Context (Read Only When Needed)
- Architecture & Invariants: [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)
- Design System: [`design-system/guess-image/MASTER.md`](../design-system/guess-image/MASTER.md)
- Archived Plans: [`docs/plans/archive/01-mvp-foundation.md`](./plans/archive/01-mvp-foundation.md), [`docs/plans/archive/02-organic-fullscreen-stage.md`](./plans/archive/02-organic-fullscreen-stage.md), [`docs/plans/archive/03-indexeddb-resilience.md`](./plans/archive/03-indexeddb-resilience.md)
