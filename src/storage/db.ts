import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ColorCluster, PlaybackConfig } from '../engine/types';

export const DB_NAME = 'guess-image-db';
export const DB_VERSION = 1;
export const SESSIONS_STORE = 'sessions';
export const UPDATED_AT_INDEX = 'by-updated';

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

export interface StudioSessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  width: number;
  height: number;
  imageWebp: Blob;
  clusterCount: number;
}

interface GuessImageDBSchema extends DBSchema {
  [SESSIONS_STORE]: {
    key: string;
    value: GameSessionRecord;
    indexes: {
      [UPDATED_AT_INDEX]: number;
    };
  };
}

export class StorageUnavailableError extends Error {
  readonly code = 'INDEXEDDB_UNAVAILABLE';

  constructor(
    message = 'IndexedDB is unavailable in this browser context.',
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'StorageUnavailableError';
  }
}

let dbPromise: Promise<IDBPDatabase<GuessImageDBSchema>> | null = null;

function isIndexedDbPresent(): boolean {
  try {
    return typeof globalThis.indexedDB !== 'undefined' && globalThis.indexedDB !== null;
  } catch {
    return false;
  }
}

async function getDb(): Promise<IDBPDatabase<GuessImageDBSchema>> {
  if (!isIndexedDbPresent()) {
    throw new StorageUnavailableError();
  }

  if (dbPromise) {
    return dbPromise;
  }

  const pending = openDB<GuessImageDBSchema>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const store = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        store.createIndex(UPDATED_AT_INDEX, 'updatedAt');
      }
    },
    blocking() {
      void pending.then((db) => {
        db.close();
        if (dbPromise === pending) {
          dbPromise = null;
        }
      });
    },
    terminated() {
      if (dbPromise === pending) {
        dbPromise = null;
      }
    },
  }).catch((error: unknown) => {
    if (dbPromise === pending) {
      dbPromise = null;
    }
    throw new StorageUnavailableError('Failed to open IndexedDB session database.', {
      cause: error,
    });
  });

  dbPromise = pending;
  return pending;
}

/**
 * Persist or update a game session record in IndexedDB.
 */
export async function saveSession(record: GameSessionRecord): Promise<void> {
  const db = await getDb();
  await db.put(SESSIONS_STORE, record);
}

/**
 * List saved sessions ordered by newest `updatedAt` first, omitting heavy pixel label buffers.
 */
export async function listSessions(): Promise<StudioSessionSummary[]> {
  const db = await getDb();
  const tx = db.transaction(SESSIONS_STORE, 'readonly');
  const index = tx.store.index(UPDATED_AT_INDEX);
  const summaries: StudioSessionSummary[] = [];

  let cursor = await index.openCursor(null, 'prev');
  while (cursor) {
    const rec = cursor.value;
    summaries.push({
      id: rec.id,
      title: rec.title,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      width: rec.width,
      height: rec.height,
      imageWebp: rec.imageWebp,
      clusterCount: rec.clusters.length,
    });
    cursor = await cursor.continue();
  }

  await tx.done;
  return summaries;
}

/**
 * Retrieve a full game session record by ID.
 */
export async function getSession(id: string): Promise<GameSessionRecord | undefined> {
  const db = await getDb();
  return db.get(SESSIONS_STORE, id);
}

/**
 * Delete a single saved session by ID.
 */
export async function deleteSession(id: string): Promise<void> {
  const db = await getDb();
  await db.delete(SESSIONS_STORE, id);
}

/**
 * Remove all saved sessions from IndexedDB.
 */
export async function clearAllSessions(): Promise<void> {
  const db = await getDb();
  await db.clear(SESSIONS_STORE);
}
