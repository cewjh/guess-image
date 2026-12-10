import { describe, expect, it } from 'vitest';
import {
  deltaEOK,
  oklabToHex,
  oklabToSrgb,
  rgbaBytesToOklabArrays,
  rgbToHex,
  srgbToOklab,
} from '../../src/engine/oklab';

describe('oklab', () => {
  it('round-trips sRGB -> OKLab -> sRGB within 1 LSB across reference colors', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [255, 255, 255],
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [250, 204, 21],
      [14, 165, 233],
      [127, 127, 127],
      [225, 29, 72],
      [16, 185, 129],
    ];

    for (const [r, g, b] of samples) {
      const lab = srgbToOklab(r, g, b);
      const [rr, gg, bb] = oklabToSrgb(lab[0], lab[1], lab[2]);
      expect(Math.abs(rr - r)).toBeLessThanOrEqual(1);
      expect(Math.abs(gg - g)).toBeLessThanOrEqual(1);
      expect(Math.abs(bb - b)).toBeLessThanOrEqual(1);
    }
  });

  it('matches culori reference OKLab coordinates closely', () => {
    const references: Array<{
      rgb: [number, number, number];
      oklab: [number, number, number];
    }> = [
      { rgb: [230, 57, 70], oklab: [0.612221, 0.19268, 0.078792] },
      { rgb: [29, 53, 87], oklab: [0.327642, -0.014937, -0.06613] },
      { rgb: [168, 218, 220], oklab: [0.854219, -0.048797, -0.017077] },
      { rgb: [244, 162, 97], oklab: [0.78057, 0.067514, 0.107443] },
    ];

    for (const { rgb, oklab: ref } of references) {
      const [L, a, bl] = srgbToOklab(rgb[0], rgb[1], rgb[2]);
      expect(Math.abs(L - ref[0])).toBeLessThan(1e-4);
      expect(Math.abs(a - ref[1])).toBeLessThan(1e-4);
      expect(Math.abs(bl - ref[2])).toBeLessThan(1e-4);
    }
  });

  it('orders perceptual distances accurately via deltaEOK', () => {
    const red = srgbToOklab(225, 29, 72);
    const crimson = srgbToOklab(190, 18, 60);
    const cyan = srgbToOklab(6, 182, 212);
    const black = srgbToOklab(0, 0, 0);
    const charcoal = srgbToOklab(30, 30, 30);
    const white = srgbToOklab(255, 255, 255);

    expect(deltaEOK(red, red)).toBe(0);
    expect(deltaEOK(red, crimson)).toBe(deltaEOK(crimson, red));
    expect(deltaEOK(red, crimson)).toBeLessThan(deltaEOK(red, cyan));
    expect(deltaEOK(black, charcoal)).toBeLessThan(deltaEOK(black, white));
  });

  it('formats uppercase hex strings accurately', () => {
    expect(rgbToHex(0, 0, 0)).toBe('#000000');
    expect(rgbToHex(255, 171, 15)).toBe('#FFAB0F');
    const lab = srgbToOklab(16, 185, 129);
    expect(oklabToHex(lab[0], lab[1], lab[2])).toMatch(/^#[0-9A-F]{6}$/);
    expect(oklabToHex(lab[0], lab[1], lab[2])).toBe('#10B981');
  });

  it('converts RGBA typed array buffers identically to scalar srgbToOklab', () => {
    const rgba = new Uint8ClampedArray([15, 23, 42, 255, 249, 115, 22, 255, 56, 189, 248, 255]);
    const outL = new Float32Array(3);
    const outA = new Float32Array(3);
    const outB = new Float32Array(3);

    rgbaBytesToOklabArrays(rgba, 3, outL, outA, outB);

    for (let i = 0; i < 3; i++) {
      const [L, a, b] = srgbToOklab(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);
      expect(outL[i]).toBeCloseTo(L, 5);
      expect(outA[i]).toBeCloseTo(a, 5);
      expect(outB[i]).toBeCloseTo(b, 5);
    }
  });
});
