// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColorCluster } from '../../src/engine/types';
import type { AnalyzeImageResult } from '../../src/engine/worker-client';

const { mockWorkerClient, makeAnalyzeResult } = vi.hoisted(() => {
  const buildAnalyzeResult = (): AnalyzeImageResult => {
    const clusters: ColorCluster[] = [
      {
        id: 0,
        oklab: [0.2, 0, 0],
        rgb: [24, 28, 36],
        hex: '#181C24',
        pixelCount: 10,
        areaRatio: 0.625,
        isBackground: true,
      },
      {
        id: 1,
        oklab: [0.75, 0.1, 0.12],
        rgb: [232, 145, 72],
        hex: '#E89148',
        pixelCount: 6,
        areaRatio: 0.375,
        isBackground: false,
      },
    ];
    return {
      width: 4,
      height: 4,
      workingWebpBlob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' }),
      workingRgba: new Uint8ClampedArray(4 * 4 * 4).fill(200),
      labelMap: new Uint8Array(4 * 4).fill(1),
      clusters,
      backgroundClusterId: 0,
      defaultSmartOrder: [1, 0],
      defaultClassicOrder: [0, 1],
    };
  };

  return {
    makeAnalyzeResult: buildAnalyzeResult,
    mockWorkerClient: {
      analyzeImage: vi.fn(async () => buildAnalyzeResult()),
      dispose: vi.fn(),
    },
  };
});

vi.mock('../../src/engine/worker-client', async () => {
  const actual = await vi.importActual<typeof import('../../src/engine/worker-client')>(
    '../../src/engine/worker-client',
  );
  return {
    ...actual,
    createEngineWorkerClient: () => mockWorkerClient,
  };
});

vi.mock('../../src/audio/sound-engine', () => ({
  LiveSoundEngine: class MockLiveSoundEngine {
    ensureContext(): void {}
    playStepChime(): void {}
    playRevealChord(): void {}
    dispose(): void {}
  },
}));

vi.mock('../../src/storage/db', async () => {
  const actual =
    await vi.importActual<typeof import('../../src/storage/db')>('../../src/storage/db');
  return {
    ...actual,
    listSessions: vi.fn(async () => []),
    saveSession: vi.fn(async () => {}),
    updateSessionMetadata: vi.fn(async () => {}),
    getSession: vi.fn(async () => undefined),
    deleteSession: vi.fn(async () => {}),
    getStorageEstimate: vi.fn(async () => null),
    requestPersistentStorage: vi.fn(async () => true),
  };
});

import * as db from '../../src/storage/db';
import { createStudioState, type StudioState } from '../../src/state/studio.svelte';

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe('StudioState storage resilience', () => {
  let studio: StudioState;

  beforeEach(() => {
    vi.clearAllMocks();
    mockWorkerClient.analyzeImage.mockImplementation(async () => makeAnalyzeResult());
    vi.mocked(db.listSessions).mockResolvedValue([]);
    vi.mocked(db.saveSession).mockResolvedValue(undefined);
    vi.mocked(db.updateSessionMetadata).mockResolvedValue(undefined);
    vi.mocked(db.getSession).mockResolvedValue(undefined);
    vi.mocked(db.deleteSession).mockResolvedValue(undefined);
    vi.mocked(db.getStorageEstimate).mockResolvedValue(null);
    vi.mocked(db.requestPersistentStorage).mockResolvedValue(true);
    studio = createStudioState();
  });

  afterEach(() => {
    studio.dispose();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('surfaces QuotaExceededError on loadImageBlob without false toast and keeps session in RAM', async () => {
    const quotaErr = new DOMException('Quota exceeded', 'QuotaExceededError');
    vi.mocked(db.saveSession).mockRejectedValueOnce(quotaErr);

    await studio.init();
    await studio.loadImageBlob(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      'test',
    );

    expect(studio.hasSession).toBe(true);
    expect(studio.hasUnsavedChanges).toBe(true);
    expect(studio.toastMessage).toBeNull();
    expect(studio.storageWarning).toEqual({
      kind: 'QUOTA_EXCEEDED',
      severity: 'danger',
      message:
        'Tarayıcı depolama alanı dolu. Kaydetmek için eski oturumlardan silin veya çalışmayı .guessgame olarak indirin.',
    });
    expect(studio.errorMessage).toBe(studio.storageWarning?.message);
  });

  it('handles UNAVAILABLE on init and save with one-time toast while keeping RAM session functional', async () => {
    vi.useFakeTimers();
    vi.mocked(db.listSessions).mockRejectedValue(new db.StorageUnavailableError());
    vi.mocked(db.saveSession).mockRejectedValue(new db.StorageUnavailableError());

    await studio.init();
    expect(studio.storageWarning?.kind).toBe('UNAVAILABLE');
    expect(studio.storageWarning?.severity).toBe('warn');
    expect(studio.toastMessage).toContain('tarayıcı depolaması kapalı');

    vi.advanceTimersByTime(4000);
    expect(studio.toastMessage).toBeNull();

    await studio.loadImageBlob(new Blob([new Uint8Array([5, 6])], { type: 'image/png' }), 'incog');
    expect(studio.hasSession).toBe(true);
    expect(studio.hasUnsavedChanges).toBe(true);
    expect(studio.storageWarning?.kind).toBe('UNAVAILABLE');
    expect(studio.toastMessage).toBeNull();
  });

  it('routes BLOCKED and VERSION_MISMATCH to danger storageWarning and errorMessage', async () => {
    await studio.init();

    vi.mocked(db.saveSession).mockRejectedValueOnce(
      new db.StorageError('BLOCKED', 'Blocked by another tab'),
    );
    await studio.loadImageBlob(new Blob([new Uint8Array([1])], { type: 'image/png' }), 'tab');

    expect(studio.storageWarning?.kind).toBe('BLOCKED');
    expect(studio.storageWarning?.severity).toBe('danger');
    expect(studio.errorMessage).toContain('başka bir sekmede açık');

    const versionErr = new DOMException('Version mismatch', 'VersionError');
    vi.mocked(db.listSessions).mockRejectedValueOnce(versionErr);
    await studio.init();

    expect(studio.storageWarning?.kind).toBe('VERSION_MISMATCH');
    expect(studio.storageWarning?.severity).toBe('danger');
    expect(studio.errorMessage).toContain('başka bir sekmede açık');
  });

  it('surfaces CORRUPT error on selectSession with actionable Turkish backup guidance', async () => {
    await studio.init();
    vi.mocked(db.getSession).mockRejectedValueOnce(
      new db.StorageError('CORRUPT', 'Corrupt payload'),
    );

    await studio.selectSession('corrupt-id');

    expect(studio.errorMessage).toContain('bozulmuş');
    expect(studio.errorMessage).toContain('.guessgame');
  });

  it('routes initial loadImageBlob via saveSession and subsequent debounced edits via updateSessionMetadata', async () => {
    vi.useFakeTimers();
    await studio.init();
    await studio.loadImageBlob(new Blob([new Uint8Array([7, 8])], { type: 'image/png' }), 'split');

    expect(db.saveSession).toHaveBeenCalledTimes(1);
    expect(db.updateSessionMetadata).not.toHaveBeenCalled();
    expect(db.requestPersistentStorage).toHaveBeenCalledTimes(1);
    expect(studio.hasUnsavedChanges).toBe(false);

    studio.updatePlayback({ totalDurationSec: 12 });
    studio.reorderSwatch(0, 1);
    expect(studio.hasUnsavedChanges).toBe(true);

    await vi.advanceTimersByTimeAsync(360);

    expect(db.saveSession).toHaveBeenCalledTimes(1);
    expect(db.updateSessionMetadata).toHaveBeenCalledTimes(1);
    expect(studio.hasUnsavedChanges).toBe(false);
  });

  it('shows passive QUOTA_HIGH at >=85%, clears at 50%, and clears QUOTA_EXCEEDED on removeSession', async () => {
    await studio.init();

    vi.mocked(db.getStorageEstimate).mockResolvedValueOnce({
      usageBytes: 90,
      quotaBytes: 100,
      ratio: 0.9,
    });
    await studio.loadImageBlob(new Blob([new Uint8Array([1])], { type: 'image/png' }), 'high');

    expect(studio.storageWarning).toEqual({
      kind: 'QUOTA_HIGH',
      severity: 'warn',
      message:
        'Tarayıcı depolama alanı %90 dolu. Eski oturumlardan silin veya çalışmayı .guessgame olarak indirin.',
    });

    vi.mocked(db.getStorageEstimate).mockResolvedValueOnce({
      usageBytes: 50,
      quotaBytes: 100,
      ratio: 0.5,
    });
    await studio.loadImageBlob(new Blob([new Uint8Array([2])], { type: 'image/png' }), 'ok');
    expect(studio.storageWarning).toBeNull();

    vi.mocked(db.saveSession).mockRejectedValueOnce(
      new DOMException('Quota exceeded', 'QuotaExceededError'),
    );
    await studio.loadImageBlob(new Blob([new Uint8Array([3])], { type: 'image/png' }), 'full');
    expect(studio.storageWarning?.kind).toBe('QUOTA_EXCEEDED');
    expect(studio.errorMessage).toContain('Tarayıcı depolama alanı dolu');

    vi.mocked(db.getStorageEstimate).mockResolvedValueOnce({
      usageBytes: 40,
      quotaBytes: 100,
      ratio: 0.4,
    });
    await studio.removeSession('old-session-id');

    expect(db.deleteSession).toHaveBeenCalledWith('old-session-id');
    expect(studio.storageWarning).toBeNull();
    expect(studio.errorMessage).toBeNull();
  });

  it('flushes pending debounced metadata save immediately on visibilitychange (hidden) and pagehide', async () => {
    vi.useFakeTimers();
    await studio.init();
    await studio.loadImageBlob(new Blob([new Uint8Array([9])], { type: 'image/png' }), 'flush');
    expect(db.updateSessionMetadata).toHaveBeenCalledTimes(0);

    // 1. visibilitychange -> hidden
    studio.updatePlayback({ headlineText: 'Gizli' });
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);

    expect(db.updateSessionMetadata).toHaveBeenCalledTimes(1);
    expect(studio.hasUnsavedChanges).toBe(false);

    // 2. pagehide
    studio.updatePlayback({ totalDurationSec: 22 });
    window.dispatchEvent(new Event('pagehide'));
    await vi.advanceTimersByTimeAsync(0);

    expect(db.updateSessionMetadata).toHaveBeenCalledTimes(2);
    expect(studio.hasUnsavedChanges).toBe(false);
  });

  it('uses real microtask flush check without waiting 350ms when pagehide fires', async () => {
    await studio.init();
    await studio.loadImageBlob(new Blob([new Uint8Array([4])], { type: 'image/png' }), 'fast');

    studio.updatePlayback({ totalDurationSec: 15 });
    expect(db.updateSessionMetadata).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('pagehide'));
    await flushMicrotasks();

    expect(db.updateSessionMetadata).toHaveBeenCalledTimes(1);
    expect(db.saveSession).toHaveBeenCalledTimes(1);
  });

  it('suppresses false success toast on reanalyzeClusters failure and flushes pending edit on dispose', async () => {
    vi.useFakeTimers();
    await studio.init();
    await studio.loadImageBlob(new Blob([new Uint8Array([4])], { type: 'image/png' }), 'reanalyze');

    // Clear initial success toast
    vi.advanceTimersByTime(4000);
    expect(studio.toastMessage).toBeNull();

    vi.mocked(db.saveSession).mockRejectedValueOnce(new DOMException('Abort', 'AbortError'));
    await studio.reanalyzeClusters(10);

    // On ABORTED, handleStorageError shows an error/warning toast, NOT the success toast
    expect(studio.toastMessage).not.toContain('yeniden ayrıştırıldı');
    expect(studio.hasUnsavedChanges).toBe(true);
    expect(studio.storageWarning?.kind).toBe('ABORTED');

    // Subsequent edit should retry full save because assetPersistedSessionId was cleared on reanalyze
    vi.mocked(db.saveSession).mockResolvedValueOnce(undefined);
    studio.updatePlayback({ totalDurationSec: 20 });
    studio.dispose();
    await vi.advanceTimersByTimeAsync(0);

    expect(db.saveSession).toHaveBeenCalledTimes(3);
  });
});
