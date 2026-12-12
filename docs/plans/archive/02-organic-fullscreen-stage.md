# Plan: Organic Full-Screen 9:16 Studio Stage (Zero Safe-Zone Chrome)

## 1. Goal & Non-Goals / Ruled Out

### Goal
- Eliminate all safe-zone preset selection, preview overlay chrome, keyboard shortcuts (`G`), and `defaultSafeZone` storage/state/doc residue across the repository.
- Replace the stage geometry with a single, centered, organic full-screen `1080×1920` studio layout grounded in 2025/2026 organic vertical short-form UI clearances (TikTok, Instagram Reels, YouTube Shorts):
  - **Top clearance:** `STAGE_SAFE_TOP = 200` (`0..199` clear of app header/status/tabs).
  - **Bottom clearance:** `400 px` (`STAGE_SAFE_BOTTOM = 1520`; `1520..1920` clear of organic creator handle, audio pill, and captions).
  - **Horizontal clearance:** symmetric `60 px` side margins (`X: 60..1020`, `width = 960`), centered at `STAGE_CENTER_X = 540`.
- Preserve `fitContain` artwork scaling so puzzle edge clues are never cropped.

### Non-Goals / Ruled Out
- No `cover`-crop mode or aspect-ratio distortion of user images.
- No platform-specific safe-zone dropdowns, overlays, or preview guides.
- No changes to OKLab quantization math (`src/engine/oklab.ts`, `quantize.ts`, `ordering.ts`, `timeline.ts`), audio synthesis (`src/audio/`), or IndexedDB/`.guessgame` bundle schemas (`src/storage/db.ts`, `src/storage/bundle.ts`).
- Preserve all invariants in `docs/ARCHITECTURE.md` and `design-system/guess-image/MASTER.md` (no images in `localStorage`, no `COOP`/`COEP`, `phosphor-svelte/lib/*` subpath icons only, zero hardcoded hex in Svelte components).

---

## 2. Strict File Scope

### Files to Edit
1. `src/engine/types.ts`
2. `src/render/stage-composer.ts`
3. `src/render/types.ts`
4. `src/render/webgl2-renderer.ts`
5. `src/render/canvas2d-renderer.ts`
6. `src/export/video-exporter.ts`
7. `src/storage/prefs.ts`
8. `src/state/studio.svelte.ts`
9. `src/ui/StageViewport.svelte`
10. `tests/unit/stage-composer.test.ts`
11. `tests/unit/video-exporter.test.ts`
12. `tests/unit/bundle.test.ts`
13. `tests/e2e/studio-smoke.spec.ts`
14. `docs/ARCHITECTURE.md`
15. `design-system/guess-image/MASTER.md`
16. `AGENTS.md`
17. `.agents/skills/testing-qa/SKILL.md`
18. `docs/NOW.md` (at archive/completion)

### Files to Create / Move
- `docs/plans/active/02-organic-fullscreen-stage.md` -> moved verbatim to `docs/plans/archive/02-organic-fullscreen-stage.md` upon completion.

### Untouched
- `docs/plans/archive/01-mvp-foundation.md` and all other modules outside the list above.

---

## 3. Pinned Contracts & Layout Geometry

### Render Signatures
- `src/engine/types.ts`: remove `SafeZonePreset`.
- `src/render/types.ts`:
  ```ts
  drawFrame(frame: FrameEvalState, config: PlaybackConfig): void;
  ```
- `StageComposer.compose`:
  ```ts
  compose(
    artworkSurface: CanvasImageSource | null,
    artworkWidth: number,
    artworkHeight: number,
    frame: FrameEvalState,
    config: PlaybackConfig,
  ): void
  ```

### Organic Stage Coordinates (`1080×1920`, `STAGE_CENTER_X = 540`)
- `STAGE_SAFE_TOP = 200`
- `STAGE_SAFE_BOTTOM = 1520`
- `TOP_HUD_MAX_WIDTH = 900`
- Step counter pill: `pillY = 208`, `pillH = 42` (`Y: 208..250`), centered at `X = 540`.
- Headline band:
  - `hasStepCounter === true`: `bandTop = 262`, `bandBottom = 362` (`100 px`; 3 lines step down to `26 px` -> `3 * 31 = 93 <= 100`).
  - `hasStepCounter === false`: `bandTop = 208`, `bandBottom = 324` (`116 px`; 3 lines step down to `30 px` -> `3 * 36 = 108 <= 116`).
- `resolveArtworkBox(hasStepCounter: boolean, hasHeadline: boolean): StageRect`:
  - `ARTWORK_BOX_NO_HUD = { x: 60, y: 212, width: 960, height: 1200 }`
  - `ARTWORK_BOX_COUNTER_ONLY = { x: 60, y: 272, width: 960, height: 1140 }`
  - `ARTWORK_BOX_HEADLINE_ONLY = { x: 60, y: 344, width: 960, height: 1068 }`
  - `ARTWORK_BOX_COUNTER_AND_HEADLINE = { x: 60, y: 380, width: 960, height: 1032 }`
- Palette strip: `maxStripWidth = 900`, `swatchW` clamped `16..50`, `swatchH = 38`, `baseY = 1436` (active swatch `1432`, bottom `1474`), centered at `X = 540`.
- Progress bar: `barW = 680`, `barH = 6`, `barY = 1496` (`Y: 1496..1502`), centered at `X = 540`.

### Prefs Compatibility (`src/storage/prefs.ts`)
- Remove `defaultSafeZone` from `StudioPrefs` and `DEFAULT_STUDIO_PREFS`.
- `normalizePrefs` picks only `{ defaultFps, soundEnabled, safariNoticeDismissed }`, silently ignoring any legacy `defaultSafeZone` field in existing `localStorage` data.

---

## 4. Work Packages, Blind Review Gates & Proof Commands

- **WP-1 (Render & Export Implementer):** `src/engine/types.ts`, `src/render/stage-composer.ts`, `src/render/types.ts`, `src/render/webgl2-renderer.ts`, `src/render/canvas2d-renderer.ts`, `src/export/video-exporter.ts`, `tests/unit/stage-composer.test.ts`, `tests/unit/video-exporter.test.ts`.
  - Proof: `pnpm exec vitest run tests/unit/stage-composer.test.ts tests/unit/video-exporter.test.ts`
- **WP-2 (State, UI & Docs Implementer):** `src/storage/prefs.ts`, `src/state/studio.svelte.ts`, `src/ui/StageViewport.svelte`, `tests/unit/bundle.test.ts`, `tests/e2e/studio-smoke.spec.ts`, `docs/ARCHITECTURE.md`, `design-system/guess-image/MASTER.md`, `AGENTS.md`, `.agents/skills/testing-qa/SKILL.md`.
  - Proof: `pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm test:unit`
- **Gate 1 (Read-only Code & Residue Blind Reviewer):** Zero safe-zone residue across repo (excluding `docs/plans/archive/`), organic geometry invariants, and architecture/design-system compliance. Loop `Fix -> Re-Review` until `VERDICT: PASS`.
- **Gate 2 (QA & E2E Verifier):** Prettier formatting on changed files, `pnpm verify`, `pnpm test:e2e`, `pnpm exec cf build`.
- **Gate 3 (Read-only Visual & Release Blind Reviewer):** Inspect `test-results/qa/qa-desktop-loaded.png` and `test-results/qa/qa-mobile-loaded.png` via `read_file` + `git diff --stat`. Loop until `VERDICT: PASS`.
- **Release (Orchestrator):** Archive plan, update `docs/NOW.md`, re-run `pnpm verify`, commit (`refactor(stage): replace safe-zone presets with organic fullscreen layout`), push `origin/main` (no `--no-verify`).
