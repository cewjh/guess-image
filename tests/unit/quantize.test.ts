import { describe, expect, it } from 'vitest';
import { deltaEOK } from '../../src/engine/oklab';
import { assignPixelsToClusters, quantizePixels } from '../../src/engine/quantize';
import { generateSampleImageData } from '../../src/engine/sample-image';

function makeAntiAliasedLogo(width: number, height: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const bg: [number, number, number] = [248, 250, 252];
  const circleBlue: [number, number, number] = [29, 78, 216];
  const innerCoral: [number, number, number] = [225, 29, 72];

  const cx = width / 2;
  const cy = height / 2;
  const rOuter = Math.min(width, height) * 0.34;
  const halfSquare = Math.min(width, height) * 0.14;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      // Soft 2.5px anti-aliased edge around the outer circle
      const circleCov = Math.max(0, Math.min(1, (rOuter + 1.25 - dist) / 2.5));

      let r = bg[0] * (1 - circleCov) + circleBlue[0] * circleCov;
      let g = bg[1] * (1 - circleCov) + circleBlue[1] * circleCov;
      let b = bg[2] * (1 - circleCov) + circleBlue[2] * circleCov;

      // Soft 2px anti-aliased inner square
      const boxDist = Math.max(Math.abs(dx), Math.abs(dy));
      const squareCov = Math.max(0, Math.min(1, (halfSquare + 1.0 - boxDist) / 2.0));
      r = r * (1 - squareCov) + innerCoral[0] * squareCov;
      g = g * (1 - squareCov) + innerCoral[1] * squareCov;
      b = b * (1 - squareCov) + innerCoral[2] * squareCov;

      const off = (y * width + x) * 4;
      rgba[off] = Math.round(r);
      rgba[off + 1] = Math.round(g);
      rgba[off + 2] = Math.round(b);
      rgba[off + 3] = 255;
    }
  }

  return rgba;
}

describe('quantizePixels', () => {
  it('is 100% deterministic across repeated runs on identical pixels', () => {
    const sample = generateSampleImageData('rocket-emblem', 160, 214);
    const run1 = quantizePixels(sample.rgba, sample.width, sample.height, { targetClusters: 12 });
    const run2 = quantizePixels(sample.rgba, sample.width, sample.height, { targetClusters: 12 });

    expect(run1.backgroundClusterId).toBe(run2.backgroundClusterId);
    expect(run1.clusters).toEqual(run2.clusters);
    expect(Array.from(run1.labelMap)).toEqual(Array.from(run2.labelMap));
  });

  it('suppresses anti-aliased fringe clusters and detects border background accurately', () => {
    const w = 128;
    const h = 128;
    const rgba = makeAntiAliasedLogo(w, h);

    const res = quantizePixels(rgba, w, h, {
      targetClusters: 12,
      minDeltaE: 0.04,
      minAreaRatio: 0.004,
      edgeWeightAlpha: 4.0,
    });

    // Only the 3 real flat colors (white background, blue circle, coral square) should survive.
    expect(res.clusters.length).toBe(3);

    // Every cluster must respect minAreaRatio and have normalized IDs 0..K-1.
    let totalPixels = 0;
    for (let i = 0; i < res.clusters.length; i++) {
      const c = res.clusters[i]!;
      expect(c.id).toBe(i);
      expect(c.areaRatio).toBeGreaterThanOrEqual(0.004);
      totalPixels += c.pixelCount;
    }
    expect(totalPixels).toBe(w * h);

    // Background must be the light border color (#F8FAFC / luminance > 0.9)
    const bgCluster = res.clusters[res.backgroundClusterId]!;
    expect(bgCluster.isBackground).toBe(true);
    expect(bgCluster.oklab[0]).toBeGreaterThan(0.9);
    expect(res.clusters.filter((c) => c.isBackground)).toHaveLength(1);
  });

  it('respects minDeltaE and minAreaRatio merging thresholds', () => {
    const w = 64;
    const h = 64;
    const rgba = new Uint8ClampedArray(w * h * 4);

    // Left half: #2563EB, Right half: #2765EC (very close blue), plus a tiny 8-pixel (0.2%) speck of red
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const off = (y * w + x) * 4;
        if (y === 32 && x >= 28 && x < 36) {
          rgba[off] = 225;
          rgba[off + 1] = 29;
          rgba[off + 2] = 72;
        } else if (x < w / 2) {
          rgba[off] = 37;
          rgba[off + 1] = 99;
          rgba[off + 2] = 235;
        } else {
          rgba[off] = 40;
          rgba[off + 1] = 102;
          rgba[off + 2] = 238;
        }
        rgba[off + 3] = 255;
      }
    }

    const merged = quantizePixels(rgba, w, h, {
      targetClusters: 8,
      minDeltaE: 0.04,
      minAreaRatio: 0.004,
    });

    // Close blues merge (< 0.04) AND 0.2% red speck merges (< 0.004) -> single unified cluster
    expect(merged.clusters.length).toBe(1);

    const unmerged = quantizePixels(rgba, w, h, {
      targetClusters: 8,
      minDeltaE: 0,
      minAreaRatio: 0,
    });
    expect(unmerged.clusters.length).toBeGreaterThanOrEqual(2);
  });

  it('maintains minDeltaE separation across all surviving clusters on procedural samples', () => {
    const sample = generateSampleImageData('citrus-pop', 192, 256);
    const res = quantizePixels(sample.rgba, sample.width, sample.height, {
      targetClusters: 14,
      minDeltaE: 0.04,
      minAreaRatio: 0.004,
    });

    expect(res.clusters.length).toBeGreaterThanOrEqual(5);
    expect(res.clusters.length).toBeLessThanOrEqual(14);

    for (let i = 0; i < res.clusters.length; i++) {
      for (let j = i + 1; j < res.clusters.length; j++) {
        expect(deltaEOK(res.clusters[i]!.oklab, res.clusters[j]!.oklab)).toBeGreaterThanOrEqual(
          0.039,
        );
      }
    }
  });

  it('assigns higher-resolution pixels cleanly and suppresses isolated 1px noise', () => {
    const small = generateSampleImageData('neon-arcade', 120, 160);
    const q = quantizePixels(small.rgba, small.width, small.height, { targetClusters: 10 });

    const hi = generateSampleImageData('neon-arcade', 240, 320);
    // Inject a single isolated contrasting pixel in the center of a flat sky region
    const noiseIdx = (10 * hi.width + 10) * 4;
    hi.rgba[noiseIdx] = 250;
    hi.rgba[noiseIdx + 1] = 204;
    hi.rgba[noiseIdx + 2] = 21;

    const labels = assignPixelsToClusters(hi.rgba, hi.width, hi.height, q.clusters);
    expect(labels.length).toBe(hi.width * hi.height);

    const neighborLabel = labels[10 * hi.width + 9];
    expect(labels[10 * hi.width + 10]).toBe(neighborLabel);
  });
});
