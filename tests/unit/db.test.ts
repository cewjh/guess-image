import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ColorCluster, PlaybackConfig } from '../../src/engine/types';
import {
  __resetDbForTests,
  __setBlockedTimeoutForTests,
  __setOpenDbForTests,
  classifyIndexedDbError,
  clearAllSessions,
  DB_NAME,
  DB_VERSION,
  deleteSession,
  getSession,
  getStorageEstimate,
  isConnectionClosedError,
  listSessions,
  requestPersistentStorage,
  saveSession,
  SESSION_ASSETS_STORE,
  SESSIONS_STORE,
  StorageError,
  StorageUnavailableError,
  UPDATED_AT_INDEX,
  updateSessionMetadata,
  type GameSessionRecord,
  type GuessImageDb,
  type GuessImageOpenCallbacks,
  type SessionAssetRecord,
  type SessionMetadataRecord,
} from '../../src/storage/db';

function makeClusters(): ColorCluster[] {
  return [
    {
      id: 0,
      oklab: [0.2, 0.01, -0.02],
      rgb: [24, 28, 36],
      hex: '#181C24',
      pixelCount: 9,
      areaRatio: 9 / 16,
      isBackground: true,
    },
    {
      id: 1,
      oklab: [0.75, 0.12, 0.14],
      rgb: [232, 145, 72],
      hex: '#E89148',
      pixelCount: 7,
      areaRatio: 7 / 16,
      isBackground: false,
    },
  ];
}

function makePlayback(): PlaybackConfig {
  return {
    curveMode: 'smart',
    visualStyle: 'posterize-to-true',
    orderedClusterIds: [1, 0],
    totalDurationSec: 18,
    finalHoldSec: 2,
    stepTransitionSec: 0.28,
    headlineText: 'Tahmin et!',
    showStepCounter: true,
    soundEnabled: true,
  };
}

function makeBlob(bytes: number[] = [0x52, 0x49, 0x46, 0x46], type = 'image/webp'): Blob {
  return new Blob([new Uint8Array(bytes)], { type });
}

function makeSession(overrides: Partial<GameSessionRecord> = {}): GameSessionRecord {
  const width = overrides.width ?? 4;
  const height = overrides.height ?? 4;
  return {
    id: 'session-1',
    title: 'Test Oturum',
    createdAt: 1_000,
    updatedAt: 2_000,
    width,
    height,
    imageWebp: makeBlob(),
    labelMap: new Uint8Array(width * height).fill(1),
    clusters: makeClusters(),
    backgroundClusterId: 0,
    playback: makePlayback(),
    ...overrides,
  };
}

interface FakeStoreState {
  records: Map<string, Record<string, unknown>>;
  indexes: Set<string>;
}

interface FakeDbHandle {
  db: GuessImageDb;
  stores: Map<string, FakeStoreState>;
  transactions: Array<{ storeNames: string[]; mode: IDBTransactionMode }>;
  closed: boolean;
}

type TrackOp = <T>(fn: () => T) => Promise<T>;

const defaultTrackOp: TrackOp = <T>(fn: () => T): Promise<T> => Promise.resolve().then(fn);

interface FakeDbOptions {
  failPut?: (storeName: string) => unknown;
}

function createFakeIdbDatabase(
  initialStores?: Record<string, FakeStoreState>,
  options?: FakeDbOptions,
): FakeDbHandle {
  const stores = new Map<string, FakeStoreState>(Object.entries(initialStores ?? {}));
  const transactions: Array<{ storeNames: string[]; mode: IDBTransactionMode }> = [];
  const handle: FakeDbHandle = {
    db: null as unknown as GuessImageDb,
    stores,
    transactions,
    closed: false,
  };

  function getStoreState(name: string): FakeStoreState {
    const store = stores.get(name);
    if (!store) {
      throw new DOMException(`Object store "${name}" not found.`, 'NotFoundError');
    }
    return store;
  }

  function makeCursorApi(
    storeName: string,
    entries: Array<[string, Record<string, unknown>]>,
    idx: number,
    trackOp: TrackOp,
  ): unknown {
    if (idx >= entries.length) {
      return null;
    }
    const entry = entries[idx];
    if (!entry) {
      return null;
    }
    const [key, value] = entry;
    return {
      key,
      value,
      update(nextValue: Record<string, unknown>) {
        return trackOp(() => {
          getStoreState(storeName).records.set(key, nextValue);
          return key;
        });
      },
      continue() {
        return trackOp(() => makeCursorApi(storeName, entries, idx + 1, trackOp));
      },
    };
  }

  function makeStoreApi(storeName: string, trackOp: TrackOp = defaultTrackOp) {
    return {
      indexNames: {
        contains(indexName: string) {
          return getStoreState(storeName).indexes.has(indexName);
        },
      },
      createIndex(indexName: string) {
        getStoreState(storeName).indexes.add(indexName);
        return {};
      },
      index(indexName: string) {
        const state = getStoreState(storeName);
        if (!state.indexes.has(indexName)) {
          throw new DOMException(`Index "${indexName}" not found.`, 'NotFoundError');
        }
        return {
          openCursor(_query?: unknown, direction?: IDBCursorDirection) {
            return trackOp(() => {
              const entries = Array.from(state.records.entries()).sort((a, b) => {
                const ua = typeof a[1].updatedAt === 'number' ? a[1].updatedAt : 0;
                const ub = typeof b[1].updatedAt === 'number' ? b[1].updatedAt : 0;
                return direction === 'prev' ? ub - ua : ua - ub;
              });
              return makeCursorApi(storeName, entries, 0, trackOp);
            });
          },
        };
      },
      openCursor() {
        return trackOp(() => {
          const entries = Array.from(getStoreState(storeName).records.entries());
          return makeCursorApi(storeName, entries, 0, trackOp);
        });
      },
      put(value: Record<string, unknown>) {
        return trackOp(() => {
          const err = options?.failPut?.(storeName);
          if (err !== undefined && err !== null) {
            throw err;
          }
          const key = String(value.id);
          getStoreState(storeName).records.set(key, value);
          return key;
        });
      },
      get(key: string) {
        return trackOp(() => getStoreState(storeName).records.get(key));
      },
      delete(key: string) {
        return trackOp(() => {
          getStoreState(storeName).records.delete(key);
        });
      },
      clear() {
        return trackOp(() => {
          getStoreState(storeName).records.clear();
        });
      },
    };
  }

  const db = {
    objectStoreNames: {
      contains(name: string) {
        return stores.has(name);
      },
    },
    createObjectStore(name: string) {
      const state: FakeStoreState = {
        records: new Map(),
        indexes: new Set(),
      };
      stores.set(name, state);
      return makeStoreApi(name);
    },
    transaction(storeNamesInput: string | string[], mode: IDBTransactionMode = 'readonly') {
      const storeNames = Array.isArray(storeNamesInput) ? storeNamesInput : [storeNamesInput];
      transactions.push({ storeNames, mode });

      let pendingOps = 0;
      let doneSettled = false;
      let aborted = false;
      let resolveDone!: () => void;
      let rejectDone!: (reason?: unknown) => void;
      const done = new Promise<void>((resolve, reject) => {
        resolveDone = resolve;
        rejectDone = reject;
      });

      const maybeResolveDone = (): void => {
        if (doneSettled || aborted || pendingOps > 0) {
          return;
        }
        doneSettled = true;
        resolveDone();
      };

      const trackOp: TrackOp = <T>(fn: () => T): Promise<T> => {
        pendingOps += 1;
        const p = Promise.resolve().then(() => {
          if (aborted) {
            throw new DOMException('Transaction aborted', 'AbortError');
          }
          return fn();
        });
        const onSettled = (): void => {
          pendingOps -= 1;
          if (pendingOps === 0) {
            queueMicrotask(maybeResolveDone);
          }
        };
        queueMicrotask(() => {
          void p.then(onSettled, onSettled);
        });
        return p;
      };

      queueMicrotask(maybeResolveDone);

      return {
        store:
          storeNames.length === 1 && storeNames[0]
            ? makeStoreApi(storeNames[0], trackOp)
            : undefined,
        objectStore(name: string) {
          return makeStoreApi(name, trackOp);
        },
        abort() {
          aborted = true;
          if (!doneSettled) {
            doneSettled = true;
            rejectDone(new DOMException('Transaction aborted', 'AbortError'));
          }
        },
        done,
      };
    },
    async put(storeName: string, value: Record<string, unknown>) {
      transactions.push({ storeNames: [storeName], mode: 'readwrite' });
      return makeStoreApi(storeName).put(value);
    },
    async get(storeName: string, key: string) {
      transactions.push({ storeNames: [storeName], mode: 'readonly' });
      return makeStoreApi(storeName).get(key);
    },
    close() {
      handle.closed = true;
    },
  };

  handle.db = db as unknown as GuessImageDb;
  return handle;
}

function createV2ReadyFakeDb(): FakeDbHandle {
  return createFakeIdbDatabase({
    [SESSIONS_STORE]: {
      records: new Map(),
      indexes: new Set([UPDATED_AT_INDEX]),
    },
    [SESSION_ASSETS_STORE]: {
      records: new Map(),
      indexes: new Set(),
    },
  });
}

afterEach(() => {
  __resetDbForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('classifyIndexedDbError & isConnectionClosedError', () => {
  it('returns an existing StorageError unchanged', () => {
    const existing = new StorageError('BLOCKED', 'Already classified');
    expect(classifyIndexedDbError(existing)).toBe(existing);

    const unavailable = new StorageUnavailableError('No IDB');
    expect(classifyIndexedDbError(unavailable)).toBe(unavailable);
  });

  it('classifies QuotaExceededError, NS_ERROR_DOM_QUOTA_REACHED, and quota-caused AbortError', () => {
    const domQuota = new DOMException('Quota exceeded', 'QuotaExceededError');
    expect(classifyIndexedDbError(domQuota).code).toBe('QUOTA_EXCEEDED');

    const geckoQuota = { name: 'NS_ERROR_DOM_QUOTA_REACHED', message: 'Persistent storage max' };
    expect(classifyIndexedDbError(geckoQuota).code).toBe('QUOTA_EXCEEDED');

    const abortQuotaMsg = new DOMException('Aborted: disk space full', 'AbortError');
    expect(classifyIndexedDbError(abortQuotaMsg).code).toBe('QUOTA_EXCEEDED');

    const abortQuotaCause = new DOMException('Transaction aborted', 'AbortError');
    Object.defineProperty(abortQuotaCause, 'cause', {
      value: new Error('Not enough storage full quota left'),
    });
    expect(classifyIndexedDbError(abortQuotaCause).code).toBe('QUOTA_EXCEEDED');
  });

  it('classifies non-quota AbortError, SecurityError, NotAllowedError, VersionError, and UNKNOWN', () => {
    expect(classifyIndexedDbError(new DOMException('User cancelled', 'AbortError')).code).toBe(
      'ABORTED',
    );
    const secErr = classifyIndexedDbError(new DOMException('Blocked', 'SecurityError'));
    expect(secErr.code).toBe('UNAVAILABLE');
    expect(secErr).toBeInstanceOf(StorageUnavailableError);

    expect(classifyIndexedDbError(new DOMException('Denied', 'NotAllowedError')).code).toBe(
      'UNAVAILABLE',
    );
    expect(classifyIndexedDbError(new DOMException('Old version', 'VersionError')).code).toBe(
      'VERSION_MISMATCH',
    );
    expect(classifyIndexedDbError(new Error('Random failure')).code).toBe('UNKNOWN');
    expect(classifyIndexedDbError('raw failure').code).toBe('UNKNOWN');
  });

  it('walks nested .cause up to max depth 3 and stops deeper', () => {
    const depth3 = new Error('outer', {
      cause: new Error('mid1', {
        cause: new Error('mid2', {
          cause: new DOMException('Deep quota', 'QuotaExceededError'),
        }),
      }),
    });
    expect(classifyIndexedDbError(depth3).code).toBe('QUOTA_EXCEEDED');

    const depth4 = new Error('outer', {
      cause: new Error('mid1', {
        cause: new Error('mid2', {
          cause: new Error('mid3', {
            cause: new DOMException('Too deep', 'QuotaExceededError'),
          }),
        }),
      }),
    });
    expect(classifyIndexedDbError(depth4).code).toBe('UNKNOWN');
  });

  it('detects closed/inactive/terminated connection errors including via .cause', () => {
    expect(isConnectionClosedError(new DOMException('Closed', 'InvalidStateError'))).toBe(true);
    expect(isConnectionClosedError(new DOMException('Inactive', 'TransactionInactiveError'))).toBe(
      true,
    );
    expect(isConnectionClosedError(new Error('The database connection is closing.'))).toBe(true);
    expect(isConnectionClosedError(new Error('Connection was terminated abnormally'))).toBe(true);
    expect(
      isConnectionClosedError(
        new Error('Wrapper', { cause: new DOMException('Closing', 'InvalidStateError') }),
      ),
    ).toBe(true);
    expect(isConnectionClosedError(new DOMException('Quota', 'QuotaExceededError'))).toBe(false);
  });
});

describe('db v2 split storage operations', () => {
  it('saveSession converts Blob to ArrayBuffer before opening IDB transaction and writes both stores', async () => {
    const fake = createV2ReadyFakeDb();
    let arrayBufferCalledBeforeTx = false;

    __setOpenDbForTests(async () => fake.db);

    const blob = makeBlob([1, 2, 3, 4], 'image/webp');
    const origArrayBuffer = blob.arrayBuffer.bind(blob);
    vi.spyOn(blob, 'arrayBuffer').mockImplementation(async () => {
      arrayBufferCalledBeforeTx = fake.transactions.length === 0;
      return origArrayBuffer();
    });

    const session = makeSession({ imageWebp: blob });
    await saveSession(session);

    expect(arrayBufferCalledBeforeTx).toBe(true);
    expect(fake.transactions[0]).toEqual({
      storeNames: [SESSIONS_STORE, SESSION_ASSETS_STORE],
      mode: 'readwrite',
    });

    const storedMeta = fake.stores.get(SESSIONS_STORE)?.records.get('session-1');
    expect(storedMeta).toBeDefined();
    expect(storedMeta).not.toHaveProperty('imageWebp');
    expect(storedMeta).not.toHaveProperty('labelMap');

    const storedAsset = fake.stores
      .get(SESSION_ASSETS_STORE)
      ?.records.get('session-1') as unknown as SessionAssetRecord;
    expect(storedAsset.imageBytes).toBeInstanceOf(ArrayBuffer);
    expect(storedAsset.imageBytes?.byteLength).toBe(4);
    expect(storedAsset.imageMime).toBe('image/webp');
    expect(storedAsset.labelMap).toEqual(session.labelMap);
  });

  it('saveSession rejects empty image blobs and invalid labelMap with CORRUPT', async () => {
    const fake = createV2ReadyFakeDb();
    __setOpenDbForTests(async () => fake.db);

    await expect(
      saveSession(makeSession({ imageWebp: new Blob([], { type: 'image/webp' }) })),
    ).rejects.toMatchObject({ name: 'StorageError', code: 'CORRUPT' });

    await expect(
      saveSession(makeSession({ labelMap: [] as unknown as Uint8Array })),
    ).rejects.toMatchObject({ name: 'StorageError', code: 'CORRUPT' });

    expect(fake.transactions).toHaveLength(0);
  });

  it('updateSessionMetadata writes only to sessions store without touching session-assets', async () => {
    const fake = createV2ReadyFakeDb();
    __setOpenDbForTests(async () => fake.db);

    const session = makeSession();
    await saveSession(session);
    fake.transactions.length = 0;

    const updatedMeta: SessionMetadataRecord = {
      id: session.id,
      title: 'Güncel Başlık',
      createdAt: session.createdAt,
      updatedAt: 9_999,
      width: session.width,
      height: session.height,
      clusters: session.clusters,
      backgroundClusterId: session.backgroundClusterId,
      playback: session.playback,
    };

    await updateSessionMetadata(updatedMeta);

    expect(fake.transactions).toEqual([{ storeNames: [SESSIONS_STORE], mode: 'readwrite' }]);
    const loaded = await getSession(session.id);
    expect(loaded?.title).toBe('Güncel Başlık');
    expect(loaded?.updatedAt).toBe(9_999);
    expect(loaded?.imageWebp.size).toBe(4);
  });

  it('getSession reconstructs Blob from ArrayBuffer, supports legacy imageBlob, and validates corruption', async () => {
    const fake = createV2ReadyFakeDb();
    __setOpenDbForTests(async () => fake.db);

    const session = makeSession({ id: 'modern' });
    await saveSession(session);
    const loadedModern = await getSession('modern');
    expect(loadedModern).toBeDefined();
    expect(loadedModern?.imageWebp).toBeInstanceOf(Blob);
    expect(loadedModern?.imageWebp.type).toBe('image/webp');
    expect(new Uint8Array(await loadedModern!.imageWebp.arrayBuffer())).toEqual(
      new Uint8Array([0x52, 0x49, 0x46, 0x46]),
    );

    // Missing session returns undefined
    expect(await getSession('does-not-exist')).toBeUndefined();

    // Legacy v1 migrated asset with imageBlob (no imageBytes)
    const legacyMeta: SessionMetadataRecord = {
      id: 'legacy',
      title: 'Eski Oturum',
      createdAt: 100,
      updatedAt: 200,
      width: 4,
      height: 4,
      clusters: makeClusters(),
      backgroundClusterId: 0,
      playback: makePlayback(),
    };
    fake.stores
      .get(SESSIONS_STORE)
      ?.records.set('legacy', legacyMeta as unknown as Record<string, unknown>);
    fake.stores.get(SESSION_ASSETS_STORE)?.records.set('legacy', {
      id: 'legacy',
      imageBlob: makeBlob([9, 8, 7], 'image/webp'),
      labelMap: new Uint8Array(16).fill(0),
    });
    const loadedLegacy = await getSession('legacy');
    expect(loadedLegacy?.id).toBe('legacy');
    expect(loadedLegacy?.imageWebp.size).toBe(3);

    // Missing asset throws CORRUPT
    fake.stores.get(SESSION_ASSETS_STORE)?.records.delete('legacy');
    await expect(getSession('legacy')).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT',
    });

    // Mismatched labelMap length throws CORRUPT
    fake.stores.get(SESSION_ASSETS_STORE)?.records.set('legacy', {
      id: 'legacy',
      imageBytes: new Uint8Array([1, 2]).buffer,
      imageMime: 'image/webp',
      labelMap: new Uint8Array(5),
    });
    await expect(getSession('legacy')).rejects.toMatchObject({
      name: 'StorageError',
      code: 'CORRUPT',
    });
  });

  it('listSessions returns newest-first metadata without imageWebp and skips corrupt records', async () => {
    const fake = createV2ReadyFakeDb();
    __setOpenDbForTests(async () => fake.db);

    await saveSession(makeSession({ id: 'older', title: 'Eski', updatedAt: 1_000 }));
    await saveSession(makeSession({ id: 'newer', title: 'Yeni', updatedAt: 5_000 }));

    // Insert corrupt metadata record
    fake.stores.get(SESSIONS_STORE)?.records.set('broken', {
      id: 'broken',
      title: '',
      updatedAt: 9_000,
      width: -2,
    });

    const list = await listSessions();
    expect(list.map((s) => s.id)).toEqual(['newer', 'older']);
    expect(list[0]).not.toHaveProperty('imageWebp');
    expect(list[0]?.clusterCount).toBe(2);
  });

  it('deleteSession and clearAllSessions remove entries from both stores atomically', async () => {
    const fake = createV2ReadyFakeDb();
    __setOpenDbForTests(async () => fake.db);

    await saveSession(makeSession({ id: 's1' }));
    await saveSession(makeSession({ id: 's2' }));

    await deleteSession('s1');
    expect(fake.stores.get(SESSIONS_STORE)?.records.has('s1')).toBe(false);
    expect(fake.stores.get(SESSION_ASSETS_STORE)?.records.has('s1')).toBe(false);
    expect(fake.stores.get(SESSIONS_STORE)?.records.has('s2')).toBe(true);

    await clearAllSessions();
    expect(fake.stores.get(SESSIONS_STORE)?.records.size).toBe(0);
    expect(fake.stores.get(SESSION_ASSETS_STORE)?.records.size).toBe(0);
  });
});

describe('connection lifecycle, retry, and v1 -> v2 upgrade', () => {
  it('withDbRetry retries once on InvalidStateError and succeeds on fresh connection', async () => {
    const first = createV2ReadyFakeDb();
    const second = createV2ReadyFakeDb();
    let openCount = 0;

    vi.spyOn(first.db, 'put').mockRejectedValueOnce(
      new DOMException('Connection is closing', 'InvalidStateError'),
    );

    __setOpenDbForTests(async () => {
      openCount += 1;
      return openCount === 1 ? first.db : second.db;
    });

    const s = makeSession();
    await updateSessionMetadata({
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      width: s.width,
      height: s.height,
      clusters: s.clusters,
      backgroundClusterId: s.backgroundClusterId,
      playback: s.playback,
    });

    expect(openCount).toBe(2);
    expect(second.stores.get(SESSIONS_STORE)?.records.has('session-1')).toBe(true);
  });

  it('withDbRetry throws classified StorageError if retry also fails', async () => {
    const fake = createV2ReadyFakeDb();
    vi.spyOn(fake.db, 'put').mockRejectedValue(
      new DOMException('Database connection is closing', 'InvalidStateError'),
    );
    let openCount = 0;
    __setOpenDbForTests(async () => {
      openCount += 1;
      return fake.db;
    });

    const s = makeSession();
    await expect(
      updateSessionMetadata({
        id: s.id,
        title: s.title,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
        width: s.width,
        height: s.height,
        clusters: s.clusters,
        backgroundClusterId: s.backgroundClusterId,
        playback: s.playback,
      }),
    ).rejects.toMatchObject({ name: 'StorageError', code: 'UNKNOWN' });

    expect(openCount).toBe(2);
  });

  it('rejects with StorageError(BLOCKED) when open is blocked past timeout and resets cache', async () => {
    __setBlockedTimeoutForTests(20);
    const fake = createV2ReadyFakeDb();
    let attempt = 0;

    __setOpenDbForTests(async (_name, _version, callbacks) => {
      attempt += 1;
      if (attempt === 1) {
        callbacks.blocked?.(1, 2, {} as IDBVersionChangeEvent);
        return new Promise<GuessImageDb>(() => {
          // Never resolves during blocked scenario
        });
      }
      return fake.db;
    });

    await expect(listSessions()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'BLOCKED',
    });

    // Subsequent call after unblock opens cleanly
    const list = await listSessions();
    expect(list).toEqual([]);
    expect(attempt).toBe(2);
  });

  it('closes db and resets cache on blocking and terminated callbacks', async () => {
    const first = createV2ReadyFakeDb();
    const second = createV2ReadyFakeDb();
    const captured: { callbacks?: GuessImageOpenCallbacks } = {};
    let openCount = 0;

    __setOpenDbForTests(async (_name, _version, callbacks) => {
      openCount += 1;
      captured.callbacks = callbacks;
      return openCount === 1 ? first.db : second.db;
    });

    await listSessions();
    expect(openCount).toBe(1);

    captured.callbacks?.blocking?.(2, 3, {} as IDBVersionChangeEvent);
    expect(first.closed).toBe(true);

    await listSessions();
    expect(openCount).toBe(2);

    captured.callbacks?.terminated?.();
    await listSessions();
    expect(openCount).toBe(3);
  });

  it('maps openDB VersionError and SecurityError appropriately', async () => {
    __setOpenDbForTests(async () => {
      throw new DOMException('Lower version requested', 'VersionError');
    });
    await expect(listSessions()).rejects.toMatchObject({
      name: 'StorageError',
      code: 'VERSION_MISMATCH',
    });

    __resetDbForTests();
    __setOpenDbForTests(async () => {
      throw new DOMException('Private browsing restriction', 'SecurityError');
    });
    await expect(listSessions()).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  it('handles synchronous throw from openDbImpl without TDZ ReferenceError or caching failed promise', async () => {
    const fake = createV2ReadyFakeDb();
    let openCount = 0;

    __setOpenDbForTests(() => {
      openCount += 1;
      if (openCount === 1) {
        throw new DOMException('Private browsing restriction', 'SecurityError');
      }
      return Promise.resolve(fake.db);
    });

    const firstAttempt = listSessions();
    await expect(firstAttempt).rejects.toBeInstanceOf(StorageUnavailableError);
    await expect(firstAttempt).rejects.toMatchObject({
      name: 'StorageUnavailableError',
      code: 'UNAVAILABLE',
    });
    expect(openCount).toBe(1);

    // Subsequent call invokes openDbImpl again because the synchronously rejected promise was not cached
    const summaries = await listSessions();
    expect(summaries).toEqual([]);
    expect(openCount).toBe(2);
  });

  it('migrates v1 records to v2 split stores inside upgrade without calling blob.arrayBuffer()', async () => {
    const legacyBlob = makeBlob([10, 20, 30, 40], 'image/webp');
    const arrayBufferSpy = vi.spyOn(legacyBlob, 'arrayBuffer');
    const legacyLabels = new Uint8Array(16).fill(1);

    const legacyV1Fake = createFakeIdbDatabase({
      [SESSIONS_STORE]: {
        records: new Map<string, Record<string, unknown>>([
          [
            'v1-valid',
            {
              id: 'v1-valid',
              title: 'V1 Kayıt',
              createdAt: 10,
              updatedAt: 20,
              width: 4,
              height: 4,
              imageWebp: legacyBlob,
              labelMap: legacyLabels,
              clusters: makeClusters(),
              backgroundClusterId: 0,
              playback: makePlayback(),
            },
          ],
          [
            'v1-partial',
            {
              id: 'v1-partial',
              title: 'Eksik Asset',
              createdAt: 10,
              updatedAt: 15,
              width: 4,
              height: 4,
              imageWebp: legacyBlob,
              clusters: makeClusters(),
              backgroundClusterId: 0,
              playback: makePlayback(),
            },
          ],
        ]),
        indexes: new Set([UPDATED_AT_INDEX]),
      },
    });

    __setOpenDbForTests(async (name, version, callbacks) => {
      expect(name).toBe(DB_NAME);
      expect(version).toBe(DB_VERSION);
      const tx = legacyV1Fake.db.transaction([SESSIONS_STORE], 'versionchange');
      callbacks.upgrade?.(legacyV1Fake.db, 1, 2, tx as never, {} as IDBVersionChangeEvent);
      await tx.done;
      return legacyV1Fake.db;
    });

    const summaries = await listSessions();
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(legacyV1Fake.stores.has(SESSION_ASSETS_STORE)).toBe(true);
    expect(summaries.map((s) => s.id)).toEqual(['v1-valid', 'v1-partial']);

    const migratedMeta = legacyV1Fake.stores.get(SESSIONS_STORE)?.records.get('v1-valid');
    expect(migratedMeta).not.toHaveProperty('imageWebp');
    expect(migratedMeta).not.toHaveProperty('labelMap');

    const migratedAsset = legacyV1Fake.stores
      .get(SESSION_ASSETS_STORE)
      ?.records.get('v1-valid') as unknown as SessionAssetRecord;
    expect(migratedAsset.imageBlob).toBe(legacyBlob);
    expect(migratedAsset.labelMap).toBe(legacyLabels);

    const loaded = await getSession('v1-valid');
    expect(loaded?.id).toBe('v1-valid');
    expect(loaded?.imageWebp.size).toBe(4);
  });

  it('aborts versionchange transaction without unhandled rejection when upgradeDatabase fails', async () => {
    const legacyBlob = makeBlob([10, 20, 30, 40], 'image/webp');
    const legacyLabels = new Uint8Array(16).fill(1);
    const legacyV1Fake = createFakeIdbDatabase(
      {
        [SESSIONS_STORE]: {
          records: new Map<string, Record<string, unknown>>([
            [
              'v1-quota',
              {
                id: 'v1-quota',
                title: 'V1 Kayıt',
                createdAt: 10,
                updatedAt: 20,
                width: 4,
                height: 4,
                imageWebp: legacyBlob,
                labelMap: legacyLabels,
                clusters: makeClusters(),
                backgroundClusterId: 0,
                playback: makePlayback(),
              },
            ],
          ]),
          indexes: new Set([UPDATED_AT_INDEX]),
        },
      },
      {
        failPut: (storeName) =>
          storeName === SESSION_ASSETS_STORE
            ? new DOMException('Storage quota exceeded', 'QuotaExceededError')
            : null,
      },
    );

    let abortSpy: ReturnType<typeof vi.spyOn> | undefined;
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandledRejections.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    try {
      __setOpenDbForTests(async (_name, _version, callbacks) => {
        const tx = legacyV1Fake.db.transaction([SESSIONS_STORE], 'versionchange');
        abortSpy = vi.spyOn(tx, 'abort');
        callbacks.upgrade?.(legacyV1Fake.db, 1, 2, tx as never, {} as IDBVersionChangeEvent);
        await tx.done;
        return legacyV1Fake.db;
      });

      await expect(listSessions()).rejects.toMatchObject({
        name: 'StorageError',
        code: 'ABORTED',
      });
      expect(abortSpy).toHaveBeenCalledTimes(1);

      // Flush turn to confirm no unhandledRejection was emitted
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});

describe('storage estimate and persistent storage helpers', () => {
  it('getStorageEstimate returns usage, quota, and clamped ratio or null when unavailable', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => ({ usage: 850, quota: 1000 })),
      },
    });
    expect(await getStorageEstimate()).toEqual({
      usageBytes: 850,
      quotaBytes: 1000,
      ratio: 0.85,
    });

    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => ({ usage: 10, quota: 0 })),
      },
    });
    expect(await getStorageEstimate()).toBeNull();

    vi.stubGlobal('navigator', {
      storage: {
        estimate: vi.fn(async () => {
          throw new Error('Blocked');
        }),
      },
    });
    expect(await getStorageEstimate()).toBeNull();

    vi.stubGlobal('navigator', {});
    expect(await getStorageEstimate()).toBeNull();
  });

  it('requestPersistentStorage returns true when already persisted or granted, false otherwise', async () => {
    const persistMock = vi.fn(async () => true);
    vi.stubGlobal('navigator', {
      storage: {
        persisted: vi.fn(async () => true),
        persist: persistMock,
      },
    });
    expect(await requestPersistentStorage()).toBe(true);
    expect(persistMock).not.toHaveBeenCalled();

    vi.stubGlobal('navigator', {
      storage: {
        persisted: vi.fn(async () => false),
        persist: vi.fn(async () => true),
      },
    });
    expect(await requestPersistentStorage()).toBe(true);

    vi.stubGlobal('navigator', {
      storage: {
        persisted: vi.fn(async () => false),
        persist: vi.fn(async () => {
          throw new Error('Denied');
        }),
      },
    });
    expect(await requestPersistentStorage()).toBe(false);
  });
});
