import type { ColorCluster, PlaybackConfig } from '../engine/types';

export interface AudioEvent {
  tSec: number;
  type: 'step' | 'reveal';
  freqHz: number;
  durationSec: number;
  gain: number;
}

const DEFAULT_SAMPLE_RATE = 48000;
const MIN_GAIN_EXPONENTIAL = 0.0001;
const REVEAL_ROOT_HZ = 523.2511; // C5

// Ascending C-major pentatonic scale across C4..C6 for clean rising tension.
const PENTATONIC_SCALE_HZ = [
  261.6256, // C4
  293.6648, // D4
  329.6276, // E4
  391.9954, // G4
  440.0, // A4
  523.2511, // C5
  587.3295, // D5
  659.2551, // E5
  783.9909, // G5
  880.0, // A5
  1046.5023, // C6
] as const;

const REVEAL_CHORD_VOICES: ReadonlyArray<readonly [ratio: number, weight: number]> = [
  [1, 0.38], // Root
  [Math.pow(2, 4 / 12), 0.24], // Major 3rd
  [Math.pow(2, 7 / 12), 0.24], // Perfect 5th
  [2, 0.14], // Octave
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/**
 * Maps a reveal step index monotonically onto an ascending C4..C6 pentatonic scale.
 */
export function getStepFrequencyHz(
  stepIndex: number,
  totalSteps: number,
  cluster?: ColorCluster,
): number {
  void cluster;
  const safeTotal = Number.isFinite(totalSteps) ? Math.max(1, Math.floor(totalSteps)) : 1;
  const rawStep = Number.isFinite(stepIndex) ? Math.floor(stepIndex) : 0;
  const clampedStep = Math.min(safeTotal - 1, Math.max(0, rawStep));

  const ratio = safeTotal <= 1 ? 0 : clampedStep / (safeTotal - 1);
  const scaleIndex = Math.min(
    PENTATONIC_SCALE_HZ.length - 1,
    Math.max(0, Math.round(ratio * (PENTATONIC_SCALE_HZ.length - 1))),
  );

  return PENTATONIC_SCALE_HZ[scaleIndex] ?? 261.6256;
}

/**
 * Derives deterministic audio events synchronized to the playback timeline math.
 */
export function buildAudioEvents(config: PlaybackConfig, clusters: ColorCluster[]): AudioEvent[] {
  if (!config.soundEnabled) {
    return [];
  }

  const totalDuration =
    Number.isFinite(config.totalDurationSec) && config.totalDurationSec > 0
      ? config.totalDurationSec
      : 18;
  const finalHold =
    Number.isFinite(config.finalHoldSec) && config.finalHoldSec >= 0 ? config.finalHoldSec : 2.0;
  const revealSpan = Math.min(totalDuration, Math.max(0.5, totalDuration - finalHold));

  const stepIds =
    config.orderedClusterIds.length > 0 ? config.orderedClusterIds : clusters.map((c) => c.id);
  const totalSteps = stepIds.length;

  const clusterById = new Map<number, ColorCluster>();
  for (const cluster of clusters) {
    clusterById.set(cluster.id, cluster);
  }

  const rawTransition =
    Number.isFinite(config.stepTransitionSec) && config.stepTransitionSec > 0
      ? config.stepTransitionSec
      : 0.28;
  const stepDuration = Math.min(0.36, Math.max(0.14, rawTransition * 0.9));

  const events: AudioEvent[] = [];

  for (let i = 0; i < totalSteps; i += 1) {
    const clusterId = stepIds[i];
    const cluster = clusterId !== undefined ? clusterById.get(clusterId) : undefined;
    const tSec = (i / Math.max(1, totalSteps)) * revealSpan;
    const lightness = cluster ? clamp01(cluster.oklab[0]) : 0.5;

    events.push({
      tSec,
      type: 'step',
      freqHz: getStepFrequencyHz(i, totalSteps, cluster),
      durationSec: stepDuration,
      gain: 0.13 + lightness * 0.04,
    });
  }

  const remaining = Math.max(0, totalDuration - revealSpan);
  const revealDuration = remaining >= 0.2 ? Math.min(1.8, remaining * 0.9) : 0.8;

  events.push({
    tSec: revealSpan,
    type: 'reveal',
    freqHz: REVEAL_ROOT_HZ,
    durationSec: revealDuration,
    gain: 0.2,
  });

  return events;
}

function scheduleAudioEvent(
  ctx: BaseAudioContext,
  destination: AudioNode,
  event: AudioEvent,
  startTimeSec: number,
): void {
  const safeStart = Math.max(0, startTimeSec);
  const safeDuration = Math.max(0.05, event.durationSec);
  const peakGain = Math.max(0.001, Math.min(0.5, event.gain));

  if (event.type === 'step') {
    const oscFundamental = ctx.createOscillator();
    oscFundamental.type = 'sine';
    oscFundamental.frequency.setValueAtTime(event.freqHz, safeStart);

    const oscHarmonic = ctx.createOscillator();
    oscHarmonic.type = 'triangle';
    oscHarmonic.frequency.setValueAtTime(event.freqHz * 2, safeStart);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.18, safeStart);

    const env = ctx.createGain();
    env.gain.setValueAtTime(MIN_GAIN_EXPONENTIAL, safeStart);
    env.gain.linearRampToValueAtTime(peakGain, safeStart + Math.min(0.014, safeDuration * 0.2));
    env.gain.exponentialRampToValueAtTime(MIN_GAIN_EXPONENTIAL, safeStart + safeDuration);

    oscFundamental.connect(env);
    oscHarmonic.connect(harmonicGain);
    harmonicGain.connect(env);
    env.connect(destination);

    oscFundamental.start(safeStart);
    oscFundamental.stop(safeStart + safeDuration + 0.01);
    oscHarmonic.start(safeStart);
    oscHarmonic.stop(safeStart + safeDuration + 0.01);
    return;
  }

  const chordEnv = ctx.createGain();
  chordEnv.gain.setValueAtTime(MIN_GAIN_EXPONENTIAL, safeStart);
  chordEnv.gain.linearRampToValueAtTime(peakGain, safeStart + Math.min(0.03, safeDuration * 0.15));
  chordEnv.gain.exponentialRampToValueAtTime(MIN_GAIN_EXPONENTIAL, safeStart + safeDuration);
  chordEnv.connect(destination);

  for (const [ratio, weight] of REVEAL_CHORD_VOICES) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(event.freqHz * ratio, safeStart);

    const voiceGain = ctx.createGain();
    voiceGain.gain.setValueAtTime(weight, safeStart);

    osc.connect(voiceGain);
    voiceGain.connect(chordEnv);

    osc.start(safeStart);
    osc.stop(safeStart + safeDuration + 0.02);
  }
}

type AudioContextCtor = typeof AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  const g = globalThis as typeof globalThis & { webkitAudioContext?: AudioContextCtor };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

/**
 * Live Web Audio controller for studio preview playback.
 */
export class LiveSoundEngine {
  private ctx: AudioContext | null = null;
  private disposed = false;

  ensureContext(): AudioContext | null {
    if (this.disposed) {
      return null;
    }
    if (!this.ctx) {
      const Ctor = resolveAudioContextCtor();
      if (!Ctor) {
        return null;
      }
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  playStepChime(stepIndex: number, totalSteps: number, cluster?: ColorCluster): void {
    if (this.disposed) {
      return;
    }
    const ctx = this.ctx ?? this.ensureContext();
    if (!ctx || ctx.state !== 'running') {
      return;
    }
    const lightness = cluster ? clamp01(cluster.oklab[0]) : 0.5;
    const event: AudioEvent = {
      tSec: 0,
      type: 'step',
      freqHz: getStepFrequencyHz(stepIndex, totalSteps, cluster),
      durationSec: 0.24,
      gain: 0.13 + lightness * 0.04,
    };
    scheduleAudioEvent(ctx, ctx.destination, event, ctx.currentTime + 0.005);
  }

  playRevealChord(): void {
    if (this.disposed) {
      return;
    }
    const ctx = this.ctx ?? this.ensureContext();
    if (!ctx || ctx.state !== 'running') {
      return;
    }
    const event: AudioEvent = {
      tSec: 0,
      type: 'reveal',
      freqHz: REVEAL_ROOT_HZ,
      durationSec: 1.1,
      gain: 0.2,
    };
    scheduleAudioEvent(ctx, ctx.destination, event, ctx.currentTime + 0.005);
  }

  dispose(): void {
    this.disposed = true;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
  }
}

/**
 * Renders the deterministic stereo audio track for video export via OfflineAudioContext.
 */
export async function renderOfflineAudioTrack(
  config: PlaybackConfig,
  clusters: ColorCluster[],
  sampleRate = DEFAULT_SAMPLE_RATE,
): Promise<AudioBuffer | null> {
  const OfflineCtor = globalThis.OfflineAudioContext;
  if (typeof OfflineCtor !== 'function') {
    return null;
  }

  const safeSampleRate =
    Number.isFinite(sampleRate) && sampleRate > 0 ? Math.round(sampleRate) : DEFAULT_SAMPLE_RATE;
  const safeDuration =
    Number.isFinite(config.totalDurationSec) && config.totalDurationSec > 0
      ? config.totalDurationSec
      : 18;
  const frameCount = Math.max(1, Math.ceil(safeDuration * safeSampleRate));

  const offlineCtx = new OfflineCtor(2, frameCount, safeSampleRate);
  const events = buildAudioEvents(config, clusters);

  for (const event of events) {
    scheduleAudioEvent(offlineCtx, offlineCtx.destination, event, event.tSec);
  }

  return offlineCtx.startRendering();
}
