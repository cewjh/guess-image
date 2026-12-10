/**
 * Fast, allocation-free sRGB <-> OKLab color math following Björn Ottosson's specification.
 */

// Precomputed 8-bit sRGB (0..255) -> linear sRGB [0..1] lookup table.
const SRGB_TO_LINEAR_LUT = new Float64Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR_LUT[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/**
 * Converts a single linear sRGB channel [0..1] to an 8-bit sRGB integer [0..255].
 */
export function linearToSrgbByte(linear: number): number {
  const clamped = linear <= 0 ? 0 : linear >= 1 ? 1 : linear;
  const srgb = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  const byte = Math.round(srgb * 255);
  return byte < 0 ? 0 : byte > 255 ? 255 : byte;
}

/**
 * Converts an 8-bit sRGB channel [0..255] to linear sRGB [0..1].
 */
export function srgbByteToLinear(byte: number): number {
  const idx = byte <= 0 ? 0 : byte >= 255 ? 255 : Math.round(byte);
  return SRGB_TO_LINEAR_LUT[idx] ?? 0;
}

/**
 * Converts 8-bit sRGB [0..255] to OKLab [L, a, b].
 */
export function srgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const rIdx = r <= 0 ? 0 : r >= 255 ? 255 : r | 0;
  const gIdx = g <= 0 ? 0 : g >= 255 ? 255 : g | 0;
  const bIdx = b <= 0 ? 0 : b >= 255 ? 255 : b | 0;

  const rLin = SRGB_TO_LINEAR_LUT[rIdx] ?? 0;
  const gLin = SRGB_TO_LINEAR_LUT[gIdx] ?? 0;
  const bLin = SRGB_TO_LINEAR_LUT[bIdx] ?? 0;

  const l = 0.4122214708 * rLin + 0.5363325363 * gLin + 0.0514459929 * bLin;
  const m = 0.2119034982 * rLin + 0.6806995451 * gLin + 0.1073969566 * bLin;
  const s = 0.0883024619 * rLin + 0.2817188376 * gLin + 0.6299787005 * bLin;

  const lCube = Math.cbrt(l);
  const mCube = Math.cbrt(m);
  const sCube = Math.cbrt(s);

  return [
    0.2104542553 * lCube + 0.793617785 * mCube - 0.0040720468 * sCube,
    1.9779984951 * lCube - 2.428592205 * mCube + 0.4505937099 * sCube,
    0.0259040371 * lCube + 0.7827717662 * mCube - 0.808675766 * sCube,
  ];
}

/**
 * Converts RGBA byte buffer into pre-allocated OKLab channel typed arrays without heap allocations.
 */
export function rgbaBytesToOklabArrays(
  rgba: Uint8ClampedArray | Uint8Array,
  pixelCount: number,
  outL: Float32Array,
  outA: Float32Array,
  outB: Float32Array,
): void {
  const lut = SRGB_TO_LINEAR_LUT;
  for (let i = 0; i < pixelCount; i++) {
    const off = i * 4;
    const rLin = lut[rgba[off] ?? 0] ?? 0;
    const gLin = lut[rgba[off + 1] ?? 0] ?? 0;
    const bLin = lut[rgba[off + 2] ?? 0] ?? 0;

    const lCube = Math.cbrt(0.4122214708 * rLin + 0.5363325363 * gLin + 0.0514459929 * bLin);
    const mCube = Math.cbrt(0.2119034982 * rLin + 0.6806995451 * gLin + 0.1073969566 * bLin);
    const sCube = Math.cbrt(0.0883024619 * rLin + 0.2817188376 * gLin + 0.6299787005 * bLin);

    outL[i] = 0.2104542553 * lCube + 0.793617785 * mCube - 0.0040720468 * sCube;
    outA[i] = 1.9779984951 * lCube - 2.428592205 * mCube + 0.4505937099 * sCube;
    outB[i] = 0.0259040371 * lCube + 0.7827717662 * mCube - 0.808675766 * sCube;
  }
}

/**
 * Converts OKLab [L, a, b] to clamped 8-bit sRGB [r, g, b].
 */
export function oklabToSrgb(L: number, a: number, b: number): [number, number, number] {
  const lCube = L + 0.3963377774 * a + 0.2158037573 * b;
  const mCube = L - 0.1055613458 * a - 0.0638541728 * b;
  const sCube = L - 0.0894841775 * a - 1.291485548 * b;

  const l = lCube * lCube * lCube;
  const m = mCube * mCube * mCube;
  const s = sCube * sCube * sCube;

  const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [linearToSrgbByte(rLin), linearToSrgbByte(gLin), linearToSrgbByte(bLin)];
}

/**
 * Formats an 8-bit RGB triple as uppercase #RRGGBB.
 */
export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number): string => {
    const c = v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
    return c.toString(16).padStart(2, '0').toUpperCase();
  };
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * Converts OKLab [L, a, b] directly to uppercase #RRGGBB.
 */
export function oklabToHex(L: number, a: number, b: number): string {
  const [r, g, bl] = oklabToSrgb(L, a, b);
  return rgbToHex(r, g, bl);
}

/**
 * Computes perceptual Euclidean distance in OKLab space.
 */
export function deltaEOK(
  c1: readonly [number, number, number],
  c2: readonly [number, number, number],
): number {
  const dL = c1[0] - c2[0];
  const dA = c1[1] - c2[1];
  const dB = c1[2] - c2[2];
  return Math.hypot(dL, dA, dB);
}
