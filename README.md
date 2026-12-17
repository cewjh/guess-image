# guess-image

[![CI](https://github.com/cewjh/guess-image/actions/workflows/ci.yml/badge.svg)](https://github.com/cewjh/guess-image/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live_Demo-guess--image.cewjh--i.workers.dev-16a34a)](https://guess-image.cewjh-i.workers.dev)

**guess-image** is a zero-backend, local-first browser media and perceptual color-pipeline engine. Built as a 9:16 progressive color-reveal video studio, it deterministically segments images in OKLab color space inside a serialized Web Worker, composites GPU-accelerated `1080×1920` frames via WebGL2 (with a pixel-compatible Canvas 2D fallback), synthesizes sample-accurate procedural Web Audio, and exports hardware-accelerated H.264/AAC MP4 videos directly in the browser via `WebCodecs` + `mediabunny`.

> **Live Demo:** [https://guess-image.cewjh-i.workers.dev](https://guess-image.cewjh-i.workers.dev) — Zero accounts, zero server uploads, 100% client-side execution. Use the built-in procedural sample images to exercise the full OKLab quantization, timeline preview, `.guessgame` packaging, and MP4 export pipeline immediately.

---

## Key Engineering Decisions & Trade-offs

| Decision                                                                                  | Alternative Considered                                | Rationale & Trade-off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| :---------------------------------------------------------------------------------------- | :---------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`WebCodecs` + `mediabunny` (`fastStart: 'in-memory'`) + `MediaRecorder` Fallback**      | `ffmpeg.wasm` or server-side FFmpeg transcode cluster | Eliminates server compute/bandwidth cost and avoids `COOP`/`COEP` header lock-in. Evaluates frames deterministically via `evaluateTimeline(i / fps)`, probes H.264 profiles (`avc1.4d002a` → `avc1.42002a`), lazy-loads `@mediabunny/aac-encoder` WASM only when native AAC encoding is unavailable, enforces Safari 27 safety (`latencyMode: 'realtime'`, start-only `keyFrameInterval`, explicit `encodedVideoPackets === 0` failure check), and falls back cleanly to `MediaRecorder` (`MP4`/`WebM`).                                                                                                                                                                                                  |
| **Pure TypeScript Perceptual OKLab Core (`src/engine/`)**                                 | RGB K-Means or UI-coupled math                        | Core math (`oklab.ts`, `quantize.ts`, `ordering.ts`, `timeline.ts`) has zero DOM, UI, storage, or render imports. Combines 3D separable prefix-sum Wu orthogonal bipartitioning with Sobel luminance edge-weighted K-Means (`w = 1 / (1 + alpha * \|gradL\|)`) to suppress anti-aliased edge fringe clusters, followed by iterative `minDeltaE` / `minAreaRatio` merging, 6 px outer border-ring background detection, and isolated-pixel smoothing.                                                                                                                                                                                                                                                      |
| **Dual-Backend `StageComposer` (WebGL2 GLSL ES 3.00 + Canvas 2D Fallback)**               | Heavy 3D framework or DOM capture                     | Custom `#version 300 es` fragment shader using `texelFetch` LUT lookups and 3×3 Gaussian-weighted cluster-boundary feathering (`[1,2,1; 2,4,2; 1,2,1] / 16`) drives a unified `1080×1920` organic stage (`X: 60..1020`, `Y: 200..1520`), paired with a pixel-compatible Canvas 2D fallback for constrained or headless environments.                                                                                                                                                                                                                                                                                                                                                                      |
| **Memory-Safe Serialized Web Worker + Local-First Storage (`idb` v2 + `.guessgame` ZIP)** | `localStorage` persistence or cloud database          | Prevents mobile Safari Jetsam OOM on 48 MP smartphone photos by decoding and downsampling via `createImageBitmap(..., { imageOrientation: 'from-image', resizeWidth, resizeHeight })` and calling `.close()` immediately after pixel extraction. `localStorage` stores tiny UI prefs (`studio-prefs`) only; IndexedDB (`idb`) uses a v2 split schema (`sessions` metadata vs. `session-assets` `ArrayBuffer`/label maps) to eliminate edit write amplification and WebKit `Blob` failures, paired with typed `StorageError` user guidance, 1× reconnect retry, `visibilitychange`/`pagehide` metadata flush, and portable `.guessgame` ZIP export/import (`fflate`) mitigating Safari 7-day ITP eviction. |
| **Dual-Mode Procedural Web Audio (`AudioContext` + `OfflineAudioContext`)**               | Static audio clips or live stream capture             | A single deterministic `buildAudioEvents()` schedule maps reveal steps onto an ascending C4–C6 pentatonic scale plus a final reveal chord, driving live `AudioContext` playback and sample-accurate 48 kHz `OfflineAudioContext` PCM rendering for zero A/V drift in exported MP4s.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Cloudflare Workers Static Assets (`cf` CLI + Strict CSP)**                              | Legacy `wrangler.jsonc` or permissive static hosting  | Typed `cloudflare.config.ts` (`notFoundHandling: 'single-page-application'`), strict `public/_headers` CSP (`'wasm-unsafe-eval'` scoped for lazy AAC WASM, `blob:` for worker/image URLs, zero `COOP`/`COEP`, `immutable` caching on `/assets/*`), and CI prebuilt dry-run + atomic production deployment.                                                                                                                                                                                                                                                                                                                                                                                                |

---

## System Architecture

```mermaid
flowchart LR
  Input["Image Blob / Paste / .guessgame"] --> Worker["src/engine/worker.ts\n(OKLab Wu + Edge-Weighted K-Means)"]
  Input --> Bundle["src/storage/bundle.ts\n(.guessgame ZIP via fflate)"]
  Worker --> State["src/state/studio.svelte.ts\n(Svelte 5 Runes)"]
  Bundle --> State
  State --> DB["src/storage/db.ts\n(IndexedDB v2 split store via idb)"]
  State --> Prefs["src/storage/prefs.ts\n(localStorage UI prefs only)"]
  State --> Timeline["src/engine/timeline.ts\n(Pure frame evaluation)"]
  Timeline --> Composer["src/render/stage-composer.ts\n(1080x1920 WebGL2 / Canvas 2D)"]
  Composer --> Preview["src/ui/StageViewport.svelte\n(Live Preview)"]
  Timeline --> LiveAudio["src/audio/sound-engine.ts\n(AudioContext)"]
  Timeline --> Exporter["src/export/video-exporter.ts\n(WebCodecs + mediabunny / MediaRecorder)"]
  Composer --> Exporter
  OfflineAudio["src/audio/sound-engine.ts\n(OfflineAudioContext 48 kHz)"] --> Exporter
```

Images are decoded and quantized off the main thread inside a serialized Web Worker into perceptual OKLab clusters and label maps, held in Svelte 5 rune state alongside IndexedDB persistence and `.guessgame` ZIP bundles. Both real-time playback and deterministic offline MP4 export consume the same pure timeline evaluator, `StageComposer` renderer, and procedural Web Audio event schedule.

---

## AI Agent Context & Harness Architecture

To prevent context rot across multi-step sessions, `guess-image` treats agent context as a budgeted, layered system paired with mechanical guardrails rather than monolithic prompt files or prompt-memory reliance.

| Layer                                                         | Artifact                                                                               | Design & Enforcement                                                                                                                                                                                                                                                                                                                                  |
| :------------------------------------------------------------ | :------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Budgeted Root Entrypoint**                                  | [`AGENTS.md`](AGENTS.md) (`47` lines)                                                  | Always-loaded pointer defining canonical commands, hard module boundaries, and on-demand reading triggers without polluting initial context.                                                                                                                                                                                                          |
| **Stateless Living State**                                    | [`docs/NOW.md`](docs/NOW.md) (`24` lines; `<60`-line, `<5 KB` cap)                     | Standalone milestone snapshot, next priorities, and locked decisions enabling zero-chat-history session handoffs.                                                                                                                                                                                                                                     |
| **Progressive Disclosure Skills**                             | [`.agents/skills/`](.agents/skills/) (`6` on-demand skills)                            | Metadata-first discovery; scoped `SKILL.md` playbooks (`plan-feature`, `orchestrate-work`, `testing-qa`, `deploy`, `git-workflow`, `handoff`) load only when triggered by the active stage.                                                                                                                                                           |
| **Two-Stage Zero-History Planning**                           | [`docs/plans/`](docs/plans/) (`active/` → `archive/`, `3` archived)                    | Requires explicit user approval before non-trivial implementation, strict file-scope contracts, and exact proof commands archived verbatim upon completion.                                                                                                                                                                                           |
| **Subagent Isolation & Blind Review (`Producer ≠ Reviewer`)** | [`.agents/skills/orchestrate-work/SKILL.md`](.agents/skills/orchestrate-work/SKILL.md) | Scoped Implementer subagents isolate exploration and verbose log noise; an independent `read-only` Blind Reviewer eliminates self-review confirmation bias, audits [`design-system/guess-image/MASTER.md`](design-system/guess-image/MASTER.md) and `1440×900` / `375×812` Playwright screenshots, and loops `Fix → Re-Review` until `VERDICT: PASS`. |
| **Mechanical Guardrails**                                     | [`.githooks/`](.githooks/) & [`.github/workflows/ci.yml`](.github/workflows/ci.yml)    | Pre-commit runs ESLint, Prettier, `svelte-check`, and Vitest; `commit-msg` enforces Conventional Commits; CI validates `pnpm verify`, Playwright E2E, `cf build`, and `cf deploy --dry-run`.                                                                                                                                                          |

---

## Verification, Testing & Deployment

| Tier                                    | Trigger                                                       | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| :-------------------------------------- | :------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tier 1: Local & Pre-Commit**          | Every commit (`.githooks/pre-commit`, `.githooks/commit-msg`) | ESLint, Prettier format check, `svelte-check` TypeScript verification, Conventional Commits header validation, and `11` deterministic Vitest suites in `tests/unit/` (`oklab`, `quantize`, `ordering`, `timeline`, `sound-engine`, `stage-composer`, `bundle`, `video-exporter`, `db`, `prefs`, `studio-storage`).                                                                                                                        |
| **Tier 2: PR & Push CI Gate**           | Every PR & push to `main` (`.github/workflows/ci.yml`)        | Full `pnpm verify` (`lint`, `format:check`, `typecheck`, `test:unit`, production `vite build`) plus Playwright Chromium E2E (`tests/e2e/studio-smoke.spec.ts`) asserting `1440×900` desktop and `375×812` mobile viewports, `0` console/page/HTTP `>=400` errors, zero horizontal overflow, `44 px` touch targets, canvas pixel digest checks, `.guessgame` bundle round-trip, IndexedDB v2 + reload persistence, and video export smoke. |
| **Tier 3: Edge Build & Atomic Release** | Every CI run & `main` push (`.github/workflows/ci.yml`)       | `pnpm exec cf build` + credential-free `pnpm exec cf deploy --prebuilt --mode production --dry-run`, followed by conditional atomic production deployment (`cf deploy --prebuilt --mode production`) on `main`.                                                                                                                                                                                                                           |

---

## Tech Stack

| Layer                        | Technologies                                                                                                                                                       |
| :--------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Core Engine & Math**       | TypeScript `6.0.x` (strict), `culori` (OKLab color conversion), custom Wu + Sobel edge-weighted K-Means, dedicated Web Worker                                      |
| **Rendering & Audio**        | WebGL2 (`#version 300 es` shader), HTML5 Canvas 2D fallback, Web Audio API (`AudioContext` + `OfflineAudioContext`)                                                |
| **Video Export & Packaging** | WebCodecs (`VideoEncoder` / `VideoFrame`), `mediabunny` (`Mp4OutputFormat`), lazy `@mediabunny/aac-encoder`, `MediaRecorder` fallback, `fflate` (`.guessgame` ZIP) |
| **UI, State & Persistence**  | Svelte `5.60.x` (runes), Vite `8.4.x`, Tailwind CSS `v4`, GSAP `3.15.x`, `phosphor-svelte/lib/*` subpath icons, IndexedDB (`idb`)                                  |
| **Quality & Edge Delivery**  | Vitest `5.1.x`, Playwright `1.65.x` (Chromium), ESLint `10`, Prettier `3`, Cloudflare Workers Static Assets (`cf` CLI + `@cloudflare/vite-plugin`)                 |

<details>
<summary>Repository Structure</summary>

```text
guess-image/
├── src/
│   ├── engine/                 # Pure OKLab math, Wu+KMeans quantizer, ordering, timeline, Web Worker
│   ├── render/                 # 1080x1920 StageComposer, WebGL2 shader & Canvas 2D fallback
│   ├── audio/                  # Dual-mode procedural Web Audio (live AudioContext + 48 kHz OfflineAudioContext)
│   ├── export/                 # Deterministic WebCodecs + mediabunny MP4 exporter & MediaRecorder fallback
│   ├── storage/                # IndexedDB v2 split store (idb, sessions + ArrayBuffer assets, typed StorageError), .guessgame ZIP codec (fflate), UI prefs
│   ├── state/                  # Svelte 5 rune studio state controller
│   ├── ui/                     # Achromatic graphite studio workspace, inspector, swatch reorder & export modal
│   └── styles/                 # CSS design tokens & app styling
├── tests/
│   ├── unit/                   # 11 Vitest deterministic unit suites
│   └── e2e/                    # Playwright desktop (1440x900) & mobile (375x812) studio smoke & visual checks
├── docs/                       # ARCHITECTURE.md, NOW.md & active/archived plans
├── design-system/              # Achromatic graphite design system specification (MASTER.md)
├── public/                     # Cloudflare Workers Static Assets _headers (CSP & cache policy)
├── .agents/skills/             # 6 progressive-disclosure agent skills
├── .githooks/                  # Pre-commit verify & Conventional Commits hooks
├── .github/workflows/          # CI verification, Playwright E2E, cf build & prebuilt production deploy
├── AGENTS.md                   # Budgeted (47-line) AI agent harness entrypoint
└── cloudflare.config.ts        # Typed Cloudflare Workers Static Assets configuration
```

</details>

---

## Known Boundaries & Planned Evolution

- **WebCodecs Profile & Hardware Variance:** Browser support for H.264 `VideoEncoder` profiles and native AAC audio varies by OS/GPU; `guess-image` probes `avc1.4d002a` → `avc1.42002a`, lazy-loads WASM AAC encoding when needed, falls back to `MediaRecorder`, and preserves a Clean Presentation Mode for lossless external screen capture.
- **Safari 7-Day ITP Storage Eviction:** Because `navigator.storage.persist()` does not exempt Safari tabs from 7-day ITP eviction, the studio surfaces `.guessgame` ZIP backup/restore alongside IndexedDB persistence.
- **Optional v2 Shareable Links:** The v1 studio is strictly client-side; an optional v2 extension for shareable puzzle links (`Cloudflare R2 + D1 + Turnstile`) is tracked in [`docs/NOW.md`](docs/NOW.md) without altering the local-first core.

---

## Running Locally

**Prerequisites:** Node.js 22+ and `pnpm` (`corepack enable`). No `.env` file or external API keys are required.

```bash
git clone https://github.com/cewjh/guess-image.git
cd guess-image
pnpm install
pnpm dev
```

### Verification & Edge Build Commands

```bash
pnpm verify                                       # Lint, Prettier check, svelte-check, unit tests & Vite build
pnpm test:e2e                                     # Playwright Chromium E2E suite
pnpm exec cf build                                # Build Cloudflare Workers Static Assets output
pnpm exec cf deploy --prebuilt --mode production --dry-run
```

---

## Further Documentation

- [Architecture & Engineering Invariants](docs/ARCHITECTURE.md) — Module boundaries, data flow, and the 7 hard system invariants.
- [Current Workspace State](docs/NOW.md) — Living milestone snapshot, locked technical decisions, and ordered next priorities.
- [Agent Harness Entrypoint](AGENTS.md) — Context budget, canonical commands, and on-demand skill routing.
- [Design System Specification](design-system/guess-image/MASTER.md) — Achromatic graphite studio tokens, layout rules, and anti-slop constraints.
