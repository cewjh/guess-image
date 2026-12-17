# Plan: IndexedDB Resilience & Anti-Bloat Storage Layer

## 1. Goal & Non-Goals / Ruled Out

### Goal
Harden `guess-image`'s client-side IndexedDB persistence (`idb` v8) along two strict boundaries:
1. **User / Environment-Caused Failures (Inform & Guide — Never Auto-Intervene):** Accurately classify and surface `QuotaExceededError`, `SecurityError` / disabled storage, multi-tab `blocked` / `VersionError`, and corrupted-record errors with actionable Turkish guidance while keeping the active session safe in memory. Never silently swallow write errors, never display false success toasts after failed saves, and never auto-delete user sessions.
2. **App-Caused / Preventable Risks (Prevent Proactively Without Overengineering):**
   - Eliminate ~99% write amplification and disk bloat by splitting `DB_VERSION = 2` into lightweight metadata (`sessions`, ~3 KB) and heavy binary payloads (`session-assets`, ~2 MB).
   - Store image binaries as `ArrayBuffer` + `imageMime` (with backward-compatible legacy `Blob` reads) to avoid Safari/WebKit `UnknownError` / `WebKitBlobResource` failures.
   - Remove unused `imageWebp` from `StudioSessionSummary` so `listSessions()` reads only lightweight metadata.
   - Add single automatic reconnect-retry on transient `InvalidStateError` (connection closing / tab wakeup / `blocking`), bounded `blocked` timeout, and per-record corruption isolation in `listSessions()`.
   - Flush pending debounced metadata saves on `visibilitychange` (`hidden`) and `pagehide` (preserving bfcache; never `beforeunload`).
   - Add passive `navigator.storage.estimate()` high-usage warning (post-save only, >=85%) and one-time silent `navigator.storage.persist()` request on first successful save.

### Non-Goals / Ruled Out (Anti-Overengineering)
- **No background schedules, `setInterval`, cron jobs, or TTL auto-eviction:** Saved sessions are user-authored projects, not disposable cache.
- **No manual copy-on-compaction DB recreation:** Splitting metadata from immutable binary assets eliminates write amplification at the root.
- **No `BroadcastChannel` live multi-tab sync:** Single-canvas local studio only needs clean `blocked` / `blocking` lifecycle handling.
- **No continuous quota polling or heavy storage dashboard UI.**
- **No new npm dependencies (no `fake-indexeddb`):** Use deterministic Node unit tests with clean dependency/mock boundaries plus real Chromium IndexedDB verification via existing Playwright E2E.
- **Preserve all repository invariants (`docs/ARCHITECTURE.md`, `design-system/guess-image/MASTER.md`):**
  - No images in `localStorage` (`src/storage/prefs.ts` stays tiny UI prefs only).
  - No `COOP` / `COEP` headers.
  - Pure `src/engine/` math untouched.
  - `phosphor-svelte/lib/*` subpath icon imports only, semantic CSS tokens from `src/styles/tokens.css`, zero hardcoded hex, zero `transition: all`, zero emoji icons.

---

## 2. Strict File Scope

### Files to Edit
1. `vitest.config.ts` (enable Svelte 5 rune compilation for `.svelte.ts` unit tests while keeping default Node env)
2. `src/storage/db.ts`
3. `src/state/studio.svelte.ts`
4. `src/ui/SessionRail.svelte`
5. `tests/e2e/studio-smoke.spec.ts`
6. `docs/ARCHITECTURE.md` (briefly document v2 metadata/assets split & storage error taxonomy)
7. `docs/NOW.md` (at archive/completion)

### Files to Create / Move
1. `tests/unit/db.test.ts` (new — IndexedDB error classification, retry, v1→v2 upgrade, `ArrayBuffer`/legacy `Blob`, corruption isolation, `estimate`/`persist`)
2. `tests/unit/prefs.test.ts` (new — `localStorage` unavailable/quota/corrupt JSON resilience)
3. `tests/unit/studio-storage.test.ts` (new — `StudioState` storage error routing, no false success toast, metadata vs full save, `visibilitychange`/`pagehide` flush)
4. `docs/plans/active/03-indexeddb-resilience.md` -> moved verbatim to `docs/plans/archive/03-indexeddb-resilience.md` upon completion.

### Untouched
- `src/engine/*`, `src/render/*`, `src/audio/*`, `src/export/*`, `src/storage/bundle.ts`, `src/storage/prefs.ts` (verified clean; only add unit tests for it), `package.json`, `public/_headers`, `cloudflare.config.ts`, `docs/plans/archive/*`.

---

## 3. Pinned Contracts & Schemas

### 3.1 Error Taxonomy (`src/storage/db.ts`)
```ts
export type StorageErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'UNAVAILABLE'
  | 'VERSION_MISMATCH'
  | 'BLOCKED'
  | 'ABORTED'
  | 'CORRUPT'
  | 'UNKNOWN';

export class StorageError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, options?: ErrorOptions);
}

/** Backward-compatible subclass for UNAVAILABLE storage contexts. */
export class StorageUnavailableError extends StorageError {
  override readonly code = 'UNAVAILABLE' as const;
}
```
- `classifyIndexedDbError(error: unknown): StorageError`:
  - Returns `error` directly if `error instanceof StorageError`.
  - Walks `error` and `.cause` (max depth 3) to inspect `name` and `message`:
    - `QuotaExceededError`, `NS_ERROR_DOM_QUOTA_REACHED`, or `AbortError` whose cause/message indicates quota (`quota`, `disk`, `storage full`, `space`) -> `QUOTA_EXCEEDED`.
    - `SecurityError`, `NotAllowedError` -> `UNAVAILABLE`.
    - `VersionError` -> `VERSION_MISMATCH`.
    - `AbortError` (non-quota) -> `ABORTED`.
    - Everything else -> `UNKNOWN`.
- `isConnectionClosedError(error: unknown): boolean`:
  - Matches `InvalidStateError` or `TransactionInactiveError` (or messages matching closing/terminated connection) for the single reconnect-retry path.

### 3.2 IndexedDB Schema v2 & Safe v1 -> v2 Migration (`src/storage/db.ts`)
- Constants:
  - `DB_NAME = 'guess-image-db'`
  - `DB_VERSION = 2`
  - `SESSIONS_STORE = 'sessions'`
  - `SESSION_ASSETS_STORE = 'session-assets'`
  - `UPDATED_AT_INDEX = 'by-updated'`
  - `OPEN_BLOCKED_TIMEOUT_MS = 4000`
- Stored record shapes:
  ```ts
  export interface SessionMetadataRecord {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    width: number;
    height: number;
    clusters: ColorCluster[];
    backgroundClusterId: number;
    playback: PlaybackConfig;
  }

  export interface SessionAssetRecord {
    id: string;
    imageBytes?: ArrayBuffer;
    imageMime?: string;
    imageBlob?: Blob; // Legacy v1-migrated records only; read-supported, never newly written
    labelMap: Uint8Array;
  }
  ```
- Public types:
  - `GameSessionRecord` remains unchanged (`imageWebp: Blob`, `labelMap: Uint8Array`, etc.) so `src/storage/bundle.ts` and `StudioState` consumers remain clean.
  - `StudioSessionSummary` omits unused `imageWebp`:
    ```ts
    export interface StudioSessionSummary {
      id: string;
      title: string;
      createdAt: number;
      updatedAt: number;
      width: number;
      height: number;
      clusterCount: number;
    }
    ```
  - `StorageEstimate`:
    ```ts
    export interface StorageEstimate {
      usageBytes: number;
      quotaBytes: number;
      ratio: number;
    }
    ```
- **CRITICAL Migration Invariant (`upgrade(db, oldVersion, _newVersion, tx)`):**
  - **NEVER** `await blob.arrayBuffer()` or any non-IDB Promise inside `upgrade` (would auto-commit the `versionchange` transaction and throw `TransactionInactiveError`).
  - Create `sessions` store (+ `by-updated` index) if absent; create `session-assets` store (`keyPath: 'id'`) if absent.
  - When `oldVersion > 0 && oldVersion < 2`: iterate `tx.objectStore(SESSIONS_STORE)` cursor using IDB operations only; if a legacy v1 record contains `imageWebp` or `labelMap`, write `{ id, imageBlob: rec.imageWebp, labelMap: rec.labelMap }` into `session-assets` and `cursor.update(...)` the stripped metadata record in `sessions`.
- **Public API (`src/storage/db.ts`):**
  - `saveSession(record: GameSessionRecord): Promise<void>` — converts `record.imageWebp.arrayBuffer()` **before** opening the IDB transaction, then atomically writes metadata + `{ id, imageBytes, imageMime, labelMap }` across `[SESSIONS_STORE, SESSION_ASSETS_STORE]`.
  - `updateSessionMetadata(record: SessionMetadataRecord): Promise<void>` — writes **only** `SESSIONS_STORE` (~3 KB), avoiding binary write amplification.
  - `listSessions(): Promise<StudioSessionSummary[]>` — reads only `SESSIONS_STORE` via `by-updated` (`prev`), skips malformed/corrupt records without failing the whole list.
  - `getSession(id: string): Promise<GameSessionRecord | undefined>` — single `readonly` tx over `[SESSIONS_STORE, SESSION_ASSETS_STORE]`; reconstructs `Blob` from `imageBytes`+`imageMime` (or legacy `imageBlob`), validates `width > 0`, `height > 0`, `labelMap instanceof Uint8Array`, `labelMap.byteLength === width * height`, and non-empty image; throws `StorageError('CORRUPT', ...)` on mismatch/missing asset.
  - `deleteSession(id: string): Promise<void>` — atomically deletes from both stores.
  - `clearAllSessions(): Promise<void>` — atomically clears both stores.
  - `getStorageEstimate(): Promise<StorageEstimate | null>` — safe wrapper around `navigator.storage.estimate()`.
  - `requestPersistentStorage(): Promise<boolean>` — silent safe wrapper around `navigator.storage.persisted()` / `persist()`.
  - `openDB` lifecycle: `blocked` sets a bounded timer (`OPEN_BLOCKED_TIMEOUT_MS`) that rejects with `StorageError('BLOCKED', ...)`; `blocking` closes `db` and clears `dbPromise`; `terminated` clears `dbPromise`.
  - `withDbRetry(fn)` retries **once** on `isConnectionClosedError(err)` after resetting `dbPromise = null`.

### 3.3 State & UI Contract (`src/state/studio.svelte.ts`, `src/ui/SessionRail.svelte`)
- `StudioState` reactive storage fields:
  ```ts
  export type StorageWarningKind = StorageErrorCode | 'QUOTA_HIGH';

  export interface StorageWarningState {
    kind: StorageWarningKind;
    severity: 'warn' | 'danger';
    message: string;
  }
  ```
  - `storageWarning = $state<StorageWarningState | null>(null)`
  - `hasUnsavedChanges = $state(false)`
  - `private assetPersistedSessionId: string | null = null`
  - `private persistenceRequested = false`
- Write routing:
  - Full binary + metadata writes (`saveSession`): `analyzeAndApplyBlob`, `reanalyzeClusters`, `importBundle`, or any scheduled save when `this.assetPersistedSessionId !== this.sessionId`.
  - Lightweight metadata-only writes (`updateSessionMetadata`): debounced edits (`updatePlayback`, `setVisualStyle`, `setCurveMode`, `reorderSwatch`, `markBackground`) once the session's asset is already persisted.
  - `persistActiveSessionNow(mode: 'full' | 'metadata' = 'full'): Promise<boolean>` returns `true` only on successful write; callers suppress success toasts if `false`.
  - Passive quota check after `saveSession`: calls `getStorageEstimate()` once; if `ratio >= 0.85`, sets calm `QUOTA_HIGH` warning with rounded percentage.
  - Silent persistence request: on first successful `saveSession`, calls `void requestPersistentStorage()` once per tab lifetime.
  - Lifecycle flush: in `init()`, register `document.addEventListener('visibilitychange', ...)` (when `visibilityState === 'hidden'`) and `window.addEventListener('pagehide', ...)` to flush pending debounced saves (`void this.flushScheduledSave()`); clean up both in `dispose()`.
- User-facing Turkish messages (clear cause + user action, no auto-deletion):
  - `QUOTA_EXCEEDED`: `'Tarayıcı depolama alanı dolu. Kaydetmek için eski oturumlardan silin veya çalışmayı .guessgame olarak indirin.'` (`severity: 'danger'`, sets both `storageWarning` and `errorMessage` so mobile users also see it).
  - `UNAVAILABLE`: `'Bu pencerede tarayıcı depolaması kapalı. Çalışma yalnızca bu sekmede tutulur; saklamak için .guessgame indirin.'` (`severity: 'warn'`, sets `storageWarning` + one-time toast).
  - `BLOCKED` / `VERSION_MISMATCH`: `'Uygulama başka bir sekmede açık olduğu için veritabanı güncellenemiyor. Diğer sekmeleri kapatıp sayfayı yenileyin.'` (`severity: 'danger'`, sets `storageWarning` + `errorMessage`).
  - `CORRUPT`: `'Seçilen oturum verisi bozulmuş. Oturumu silip varsa .guessgame yedeğinden yeniden içe aktarın.'`
  - `ABORTED` / `UNKNOWN`: `'Oturum tarayıcıya kaydedilemedi. Tekrar deneyin veya yedek için .guessgame indirin.'`
- `SessionRail.svelte`:
  - Display a compact, calm status card above the Safari notice when `studio.storageWarning` is non-null, using `WarningCircle` (`phosphor-svelte/lib/WarningCircle`), `border-danger`/`text-danger` or `border-warn`/`text-warn` tokens from `src/styles/tokens.css`, `tabular-nums`, zero hardcoded hex, zero `transition: all`.

---

## 4. Work Packages, Subagent Orchestration & Verification Gates

Execution strictly follows `.agents/skills/orchestrate-work/SKILL.md` (**Producer != Reviewer**). All Windows commands use PowerShell 5.1 syntax (`;` and `$LASTEXITCODE`, never `&&` or `||`).

### WP-1: Storage Layer & Storage Unit Tests (Implementer Subagent)
- **File ownership:** `src/storage/db.ts`, `tests/unit/db.test.ts`, `tests/unit/prefs.test.ts`.
- **Deliverables:**
  - Implement `StorageError`, `classifyIndexedDbError`, v2 schema (`sessions` + `session-assets`), safe v1->v2 migration (zero non-IDB awaits inside `upgrade`), `ArrayBuffer`+`imageMime` writes with legacy `Blob` reads, `updateSessionMetadata`, 1x reconnect-retry, `blocked` timeout, corruption skipping/validation, `getStorageEstimate`, `requestPersistentStorage`.
  - Comprehensive unit tests in `tests/unit/db.test.ts` (mocked `idb` / injectable opener covering every `StorageErrorCode`, `AbortError` with quota cause, `blocked` timeout, `InvalidStateError` 1x retry success + double-failure, v1->v2 upgrade record migration, `ArrayBuffer` & legacy `Blob` readback, corrupt record isolation in `listSessions` & `getSession`, `estimate`/`persist`) and `tests/unit/prefs.test.ts` (corrupt JSON, missing/throwing `localStorage`, quota error on `setItem`).
- **Proof command:**
  `pnpm exec vitest run tests/unit/db.test.ts tests/unit/prefs.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm typecheck`

### Gate 1: WP-1 Blind Review (Read-Only Subagent, `EnableWriteTools: false`)
- Audit `src/storage/db.ts`, `tests/unit/db.test.ts`, `tests/unit/prefs.test.ts` for:
  - Zero non-IDB awaits inside `upgrade` or active transactions (buffer read happens before tx opens).
  - Exact error taxonomy & no silent catch blocks.
  - Backward compatibility with v1 records and `bundle.ts`.
  - No overengineering or new dependencies.
- Output `VERDICT: PASS` or `VERDICT: BLOCKED` -> loop `Fix Implementer -> Blind Reviewer` until `PASS`.

### WP-2: StudioState, SessionRail UI, State Tests & E2E (Implementer Subagent)
- **File ownership:** `src/state/studio.svelte.ts`, `src/ui/SessionRail.svelte`, `tests/unit/studio-storage.test.ts`, `tests/e2e/studio-smoke.spec.ts`.
- **Deliverables:**
  - Wire `StudioState` to `StorageError`, `updateSessionMetadata` vs `saveSession`, `storageWarning`, `hasUnsavedChanges`, suppression of false success toasts on save failure, passive post-save `getStorageEstimate()` (>=85%), one-time silent `requestPersistentStorage()`, and `visibilitychange` (`hidden`) / `pagehide` flush.
  - Render calm `studio.storageWarning` note card in `src/ui/SessionRail.svelte` using semantic tokens (`border-warn`/`text-warn`/`border-danger`/`text-danger`) and `phosphor-svelte/lib/WarningCircle`.
  - Write `tests/unit/studio-storage.test.ts` testing `QuotaExceededError`, `UNAVAILABLE`, `BLOCKED`, `CORRUPT`, metadata-only vs full save routing, no false success toast, and `visibilitychange`/`pagehide` flush.
  - Extend `tests/e2e/studio-smoke.spec.ts` with a concise real-Chromium IndexedDB persistence + reload round-trip verification (confirming v2 stores `sessions` + `session-assets` exist, reload restores saved session cleanly, and zero console/page/HTTP errors).
- **Proof command:**
  `pnpm exec vitest run tests/unit/studio-storage.test.ts; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm typecheck`

### Gate 2: WP-2 Blind Review (Read-Only Subagent, `EnableWriteTools: false`)
- Audit `src/state/studio.svelte.ts`, `src/ui/SessionRail.svelte`, `tests/unit/studio-storage.test.ts`, `tests/e2e/studio-smoke.spec.ts` against:
  - `design-system/guess-image/MASTER.md` (`tokens.css` variables only, zero hardcoded hex, `phosphor-svelte/lib/*` subpath imports only, zero `transition: all`, touch targets >=44px on mobile).
  - `docs/ARCHITECTURE.md` invariants (no images in `localStorage`, Safari notice preserved).
  - No auto-deletion of user sessions, accurate Turkish error guidance on both desktop & mobile.
- Loop `Fix Implementer -> Blind Reviewer` until `VERDICT: PASS`.

### Gate 3: Full Verification & Visual Release Audit
1. Format check / fix if needed, then full verification:
   - `pnpm verify` (`lint`, `format:check`, `typecheck`, `test:unit`, `build`)
   - `pnpm test:e2e`
   - `pnpm exec cf build`
2. Read-only Visual & Release Blind Reviewer inspects `test-results/qa/qa-desktop-loaded.png` and `test-results/qa/qa-mobile-loaded.png` via `read_file` and checks `git diff --stat` -> `VERDICT: PASS`.

### Atomic Commits & Archive (Orchestrator — After User Approves Execution)
1. `feat(storage): harden IndexedDB with v2 split schema and typed error recovery` (`src/storage/db.ts`, `tests/unit/db.test.ts`, `tests/unit/prefs.test.ts`)
2. `feat(studio): surface storage errors accurately and flush metadata on pagehide` (`src/state/studio.svelte.ts`, `src/ui/SessionRail.svelte`, `tests/unit/studio-storage.test.ts`, `tests/e2e/studio-smoke.spec.ts`)
3. `docs(storage): archive IndexedDB resilience plan and update status` (move plan to `docs/plans/archive/03-indexeddb-resilience.md`, update `docs/ARCHITECTURE.md` & `docs/NOW.md`)
- Re-run `pnpm verify` after final edit; never pass `--no-verify`.
