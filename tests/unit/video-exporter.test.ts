import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ColorCluster, PlaybackConfig } from '../../src/engine/types';

const mockState = vi.hoisted(() => ({
  canEncodeVideo: vi.fn(),
  canEncodeAudio: vi.fn(),
  canvasSourceConfigs: [] as Array<Record<string, unknown>>,
  outputInstances: [] as Array<{
    addVideoTrack: ReturnType<typeof vi.fn>;
    addAudioTrack: ReturnType<typeof vi.fn>;
    start: ReturnType<typeof vi.fn>;
    finalize: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    target: { buffer: ArrayBuffer | null };
  }>,
  rendererInstances: [] as Array<{
    kind: 'canvas2d';
    canvas: unknown;
    setSource: ReturnType<typeof vi.fn>;
    drawFrame: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }>,
  packetsPerAdd: 1,
  maxPacketsToEmit: Number.POSITIVE_INFINITY,
  abortControllerToTriggerOnFrame: null as {
    controller: AbortController;
    frameIndex: number;
  } | null,
}));

vi.mock('mediabunny', () => {
  class Quality {
    readonly options: unknown;
    constructor(options: unknown) {
      this.options = options;
    }
  }

  class Mp4OutputFormat {
    readonly options: unknown;
    constructor(options?: unknown) {
      this.options = options;
    }
  }

  class BufferTarget {
    buffer: ArrayBuffer | null = new ArrayBuffer(64);
  }

  class CanvasSource {
    readonly canvas: unknown;
    readonly encodingConfig: Record<string, unknown>;
    private addCount = 0;

    constructor(canvas: unknown, encodingConfig: Record<string, unknown>) {
      this.canvas = canvas;
      this.encodingConfig = encodingConfig;
      mockState.canvasSourceConfigs.push(encodingConfig);
    }

    async add(): Promise<void> {
      const idx = this.addCount;
      this.addCount += 1;

      if (
        mockState.abortControllerToTriggerOnFrame &&
        idx === mockState.abortControllerToTriggerOnFrame.frameIndex
      ) {
        mockState.abortControllerToTriggerOnFrame.controller.abort();
      }

      const cb = this.encodingConfig.onEncodedPacket as
        ((packet: unknown, meta: unknown) => unknown) | undefined;
      for (let i = 0; i < mockState.packetsPerAdd; i += 1) {
        if (idx < mockState.maxPacketsToEmit) {
          cb?.({}, undefined);
        }
      }
    }

    close(): void {}
  }

  class AudioBufferSource {
    async add(): Promise<void> {}
    close(): void {}
  }

  class Output {
    readonly target: { buffer: ArrayBuffer | null };
    readonly addVideoTrack = vi.fn();
    readonly addAudioTrack = vi.fn();
    readonly start = vi.fn(async () => undefined);
    readonly finalize = vi.fn(async () => undefined);
    readonly cancel = vi.fn(async () => undefined);

    constructor(options: { target: { buffer: ArrayBuffer | null } }) {
      this.target = options.target;
      mockState.outputInstances.push(this);
    }
  }

  return {
    AudioBufferSource,
    BufferTarget,
    CanvasSource,
    Mp4OutputFormat,
    Output,
    Quality,
    canEncodeAudio: mockState.canEncodeAudio,
    canEncodeVideo: mockState.canEncodeVideo,
  };
});

vi.mock('../../src/render/types', () => ({
  createStageRenderer: vi.fn((canvas: unknown) => {
    const renderer = {
      kind: 'canvas2d' as const,
      canvas,
      setSource: vi.fn(),
      drawFrame: vi.fn(),
      dispose: vi.fn(),
    };
    mockState.rendererInstances.push(renderer);
    return renderer;
  }),
}));

import {
  buildExportFilename,
  canShareVideoFile,
  detectExportCapabilities,
  estimateExportSizeBytes,
  ExportAbortedError,
  exportStudioVideo,
  ExportUnsupportedError,
  getDefaultBitrateForFps,
  H264_PROFILE_CANDIDATES,
  shareVideoFile,
} from '../../src/export/video-exporter';

function makeMinimalParams(overrides: Partial<PlaybackConfig> = {}) {
  const clusters: ColorCluster[] = [
    {
      id: 0,
      oklab: [0.5, 0.05, -0.05],
      rgb: [120, 140, 180],
      hex: '#788CB4',
      pixelCount: 4,
      areaRatio: 1,
      isBackground: true,
    },
  ];
  const playback: PlaybackConfig = {
    curveMode: 'smart',
    visualStyle: 'posterize-to-true',
    orderedClusterIds: [0],
    totalDurationSec: 1,
    finalHoldSec: 0.2,
    stepTransitionSec: 0.1,
    headlineText: 'Test',
    showStepCounter: true,
    soundEnabled: false,
    ...overrides,
  };
  return {
    width: 2,
    height: 2,
    originalRgba: new Uint8ClampedArray(16),
    labelMap: new Uint8Array(4),
    clusters,
    playback,
    title: 'Örnek Çalışma',
    options: {
      fps: 30 as const,
      width: 1080 as const,
      height: 1920 as const,
      bitrateBps: 8_000_000,
    },
  };
}

function installMockWebCodecsGlobals(): void {
  class MockOffscreenCanvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
  }

  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
  vi.stubGlobal('VideoEncoder', { isConfigSupported: vi.fn(async () => ({ supported: true })) });
  vi.stubGlobal('VideoFrame', function MockVideoFrame() {});
}

beforeEach(() => {
  mockState.canEncodeVideo.mockReset();
  mockState.canEncodeAudio.mockReset();
  mockState.canvasSourceConfigs = [];
  mockState.outputInstances = [];
  mockState.rendererInstances = [];
  mockState.packetsPerAdd = 1;
  mockState.maxPacketsToEmit = Number.POSITIVE_INFINITY;
  mockState.abortControllerToTriggerOnFrame = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('video-exporter helpers', () => {
  it('returns locked bitrates for 30fps and 60fps', () => {
    expect(getDefaultBitrateForFps(30)).toBe(8_000_000);
    expect(getDefaultBitrateForFps(60)).toBe(12_000_000);
    expect(H264_PROFILE_CANDIDATES).toEqual(['avc1.4d002a', 'avc1.42002a']);
  });

  it('estimates positive export file sizes scaling with duration, bitrate, and audio', () => {
    const videoOnly = estimateExportSizeBytes(18, 8_000_000, false);
    const withAudio = estimateExportSizeBytes(18, 8_000_000, true);
    const sixtyFps = estimateExportSizeBytes(18, 12_000_000, true);

    expect(videoOnly).toBeGreaterThan(15_000_000);
    expect(withAudio).toBeGreaterThan(videoOnly);
    expect(sixtyFps).toBeGreaterThan(withAudio);
    expect(estimateExportSizeBytes(0, 8_000_000, true)).toBe(0);
  });

  it('builds ASCII-safe filenames for MP4 and WebM', () => {
    expect(buildExportFilename('Roket Amblemi — Şehir!', 'video/mp4')).toBe(
      'roket-amblemi-sehir-9x16.mp4',
    );
    expect(buildExportFilename('Güzel Görsel', 'video/webm')).toBe('guzel-gorsel-9x16.webm');
    expect(buildExportFilename('   ', 'video/mp4')).toBe('guess-image-9x16.mp4');
  });

  it('detects browser capabilities safely in Node and with stubbed globals', () => {
    vi.stubGlobal('VideoEncoder', undefined);
    vi.stubGlobal('VideoFrame', undefined);
    vi.stubGlobal('MediaRecorder', undefined);
    vi.stubGlobal('navigator', {});

    expect(detectExportCapabilities()).toEqual({
      webCodecs: false,
      mediaRecorder: false,
      canShareFiles: false,
    });

    vi.stubGlobal('VideoEncoder', { isConfigSupported: async () => ({ supported: true }) });
    vi.stubGlobal('VideoFrame', function MockVideoFrame() {});
    vi.stubGlobal('MediaRecorder', function MockMediaRecorder() {});
    vi.stubGlobal('navigator', {
      share: async () => undefined,
      canShare: () => true,
    });

    expect(detectExportCapabilities()).toEqual({
      webCodecs: true,
      mediaRecorder: true,
      canShareFiles: true,
    });
  });

  it('checks file sharing capability and ignores user AbortError cancellations', async () => {
    const fakeFile = new Blob(['mp4'], { type: 'video/mp4' }) as unknown as File;

    vi.stubGlobal('navigator', {});
    expect(canShareVideoFile(fakeFile)).toBe(false);
    expect(await shareVideoFile(fakeFile, 'Test')).toBe(false);

    const abortErr = new Error('User cancelled');
    abortErr.name = 'AbortError';
    vi.stubGlobal('navigator', {
      canShare: () => true,
      share: vi.fn(async () => {
        throw abortErr;
      }),
    });

    expect(canShareVideoFile(fakeFile)).toBe(true);
    await expect(shareVideoFile(fakeFile, 'Test')).resolves.toBe(false);
  });

  it('aborts immediately when AbortSignal is already aborted and throws ExportUnsupportedError when both encoders are unavailable', async () => {
    const controller = new AbortController();
    controller.abort();
    const base = makeMinimalParams();

    await expect(
      exportStudioVideo({
        ...base,
        options: { ...base.options, signal: controller.signal },
      }),
    ).rejects.toBeInstanceOf(ExportAbortedError);

    vi.stubGlobal('VideoEncoder', undefined);
    vi.stubGlobal('VideoFrame', undefined);
    vi.stubGlobal('MediaRecorder', undefined);

    await expect(exportStudioVideo(base)).rejects.toBeInstanceOf(ExportUnsupportedError);
  });
});

describe('exportStudioVideo WebCodecs pipeline', () => {
  it('probes avc1.4d002a then falls back to avc1.42002a, enforces latencyMode=realtime, large keyFrameInterval, and 2-arg drawFrame calls', async () => {
    installMockWebCodecsGlobals();
    mockState.canEncodeVideo.mockImplementation(
      async (_codec: string, opts: { fullCodecString?: string }) =>
        opts.fullCodecString === 'avc1.42002a',
    );

    const params = makeMinimalParams({ totalDurationSec: 1 });
    const result = await exportStudioVideo(params);

    expect(result.method).toBe('webcodecs');
    expect(result.mimeType).toBe('video/mp4');
    expect(result.warningNote).toBeUndefined();

    expect(mockState.canEncodeVideo).toHaveBeenCalledTimes(2);
    expect(mockState.canEncodeVideo.mock.calls[0]?.[1]).toMatchObject({
      fullCodecString: 'avc1.4d002a',
      latencyMode: 'realtime',
    });
    expect(mockState.canEncodeVideo.mock.calls[1]?.[1]).toMatchObject({
      fullCodecString: 'avc1.42002a',
      latencyMode: 'realtime',
    });

    const sourceConfig = mockState.canvasSourceConfigs[0];
    expect(sourceConfig).toBeDefined();
    expect(sourceConfig?.fullCodecString).toBe('avc1.42002a');
    expect(sourceConfig?.latencyMode).toBe('realtime');
    expect(sourceConfig?.keyFrameInterval).toBeGreaterThanOrEqual(60);

    const renderer = mockState.rendererInstances[0];
    expect(renderer).toBeDefined();
    expect(renderer?.drawFrame).toHaveBeenCalledTimes(30);
    for (const call of renderer?.drawFrame.mock.calls ?? []) {
      expect(call).toHaveLength(2);
    }
    expect(renderer?.dispose).toHaveBeenCalledTimes(1);
    expect(mockState.outputInstances[0]?.finalize).toHaveBeenCalledTimes(1);
    expect(mockState.outputInstances[0]?.cancel).not.toHaveBeenCalled();
  });

  it('fails when encodedVideoPackets === 0 and attaches a warningNote when frames are partially dropped', async () => {
    installMockWebCodecsGlobals();
    mockState.canEncodeVideo.mockResolvedValue(true);

    mockState.packetsPerAdd = 0;
    await expect(exportStudioVideo(makeMinimalParams({ totalDurationSec: 1 }))).rejects.toThrow(
      /hiç kare üretmedi/i,
    );

    mockState.packetsPerAdd = 1;
    mockState.maxPacketsToEmit = 20;
    const partialResult = await exportStudioVideo(makeMinimalParams({ totalDurationSec: 1 }));
    expect(partialResult.method).toBe('webcodecs');
    expect(partialResult.warningNote).toContain('20/30');
  });

  it('cleans up via renderer.dispose() and output.cancel() when aborted mid-export', async () => {
    installMockWebCodecsGlobals();
    mockState.canEncodeVideo.mockResolvedValue(true);

    const controller = new AbortController();
    mockState.abortControllerToTriggerOnFrame = { controller, frameIndex: 3 };

    const base = makeMinimalParams({ totalDurationSec: 1 });
    await expect(
      exportStudioVideo({
        ...base,
        options: { ...base.options, signal: controller.signal },
      }),
    ).rejects.toBeInstanceOf(ExportAbortedError);

    expect(mockState.rendererInstances[0]?.dispose).toHaveBeenCalledTimes(1);
    expect(mockState.outputInstances[0]?.cancel).toHaveBeenCalledTimes(1);
    expect(mockState.outputInstances[0]?.finalize).not.toHaveBeenCalled();
  });
});
