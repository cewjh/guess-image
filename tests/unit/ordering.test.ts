import { describe, expect, it } from 'vitest';
import {
  buildClassicOrder,
  buildSmartOrder,
  moveClusterInOrder,
  setBackgroundCluster,
} from '../../src/engine/ordering';
import type { ColorCluster } from '../../src/engine/types';

function makeClusters(): ColorCluster[] {
  return [
    {
      id: 0,
      oklab: [0.2, 0, 0],
      rgb: [20, 20, 20],
      hex: '#141414',
      pixelCount: 500,
      areaRatio: 0.5,
      isBackground: true,
    },
    {
      id: 1,
      oklab: [0.7, 0.1, 0.1],
      rgb: [220, 120, 90],
      hex: '#DC785A',
      pixelCount: 300,
      areaRatio: 0.3,
      isBackground: false,
    },
    {
      id: 2,
      oklab: [0.5, -0.1, 0.1],
      rgb: [60, 150, 90],
      hex: '#3C965A',
      pixelCount: 120,
      areaRatio: 0.12,
      isBackground: false,
    },
    {
      id: 3,
      oklab: [0.85, 0, 0.15],
      rgb: [240, 220, 100],
      hex: '#F0DC64',
      pixelCount: 50,
      areaRatio: 0.05,
      isBackground: false,
    },
    {
      id: 4,
      oklab: [0.95, 0, 0],
      rgb: [245, 245, 245],
      hex: '#F5F5F5',
      pixelCount: 30,
      areaRatio: 0.03,
      isBackground: false,
    },
  ];
}

describe('ordering', () => {
  it('buildClassicOrder sorts strictly ascending by pixelCount with id tie-breaker', () => {
    const clusters = makeClusters();
    clusters[3]!.pixelCount = 50;
    clusters[4]!.pixelCount = 50;

    const order = buildClassicOrder(clusters);
    expect(order).toEqual([3, 4, 2, 1, 0]);
  });

  it('buildSmartOrder places backgroundClusterId strictly last even when not largest', () => {
    const clusters = makeClusters();
    // Make background cluster smaller than foreground dominant cluster
    clusters[0]!.pixelCount = 80;
    clusters[1]!.pixelCount = 720;

    const order = buildSmartOrder(clusters, 0);
    expect(order).toHaveLength(clusters.length);
    expect(order[order.length - 1]).toBe(0);
    expect(order[order.length - 2]).toBe(1);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
  });

  it('buildSmartOrder is deterministic', () => {
    const clusters = makeClusters();
    expect(buildSmartOrder(clusters, 0)).toEqual(buildSmartOrder(clusters, 0));
  });

  it('moveClusterInOrder reorders immutably and guards out-of-bounds indices', () => {
    const base = [4, 3, 2, 1, 0];
    const moved = moveClusterInOrder(base, 0, 3);
    expect(moved).toEqual([3, 2, 1, 4, 0]);
    expect(base).toEqual([4, 3, 2, 1, 0]); // unchanged

    expect(moveClusterInOrder(base, -1, 2)).toEqual(base);
    expect(moveClusterInOrder(base, 1, 99)).toEqual(base);
    expect(moveClusterInOrder(base, 2, 2)).toEqual(base);
    expect(moveClusterInOrder([], 0, 0)).toEqual([]);
  });

  it('setBackgroundCluster updates isBackground flags and moves newBgId to end', () => {
    const clusters = makeClusters();
    const order = [4, 3, 2, 1, 0];
    const updated = setBackgroundCluster(clusters, order, 2);

    expect(updated.order).toEqual([4, 3, 1, 0, 2]);
    expect(updated.clusters.find((c) => c.id === 2)?.isBackground).toBe(true);
    expect(updated.clusters.find((c) => c.id === 0)?.isBackground).toBe(false);
    // Original unchanged
    expect(clusters.find((c) => c.id === 0)?.isBackground).toBe(true);
  });
});
