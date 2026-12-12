# Plan: `guess-image` MVP Foundation (Client-Side 9:16 Color-Reveal Studio)

## 1. Objective & Explicit Non-Goals
- **Goal:** Build, verify, and prepare for Cloudflare Workers Static Assets deployment a 100% client-side, local-first 9:16 short-form video creator studio (`guess-image`) that decomposes uploaded images into perceptual OKLab color clusters, lets creators refine reveal order and timing, previews in a clean presentation mode, and exports deterministic 1080×1920 H.264/AAC MP4 videos (plus portable `.guessgame` files).
- **Non-Goals (Do Not Build in This Plan):**
  - Cloud image uploads, Cloudflare R2 buckets, D1 databases, shareable puzzle URLs, or server-side Worker API routes (deferred to v2).
  - Live viewer/multiplayer rooms (`trystero` WebRTC or Durable Objects) and viewer text-guess/daily `-dle` game modes.
  - User accounts, authentication, or NSFW moderation services.
  - In-browser or server-side AI/ML segmentation or LLM hint models (`Transformers.js`, Chrome Prompt API, Workers AI).
  - Full `repo-harness` plugin installation (`AGENTS.md`, `docs/NOW.md`, hooks, `.agents/skills/`) and live deployment are executed in the subsequent release phase of this session, after Commit 1–9 MVP verification passes.

## 2. Environment & Locked Decisions
- **OS & Shell:** Windows; PowerShell 5.1 (`;` command separator and `$LASTEXITCODE` checks — never `&&` or `||`, no POSIX shell assumptions).
- **Pre-Flight Runtime Gate:** Host currently has `Node v22.12.0`. Cloudflare `cf` CLI requires **Node.js `>= 22.18.0`**. Before running Commit 1 scaffolding, verify `node -v` is `>= 22.18.0` (abort and ask the user if still `< 22.18.0`).
- **Package Manager & VCS:** `pnpm` (`12.25.1` verified); `git init -b main` during Commit 1.
- **Locked Frontend & Build Stack:**
  - `Vite 8` + `Svelte 5` (runes: `$state`, `$derived`, `$effect`) + `TypeScript 6.0.x` (strict mode; pinned from TS 7.0 because `svelte-check@4.7.9` requires `^5 || ^6` and `typescript-eslint@8.75.0` requires `<6.1.0`) + `Tailwind CSS v4` + `GSAP 3.15+` + `phosphor-svelte` v3+ (use `phosphor-svelte/lib/*` subpath imports).
  - Hosting & Cloudflare Toolchain: **Cloudflare Workers Static Assets** (assets-only SPA, `$0/mo`, unlimited static bandwidth) via `cf` CLI + `@cloudflare/vite-plugin@2.x` + `cloudflare.config.ts` (`notFoundHandling: "single-page-application"`). `public/_headers` for security/caching (`COOP`/`COEP` **forbidden**).
  - Design System Source of Truth: `design-system/guess-image/MASTER.md` (achromatic graphite studio, 3-layer CSS tokens, `Instrument Sans` + `JetBrains Mono` `tabular-nums`, zero AI slop).
- **Locked Image & Color Pipeline:**
  - Single serialized Module Web Worker (`src/engine/worker.ts`) decoding via `createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth, resizeHeight })`, immediately closing full-res bitmaps (`bitmap.close()`), outputting `<= 384 px` analysis buffer and `<= 1080×1920` (even dimensions) working buffer.
  - Custom perceptual quantization in **OKLab** (`culori` v4 + fast inline OKLab math): deterministic **Wu orthogonal bipartitioning initialization → Edge-Weighted OKLab K-Means** (Sobel luminance gradient weights `w = 1 / (1 + alpha * |gradL|)`) → post-clustering merge (`ΔE_OK < 0.04` or cluster area `< 0.4%`) → border-ring (6 px) background cluster detection. Outputs 10–24 clean clusters + `Uint8Array` pixel label map.
  - Reveal Order Presets: **Smart Tempo** (default: background cluster last, anti-spoiler/balanced area curve, creator drag+button reorder) and **Classic** (strict least-frequent to most-frequent OKLab cluster). Visual modes: **Posterized → True Color Crossfade** and **True Color Direct**.
- **Locked Render, Audio & Video Export:**
  - **WebGL2 Fragment Shader** (`RGBA8` original + `R8` label map + `256×1` LUT + 3×3 soft edge feathering) + identical-contract **Canvas 2D fallback**, both driven by pure `drawFrame(tSec)` over `1080×1920` logical canvas with TikTok/Reels/Shorts safe-zone preview guides (hidden during export).
  - **Web Audio API:** Procedural rising harmonic scale chimes + final reveal chord via `AudioContext` (live) and `OfflineAudioContext` (export, sample-accurate A/V sync).
  - **Video Export:** `WebCodecs` + `mediabunny` (`1080×1920`, 30fps CFR default / 60fps toggle, H.264 `avc1` Main→Baseline probe, `latencyMode: 'realtime'`, `Mp4OutputFormat({ fastStart: 'in-memory' })`, lazy `@mediabunny/aac-encoder` polyfill when `!(await canEncodeAudio('aac'))`), `AbortSignal` cancel, `MediaRecorder` fallback when `VideoEncoder` is absent, delivery via `navigator.share({ files })` or `<a download>`.
- **Locked Local Storage & Portability:**
  - **IndexedDB (`idb`)** for saved sessions (`GameSessionRecord`: metadata, WebP image `Blob`, `Uint8Array` label map); **OPFS** only as optional large export scratch buffer; **`localStorage` strictly for tiny UI prefs** (`studio-prefs`).
  - Portable **`.guessgame`** ZIP export/import via `fflate` (`manifest.json` + `image.webp` + `labels.bin`) to protect against Safari's 7-day ITP eviction.
- **Locked Verification:** `Vitest` (unit + deterministic engine/audio/bundle tests) + `Playwright` (E2E smoke, keyboard/accessibility audit, `0` console/page errors, desktop + `375px` mobile screenshots) + `ESLint` + `Prettier` (`prettier-plugin-svelte`).

## 3. Ruled Out (Do Not Re-Propose)
- `localStorage` for images or session history — ~5 MiB UTF-16 limit + 33% Base64 bloat crashes after 1–2 phone photos.
- Cloud uploads / R2 / D1 / share URLs in MVP — explicitly deferred to v2 to preserve zero-cost, zero-moderation, "Nothing Uploaded" privacy.
- Live rooms (`trystero` / Durable Objects) — single-player creator video workflow only in MVP.
- `mp4-muxer` / `webm-muxer` — deprecated by their author in favor of `mediabunny`.
- `ffmpeg.wasm` — ~31 MB WASM download, slow CPU encode, requires `COOP`/`COEP` headers that break iOS/Android workers.
- `MediaRecorder` as primary exporter — VFR drift, background tab freezes, missing MP4 in Firefox, fMP4 duration bugs.
- `COOP` / `COEP` HTTP headers — unnecessary without `SharedArrayBuffer` and harmful to embedded assets.
- WebGPU primary renderer — Safari 27 returns stale/black `VideoFrame`s from WebGPU canvases during WebCodecs capture.
- Legacy quantizers (`quantize`, `rgbquant`, `image-q`) or GPL `libimagequant-wasm` — abandoned/non-OKLab or GPL license trap.
- Client/server AI models (`Transformers.js`, `BiRefNet`, `RMBG-2.0`, `WebNN`) — mobile Safari hangs, Origin Trial disabled, NC/AGPL licenses, out of MVP scope.
- Cloudflare Pages & `wrangler.jsonc` — Pages is in maintenance mode; `cf` 1.0 + `@cloudflare/vite-plugin@2.x` + `cloudflare.config.ts` is the target toolchain.
- AI slop UI tropes (`#0F172A` slate + `#EC4899` pink + `Inter`, cream/terracotta, identical SaaS rounded cards, ALL-CAPS eyebrows, `→` arrows, emoji UI icons).

## 4. Strict File Scope
- **Create:**
  - Root & Config: `.gitignore`, `.prettierrc`, `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `vite.config.ts`, `cloudflare.config.ts`, `eslint.config.js`, `vitest.config.ts`, `playwright.config.ts`, `index.html`, `public/_headers`, `public/manifest.webmanifest`
  - Styles: `src/styles/tokens.css`, `src/styles/app.css`
  - Engine (Pure TS, zero DOM): `src/engine/types.ts`, `src/engine/oklab.ts`, `src/engine/quantize.ts`, `src/engine/ordering.ts`, `src/engine/timeline.ts`, `src/engine/worker.ts`, `src/engine/worker-client.ts`, `src/engine/sample-image.ts`
  - Render: `src/render/types.ts`, `src/render/stage-composer.ts`, `src/render/webgl2-renderer.ts`, `src/render/canvas2d-renderer.ts`
  - Audio: `src/audio/sound-engine.ts`
  - Export: `src/export/video-exporter.ts`
  - Storage: `src/storage/db.ts`, `src/storage/bundle.ts`, `src/storage/prefs.ts`
  - State & UI: `src/state/studio.svelte.ts`, `src/main.ts`, `src/App.svelte`, `src/ui/SessionRail.svelte`, `src/ui/StageViewport.svelte`, `src/ui/InspectorPanel.svelte`, `src/ui/SwatchOrderList.svelte`, `src/ui/ExportModal.svelte`
  - Tests: `tests/unit/oklab.test.ts`, `tests/unit/quantize.test.ts`, `tests/unit/ordering.test.ts`, `tests/unit/timeline.test.ts`, `tests/unit/bundle.test.ts`, `tests/unit/sound-engine.test.ts`, `tests/e2e/studio-smoke.spec.ts`
- **Reference Only (Do Not Edit):**
  - `design-system/guess-image/MASTER.md`
  - `docs/plans/active/01-mvp-foundation.md`
- **Do Not Touch:**
  - `C:\Users\SEMIH\.gemini\config\plugins\repo-harness\*`

## 5. Exact Contracts, Schemas & Symbols

### 5.1 Core Engine & Timeline Contracts (`src/engine/types.ts`)
```ts
export type RevealCurveMode = 'smart' | 'classic';
export type VisualStyleMode = 'posterize-to-true' | 'true-direct';
export type SafeZonePreset = 'none' | 'tiktok' | 'reels' | 'shorts' | 'universal';

export interface ColorCluster {
  id: number;            // Stable cluster ID 0..K-1
  oklab: [number, number, number];
  rgb: [number, number, number]; // 0..255 sRGB centroid
  hex: string;           // Uppercase #RRGGBB
  pixelCount: number;    // Analysis pixel count
  areaRatio: number;     // 0..1 fraction of total pixels
  isBackground: boolean; // Detected border-ring dominant cluster
}

export interface QuantizeOptions {
  targetClusters: number;     // Default 14 (clamped 6..24)
  minDeltaE: number;          // Default 0.04 in OKLab
  minAreaRatio: number;       // Default 0.004 (0.4%)
  edgeWeightAlpha: number;    // Default 4.0 (Sobel gradient suppression)
}

export interface QuantizedImage {
  width: number;              // Working image width (even, <= 1080)
  height: number;             // Working image height (even, <= 1920)
  clusters: ColorCluster[];   // Unordered raw clusters indexed by id
  labelMap: Uint8Array;       // Length width * height; each byte = ColorCluster.id
  backgroundClusterId: number;
}

export interface PlaybackConfig {
  curveMode: RevealCurveMode;
  visualStyle: VisualStyleMode;
  orderedClusterIds: number[]; // Current reveal order (front = step 0, back = last)
  totalDurationSec: number;    // Default 18 (range 8..34)
  finalHoldSec: number;        // Default 2.0 (full original image hold at end)
  stepTransitionSec: number;   // Default 0.28 (fade-in per color step)
  headlineText: string;        // Optional stage prompt (max 80 chars)
  showStepCounter: boolean;
  soundEnabled: boolean;
}

export interface FrameEvalState {
  tSec: number;
  activeStepIndex: number;     // -1 before step 0, 0..N-1 during reveal
  revealedCount: number;       // 0..N
  stepAlphas: Float32Array;    // Length = max cluster id + 1, values 0..1
  trueColorBlend: number;      // 0 = posterized centroid, 1 = true original photo
}
```

### 5.2 Worker Protocol (`src/engine/worker.ts` & `worker-client.ts`)
```ts
export type WorkerRequest =
  | { type: 'analyze'; jobId: string; imageBlob: Blob; options: QuantizeOptions };

export type WorkerResponse =
  | { type: 'progress'; jobId: string; stage: 'decoding' | 'quantizing' | 'labeling'; ratio: number }
  | {
      type: 'done';
      jobId: string;
      width: number;
      height: number;
      workingWebpBlob: Blob;
      workingRgba: ArrayBuffer;   // Transferable RGBA8 buffer (length = width * height * 4)
      labelMap: ArrayBuffer;      // Transferable Uint8Array buffer (length = width * height)
      clusters: ColorCluster[];
      backgroundClusterId: number;
      defaultSmartOrder: number[];
      defaultClassicOrder: number[];
    }
  | { type: 'error'; jobId: string; code: 'DECODE_FAILED' | 'QUANTIZE_FAILED' | 'OOM'; message: string };
```

### 5.3 Renderer & Exporter Contracts (`src/render/types.ts` & `src/export/video-exporter.ts`)
```ts
export interface StageRenderer {
  readonly kind: 'webgl2' | 'canvas2d';
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  setSource(params: {
    width: number;
    height: number;
    originalRgba: Uint8ClampedArray;
    labelMap: Uint8Array;
    clusters: ColorCluster[];
  }): void;
  drawFrame(frame: FrameEvalState, config: PlaybackConfig, safeZone: SafeZonePreset): void;
  dispose(): void;
}

export interface ExportOptions {
  fps: 30 | 60;
  width: 1080;
  height: 1920;
  bitrateBps: number; // 8_000_000 (30fps) | 12_000_000 (60fps)
  signal?: AbortSignal;
  onProgress?: (progress: { phase: 'audio' | 'video' | 'muxing'; ratio: number }) => void;
}
```

### 5.4 Storage & `.guessgame` Bundle Contracts (`src/storage/db.ts` & `src/storage/bundle.ts`)
```ts
export interface GameSessionRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
  imageWebp: Blob;
  labelMap: Uint8Array;
  clusters: ColorCluster[];
  backgroundClusterId: number;
  playback: PlaybackConfig;
}

export interface GuessGameManifest {
  formatVersion: 1;
  title: string;
  createdAt: number;
  width: number;
  height: number;
  clusters: ColorCluster[];
  backgroundClusterId: number;
  playback: PlaybackConfig;
}
// .guessgame ZIP layout: manifest.json + image.webp + labels.bin
```

### 5.5 Cloudflare & Vite Config Skeletons
```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  plugins: [svelte(), tailwindcss(), cloudflare()],
});
```
```ts
// cloudflare.config.ts
import { defineConfig } from 'cf/config';

export default defineConfig({
  worker: {
    name: 'guess-image',
    compatibilityDate: '2026-12-08',
    assets: {
      notFoundHandling: 'single-page-application',
    },
  },
});
```
```text
# public/_headers (Static assets ONLY — NEVER add COOP/COEP)
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'

/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

### 5.6 Required `package.json` Scripts
- `dev`: `vite`
- `build`: `vite build`
- `preview`: `vite preview`
- `typecheck`: `svelte-check --tsconfig ./tsconfig.json`
- `lint`: `eslint .`
- `format:check`: `prettier --check .`
- `test:unit`: `vitest run`
- `test:e2e`: `playwright test`
- `verify`: `pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm format:check; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm test:unit; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm build` (or cross-platform JS/npm script runner so `pnpm verify` works identically on PowerShell and bash, e.g., using `pnpm run lint && ...` inside `package.json` `"scripts"` where npm/pnpm executes via shell or `npm-run-all2` / small `scripts/verify.mjs` node script — prefer a 15-line zero-dep Node runner `node -e` or `scripts/`? Actually keep root clean or inline `pnpm lint && pnpm format:check && ...` — wait: npm/pnpm scripts on Windows run via `cmd.exe` which DOES support `&&`! Verify this in Commit 1!).

## 6. Atomic Commit Sequence
- [x] **Commit 1:** `chore(init): scaffold Vite 8 + Svelte 5 + Tailwind v4 + Cloudflare static assets`
  - Files: `.gitignore`, `.prettierignore`, `.prettierrc`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `svelte.config.js`, `tsconfig.json`, `vite.config.ts`, `cloudflare.config.ts`, `eslint.config.js`, `vitest.config.ts`, `playwright.config.ts`, `index.html`, `public/_headers`, `public/manifest.webmanifest`, `src/main.ts`, `src/App.svelte`
  - Work: Pre-flight check `node -v >= 22.18.0`; `git init -b main`; install dependencies (`typescript@^6.0.0`, `workerd` build approved via `pnpm-workspace.yaml`); verify TS + `svelte-check` + `eslint` compatibility.
  - Proof: `pnpm lint; pnpm format:check; pnpm typecheck; pnpm build`
- [x] **Commit 2:** `feat(design): add 3-layer studio design tokens and base layout shell`
  - Files: `src/styles/tokens.css`, `src/styles/app.css`, `index.html`, `src/App.svelte`
  - Work: Encode all Primitive → Semantic → Component tokens from `design-system/guess-image/MASTER.md`; configure `Instrument Sans` + `JetBrains Mono` fonts, `color-scheme: dark`, `:focus-visible`, `prefers-reduced-motion`, `tabular-nums`, and 3-column desktop / tabbed mobile shell skeleton.
  - Proof: `pnpm lint; pnpm typecheck; pnpm build`
- [x] **Commit 3:** `feat(engine): implement OKLab Wu+KMeans quantizer, ordering curves, timeline and Web Worker`
  - Files: `src/engine/types.ts`, `src/engine/oklab.ts`, `src/engine/quantize.ts`, `src/engine/ordering.ts`, `src/engine/timeline.ts`, `src/engine/worker.ts`, `src/engine/worker-client.ts`, `src/engine/sample-image.ts`, `tests/unit/oklab.test.ts`, `tests/unit/quantize.test.ts`, `tests/unit/ordering.test.ts`, `tests/unit/timeline.test.ts`
  - Work: Pure TS perceptual pipeline + Worker serialized queue with `createImageBitmap` downsampling and `.close()` cleanup; unit tests explicitly verify deterministic Wu seed, anti-aliased edge suppression on synthetic logo, micro-cluster merging, border-ring background detection, smart vs classic ordering, and `evaluateTimeline(tSec)` frame determinism.
  - Proof: `pnpm test:unit`
- [x] **Commit 4:** `feat(storage): add IndexedDB session persistence, prefs and .guessgame bundle codec`
  - Files: `src/storage/db.ts`, `src/storage/bundle.ts`, `src/storage/prefs.ts`, `tests/unit/bundle.test.ts`
  - Work: `idb` database (`sessions` store), safe UI pref wrapper (`localStorage`), `.guessgame` ZIP encoder/decoder with strict `GuessGameManifest` validation and malformed-archive rejection tests.
  - Proof: `pnpm test:unit`
- [x] **Commit 5:** `feat(audio): add procedural Web Audio live and offline synthesis engine`
  - Files: `src/audio/sound-engine.ts`, `tests/unit/sound-engine.test.ts`
  - Work: Pentatonic ascending step tones mapped to cluster steps + climax reveal chord; live `AudioContext` scheduler + deterministic `OfflineAudioContext` `AudioBuffer` renderer matching `PlaybackConfig`.
  - Proof: `pnpm test:unit`
- [x] **Commit 6:** `feat(render): implement WebGL2 shader and Canvas 2D fallback 9:16 stage composer`
  - Files: `src/render/types.ts`, `src/render/stage-composer.ts`, `src/render/webgl2-renderer.ts`, `src/render/canvas2d-renderer.ts`
  - Work: WebGL2 fragment shader (`u_original`, `u_labelMap`, `u_revealLUT`, 3×3 feathering, posterize→true-color crossfade) + Canvas 2D fallback with parity; `StageComposer` rendering 1080×1920 artwork inside universal safe-zone (`X: 120..780`, `Y: 288..1248`) with headline, `tabular-nums` step counter, palette bar, and preview-only TikTok/Reels/Shorts safe-zone guides.
  - Proof: `pnpm typecheck; pnpm test:unit; pnpm build`
- [x] **Commit 7:** `feat(ui): build studio stage, swatch reorder editor, safe-zones and clean presentation mode`
  - Files: `src/state/studio.svelte.ts`, `src/App.svelte`, `src/ui/SessionRail.svelte`, `src/ui/StageViewport.svelte`, `src/ui/InspectorPanel.svelte`, `src/ui/SwatchOrderList.svelte`
  - Work: Wire Svelte 5 runes store (`$state`/`$derived`), empty-state dropzone + `Ctrl+V` clipboard paste (never blocking input paste) + "Örnek Görselle Dene", swatch list with drag-and-drop AND WCAG-compliant Up/Down + Background buttons, Clean Presentation mode (`Wake Lock`, safe `requestFullscreen` guard for iPhone Safari, keyboard shortcuts `Space`/`R`/`G`/`H`/`F`/`ArrowLeft`/`ArrowRight`), `.guessgame` export/import, and Safari 7-day backup notice. Strictly follows `MASTER.md`.
  - Proof: `pnpm lint; pnpm typecheck; pnpm build`
- [x] **Commit 8:** `feat(export): add deterministic WebCodecs + mediabunny 1080x1920 MP4 exporter with fallback`
  - Files: `src/export/video-exporter.ts`, `src/ui/ExportModal.svelte`, `src/ui/InspectorPanel.svelte`
  - Work: Offline frame-by-frame loop feeding `mediabunny` `CanvasSource` + `OfflineAudioContext` `AudioBufferSource` (`Mp4OutputFormat({ fastStart: 'in-memory' })`, `avc1.4d002a` → `avc1.42002a` probe, `latencyMode: 'realtime'`, lazy `@mediabunny/aac-encoder`), `AbortSignal` cancellation, `MediaRecorder` / presentation fallback when `VideoEncoder` unavailable, `navigator.share({ files })` + `<a download>`.
  - Proof: `pnpm lint; pnpm typecheck; pnpm test:unit; pnpm build`
- [x] **Commit 9:** `test(e2e): add Playwright smoke, accessibility, mobile viewport and anti-slop visual verification`
  - Files: `tests/e2e/studio-smoke.spec.ts`
  - Work: End-to-end verification in headless Chromium against `vite preview` / `cf`: load sample image → verify color quantization swatches → play/scrub timeline → reorder swatch via keyboard Up/Down button → toggle safe-zone & Clean Presentation mode → export/re-import `.guessgame` → trigger MP4 export smoke (or verify capability-guarded export flow) → assert `0` console/page errors and capture desktop (`1440×900`) + mobile (`375×812`) screenshots for visual inspection. Also verify `pnpm cf build` / `cf deploy --dry-run` (if `cf` supports dry-run without login).
  - Proof: `pnpm verify; pnpm test:e2e`
- [x] **Final Phase:** Run `setup-repo-harness` (`AGENTS.md`, `docs/NOW.md`, `docs/ARCHITECTURE.md`, `.agents/skills/`, `.githooks/`, `.github/workflows/ci.yml`), archive plan to `docs/plans/archive/01-mvp-foundation.md`, create public GitHub repository `guess-image` and push `main`, then deploy live via `cf deploy` and run live smoke E2E.

## 7. Pitfalls & Platform Guardrails
1. **Node.js Version Gate (`>= 22.18.0`):** `cf` CLI refuses or fails on Node `22.12.0`. Verify `node -v` at the very start of execution before `pnpm install`.
2. **TypeScript 7.0 vs `svelte-check` / `typescript-eslint` Peer Compatibility:** TypeScript 7.0 (`tsgo`) shipped without a legacy JS programmatic API (restored in 7.1 RC). In Commit 1, install and immediately test `pnpm typecheck` (`svelte-check`) and `pnpm lint` (`eslint`). If `svelte-check` or `eslint` rejects TS 7.0, **do not improvise**: hand back via `enter_plan_mode` (or adopt TS 5.8/6.x / TS 7.1 RC explicitly after approval).
3. **Safari 27 WebCodecs Quirks:** Always set `latencyMode: 'realtime'` on `VideoEncoder` (default `'quality'` can hang `flush()` on Safari 27 H.264) and verify encoded frame count; probe `avc1.4d002a` then `avc1.42002a` via `canEncodeVideo` / `VideoEncoder.isConfigSupported()`.
4. **iPhone Safari Fullscreen Trap:** `Element.prototype.requestFullscreen` is `undefined` on iPhone Safari. Guard with `if (el.requestFullscreen)` and fall back to viewport-filling Clean Stage CSS + `viewport-fit=cover` PWA `standalone` hints.
5. **Safari 7-Day ITP Storage Wipe:** `navigator.storage.persist()` does not exempt Safari tabs from 7-day ITP eviction. Surface a calm, non-intrusive `.guessgame` export + "Ana Ekrana Ekle" notice in `SessionRail.svelte`.
6. **48 MP Smartphone Photo OOM / Jetsam:** Decode + downsample exclusively inside the single serialized Worker via `createImageBitmap(..., { imageOrientation: 'from-image', resizeWidth, resizeHeight })`, and call `.close()` immediately after reading pixel data.
7. **Anti-Aliasing Edge Silhouette Leak:** Unweighted clustering puts anti-aliased boundary blends into frequency-1 clusters, tracing the answer outline on Step 1. Mitigate via Sobel gradient edge-downweighting in K-Means + minimum area merge (`0.4%`) + dedicated unit test on a synthetic anti-aliased shape.
8. **Static `_headers` & `COOP`/`COEP`:** Never add `Cross-Origin-Opener-Policy` or `Cross-Origin-Embedder-Policy`; test CSP carefully so `blob:` Workers, `'wasm-unsafe-eval'` (for `@mediabunny/aac-encoder`), and Google Fonts (`Instrument Sans` / `JetBrains Mono`) load with zero CSP violations.
9. **PowerShell & Line Endings:** Enforce LF (`"endOfLine": "lf"` in `.prettierrc`) and never chain commands with `&&` directly in PowerShell 5.1 tool calls.

## 8. Orchestration & Verification Checkpoints

### Work Packages (WPs)
- **WP-0 (Sequential):** Pre-flight Node >= 22.18 check → Commit 1 (Scaffold + Cloudflare static setup) → Commit 2 (`tokens.css` + `app.css` + base layout shell matching `MASTER.md`).
- **WP-1A, WP-1B, WP-1C (Parallel — Disjoint Files):**
  - **WP-1A:** `src/engine/*` + `tests/unit/{oklab,quantize,ordering,timeline}.test.ts` (Commit 3)
  - **WP-1B:** `src/storage/*` + `tests/unit/bundle.test.ts` (Commit 4)
  - **WP-1C:** `src/audio/*` + `tests/unit/sound-engine.test.ts` (Commit 5)
- **WP-2 (Sequential, depends on WP-1A):** `src/render/*` (WebGL2 + Canvas 2D + `StageComposer`, Commit 6).
- **WP-3 (Sequential, depends on WP-0, WP-1, WP-2):** `src/state/studio.svelte.ts` + `src/ui/{SessionRail,StageViewport,InspectorPanel,SwatchOrderList}.svelte` + `src/App.svelte` (Commit 7).
- **WP-4 (Sequential, depends on WP-2, WP-1C):** `src/export/video-exporter.ts` + `src/ui/ExportModal.svelte` (Commit 8).
- **WP-5 (Sequential, depends on WP-3, WP-4):** `tests/e2e/studio-smoke.spec.ts` + full `pnpm verify` + `pnpm test:e2e` + screenshot visual inspection + `cf build` dry check (Commit 9).

### Mandatory Checkpoint Loop (Producer ≠ Reviewer)
- Every WP Implementer receives explicit file ownership, zero chat history assumptions, exact contracts from Section 5, and exact proof commands.
- After every WP (including every fix pass), dispatch an independent **Read-Only Blind Reviewer** (`EnableWriteTools: false`) returning `VERDICT: PASS` or `VERDICT: BLOCKED (FAIL)` with `BLOCKER / MAJOR / MINOR` findings.
- **UI & Anti-Slop Review Gate (WP-0 Commit 2, WP-3, WP-4, WP-5):** Blind Reviewer MUST audit against `design-system/guess-image/MASTER.md` (`tokens.css` usage, zero hardcoded hex, zero AI slop, `phosphor-svelte` icons only, `tabular-nums`, active Turkish copy) and `web-design-guidelines` (`<button>`, `:focus-visible`, WCAG Up/Down reorder buttons, `prefers-reduced-motion`, zero `transition: all`, paste handling), and inspect Playwright desktop + `375px` screenshots via `read_file` in WP-5.
- On `BLOCKED (FAIL)`, route to a scoped Fix Implementer subagent, then re-verify with Blind Reviewer until `VERDICT: PASS`.
- Final Release Audit: Run full `pnpm verify` + `pnpm test:e2e` + `cf build`, confirm clean `git status` and all Commit 1–9 boxes checked before archiving plan.
