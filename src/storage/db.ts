import {
  openDB,
  type DBSchema,
  type IDBPDatabase,
  type IDBPTransaction,
  type OpenDBCallbacks,
  type StoreNames,
} from 'idb';
import type { ColorCluster, PlaybackConfig } from '../engine/types';

export const DB_NAME = 'guess-image-db';
export const DB_VERSION = 2;
export const SESSIONS_STORE = 'sessions';
export const SESSION_ASSETS_STORE = 'session-assets';
export const UPDATED_AT_INDEX = 'by-updated';
export const OPEN_BLOCKED_TIMEOUT_MS = 4000;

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

  constructor(code: StorageErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'StorageError';
    this.code = code;
  }
}

export class StorageUnavailableError extends StorageError {
  override readonly code = 'UNAVAILABLE' as const;

  constructor(
    message = 'IndexedDB is unavailable in this browser context.',
    options?: ErrorOptions,
  ) {
    super('UNAVAILABLE', message, options);
    this.name = 'StorageUnavailableError';
  }
}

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
  imageBlob?: Blob;
  labelMap: Uint8Array;
}

export interface StudioSessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
  clusterCount: number;
}

export interface StorageEstimate {
  usageBytes: number;
  quotaBytes: number;
  ratio: number;
}

interface GuessImageDBSchema extends DBSchema {
  [SESSIONS_STORE]: {
    key: string;
    value: SessionMetadataRecord;
    indexes: {
      [UPDATED_AT_INDEX]: number;
    };
  };
  [SESSION_ASSETS_STORE]: {
    key: string;
    value: SessionAssetRecord;
  };
}

export type GuessImageDb = IDBPDatabase<GuessImageDBSchema>;
export type GuessImageOpenCallbacks = OpenDBCallbacks<GuessImageDBSchema>;

export type OpenGuessImageDbFn = (
  name: string,
  version: number,
  callbacks: GuessImageOpenCallbacks,
) => Promise<GuessImageDb>;

interface ErrorNodeInfo {
  name: string;
  message: string;
}

const MAX_CAUSE_DEPTH = 3;

function readErrorNode(value: unknown): { info: ErrorNodeInfo; next: unknown } | null {
  if (typeof value !== 'object' || value === null) {
    if (typeof value === 'string') {
      return { info: { name: '', message: value }, next: undefined };
    }
    return null;
  }

  const record = value as { name?: unknown; message?: unknown; cause?: unknown };
  const name = typeof record.name === 'string' ? record.name : '';
  const message = typeof record.message === 'string' ? record.message : '';
  return {
    info: { name, message },
    next: record.cause,
  };
}

function collectErrorChain(error: unknown): ErrorNodeInfo[] {
  const nodes: ErrorNodeInfo[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;

  for (
    let depth = 0;
    depth <= MAX_CAUSE_DEPTH && current !== undefined && current !== null;
    depth++
  ) {
    if (typeof current === 'object' && seen.has(current)) {
      break;
    }
    if (typeof current === 'object') {
      seen.add(current);
    }

    const parsed = readErrorNode(current);
    if (!parsed) {
      break;
    }
    nodes.push(parsed.info);
    current = parsed.next;
  }

  return nodes;
}

function mentionsQuota(textLower: string): boolean {
  return (
    textLower.includes('quota') ||
    textLower.includes('disk') ||
    textLower.includes('storage full') ||
    textLower.includes('space')
  );
}

/**
 * Classify an unknown IndexedDB/DOM error into a structured `StorageError`.
 */
export function classifyIndexedDbError(error: unknown): StorageError {
  if (error instanceof StorageError) {
    return error;
  }

  const chain = collectErrorChain(error);
  const rootMessage =
    chain.find((node) => node.message.length > 0)?.message ?? 'IndexedDB storage operation failed.';

  let sawAbort = false;
  let sawQuotaText = false;
  let sawUnavailable = false;
  let sawVersionMismatch = false;

  for (const node of chain) {
    const nameLower = node.name.toLowerCase();
    const msgLower = node.message.toLowerCase();

    if (nameLower === 'quotaexceedederror' || nameLower === 'ns_error_dom_quota_reached') {
      return new StorageError('QUOTA_EXCEEDED', rootMessage, { cause: error });
    }
    if (nameLower === 'aborterror') {
      sawAbort = true;
    }
    if (mentionsQuota(msgLower)) {
      sawQuotaText = true;
    }
    if (nameLower === 'securityerror' || nameLower === 'notallowederror') {
      sawUnavailable = true;
    }
    if (nameLower === 'versionerror') {
      sawVersionMismatch = true;
    }
  }

  if (sawAbort) {
    return new StorageError(sawQuotaText ? 'QUOTA_EXCEEDED' : 'ABORTED', rootMessage, {
      cause: error,
    });
  }
  if (sawUnavailable) {
    return new StorageUnavailableError(rootMessage, { cause: error });
  }
  if (sawVersionMismatch) {
    return new StorageError('VERSION_MISMATCH', rootMessage, { cause: error });
  }

  return new StorageError('UNKNOWN', rootMessage, { cause: error });
}

/**
 * Detect whether an error indicates a closing/inactive/terminated IndexedDB connection.
 */
export function isConnectionClosedError(error: unknown): boolean {
  const chain = collectErrorChain(error);
  for (const node of chain) {
    const nameLower = node.name.toLowerCase();
    const msgLower = node.message.toLowerCase();
    if (nameLower === 'invalidstateerror' || nameLower === 'transactioninactiveerror') {
      return true;
    }
    if (
      msgLower.includes('connection is closing') ||
      msgLower.includes('database connection is closing') ||
      msgLower.includes('terminated')
    ) {
      return true;
    }
  }
  return false;
}

function classifyOpenError(error: unknown): StorageError {
  if (error instanceof StorageUnavailableError) {
    return error;
  }
  const classified = classifyIndexedDbError(error);
  if (classified.code !== 'UNKNOWN') {
    return classified;
  }
  return new StorageUnavailableError('Failed to open IndexedDB session database.', {
    cause: error,
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDuckTypedBlob(value: unknown): value is Blob {
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return value.size > 0;
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { size?: unknown; arrayBuffer?: unknown };
  return (
    typeof candidate.size === 'number' &&
    candidate.size > 0 &&
    typeof candidate.arrayBuffer === 'function'
  );
}

function isValidPlaybackObject(value: unknown): value is PlaybackConfig {
  if (!isPlainObject(value)) {
    return false;
  }
  const curveOk = value.curveMode === 'smart' || value.curveMode === 'classic';
  const styleOk = value.visualStyle === 'posterize-to-true' || value.visualStyle === 'true-direct';
  const orderOk = Array.isArray(value.orderedClusterIds) && value.orderedClusterIds.length > 0;
  const durationOk =
    typeof value.totalDurationSec === 'number' && Number.isFinite(value.totalDurationSec);

  return curveOk && styleOk && orderOk && durationOk;
}

function isValidMetadataRecord(value: unknown): value is SessionMetadataRecord {
  if (!isPlainObject(value)) {
    return false;
  }

  return (
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    typeof value.title === 'string' &&
    value.title.length > 0 &&
    typeof value.createdAt === 'number' &&
    Number.isFinite(value.createdAt) &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt) &&
    typeof value.width === 'number' &&
    Number.isInteger(value.width) &&
    value.width > 0 &&
    typeof value.height === 'number' &&
    Number.isInteger(value.height) &&
    value.height > 0 &&
    Array.isArray(value.clusters) &&
    value.clusters.length > 0 &&
    typeof value.backgroundClusterId === 'number' &&
    Number.isInteger(value.backgroundClusterId) &&
    isValidPlaybackObject(value.playback)
  );
}

function toMetadataRecord(record: SessionMetadataRecord): SessionMetadataRecord {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    width: record.width,
    height: record.height,
    clusters: record.clusters,
    backgroundClusterId: record.backgroundClusterId,
    playback: record.playback,
  };
}

function isIndexedDbPresent(): boolean {
  if (openDbImpl !== defaultOpenDb) {
    return true;
  }
  try {
    return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
}

const defaultOpenDb: OpenGuessImageDbFn = (name, version, callbacks) =>
  openDB<GuessImageDBSchema>(name, version, callbacks);

let openDbImpl: OpenGuessImageDbFn = defaultOpenDb;
let blockedTimeoutMs = OPEN_BLOCKED_TIMEOUT_MS;
let dbPromise: Promise<IDBPDatabase<GuessImageDBSchema>> | null = null;

/**
 * Test-only hook to inject a custom `openDB` implementation without adding `fake-indexeddb`.
 */
export function __setOpenDbForTests(fn: OpenGuessImageDbFn | null): void {
  openDbImpl = fn ?? defaultOpenDb;
}

/**
 * Test-only hook to override the `blocked` open timeout duration.
 */
export function __setBlockedTimeoutForTests(ms: number): void {
  blockedTimeoutMs = ms;
}

/**
 * Test-only hook to reset cached connection state and test overrides.
 */
export function __resetDbForTests(): void {
  dbPromise = null;
  openDbImpl = defaultOpenDb;
  blockedTimeoutMs = OPEN_BLOCKED_TIMEOUT_MS;
}

/**
 * Upgrade schema to v2 using IDB-only operations (never non-IDB Promises inside `versionchange`).
 */
async function upgradeDatabase(
  db: IDBPDatabase<GuessImageDBSchema>,
  oldVersion: number,
  tx: IDBPTransaction<GuessImageDBSchema, StoreNames<GuessImageDBSchema>[], 'versionchange'>,
): Promise<void> {
  if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
    const store = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
    store.createIndex(UPDATED_AT_INDEX, 'updatedAt');
  } else {
    const sessionStore = tx.objectStore(SESSIONS_STORE);
    if (!sessionStore.indexNames.contains(UPDATED_AT_INDEX)) {
      sessionStore.createIndex(UPDATED_AT_INDEX, 'updatedAt');
    }
  }

  if (!db.objectStoreNames.contains(SESSION_ASSETS_STORE)) {
    db.createObjectStore(SESSION_ASSETS_STORE, { keyPath: 'id' });
  }

  if (oldVersion > 0 && oldVersion < 2) {
    const sessionStore = tx.objectStore(SESSIONS_STORE);
    const assetStore = tx.objectStore(SESSION_ASSETS_STORE);
    let cursor = await sessionStore.openCursor();

    while (cursor) {
      const raw = cursor.value as unknown;
      if (isPlainObject(raw) && typeof raw.id === 'string' && raw.id.length > 0) {
        const hasLegacyFields = 'imageWebp' in raw || 'labelMap' in raw;
        if (hasLegacyFields) {
          const legacyBlob = raw.imageWebp;
          const legacyLabels = raw.labelMap;
          if (isDuckTypedBlob(legacyBlob) && legacyLabels instanceof Uint8Array) {
            await assetStore.put({
              id: raw.id,
              imageBlob: legacyBlob,
              labelMap: legacyLabels,
            });
          }

          const metadataOnly = { ...raw };
          delete metadataOnly.imageWebp;
          delete metadataOnly.labelMap;
          await cursor.update(metadataOnly as unknown as SessionMetadataRecord);
        }
      }

      cursor = await cursor.continue();
    }
  }
}

async function getDb(): Promise<IDBPDatabase<GuessImageDBSchema>> {
  if (!isIndexedDbPresent()) {
    throw new StorageUnavailableError();
  }

  if (dbPromise) {
    return dbPromise;
  }

  let settled = false;
  let blockedTimer: ReturnType<typeof setTimeout> | null = null;
  let openedDb: IDBPDatabase<GuessImageDBSchema> | null = null;
  let pending: Promise<IDBPDatabase<GuessImageDBSchema>> | null = null;

  const clearBlockedTimer = (): void => {
    if (blockedTimer !== null) {
      clearTimeout(blockedTimer);
      blockedTimer = null;
    }
  };

  let resolvePending!: (db: IDBPDatabase<GuessImageDBSchema>) => void;
  let rejectPending!: (error: unknown) => void;

  const finishReject = (error: unknown): void => {
    clearBlockedTimer();
    if (settled) {
      return;
    }
    settled = true;
    if (pending !== null && dbPromise === pending) {
      dbPromise = null;
    }
    rejectPending(error);
  };

  const finishResolve = (db: IDBPDatabase<GuessImageDBSchema>): void => {
    clearBlockedTimer();
    if (settled) {
      db.close();
      return;
    }
    settled = true;
    openedDb = db;
    resolvePending(db);
  };

  const created = new Promise<IDBPDatabase<GuessImageDBSchema>>((resolve, reject) => {
    resolvePending = resolve;
    rejectPending = reject;
    let rawOpen: Promise<IDBPDatabase<GuessImageDBSchema>> | undefined;
    try {
      rawOpen = openDbImpl(DB_NAME, DB_VERSION, {
        upgrade(db, oldVersion, _newVersion, tx) {
          void upgradeDatabase(db, oldVersion, tx).catch(() => {
            try {
              tx.abort();
            } catch {
              // Transaction may already be aborting or inactive.
            }
          });
        },
        blocked() {
          if (settled || blockedTimer !== null) {
            return;
          }
          blockedTimer = setTimeout(() => {
            blockedTimer = null;
            finishReject(
              new StorageError(
                'BLOCKED',
                'IndexedDB upgrade is blocked by another open tab or connection.',
              ),
            );
          }, blockedTimeoutMs);
        },
        blocking() {
          if (openedDb) {
            openedDb.close();
            openedDb = null;
          } else if (rawOpen) {
            void rawOpen
              .then((db) => {
                db.close();
              })
              .catch(() => {});
          }
          if (pending !== null && dbPromise === pending) {
            dbPromise = null;
          }
        },
        terminated() {
          openedDb = null;
          if (pending !== null && dbPromise === pending) {
            dbPromise = null;
          }
        },
      });
    } catch (syncError: unknown) {
      finishReject(classifyOpenError(syncError));
      return;
    }

    rawOpen.then(finishResolve, (openError: unknown) => {
      finishReject(classifyOpenError(openError));
    });
  });

  pending = created;
  if (!settled) {
    dbPromise = pending;
  }
  return created;
}

async function withDbRetry<T>(
  op: (db: IDBPDatabase<GuessImageDBSchema>) => Promise<T>,
): Promise<T> {
  try {
    const db = await getDb();
    return await op(db);
  } catch (error: unknown) {
    if (!isConnectionClosedError(error)) {
      throw classifyIndexedDbError(error);
    }

    dbPromise = null;
    try {
      const db = await getDb();
      return await op(db);
    } catch (retryError: unknown) {
      throw classifyIndexedDbError(retryError);
    }
  }
}

/**
 * Persist or update a full game session record across split metadata and binary asset stores.
 */
export async function saveSession(record: GameSessionRecord): Promise<void> {
  if (!(record.labelMap instanceof Uint8Array)) {
    throw new StorageError('CORRUPT', 'Invalid session labelMap: expected Uint8Array.');
  }
  if (
    !record.imageWebp ||
    typeof (record.imageWebp as { arrayBuffer?: unknown }).arrayBuffer !== 'function'
  ) {
    throw new StorageError('CORRUPT', 'Invalid session imageWebp: expected Blob.');
  }

  // Convert Blob to ArrayBuffer before opening the IDB transaction so no non-IDB await runs inside tx.
  const imageBytes = await record.imageWebp.arrayBuffer();
  if (imageBytes.byteLength === 0) {
    throw new StorageError('CORRUPT', 'Invalid session imageWebp: image payload is empty.');
  }
  const imageMime = record.imageWebp.type || 'image/webp';

  const metadata = toMetadataRecord(record);
  const asset: SessionAssetRecord = {
    id: record.id,
    imageBytes,
    imageMime,
    labelMap: record.labelMap,
  };

  await withDbRetry(async (db) => {
    const tx = db.transaction([SESSIONS_STORE, SESSION_ASSETS_STORE], 'readwrite');
    await Promise.all([
      tx.objectStore(SESSIONS_STORE).put(metadata),
      tx.objectStore(SESSION_ASSETS_STORE).put(asset),
      tx.done,
    ]);
  });
}

/**
 * Persist lightweight metadata updates only, avoiding binary asset write amplification.
 */
export async function updateSessionMetadata(record: SessionMetadataRecord): Promise<void> {
  const metadata = toMetadataRecord(record);
  await withDbRetry(async (db) => {
    await db.put(SESSIONS_STORE, metadata);
  });
}

/**
 * List saved sessions ordered by newest `updatedAt` first, reading metadata only and skipping corrupt records.
 */
export async function listSessions(): Promise<StudioSessionSummary[]> {
  return withDbRetry(async (db) => {
    const tx = db.transaction(SESSIONS_STORE, 'readonly');
    const index = tx.store.index(UPDATED_AT_INDEX);
    const summaries: StudioSessionSummary[] = [];

    let cursor = await index.openCursor(null, 'prev');
    while (cursor) {
      const rec = cursor.value as unknown;
      if (isValidMetadataRecord(rec)) {
        summaries.push({
          id: rec.id,
          title: rec.title,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          width: rec.width,
          height: rec.height,
          clusterCount: rec.clusters.length,
        });
      }
      cursor = await cursor.continue();
    }

    await tx.done;
    return summaries;
  });
}

/**
 * Retrieve and validate a full game session record by ID across both stores.
 */
export async function getSession(id: string): Promise<GameSessionRecord | undefined> {
  return withDbRetry(async (db) => {
    const tx = db.transaction([SESSIONS_STORE, SESSION_ASSETS_STORE], 'readonly');
    const [metadataRaw, assetRaw] = await Promise.all([
      tx.objectStore(SESSIONS_STORE).get(id),
      tx.objectStore(SESSION_ASSETS_STORE).get(id),
    ]);
    await tx.done;

    if (metadataRaw === undefined) {
      return undefined;
    }

    if (!isValidMetadataRecord(metadataRaw)) {
      throw new StorageError('CORRUPT', `Session metadata "${id}" is corrupted.`);
    }

    if (!isPlainObject(assetRaw)) {
      throw new StorageError('CORRUPT', `Session asset "${id}" is missing or corrupted.`);
    }

    const asset = assetRaw as unknown as SessionAssetRecord;
    let imageWebp: Blob | null = null;

    if (asset.imageBytes instanceof ArrayBuffer) {
      if (asset.imageBytes.byteLength === 0) {
        throw new StorageError('CORRUPT', `Session "${id}" imageBytes is empty.`);
      }
      const mime =
        typeof asset.imageMime === 'string' && asset.imageMime.length > 0
          ? asset.imageMime
          : 'image/webp';
      imageWebp = new Blob([asset.imageBytes], { type: mime });
    } else if (isDuckTypedBlob(asset.imageBlob)) {
      imageWebp = asset.imageBlob;
    }

    if (!imageWebp || imageWebp.size === 0) {
      throw new StorageError('CORRUPT', `Session "${id}" image payload is missing or empty.`);
    }

    if (!(asset.labelMap instanceof Uint8Array)) {
      throw new StorageError('CORRUPT', `Session "${id}" labelMap is missing or invalid.`);
    }

    const expectedLength = metadataRaw.width * metadataRaw.height;
    if (
      metadataRaw.width <= 0 ||
      metadataRaw.height <= 0 ||
      asset.labelMap.byteLength !== expectedLength
    ) {
      throw new StorageError(
        'CORRUPT',
        `Session "${id}" labelMap length (${asset.labelMap.byteLength}) does not match ${metadataRaw.width}x${metadataRaw.height}.`,
      );
    }

    return {
      id: metadataRaw.id,
      title: metadataRaw.title,
      createdAt: metadataRaw.createdAt,
      updatedAt: metadataRaw.updatedAt,
      width: metadataRaw.width,
      height: metadataRaw.height,
      imageWebp,
      labelMap: asset.labelMap,
      clusters: metadataRaw.clusters,
      backgroundClusterId: metadataRaw.backgroundClusterId,
      playback: metadataRaw.playback,
    };
  });
}

/**
 * Delete a single saved session across both metadata and asset stores.
 */
export async function deleteSession(id: string): Promise<void> {
  await withDbRetry(async (db) => {
    const tx = db.transaction([SESSIONS_STORE, SESSION_ASSETS_STORE], 'readwrite');
    await Promise.all([
      tx.objectStore(SESSIONS_STORE).delete(id),
      tx.objectStore(SESSION_ASSETS_STORE).delete(id),
      tx.done,
    ]);
  });
}

/**
 * Remove all saved sessions across both metadata and asset stores.
 */
export async function clearAllSessions(): Promise<void> {
  await withDbRetry(async (db) => {
    const tx = db.transaction([SESSIONS_STORE, SESSION_ASSETS_STORE], 'readwrite');
    await Promise.all([
      tx.objectStore(SESSIONS_STORE).clear(),
      tx.objectStore(SESSION_ASSETS_STORE).clear(),
      tx.done,
    ]);
  });
}

/**
 * Query browser storage usage and quota safely, returning `null` when unsupported.
 */
export async function getStorageEstimate(): Promise<StorageEstimate | null> {
  try {
    const storage = globalThis.navigator?.storage;
    if (!storage || typeof storage.estimate !== 'function') {
      return null;
    }
    const estimate = await storage.estimate();
    const usageBytes = estimate.usage;
    const quotaBytes = estimate.quota;
    if (
      typeof usageBytes !== 'number' ||
      !Number.isFinite(usageBytes) ||
      usageBytes < 0 ||
      typeof quotaBytes !== 'number' ||
      !Number.isFinite(quotaBytes) ||
      quotaBytes <= 0
    ) {
      return null;
    }
    return {
      usageBytes,
      quotaBytes,
      ratio: Math.min(1, Math.max(0, usageBytes / quotaBytes)),
    };
  } catch {
    return null;
  }
}

/**
 * Silently request persistent storage permission if supported, never throwing.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    const storage = globalThis.navigator?.storage;
    if (!storage) {
      return false;
    }
    if (typeof storage.persisted === 'function') {
      const alreadyPersisted = await storage.persisted();
      if (alreadyPersisted) {
        return true;
      }
    }
    if (typeof storage.persist !== 'function') {
      return false;
    }
    return Boolean(await storage.persist());
  } catch {
    return false;
  }
}
