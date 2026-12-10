import { oklabToHex, oklabToSrgb, rgbaBytesToOklabArrays, deltaEOK } from './oklab';
import {
  DEFAULT_QUANTIZE_OPTIONS,
  type ColorCluster,
  type QuantizeOptions,
  type QuantizedImage,
} from './types';

const WU_BINS = 32;
const WU_STRIDE = WU_BINS + 1;
const WU_TOTAL = WU_STRIDE * WU_STRIDE * WU_STRIDE;

const L_MIN = 0;
const L_MAX = 1;
const AB_MIN = -0.4;
const AB_MAX = 0.4;

interface WuBox {
  l0: number;
  l1: number;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  vol: number;
}

interface WuMoments {
  wt: Float64Array;
  mL: Float64Array;
  mA: Float64Array;
  mB: Float64Array;
  m2: Float64Array;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function wuIndex(iL: number, iA: number, iB: number): number {
  return (iL * WU_STRIDE + iA) * WU_STRIDE + iB;
}

function quantizeBin(value: number, min: number, max: number): number {
  const norm = clamp((value - min) / (max - min), 0, 0.999999);
  return Math.floor(norm * WU_BINS) + 1; // 1..WU_BINS
}

/**
 * Computes Sobel luminance gradient weights w = 1 / (1 + alpha * |gradL|)
 * so anti-aliased edge transition pixels do not pull centroids or form fringe clusters.
 */
function computeEdgeWeights(
  pixL: Float32Array,
  width: number,
  height: number,
  alpha: number,
): Float32Array {
  const n = width * height;
  const weights = new Float32Array(n);
  if (width < 2 || height < 2 || alpha <= 0) {
    weights.fill(1);
    return weights;
  }

  for (let y = 0; y < height; y++) {
    const ym1 = y > 0 ? y - 1 : 0;
    const yp1 = y + 1 < height ? y + 1 : height - 1;
    const rowM1 = ym1 * width;
    const row0 = y * width;
    const rowP1 = yp1 * width;

    for (let x = 0; x < width; x++) {
      const xm1 = x > 0 ? x - 1 : 0;
      const xp1 = x + 1 < width ? x + 1 : width - 1;

      const l00 = pixL[rowM1 + xm1] ?? 0;
      const l10 = pixL[rowM1 + x] ?? 0;
      const l20 = pixL[rowM1 + xp1] ?? 0;
      const l01 = pixL[row0 + xm1] ?? 0;
      const l21 = pixL[row0 + xp1] ?? 0;
      const l02 = pixL[rowP1 + xm1] ?? 0;
      const l12 = pixL[rowP1 + x] ?? 0;
      const l22 = pixL[rowP1 + xp1] ?? 0;

      const gx = -l00 + l20 - 2 * l01 + 2 * l21 - l02 + l22;
      const gy = -l00 - 2 * l10 - l20 + l02 + 2 * l12 + l22;
      const gradL = Math.hypot(gx, gy) * 0.25;

      weights[row0 + x] = 1 / (1 + alpha * gradL);
    }
  }

  return weights;
}

function buildWuMoments(
  pixL: Float32Array,
  pixA: Float32Array,
  pixB: Float32Array,
  weights: Float32Array,
  pixelCount: number,
): WuMoments {
  const wt = new Float64Array(WU_TOTAL);
  const mL = new Float64Array(WU_TOTAL);
  const mA = new Float64Array(WU_TOTAL);
  const mB = new Float64Array(WU_TOTAL);
  const m2 = new Float64Array(WU_TOTAL);

  for (let i = 0; i < pixelCount; i++) {
    const l = pixL[i] ?? 0;
    const a = pixA[i] ?? 0;
    const b = pixB[i] ?? 0;
    const w = weights[i] ?? 1;

    const iL = quantizeBin(l, L_MIN, L_MAX);
    const iA = quantizeBin(a, AB_MIN, AB_MAX);
    const iB = quantizeBin(b, AB_MIN, AB_MAX);
    const idx = wuIndex(iL, iA, iB);

    wt[idx] = (wt[idx] ?? 0) + w;
    mL[idx] = (mL[idx] ?? 0) + w * l;
    mA[idx] = (mA[idx] ?? 0) + w * a;
    mB[idx] = (mB[idx] ?? 0) + w * b;
    m2[idx] = (m2[idx] ?? 0) + w * (l * l + a * a + b * b);
  }

  // Three separable 1D prefix-sum passes produce exact 3D cumulative moments.
  const arrays = [wt, mL, mA, mB, m2];
  for (const arr of arrays) {
    for (let iL = 1; iL <= WU_BINS; iL++) {
      for (let iA = 1; iA <= WU_BINS; iA++) {
        const base = (iL * WU_STRIDE + iA) * WU_STRIDE;
        for (let iB = 1; iB <= WU_BINS; iB++) {
          arr[base + iB] = (arr[base + iB] ?? 0) + (arr[base + iB - 1] ?? 0);
        }
      }
    }
    for (let iL = 1; iL <= WU_BINS; iL++) {
      for (let iA = 1; iA <= WU_BINS; iA++) {
        for (let iB = 1; iB <= WU_BINS; iB++) {
          const cur = wuIndex(iL, iA, iB);
          const prev = wuIndex(iL, iA - 1, iB);
          arr[cur] = (arr[cur] ?? 0) + (arr[prev] ?? 0);
        }
      }
    }
    for (let iL = 1; iL <= WU_BINS; iL++) {
      for (let iA = 1; iA <= WU_BINS; iA++) {
        for (let iB = 1; iB <= WU_BINS; iB++) {
          const cur = wuIndex(iL, iA, iB);
          const prev = wuIndex(iL - 1, iA, iB);
          arr[cur] = (arr[cur] ?? 0) + (arr[prev] ?? 0);
        }
      }
    }
  }

  return { wt, mL, mA, mB, m2 };
}

function boxVolume(
  arr: Float64Array,
  l0: number,
  l1: number,
  a0: number,
  a1: number,
  b0: number,
  b1: number,
): number {
  return (
    (arr[wuIndex(l1, a1, b1)] ?? 0) -
    (arr[wuIndex(l0, a1, b1)] ?? 0) -
    (arr[wuIndex(l1, a0, b1)] ?? 0) -
    (arr[wuIndex(l1, a1, b0)] ?? 0) +
    (arr[wuIndex(l0, a0, b1)] ?? 0) +
    (arr[wuIndex(l0, a1, b0)] ?? 0) +
    (arr[wuIndex(l1, a0, b0)] ?? 0) -
    (arr[wuIndex(l0, a0, b0)] ?? 0)
  );
}

function boxVariance(moments: WuMoments, box: WuBox): number {
  const w = boxVolume(moments.wt, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  if (w <= 1e-12) return 0;
  const sL = boxVolume(moments.mL, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  const sA = boxVolume(moments.mA, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  const sB = boxVolume(moments.mB, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  const s2 = boxVolume(moments.m2, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  const v = s2 - (sL * sL + sA * sA + sB * sB) / w;
  return v > 0 ? v : 0;
}

function splitWuBox(moments: WuMoments, box: WuBox): WuBox | null {
  const wholeW = boxVolume(moments.wt, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  if (wholeW <= 1e-12) return null;
  const wholeL = boxVolume(moments.mL, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  const wholeA = boxVolume(moments.mA, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
  const wholeB = boxVolume(moments.mB, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);

  let bestAxis: 0 | 1 | 2 = 0;
  let bestCut = -1;
  let bestScore = -1;

  // Test cuts along L, a, b axes
  for (let cut = box.l0 + 1; cut < box.l1; cut++) {
    const hW = boxVolume(moments.wt, box.l0, cut, box.a0, box.a1, box.b0, box.b1);
    const rW = wholeW - hW;
    if (hW <= 1e-9 || rW <= 1e-9) continue;
    const hL = boxVolume(moments.mL, box.l0, cut, box.a0, box.a1, box.b0, box.b1);
    const hA = boxVolume(moments.mA, box.l0, cut, box.a0, box.a1, box.b0, box.b1);
    const hB = boxVolume(moments.mB, box.l0, cut, box.a0, box.a1, box.b0, box.b1);
    const rL = wholeL - hL;
    const rA = wholeA - hA;
    const rB = wholeB - hB;
    const score = (hL * hL + hA * hA + hB * hB) / hW + (rL * rL + rA * rA + rB * rB) / rW;
    if (score > bestScore) {
      bestScore = score;
      bestAxis = 0;
      bestCut = cut;
    }
  }

  for (let cut = box.a0 + 1; cut < box.a1; cut++) {
    const hW = boxVolume(moments.wt, box.l0, box.l1, box.a0, cut, box.b0, box.b1);
    const rW = wholeW - hW;
    if (hW <= 1e-9 || rW <= 1e-9) continue;
    const hL = boxVolume(moments.mL, box.l0, box.l1, box.a0, cut, box.b0, box.b1);
    const hA = boxVolume(moments.mA, box.l0, box.l1, box.a0, cut, box.b0, box.b1);
    const hB = boxVolume(moments.mB, box.l0, box.l1, box.a0, cut, box.b0, box.b1);
    const rL = wholeL - hL;
    const rA = wholeA - hA;
    const rB = wholeB - hB;
    const score = (hL * hL + hA * hA + hB * hB) / hW + (rL * rL + rA * rA + rB * rB) / rW;
    if (score > bestScore) {
      bestScore = score;
      bestAxis = 1;
      bestCut = cut;
    }
  }

  for (let cut = box.b0 + 1; cut < box.b1; cut++) {
    const hW = boxVolume(moments.wt, box.l0, box.l1, box.a0, box.a1, box.b0, cut);
    const rW = wholeW - hW;
    if (hW <= 1e-9 || rW <= 1e-9) continue;
    const hL = boxVolume(moments.mL, box.l0, box.l1, box.a0, box.a1, box.b0, cut);
    const hA = boxVolume(moments.mA, box.l0, box.l1, box.a0, box.a1, box.b0, cut);
    const hB = boxVolume(moments.mB, box.l0, box.l1, box.a0, box.a1, box.b0, cut);
    const rL = wholeL - hL;
    const rA = wholeA - hA;
    const rB = wholeB - hB;
    const score = (hL * hL + hA * hA + hB * hB) / hW + (rL * rL + rA * rA + rB * rB) / rW;
    if (score > bestScore) {
      bestScore = score;
      bestAxis = 2;
      bestCut = cut;
    }
  }

  if (bestCut < 0) return null;

  const child: WuBox = {
    l0: box.l0,
    l1: box.l1,
    a0: box.a0,
    a1: box.a1,
    b0: box.b0,
    b1: box.b1,
    vol: 0,
  };

  if (bestAxis === 0) {
    child.l0 = bestCut;
    box.l1 = bestCut;
  } else if (bestAxis === 1) {
    child.a0 = bestCut;
    box.a1 = bestCut;
  } else {
    child.b0 = bestCut;
    box.b1 = bestCut;
  }

  box.vol = boxVariance(moments, box);
  child.vol = boxVariance(moments, child);
  return child;
}

function initWuCentroids(
  pixL: Float32Array,
  pixA: Float32Array,
  pixB: Float32Array,
  weights: Float32Array,
  pixelCount: number,
  maxClusters: number,
): Array<[number, number, number]> {
  const moments = buildWuMoments(pixL, pixA, pixB, weights, pixelCount);
  const root: WuBox = {
    l0: 0,
    l1: WU_BINS,
    a0: 0,
    a1: WU_BINS,
    b0: 0,
    b1: WU_BINS,
    vol: 0,
  };
  root.vol = boxVariance(moments, root);

  const boxes: WuBox[] = [root];

  while (boxes.length < maxClusters) {
    let bestIdx = -1;
    let bestVar = 1e-12;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box && box.vol > bestVar) {
        bestVar = box.vol;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const target = boxes[bestIdx];
    if (!target) break;
    const child = splitWuBox(moments, target);
    if (!child) {
      target.vol = 0;
      continue;
    }
    boxes.push(child);
  }

  const centroids: Array<[number, number, number]> = [];
  for (const box of boxes) {
    const w = boxVolume(moments.wt, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
    if (w <= 1e-12) continue;
    const sL = boxVolume(moments.mL, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
    const sA = boxVolume(moments.mA, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
    const sB = boxVolume(moments.mB, box.l0, box.l1, box.a0, box.a1, box.b0, box.b1);
    centroids.push([sL / w, sA / w, sB / w]);
  }

  if (centroids.length === 0) {
    centroids.push([pixL[0] ?? 0, pixA[0] ?? 0, pixB[0] ?? 0]);
  }

  return centroids;
}

interface MutableCluster {
  id: number;
  L: number;
  a: number;
  b: number;
  weightSum: number;
  pixelCount: number;
  flatCount: number;
}

/**
 * Quantizes an RGBA pixel buffer in perceptual OKLab space using:
 * 1. Deterministic Wu orthogonal bipartitioning initialization
 * 2. Edge-weighted OKLab K-Means (suppressing anti-aliased fringes)
 * 3. Iterative perceptual (minDeltaE) and micro-area (minAreaRatio) merging
 * 4. 6px outer border-ring background detection
 */
export function quantizePixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  options?: Partial<QuantizeOptions>,
): QuantizedImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid image dimensions: ${width}x${height}`);
  }
  const pixelCount = width * height;
  if (rgba.length < pixelCount * 4) {
    throw new Error(`RGBA buffer length ${rgba.length} is smaller than expected ${pixelCount * 4}`);
  }

  const targetClusters = Math.round(
    clamp(options?.targetClusters ?? DEFAULT_QUANTIZE_OPTIONS.targetClusters, 6, 24),
  );
  const minDeltaE = Math.max(0, options?.minDeltaE ?? DEFAULT_QUANTIZE_OPTIONS.minDeltaE);
  const minAreaRatio = Math.max(0, options?.minAreaRatio ?? DEFAULT_QUANTIZE_OPTIONS.minAreaRatio);
  const edgeWeightAlpha = Math.max(
    0,
    options?.edgeWeightAlpha ?? DEFAULT_QUANTIZE_OPTIONS.edgeWeightAlpha,
  );

  const pixL = new Float32Array(pixelCount);
  const pixA = new Float32Array(pixelCount);
  const pixB = new Float32Array(pixelCount);
  rgbaBytesToOklabArrays(rgba, pixelCount, pixL, pixA, pixB);

  const weights = computeEdgeWeights(pixL, width, height, edgeWeightAlpha);
  const init = initWuCentroids(pixL, pixA, pixB, weights, pixelCount, targetClusters);

  const k = init.length;
  const cL = new Float64Array(k);
  const cA = new Float64Array(k);
  const cB = new Float64Array(k);
  for (let i = 0; i < k; i++) {
    const c = init[i];
    if (c) {
      cL[i] = c[0];
      cA[i] = c[1];
      cB[i] = c[2];
    }
  }

  const labels = new Uint8Array(pixelCount);
  const sumW = new Float64Array(k);
  const sumL = new Float64Array(k);
  const sumA = new Float64Array(k);
  const sumB = new Float64Array(k);
  const counts = new Uint32Array(k);
  const flatCounts = new Uint32Array(k);

  const maxIters = 24;
  for (let iter = 0; iter < maxIters; iter++) {
    sumW.fill(0);
    sumL.fill(0);
    sumA.fill(0);
    sumB.fill(0);
    counts.fill(0);

    for (let i = 0; i < pixelCount; i++) {
      const l = pixL[i] ?? 0;
      const a = pixA[i] ?? 0;
      const b = pixB[i] ?? 0;

      let bestK = 0;
      let bestDist = Infinity;
      for (let j = 0; j < k; j++) {
        const dL = l - (cL[j] ?? 0);
        const dA = a - (cA[j] ?? 0);
        const dB = b - (cB[j] ?? 0);
        const dist = dL * dL + dA * dA + dB * dB;
        if (dist < bestDist) {
          bestDist = dist;
          bestK = j;
        }
      }

      labels[i] = bestK;
      const w = weights[i] ?? 1;
      sumW[bestK] = (sumW[bestK] ?? 0) + w;
      sumL[bestK] = (sumL[bestK] ?? 0) + w * l;
      sumA[bestK] = (sumA[bestK] ?? 0) + w * a;
      sumB[bestK] = (sumB[bestK] ?? 0) + w * b;
      counts[bestK] = (counts[bestK] ?? 0) + 1;
    }

    let maxShiftSq = 0;
    for (let j = 0; j < k; j++) {
      const wTotal = sumW[j] ?? 0;
      if (wTotal <= 1e-12) continue;
      const nextL = (sumL[j] ?? 0) / wTotal;
      const nextA = (sumA[j] ?? 0) / wTotal;
      const nextB = (sumB[j] ?? 0) / wTotal;
      const dL = nextL - (cL[j] ?? 0);
      const dA = nextA - (cA[j] ?? 0);
      const dB = nextB - (cB[j] ?? 0);
      const shiftSq = dL * dL + dA * dA + dB * dB;
      if (shiftSq > maxShiftSq) maxShiftSq = shiftSq;
      cL[j] = nextL;
      cA[j] = nextA;
      cB[j] = nextB;
    }

    if (maxShiftSq < 1e-10) break;
  }

  // Final label assignment with settled centroids
  sumW.fill(0);
  sumL.fill(0);
  sumA.fill(0);
  sumB.fill(0);
  counts.fill(0);
  flatCounts.fill(0);

  for (let i = 0; i < pixelCount; i++) {
    const l = pixL[i] ?? 0;
    const a = pixA[i] ?? 0;
    const b = pixB[i] ?? 0;
    let bestK = 0;
    let bestDist = Infinity;
    for (let j = 0; j < k; j++) {
      const dL = l - (cL[j] ?? 0);
      const dA = a - (cA[j] ?? 0);
      const dB = b - (cB[j] ?? 0);
      const dist = dL * dL + dA * dA + dB * dB;
      if (dist < bestDist) {
        bestDist = dist;
        bestK = j;
      }
    }
    labels[i] = bestK;
    const w = weights[i] ?? 1;
    sumW[bestK] = (sumW[bestK] ?? 0) + w;
    sumL[bestK] = (sumL[bestK] ?? 0) + w * l;
    sumA[bestK] = (sumA[bestK] ?? 0) + w * a;
    sumB[bestK] = (sumB[bestK] ?? 0) + w * b;
    counts[bestK] = (counts[bestK] ?? 0) + 1;
    if (w >= 0.85) {
      flatCounts[bestK] = (flatCounts[bestK] ?? 0) + 1;
    }
  }

  // Compact non-empty clusters
  const active: MutableCluster[] = [];
  const compactMap = new Int32Array(k).fill(-1);
  for (let j = 0; j < k; j++) {
    const cnt = counts[j] ?? 0;
    if (cnt === 0) continue;
    const wTotal = sumW[j] ?? 0;
    const idx = active.length;
    compactMap[j] = idx;
    active.push({
      id: idx,
      L: wTotal > 1e-12 ? (sumL[j] ?? 0) / wTotal : (cL[j] ?? 0),
      a: wTotal > 1e-12 ? (sumA[j] ?? 0) / wTotal : (cA[j] ?? 0),
      b: wTotal > 1e-12 ? (sumB[j] ?? 0) / wTotal : (cB[j] ?? 0),
      weightSum: wTotal > 1e-12 ? wTotal : cnt,
      pixelCount: cnt,
      flatCount: flatCounts[j] ?? 0,
    });
  }

  for (let i = 0; i < pixelCount; i++) {
    const oldId = labels[i] ?? 0;
    labels[i] = Math.max(0, compactMap[oldId] ?? 0);
  }

  // Track cluster merges so labelMap remaps cleanly in O(N) at the end
  const mergeTarget = new Int32Array(active.length);
  for (let i = 0; i < active.length; i++) mergeTarget[i] = i;

  const mergeClusters = (srcIdx: number, dstIdx: number): void => {
    const src = active[srcIdx];
    const dst = active[dstIdx];
    if (!src || !dst || srcIdx === dstIdx) return;

    const totalW = dst.weightSum + src.weightSum;
    if (totalW > 1e-12) {
      dst.L = (dst.L * dst.weightSum + src.L * src.weightSum) / totalW;
      dst.a = (dst.a * dst.weightSum + src.a * src.weightSum) / totalW;
      dst.b = (dst.b * dst.weightSum + src.b * src.weightSum) / totalW;
    }
    dst.weightSum = totalW;
    dst.pixelCount += src.pixelCount;
    dst.flatCount += src.flatCount;
    src.pixelCount = 0;
    src.weightSum = 0;
    src.flatCount = 0;
    mergeTarget[src.id] = dst.id;
  };

  // Iterative cleanup: merge anti-aliased edge-only fringe clusters,
  // perceptually indistinguishable pairs (< minDeltaE), and micro-clusters (< minAreaRatio).
  const surviving = (): MutableCluster[] => active.filter((c) => c.pixelCount > 0);
  const isEdgeFringe = (c: MutableCluster): boolean => {
    if (edgeWeightAlpha <= 0 || c.pixelCount <= 0) return false;
    const flatRatio = c.flatCount / c.pixelCount;
    const meanWeight = c.weightSum / c.pixelCount;
    return flatRatio < 0.15 && meanWeight < 0.8;
  };

  while (true) {
    const alive = surviving();
    if (alive.length <= 1) break;

    let merged = false;

    // 0. Suppress anti-aliased edge fringe clusters lacking flat-interior support
    if (edgeWeightAlpha > 0) {
      let fringe: MutableCluster | null = null;
      for (const c of alive) {
        if (isEdgeFringe(c) && (!fringe || c.pixelCount < fringe.pixelCount)) {
          fringe = c;
        }
      }
      if (fringe) {
        let nearest: MutableCluster | null = null;
        let nearestDe = Infinity;
        for (const other of alive) {
          if (other.id === fringe.id) continue;
          // Prefer merging into non-fringe flat regions first
          if (nearest && !isEdgeFringe(nearest) && isEdgeFringe(other)) continue;
          const de = deltaEOK([fringe.L, fringe.a, fringe.b], [other.L, other.a, other.b]);
          const preferNonFringe = nearest && isEdgeFringe(nearest) && !isEdgeFringe(other);
          if (preferNonFringe || de < nearestDe) {
            nearestDe = de;
            nearest = other;
          }
        }
        if (nearest) {
          mergeClusters(fringe.id, nearest.id);
          merged = true;
        }
      }
    }

    if (merged) continue;

    // 1. Check closest pair against minDeltaE
    if (minDeltaE > 0) {
      let bestI = -1;
      let bestJ = -1;
      let bestDe = minDeltaE;

      for (let i = 0; i < alive.length; i++) {
        const ci = alive[i];
        if (!ci) continue;
        for (let j = i + 1; j < alive.length; j++) {
          const cj = alive[j];
          if (!cj) continue;
          const de = deltaEOK([ci.L, ci.a, ci.b], [cj.L, cj.a, cj.b]);
          if (de < bestDe) {
            bestDe = de;
            bestI = i;
            bestJ = j;
          }
        }
      }

      if (bestI >= 0 && bestJ >= 0) {
        const ci = alive[bestI];
        const cj = alive[bestJ];
        if (ci && cj) {
          if (ci.pixelCount >= cj.pixelCount) {
            mergeClusters(cj.id, ci.id);
          } else {
            mergeClusters(ci.id, cj.id);
          }
          merged = true;
        }
      }
    }

    if (merged) continue;

    // 2. Check smallest cluster against minAreaRatio
    if (minAreaRatio > 0) {
      let smallest: MutableCluster | null = null;
      for (const c of alive) {
        if (!smallest || c.pixelCount < smallest.pixelCount) {
          smallest = c;
        }
      }

      if (smallest && smallest.pixelCount / pixelCount < minAreaRatio) {
        let nearest: MutableCluster | null = null;
        let nearestDe = Infinity;
        for (const other of alive) {
          if (other.id === smallest.id) continue;
          const de = deltaEOK([smallest.L, smallest.a, smallest.b], [other.L, other.a, other.b]);
          if (
            de < nearestDe ||
            (Math.abs(de - nearestDe) < 1e-9 && nearest && other.pixelCount > nearest.pixelCount)
          ) {
            nearestDe = de;
            nearest = other;
          }
        }
        if (nearest) {
          mergeClusters(smallest.id, nearest.id);
          merged = true;
        }
      }
    }

    if (!merged) break;
  }

  // Resolve transitive merge paths
  const resolveTarget = (id: number): number => {
    let cur = id;
    while ((mergeTarget[cur] ?? cur) !== cur) {
      cur = mergeTarget[cur] ?? cur;
    }
    return cur;
  };

  // Sort surviving clusters deterministically and normalize IDs to 0..K-1
  const finalRaw = surviving().sort((a, b) => {
    if (b.pixelCount !== a.pixelCount) return b.pixelCount - a.pixelCount;
    if (a.L !== b.L) return a.L - b.L;
    if (a.a !== b.a) return a.a - b.a;
    return a.b - b.b;
  });

  const normalizedIdByOld = new Int32Array(active.length);
  for (let newId = 0; newId < finalRaw.length; newId++) {
    const c = finalRaw[newId];
    if (c) normalizedIdByOld[c.id] = newId;
  }

  const finalCounts = new Uint32Array(finalRaw.length);
  for (let i = 0; i < pixelCount; i++) {
    const resolved = resolveTarget(labels[i] ?? 0);
    const newId = normalizedIdByOld[resolved] ?? 0;
    labels[i] = newId;
    finalCounts[newId] = (finalCounts[newId] ?? 0) + 1;
  }

  // Border-ring background detection (6 px outer ring)
  const borderRing = 6;
  const borderCounts = new Uint32Array(finalRaw.length);
  for (let y = 0; y < height; y++) {
    const isRowBorder = y < borderRing || y >= height - borderRing;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (!isRowBorder && x >= borderRing && x < width - borderRing) continue;
      const cid = labels[rowOff + x] ?? 0;
      borderCounts[cid] = (borderCounts[cid] ?? 0) + 1;
    }
  }

  let backgroundClusterId = 0;
  let maxBorderCount = -1;
  for (let id = 0; id < finalRaw.length; id++) {
    const bCount = borderCounts[id] ?? 0;
    const totalCount = finalCounts[id] ?? 0;
    const bgTotal = finalCounts[backgroundClusterId] ?? 0;
    if (bCount > maxBorderCount || (bCount === maxBorderCount && totalCount > bgTotal)) {
      maxBorderCount = bCount;
      backgroundClusterId = id;
    }
  }

  const clusters: ColorCluster[] = finalRaw.map((raw, id) => {
    const count = finalCounts[id] ?? 0;
    const rgb = oklabToSrgb(raw.L, raw.a, raw.b);
    return {
      id,
      oklab: [raw.L, raw.a, raw.b],
      rgb,
      hex: oklabToHex(raw.L, raw.a, raw.b),
      pixelCount: count,
      areaRatio: count / pixelCount,
      isBackground: id === backgroundClusterId,
    };
  });

  return {
    width,
    height,
    clusters,
    labelMap: labels,
    backgroundClusterId,
  };
}

/**
 * Maps an RGBA image (e.g. full working resolution <= 1080x1920) onto quantized clusters.
 * Optionally suppresses isolated 1-pixel specks where 0 of 8 neighbors share the pixel's label.
 */
export function assignPixelsToClusters(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  clusters: readonly ColorCluster[],
  options?: { smoothIsolated?: boolean },
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(`Invalid dimensions: ${width}x${height}`);
  }
  const pixelCount = width * height;
  if (rgba.length < pixelCount * 4) {
    throw new Error(`RGBA buffer length ${rgba.length} is smaller than expected ${pixelCount * 4}`);
  }
  if (clusters.length === 0) {
    throw new Error('Cannot assign pixels without at least one cluster');
  }

  const pixL = new Float32Array(pixelCount);
  const pixA = new Float32Array(pixelCount);
  const pixB = new Float32Array(pixelCount);
  rgbaBytesToOklabArrays(rgba, pixelCount, pixL, pixA, pixB);

  const k = clusters.length;
  const cId = new Uint8Array(k);
  const cL = new Float64Array(k);
  const cA = new Float64Array(k);
  const cB = new Float64Array(k);
  for (let j = 0; j < k; j++) {
    const c = clusters[j];
    if (c) {
      cId[j] = c.id;
      cL[j] = c.oklab[0];
      cA[j] = c.oklab[1];
      cB[j] = c.oklab[2];
    }
  }

  const labels = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    const l = pixL[i] ?? 0;
    const a = pixA[i] ?? 0;
    const b = pixB[i] ?? 0;

    let bestId = cId[0] ?? 0;
    let bestDist = Infinity;
    for (let j = 0; j < k; j++) {
      const dL = l - (cL[j] ?? 0);
      const dA = a - (cA[j] ?? 0);
      const dB = b - (cB[j] ?? 0);
      const dist = dL * dL + dA * dA + dB * dB;
      if (dist < bestDist) {
        bestDist = dist;
        bestId = cId[j] ?? 0;
      }
    }
    labels[i] = bestId;
  }

  const smoothIsolated = options?.smoothIsolated ?? true;
  if (smoothIsolated && width >= 3 && height >= 3) {
    const copy = new Uint8Array(labels);
    const neighborOffsets = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];

    for (let y = 1; y < height - 1; y++) {
      const row = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x;
        const cur = copy[idx] ?? 0;
        let sameCount = 0;
        let topLabel = cur;
        let topCount = 0;

        for (let n = 0; n < 8; n++) {
          const nLabel = copy[idx + (neighborOffsets[n] ?? 0)] ?? 0;
          if (nLabel === cur) {
            sameCount++;
            break;
          }
        }
        if (sameCount > 0) continue;

        // Completely isolated pixel: find majority neighbor label (>= 5/8 agreement)
        for (let n = 0; n < 8; n++) {
          const cand = copy[idx + (neighborOffsets[n] ?? 0)] ?? 0;
          let count = 0;
          for (let m = 0; m < 8; m++) {
            if ((copy[idx + (neighborOffsets[m] ?? 0)] ?? 0) === cand) count++;
          }
          if (count > topCount) {
            topCount = count;
            topLabel = cand;
          }
        }

        if (topCount >= 5) {
          labels[idx] = topLabel;
        }
      }
    }
  }

  return labels;
}
