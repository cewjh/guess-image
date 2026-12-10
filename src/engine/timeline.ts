import type { ColorCluster, FrameEvalState, PlaybackConfig } from './types';

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function computeRevealWindow(config: PlaybackConfig): {
  totalDurationSec: number;
  finalHoldSec: number;
  revealDurationSec: number;
} {
  const totalDurationSec = Number.isFinite(config.totalDurationSec)
    ? Math.max(0, config.totalDurationSec)
    : 0;
  const rawHold = Number.isFinite(config.finalHoldSec) ? Math.max(0, config.finalHoldSec) : 0;
  const finalHoldSec = Math.min(rawHold, totalDurationSec);
  const revealDurationSec = Math.max(0, totalDurationSec - finalHoldSec);
  return { totalDurationSec, finalHoldSec, revealDurationSec };
}

/**
 * Returns the exact trigger timestamps (in seconds) for each color step 0..N-1,
 * followed by the final full-image reveal timestamp (`revealDurationSec`).
 * Shared by live audio scheduling and offline audio rendering for sample-accurate A/V sync.
 */
export function getStepTriggerTimes(config: PlaybackConfig): number[] {
  const { revealDurationSec } = computeRevealWindow(config);
  const count = config.orderedClusterIds.length;
  const times: number[] = [];

  for (let i = 0; i < count; i++) {
    times.push((i / count) * revealDurationSec);
  }
  times.push(revealDurationSec);
  return times;
}

/**
 * Pure deterministic timeline evaluator shared by live preview, Web Audio scheduler,
 * and offline WebCodecs MP4 export.
 */
export function evaluateTimeline(
  tSec: number,
  config: PlaybackConfig,
  clusters: readonly ColorCluster[],
): FrameEvalState {
  const { totalDurationSec, finalHoldSec, revealDurationSec } = computeRevealWindow(config);
  const clampedT = Number.isFinite(tSec) ? Math.max(0, Math.min(tSec, totalDurationSec)) : 0;

  let maxId = -1;
  for (const c of clusters) {
    if (c.id > maxId) maxId = c.id;
  }
  for (const id of config.orderedClusterIds) {
    if (id > maxId) maxId = id;
  }

  const stepAlphas = new Float32Array(maxId >= 0 ? maxId + 1 : 0);
  const stepCount = config.orderedClusterIds.length;

  let trueColorBlend = 1;
  if (config.visualStyle === 'posterize-to-true') {
    if (clampedT >= totalDurationSec && totalDurationSec > 0) {
      trueColorBlend = 1;
    } else if (finalHoldSec <= 0) {
      trueColorBlend = clampedT >= revealDurationSec && totalDurationSec > 0 ? 1 : 0;
    } else if (clampedT <= revealDurationSec) {
      trueColorBlend = 0;
    } else {
      const crossfadeDur = Math.min(0.65, finalHoldSec * 0.5);
      trueColorBlend =
        crossfadeDur <= 1e-6 ? 1 : smoothstep((clampedT - revealDurationSec) / crossfadeDur);
    }
  }

  if (stepCount === 0 || clampedT <= 0) {
    return {
      tSec: clampedT,
      activeStepIndex: -1,
      revealedCount: 0,
      stepAlphas,
      trueColorBlend,
    };
  }

  const stepDuration = revealDurationSec / stepCount;
  const requestedFade = Number.isFinite(config.stepTransitionSec)
    ? Math.max(0, config.stepTransitionSec)
    : 0;
  const effectiveFade = Math.min(requestedFade, stepDuration);

  let activeStepIndex = -1;
  let revealedCount = 0;

  for (let i = 0; i < stepCount; i++) {
    const clusterId = config.orderedClusterIds[i];
    if (clusterId === undefined || clusterId < 0) continue;

    const startSec = i * stepDuration;
    if (clampedT > startSec || clampedT >= revealDurationSec) {
      activeStepIndex = i;
      revealedCount = i + 1;

      if (effectiveFade <= 1e-6 || clampedT >= revealDurationSec) {
        stepAlphas[clusterId] = 1;
      } else {
        const progress = (clampedT - startSec) / effectiveFade;
        stepAlphas[clusterId] = smoothstep(progress);
      }
    }
  }

  return {
    tSec: clampedT,
    activeStepIndex,
    revealedCount,
    stepAlphas,
    trueColorBlend,
  };
}
