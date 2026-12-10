import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LiveSoundEngine,
  buildAudioEvents,
  getStepFrequencyHz,
  renderOfflineAudioTrack,
} from '../../src/audio/sound-engine';
import type { ColorCluster, PlaybackConfig } from '../../src/engine/types';

function makeClusters(count: number): ColorCluster[] {
  return Array.from({ length: count }, (_, id) => ({
    id,
    oklab: [0.3 + (id / Math.max(1, count)) * 0.5, 0.02, -0.02] as [number, number, number],
    rgb: [40 + id * 12, 80, 140] as [number, number, number],
    hex: '#28508C',
    pixelCount: 100,
    areaRatio: 1 / Math.max(1, count),
    isBackground: id === count - 1,
  }));
}

function makeConfig(overrides: Partial<PlaybackConfig> = {}): PlaybackConfig {
  return {
    curveMode: 'smart',
    visualStyle: 'posterize-to-true',
    orderedClusterIds: [0, 1, 2, 3, 4, 5],
    totalDurationSec: 18,
    finalHoldSec: 2.0,
    stepTransitionSec: 0.28,
    headlineText: 'Hangi görsel?',
    showStepCounter: true,
    soundEnabled: true,
    ...overrides,
  };
}

interface MockScheduledOscillator {
  type: OscillatorType;
  startTimes: number[];
  stopTimes: number[];
  freqValues: Array<{ value: number; time: number }>;
}

function installMockOfflineAudioContext() {
  const createdContexts: Array<{
    numberOfChannels: number;
    length: number;
    sampleRate: number;
    oscillators: MockScheduledOscillator[];
    gainsCreated: number;
  }> = [];

  class MockOfflineAudioContext {
    readonly destination = {} as AudioDestinationNode;
    readonly currentTime = 0;
    private readonly record: (typeof createdContexts)[number];

    constructor(
      readonly numberOfChannels: number,
      readonly length: number,
      readonly sampleRate: number,
    ) {
      this.record = {
        numberOfChannels,
        length,
        sampleRate,
        oscillators: [],
        gainsCreated: 0,
      };
      createdContexts.push(this.record);
    }

    createOscillator() {
      const oscRecord: MockScheduledOscillator = {
        type: 'sine',
        startTimes: [],
        stopTimes: [],
        freqValues: [],
      };
      this.record.oscillators.push(oscRecord);
      return {
        get type() {
          return oscRecord.type;
        },
        set type(value: OscillatorType) {
          oscRecord.type = value;
        },
        frequency: {
          setValueAtTime: (value: number, time: number) => {
            oscRecord.freqValues.push({ value, time });
          },
        },
        connect: () => undefined,
        start: (when = 0) => {
          oscRecord.startTimes.push(when);
        },
        stop: (when = 0) => {
          oscRecord.stopTimes.push(when);
        },
      };
    }

    createGain() {
      this.record.gainsCreated += 1;
      return {
        gain: {
          setValueAtTime: () => undefined,
          linearRampToValueAtTime: () => undefined,
          exponentialRampToValueAtTime: () => undefined,
        },
        connect: () => undefined,
      };
    }

    async startRendering(): Promise<AudioBuffer> {
      const ch0 = new Float32Array(this.length);
      const ch1 = new Float32Array(this.length);
      return {
        length: this.length,
        numberOfChannels: this.numberOfChannels,
        sampleRate: this.sampleRate,
        duration: this.length / this.sampleRate,
        getChannelData: (channel: number) => (channel === 0 ? ch0 : ch1),
        copyFromChannel: () => undefined,
        copyToChannel: () => undefined,
      } as AudioBuffer;
    }
  }

  vi.stubGlobal('OfflineAudioContext', MockOfflineAudioContext);
  return createdContexts;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getStepFrequencyHz', () => {
  it('returns finite positive frequencies that increase monotonically across steps', () => {
    for (const totalSteps of [1, 6, 14, 24]) {
      let prev = 0;
      for (let step = 0; step < totalSteps; step += 1) {
        const freq = getStepFrequencyHz(step, totalSteps);
        expect(Number.isFinite(freq)).toBe(true);
        expect(freq).toBeGreaterThan(0);
        expect(freq).toBeGreaterThanOrEqual(prev);
        prev = freq;
      }
      if (totalSteps >= 2) {
        expect(getStepFrequencyHz(totalSteps - 1, totalSteps)).toBeGreaterThan(
          getStepFrequencyHz(0, totalSteps),
        );
      }
    }
  });

  it('guards against out-of-range and non-finite inputs', () => {
    const first = getStepFrequencyHz(-3, 10);
    const zero = getStepFrequencyHz(0, 10);
    const over = getStepFrequencyHz(99, 10);
    const last = getStepFrequencyHz(9, 10);
    const fallback = getStepFrequencyHz(Number.NaN, Number.NaN);

    expect(first).toBe(zero);
    expect(over).toBe(last);
    expect(Number.isFinite(fallback)).toBe(true);
    expect(fallback).toBeGreaterThan(0);
  });
});

describe('buildAudioEvents', () => {
  it('emits N step events plus 1 reveal chord with monotonic timestamps in [0, totalDurationSec]', () => {
    const clusters = makeClusters(8);
    const config = makeConfig({
      orderedClusterIds: clusters.map((c) => c.id),
      totalDurationSec: 18,
      finalHoldSec: 2.0,
    });

    const events = buildAudioEvents(config, clusters);
    expect(events).toHaveLength(clusters.length + 1);

    const revealSpan = Math.max(0.5, config.totalDurationSec - config.finalHoldSec);
    let prevTime = -1;

    for (let i = 0; i < clusters.length; i += 1) {
      const event = events[i];
      expect(event).toBeDefined();
      expect(event?.type).toBe('step');
      expect(event?.tSec).toBeCloseTo((i / clusters.length) * revealSpan, 6);
      expect(event?.tSec).toBeGreaterThan(prevTime);
      expect(event?.tSec).toBeLessThanOrEqual(config.totalDurationSec);
      expect(event?.freqHz).toBeGreaterThan(0);
      prevTime = event?.tSec ?? prevTime;
    }

    const reveal = events[clusters.length];
    expect(reveal).toBeDefined();
    expect(reveal?.type).toBe('reveal');
    expect(reveal?.tSec).toBeCloseTo(revealSpan, 6);
    expect(reveal?.tSec).toBeGreaterThan(prevTime);
    expect(reveal?.tSec).toBeLessThanOrEqual(config.totalDurationSec);
  });

  it('returns an empty array when soundEnabled is false', () => {
    const clusters = makeClusters(5);
    const config = makeConfig({
      orderedClusterIds: [0, 1, 2, 3, 4],
      soundEnabled: false,
    });

    expect(buildAudioEvents(config, clusters)).toEqual([]);
  });
});

describe('renderOfflineAudioTrack', () => {
  it('renders a 48kHz stereo AudioBuffer matching Math.ceil(totalDurationSec * 48000) when soundEnabled is true', async () => {
    const contexts = installMockOfflineAudioContext();
    const clusters = makeClusters(6);
    const config = makeConfig({
      orderedClusterIds: [0, 1, 2, 3, 4, 5],
      totalDurationSec: 12.5,
      finalHoldSec: 2.0,
      soundEnabled: true,
    });

    const buffer = await renderOfflineAudioTrack(config, clusters);
    const expectedLength = Math.ceil(12.5 * 48000);

    expect(buffer).not.toBeNull();
    expect(buffer?.length).toBe(expectedLength);
    expect(buffer?.numberOfChannels).toBe(2);
    expect(buffer?.sampleRate).toBe(48000);

    expect(contexts).toHaveLength(1);
    expect(contexts[0]?.numberOfChannels).toBe(2);
    expect(contexts[0]?.length).toBe(expectedLength);
    expect(contexts[0]?.sampleRate).toBe(48000);
    // 6 steps * 2 oscillators + 1 reveal chord * 4 voices = 16 oscillators
    expect(contexts[0]?.oscillators).toHaveLength(16);
  });

  it('returns a valid silent stereo AudioBuffer without scheduling oscillators when soundEnabled is false', async () => {
    const contexts = installMockOfflineAudioContext();
    const clusters = makeClusters(6);
    const config = makeConfig({
      orderedClusterIds: [0, 1, 2, 3, 4, 5],
      totalDurationSec: 10,
      soundEnabled: false,
    });

    const buffer = await renderOfflineAudioTrack(config, clusters);
    const expectedLength = Math.ceil(10 * 48000);

    expect(buffer).not.toBeNull();
    expect(buffer?.length).toBe(expectedLength);
    expect(buffer?.numberOfChannels).toBe(2);
    expect(contexts[0]?.oscillators).toHaveLength(0);
  });

  it('returns null safely when OfflineAudioContext is unavailable', async () => {
    vi.stubGlobal('OfflineAudioContext', undefined);
    const buffer = await renderOfflineAudioTrack(makeConfig(), makeClusters(4));
    expect(buffer).toBeNull();
  });
});

describe('LiveSoundEngine', () => {
  it('acts as a safe no-op when AudioContext is unavailable or suspended', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);

    const engineWithoutAudio = new LiveSoundEngine();
    expect(engineWithoutAudio.ensureContext()).toBeNull();
    expect(() => engineWithoutAudio.playStepChime(0, 5)).not.toThrow();
    expect(() => engineWithoutAudio.playRevealChord()).not.toThrow();
    expect(() => engineWithoutAudio.dispose()).not.toThrow();

    const resumeSpy = vi.fn(async () => undefined);
    const closeSpy = vi.fn(async () => undefined);
    const createOscSpy = vi.fn();

    class SuspendedAudioContext {
      state: AudioContextState = 'suspended';
      currentTime = 0;
      destination = {} as AudioDestinationNode;
      resume = resumeSpy;
      close = closeSpy;
      createOscillator = createOscSpy;
    }

    vi.stubGlobal('AudioContext', SuspendedAudioContext);
    const suspendedEngine = new LiveSoundEngine();
    expect(suspendedEngine.ensureContext()).not.toBeNull();
    expect(resumeSpy).toHaveBeenCalledTimes(1);

    suspendedEngine.playStepChime(1, 5);
    suspendedEngine.playRevealChord();
    expect(createOscSpy).not.toHaveBeenCalled();

    suspendedEngine.dispose();
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
