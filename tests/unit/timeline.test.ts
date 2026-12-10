import { describe, expect, it } from 'vitest';
import { evaluateTimeline, getStepTriggerTimes } from '../../src/engine/timeline';
import type { ColorCluster, PlaybackConfig } from '../../src/engine/types';

function makeFixture(overrides?: Partial<PlaybackConfig>): {
  clusters: ColorCluster[];
  config: PlaybackConfig;
} {
  const clusters: ColorCluster[] = [0, 1, 2, 3].map((id) => ({
    id,
    oklab: [0.5, 0, 0],
    rgb: [120, 120, 120],
    hex: '#787878',
    pixelCount: 100,
    areaRatio: 0.25,
    isBackground: id === 0,
  }));

  const config: PlaybackConfig = {
    curveMode: 'smart',
    visualStyle: 'posterize-to-true',
    orderedClusterIds: [3, 2, 1, 0],
    totalDurationSec: 10,
    finalHoldSec: 2,
    stepTransitionSec: 0.4,
    headlineText: 'Hangi görsel?',
    showStepCounter: true,
    soundEnabled: true,
    ...overrides,
  };

  return { clusters, config };
}

describe('timeline', () => {
  it('evaluates tSec <= 0 as unrevealed initial frame', () => {
    const { clusters, config } = makeFixture();
    for (const t of [-2, 0]) {
      const state = evaluateTimeline(t, config, clusters);
      expect(state.tSec).toBe(0);
      expect(state.activeStepIndex).toBe(-1);
      expect(state.revealedCount).toBe(0);
      expect(Array.from(state.stepAlphas)).toEqual([0, 0, 0, 0]);
      expect(state.trueColorBlend).toBe(0);
    }
  });

  it('produces monotonic step fade-ins and identical output for identical tSec', () => {
    const { clusters, config } = makeFixture();
    // Reveal duration = 8s across 4 steps -> 2s per step, fade = 0.4s
    const a1 = evaluateTimeline(0.1, config, clusters);
    const a2 = evaluateTimeline(0.2, config, clusters);
    const a3 = evaluateTimeline(0.5, config, clusters);

    expect(a1).toEqual(evaluateTimeline(0.1, config, clusters));
    expect(a1.activeStepIndex).toBe(0);
    expect(a1.revealedCount).toBe(1);
    expect(a1.stepAlphas[3]!).toBeGreaterThan(0);
    expect(a1.stepAlphas[3]!).toBeLessThan(a2.stepAlphas[3]!);
    expect(a2.stepAlphas[3]!).toBeLessThan(1);
    expect(a3.stepAlphas[3]!).toBe(1);
    expect(a3.stepAlphas[2]!).toBe(0);
  });

  it('ramps trueColorBlend cleanly into finalHoldSec for posterize-to-true', () => {
    const { clusters, config } = makeFixture();

    const midReveal = evaluateTimeline(5.0, config, clusters);
    expect(midReveal.trueColorBlend).toBe(0);
    expect(midReveal.activeStepIndex).toBe(2);
    expect(midReveal.revealedCount).toBe(3);

    const holdStart = evaluateTimeline(8.0, config, clusters);
    expect(holdStart.revealedCount).toBe(4);
    expect(holdStart.trueColorBlend).toBe(0);
    expect(Array.from(holdStart.stepAlphas)).toEqual([1, 1, 1, 1]);

    const holdRamp = evaluateTimeline(8.2, config, clusters);
    expect(holdRamp.trueColorBlend).toBeGreaterThan(0);
    expect(holdRamp.trueColorBlend).toBeLessThan(1);

    const end = evaluateTimeline(10.0, config, clusters);
    const beyond = evaluateTimeline(15.0, config, clusters);
    expect(end.trueColorBlend).toBe(1);
    expect(beyond.tSec).toBe(10);
    expect(beyond.trueColorBlend).toBe(1);
    expect(Array.from(end.stepAlphas)).toEqual([1, 1, 1, 1]);
  });

  it('keeps trueColorBlend = 1 throughout for true-direct mode', () => {
    const { clusters, config } = makeFixture({ visualStyle: 'true-direct' });
    expect(evaluateTimeline(0, config, clusters).trueColorBlend).toBe(1);
    expect(evaluateTimeline(3.5, config, clusters).trueColorBlend).toBe(1);
    expect(evaluateTimeline(10, config, clusters).trueColorBlend).toBe(1);
  });

  it('handles empty orderedClusterIds gracefully', () => {
    const { clusters, config } = makeFixture({ orderedClusterIds: [] });
    const state = evaluateTimeline(4, config, clusters);
    expect(state.activeStepIndex).toBe(-1);
    expect(state.revealedCount).toBe(0);
    expect(state.stepAlphas.length).toBe(4);
  });

  it('returns monotonic step trigger timestamps plus final reveal timestamp', () => {
    const { config } = makeFixture();
    const times = getStepTriggerTimes(config);
    expect(times).toEqual([0, 2, 4, 6, 8]);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]!).toBeGreaterThanOrEqual(times[i - 1]!);
    }
  });
});
