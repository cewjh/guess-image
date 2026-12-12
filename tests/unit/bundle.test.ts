import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ColorCluster, PlaybackConfig } from '../../src/engine/types';
import {
  decodeGuessGameBundle,
  encodeGuessGameBlob,
  encodeGuessGameBundle,
  GuessGameBundleError,
  type GuessGameManifest,
} from '../../src/storage/bundle';
import type { GameSessionRecord } from '../../src/storage/db';
import {
  DEFAULT_STUDIO_PREFS,
  loadPrefs,
  resetPrefs,
  savePrefs,
  STUDIO_PREFS_KEY,
} from '../../src/storage/prefs';

function createFixtureSession(): Omit<GameSessionRecord, 'id' | 'updatedAt'> {
  const width = 4;
  const height = 4;
  const labelMap = new Uint8Array([0, 0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 0, 0, 1]);
  const clusters: ColorCluster[] = [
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
  const playback: PlaybackConfig = {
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
  const imageBytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
  ]);
  const imageWebp = new Blob([imageBytes], { type: 'image/webp' });

  return {
    title: 'Turuncu Kedi',
    createdAt: 1765400000000,
    width,
    height,
    imageWebp,
    labelMap,
    clusters,
    backgroundClusterId: 0,
    playback,
  };
}

function manifestFromSession(
  session: Omit<GameSessionRecord, 'id' | 'updatedAt'>,
): GuessGameManifest {
  return {
    formatVersion: 1,
    title: session.title,
    createdAt: session.createdAt,
    width: session.width,
    height: session.height,
    clusters: session.clusters,
    backgroundClusterId: session.backgroundClusterId,
    playback: session.playback,
  };
}

describe('.guessgame bundle codec', () => {
  it('round-trips manifest, imageBlob bytes, and labelMap cleanly', async () => {
    const session = createFixtureSession();
    const expectedImageBytes = new Uint8Array(await session.imageWebp.arrayBuffer());

    const encoded = await encodeGuessGameBundle(session);
    const decoded = await decodeGuessGameBundle(encoded);

    expect(decoded.manifest).toEqual(manifestFromSession(session));
    expect(decoded.labelMap).toEqual(session.labelMap);
    expect(decoded.imageBlob.type).toBe('image/webp');
    const decodedImageBytes = new Uint8Array(await decoded.imageBlob.arrayBuffer());
    expect(decodedImageBytes).toEqual(expectedImageBytes);
  });

  it('produces a downloadable Blob via encodeGuessGameBlob', async () => {
    const session = createFixtureSession();
    const blob = await encodeGuessGameBlob(session);
    expect(blob.size).toBeGreaterThan(0);

    const decoded = await decodeGuessGameBundle(new Uint8Array(await blob.arrayBuffer()));
    expect(decoded.manifest.title).toBe(session.title);
    expect(decoded.labelMap).toEqual(session.labelMap);
  });

  it('rejects corrupt or empty bytes', async () => {
    await expect(decodeGuessGameBundle(new Uint8Array(0))).rejects.toThrow(GuessGameBundleError);
    await expect(decodeGuessGameBundle(new Uint8Array([1, 2, 3, 4, 5]))).rejects.toThrow(
      GuessGameBundleError,
    );
  });

  it('rejects archives missing labels.bin, image.webp, or manifest.json', async () => {
    const session = createFixtureSession();
    const manifestBytes = strToU8(JSON.stringify(manifestFromSession(session)));
    const imageBytes = new Uint8Array(await session.imageWebp.arrayBuffer());

    const missingLabels = zipSync({
      'manifest.json': manifestBytes,
      'image.webp': imageBytes,
    });
    await expect(decodeGuessGameBundle(missingLabels)).rejects.toThrow(/labels\.bin/);

    const missingImage = zipSync({
      'manifest.json': manifestBytes,
      'labels.bin': session.labelMap,
    });
    await expect(decodeGuessGameBundle(missingImage)).rejects.toThrow(/image\.webp/);

    const missingManifest = zipSync({
      'image.webp': imageBytes,
      'labels.bin': session.labelMap,
    });
    await expect(decodeGuessGameBundle(missingManifest)).rejects.toThrow(/manifest\.json/);
  });

  it('rejects wrong formatVersion', async () => {
    const session = createFixtureSession();
    const badManifest = {
      ...manifestFromSession(session),
      formatVersion: 2,
    };
    const archive = zipSync({
      'manifest.json': strToU8(JSON.stringify(badManifest)),
      'image.webp': new Uint8Array(await session.imageWebp.arrayBuffer()),
      'labels.bin': session.labelMap,
    });

    await expect(decodeGuessGameBundle(archive)).rejects.toThrow(/formatVersion/);
  });

  it('rejects mismatched labelMap.length !== width * height', async () => {
    const session = createFixtureSession();
    const archive = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifestFromSession(session))),
      'image.webp': new Uint8Array(await session.imageWebp.arrayBuffer()),
      'labels.bin': new Uint8Array([0, 1, 0]),
    });

    await expect(decodeGuessGameBundle(archive)).rejects.toThrow(/Label map byte length/);
  });

  it('rejects invalid JSON manifest', async () => {
    const session = createFixtureSession();
    const archive = zipSync({
      'manifest.json': strToU8('{not-valid-json'),
      'image.webp': new Uint8Array(await session.imageWebp.arrayBuffer()),
      'labels.bin': session.labelMap,
    });

    await expect(decodeGuessGameBundle(archive)).rejects.toThrow(/Invalid JSON/);
  });

  it('rejects invalid dimensions, invalid clusters/orderedClusterIds, and unexpected entries', async () => {
    const session = createFixtureSession();
    const imageBytes = new Uint8Array(await session.imageWebp.arrayBuffer());

    const oddWidthManifest = {
      ...manifestFromSession(session),
      width: 3,
    };
    const oddArchive = zipSync({
      'manifest.json': strToU8(JSON.stringify(oddWidthManifest)),
      'image.webp': imageBytes,
      'labels.bin': new Uint8Array(3 * 4),
    });
    await expect(decodeGuessGameBundle(oddArchive)).rejects.toThrow(/Invalid dimensions/);

    const badOrderManifest = {
      ...manifestFromSession(session),
      playback: {
        ...session.playback,
        orderedClusterIds: [1, 99],
      },
    };
    const badOrderArchive = zipSync({
      'manifest.json': strToU8(JSON.stringify(badOrderManifest)),
      'image.webp': imageBytes,
      'labels.bin': session.labelMap,
    });
    await expect(decodeGuessGameBundle(badOrderArchive)).rejects.toThrow(/orderedClusterIds/);

    const unexpectedEntryArchive = zipSync({
      'manifest.json': strToU8(JSON.stringify(manifestFromSession(session))),
      'image.webp': imageBytes,
      'labels.bin': session.labelMap,
      'extra.txt': strToU8('unexpected'),
    });
    await expect(decodeGuessGameBundle(unexpectedEntryArchive)).rejects.toThrow(/Unexpected entry/);
  });
});

describe('studio prefs localStorage wrapper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns default prefs when localStorage is absent', () => {
    vi.stubGlobal('localStorage', undefined);

    const prefs = loadPrefs();
    expect(prefs).toEqual(DEFAULT_STUDIO_PREFS);
    expect(prefs).not.toHaveProperty('defaultSafeZone');

    const saved = savePrefs({ defaultFps: 60 });
    expect(saved.defaultFps).toBe(60);
    expect(saved).not.toHaveProperty('defaultSafeZone');
  });

  it('falls back to defaults when localStorage contains corrupted JSON', () => {
    const store = new Map<string, string>([[STUDIO_PREFS_KEY, '{corrupted_json']]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    });

    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
  });

  it('sanitizes invalid fields, ignores legacy defaultSafeZone, and survives QuotaExceededError on save', () => {
    const store = new Map<string, string>([
      [
        STUDIO_PREFS_KEY,
        JSON.stringify({
          defaultSafeZone: 'tiktok',
          defaultFps: 120,
          soundEnabled: false,
          safariNoticeDismissed: 'nope',
        }),
      ],
    ]);

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    });

    const loaded = loadPrefs();
    expect(loaded).toEqual({
      defaultFps: 30,
      soundEnabled: false,
      safariNoticeDismissed: false,
    });
    expect('defaultSafeZone' in loaded).toBe(false);

    const saved = savePrefs({ defaultFps: 60, safariNoticeDismissed: true });
    expect(saved.defaultFps).toBe(60);
    expect(saved.safariNoticeDismissed).toBe(true);

    expect(resetPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
  });
});
