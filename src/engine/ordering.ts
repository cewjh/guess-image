import type { ColorCluster } from './types';

/**
 * Classic reveal order: strict ascending pixelCount (ties broken deterministically by id).
 */
export function buildClassicOrder(clusters: readonly ColorCluster[]): number[] {
  return [...clusters]
    .sort((a, b) => {
      if (a.pixelCount !== b.pixelCount) return a.pixelCount - b.pixelCount;
      return a.id - b.id;
    })
    .map((c) => c.id);
}

/**
 * Smart Tempo reveal order:
 * - Places backgroundClusterId strictly LAST so the outer silhouette never leaks early.
 * - Reserves the largest foreground cluster for second-to-last (right before background).
 * - Interleaves lower-mid foreground accents with finer foreground details so Step 0 starts
 *   with a readable clue and visual structure builds smoothly without spoilers.
 */
export function buildSmartOrder(
  clusters: readonly ColorCluster[],
  backgroundClusterId: number,
): number[] {
  if (clusters.length === 0) return [];

  const foreground: ColorCluster[] = [];
  let background: ColorCluster | null = null;

  for (const c of clusters) {
    if (c.id === backgroundClusterId) {
      background = c;
    } else {
      foreground.push(c);
    }
  }

  foreground.sort((a, b) => {
    if (a.pixelCount !== b.pixelCount) return a.pixelCount - b.pixelCount;
    return a.id - b.id;
  });

  if (foreground.length <= 2) {
    const ids = foreground.map((c) => c.id);
    if (background) ids.push(background.id);
    return ids;
  }

  const dominantFg = foreground[foreground.length - 1];
  const rest = foreground.slice(0, -1);
  const mid = Math.floor(rest.length / 2);

  const ordered: number[] = [];
  let lo = 0;
  let hi = mid;

  while (hi < rest.length || lo < mid) {
    if (hi < rest.length) {
      const c = rest[hi++];
      if (c) ordered.push(c.id);
    }
    if (lo < mid) {
      const c = rest[lo++];
      if (c) ordered.push(c.id);
    }
  }

  if (dominantFg) ordered.push(dominantFg.id);
  if (background) ordered.push(background.id);

  return ordered;
}

/**
 * Immutably moves a cluster ID from `fromIndex` to `toIndex`.
 * Out-of-bounds or invalid indices safely return a shallow copy without modifying order.
 */
export function moveClusterInOrder(
  order: readonly number[],
  fromIndex: number,
  toIndex: number,
): number[] {
  if (
    order.length === 0 ||
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    fromIndex >= order.length ||
    toIndex < 0 ||
    toIndex >= order.length ||
    fromIndex === toIndex
  ) {
    return [...order];
  }

  const next = [...order];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return [...order];
  next.splice(toIndex, 0, moved);
  return next;
}

/**
 * Reassigns the background cluster flag and moves `newBgId` to the end of `order`.
 */
export function setBackgroundCluster(
  clusters: readonly ColorCluster[],
  order: readonly number[],
  newBgId: number,
): { clusters: ColorCluster[]; order: number[] } {
  const nextClusters = clusters.map((c) => ({
    ...c,
    isBackground: c.id === newBgId,
  }));

  const hasNewBg = order.includes(newBgId);
  const nextOrder = hasNewBg ? [...order.filter((id) => id !== newBgId), newBgId] : [...order];

  return {
    clusters: nextClusters,
    order: nextOrder,
  };
}
