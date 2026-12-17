# Architecture & Engineering Invariants

## Module Boundaries & Data Flow

```mermaid
flowchart TD
  Input["Image Blob / Paste / .guessgame"] --> Worker["src/engine/worker.ts (OKLab Wu + Edge-Weighted K-Means)"]
  Input --> Bundle["src/storage/bundle.ts (.guessgame ZIP via fflate)"]
  Worker --> State["src/state/studio.svelte.ts (Svelte 5 Runes)"]
  Bundle --> State
  State --> DB["src/storage/db.ts (IndexedDB via idb)"]
  State --> Prefs["src/storage/prefs.ts (localStorage UI prefs only)"]
  State --> Timeline["src/engine/timeline.ts (Pure frame evaluation)"]
  Timeline --> Composer["src/render/stage-composer.ts (1080x1920 WebGL2 / Canvas 2D)"]
  Composer --> Preview["src/ui/StageViewport.svelte (Live Preview)"]
  Timeline --> LiveAudio["src/audio/sound-engine.ts (AudioContext)"]
  Timeline --> Exporter["src/export/video-exporter.ts (WebCodecs + mediabunny / MediaRecorder)"]
  Composer --> Exporter
  OfflineAudio["src/audio/sound-engine.ts (OfflineAudioContext)"] --> Exporter
```

## Module Responsibilities

| Module | Responsibility | Key Boundaries |
| :--- | :--- | :--- |
| `src/engine/` | OKLab color conversion, Wu+KMeans clustering, ordering curves, pure timeline evaluator, Web Worker (`worker.ts`, `worker-client.ts`), sample image generator (`sample-image.ts`) | Core math (`oklab.ts`, `quantize.ts`, `ordering.ts`, `timeline.ts`) must never import DOM, UI, storage, or render APIs. Browser-only helpers (`sample-image.ts`, `worker.ts`, `worker-client.ts`) stay isolated from core math. |
| `src/render/` | `StageComposer` (`1080×1920`) driving `webgl2-renderer.ts` and `canvas2d-renderer.ts` | Centered organic 9:16 stage (X: 60..1020 centered at X: 540, organic vertical safe band Y: 200..1520). |
| `src/audio/` | Procedural pentatonic chime synthesis and final reveal chord | `AudioContext` for live playback; deterministic `OfflineAudioContext` for A/V-synced MP4 export. |
| `src/export/` | Offline frame loop to `mediabunny` (`Mp4OutputFormat({ fastStart: 'in-memory' })`) or `MediaRecorder` fallback | Probes H.264 profiles (`avc1.4d002a` -> `avc1.42002a`), lazy-loads `@mediabunny/aac-encoder` only when needed. |
| `src/storage/` | IndexedDB v2 split store (`sessions` metadata + `session-assets` `ArrayBuffer`/labels, typed `StorageError`, `db.ts`), `.guessgame` ZIP codec (`bundle.ts`), tiny UI prefs (`prefs.ts`) | Images and label maps stay in IndexedDB / `.guessgame` only (`listSessions` reads metadata only). |
| `src/state/` & `src/ui/` | Svelte 5 rune state and achromatic graphite studio UI | Strictly follows [`design-system/guess-image/MASTER.md`](../design-system/guess-image/MASTER.md). |

## Hard Engineering Invariants

1. **No Images in `localStorage`:** `localStorage` is strictly limited to tiny UI preferences (`studio-prefs`). Session blobs and label maps belong exclusively in IndexedDB (`idb`) and portable `.guessgame` archives.
2. **No `COOP` / `COEP` Headers:** `public/_headers` must never set `Cross-Origin-Opener-Policy` or `Cross-Origin-Embedder-Policy`. CSP allows `'wasm-unsafe-eval'` for `@mediabunny/aac-encoder` and `blob:` for `worker-src`/`img-src`.
3. **Safari 27 WebCodecs Safety:** Always pass `latencyMode: 'realtime'` and start-only `keyFrameInterval` (`Math.max(60, Math.ceil(totalDurationSec) + 1)`) to `CanvasSource`, and fail explicitly if `encodedVideoPackets === 0` so stale/hung encoders fall back cleanly.
4. **Safari 7-Day ITP Mitigation:** Surface calm `.guessgame` ZIP backup/restore (`fflate`) and PWA install guidance in `SessionRail.svelte`, since `navigator.storage.persist()` does not exempt Safari tabs from 7-day ITP eviction.
5. **Iconography & Design System Enforcement:** Import Phosphor icons exclusively via `phosphor-svelte/lib/*` subpath imports (never barrel import, no emoji icons). Zero hardcoded hex colors in components; use `src/styles/tokens.css`, `tabular-nums`, and no `transition: all`.
6. **48 MP Smartphone Photo Safety:** Decode and downsample images inside the serialized Web Worker via `createImageBitmap(..., { imageOrientation: 'from-image', resizeWidth, resizeHeight })` and call `.close()` immediately after pixel extraction.
7. **Cloudflare Workers Static Assets:** Deploy via `cf` CLI and `cloudflare.config.ts` (`notFoundHandling: 'single-page-application'`). `wrangler.jsonc` is forbidden.
