export type SampleImageId = 'rocket-emblem' | 'citrus-pop' | 'neon-arcade';

export interface SampleImageMeta {
  id: SampleImageId;
  title: string;
}

export const SAMPLE_IMAGES: readonly SampleImageMeta[] = [
  { id: 'rocket-emblem', title: 'Roket Amblemi' },
  { id: 'citrus-pop', title: 'Narenciye Dilimi' },
  { id: 'neon-arcade', title: 'Neon Şehir' },
];

export interface RawSampleImage {
  id: SampleImageId;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

type RgbTuple = readonly [number, number, number];

function fillRect(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: RgbTuple,
): void {
  const minX = Math.max(0, Math.floor(x0));
  const maxX = Math.min(w, Math.ceil(x1));
  const minY = Math.max(0, Math.floor(y0));
  const maxY = Math.min(h, Math.ceil(y1));
  for (let y = minY; y < maxY; y++) {
    const row = y * w;
    for (let x = minX; x < maxX; x++) {
      const off = (row + x) * 4;
      rgba[off] = rgb[0];
      rgba[off + 1] = rgb[1];
      rgba[off + 2] = rgb[2];
      rgba[off + 3] = 255;
    }
  }
}

function fillCircle(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  r: number,
  rgb: RgbTuple,
): void {
  const r2 = r * r;
  const minX = Math.max(0, Math.floor(cx - r));
  const maxX = Math.min(w - 1, Math.ceil(cx + r));
  const minY = Math.max(0, Math.floor(cy - r));
  const maxY = Math.min(h - 1, Math.ceil(cy + r));
  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy <= r2) {
        const off = (row + x) * 4;
        rgba[off] = rgb[0];
        rgba[off + 1] = rgb[1];
        rgba[off + 2] = rgb[2];
        rgba[off + 3] = 255;
      }
    }
  }
}

function fillTriangle(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  rgb: RgbTuple,
): void {
  const minX = Math.max(0, Math.floor(Math.min(x1, x2, x3)));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x1, x2, x3)));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2, y3)));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y1, y2, y3)));

  const edge = (ax: number, ay: number, bx: number, by: number, px: number, py: number): number =>
    (px - ax) * (by - ay) - (py - ay) * (bx - ax);

  for (let y = minY; y <= maxY; y++) {
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const e1 = edge(x1, y1, x2, y2, x, y);
      const e2 = edge(x2, y2, x3, y3, x, y);
      const e3 = edge(x3, y3, x1, y1, x, y);
      const hasNeg = e1 < 0 || e2 < 0 || e3 < 0;
      const hasPos = e1 > 0 || e2 > 0 || e3 > 0;
      if (!(hasNeg && hasPos)) {
        const off = (row + x) * 4;
        rgba[off] = rgb[0];
        rgba[off + 1] = rgb[1];
        rgba[off + 2] = rgb[2];
        rgba[off + 3] = 255;
      }
    }
  }
}

function renderRocketEmblem(rgba: Uint8ClampedArray, w: number, h: number): void {
  const skyDeep: RgbTuple = [14, 23, 42];
  const skyUpper: RgbTuple = [30, 41, 82];
  const planetTeal: RgbTuple = [20, 184, 166];
  const moonGold: RgbTuple = [253, 230, 138];
  const finCoral: RgbTuple = [225, 29, 72];
  const bodyWhite: RgbTuple = [241, 245, 249];
  const bodyShade: RgbTuple = [203, 213, 225];
  const ringBlue: RgbTuple = [37, 99, 235];
  const glassCyan: RgbTuple = [56, 189, 248];
  const flameOrange: RgbTuple = [249, 115, 22];
  const flameYellow: RgbTuple = [250, 204, 21];

  fillRect(rgba, w, h, 0, 0, w, h, skyDeep);
  fillCircle(rgba, w, h, w * 0.5, h * 0.45, w * 0.36, skyUpper);
  fillCircle(rgba, w, h, w * 0.2, h * 0.18, w * 0.08, moonGold);
  fillCircle(rgba, w, h, w * 0.82, h * 0.24, w * 0.06, planetTeal);

  // Stars
  fillCircle(rgba, w, h, w * 0.14, h * 0.62, w * 0.015, moonGold);
  fillCircle(rgba, w, h, w * 0.86, h * 0.72, w * 0.018, moonGold);
  fillCircle(rgba, w, h, w * 0.76, h * 0.12, w * 0.014, bodyWhite);

  // Exhaust flames
  fillTriangle(rgba, w, h, w * 0.41, h * 0.68, w * 0.59, h * 0.68, w * 0.5, h * 0.88, flameOrange);
  fillTriangle(rgba, w, h, w * 0.45, h * 0.68, w * 0.55, h * 0.68, w * 0.5, h * 0.8, flameYellow);

  // Fins
  fillTriangle(rgba, w, h, w * 0.38, h * 0.54, w * 0.24, h * 0.7, w * 0.39, h * 0.67, finCoral);
  fillTriangle(rgba, w, h, w * 0.62, h * 0.54, w * 0.76, h * 0.7, w * 0.61, h * 0.67, finCoral);

  // Fuselage
  fillRect(rgba, w, h, w * 0.39, h * 0.34, w * 0.61, h * 0.68, bodyWhite);
  fillRect(rgba, w, h, w * 0.5, h * 0.34, w * 0.61, h * 0.68, bodyShade);

  // Nose cone
  fillTriangle(rgba, w, h, w * 0.39, h * 0.34, w * 0.61, h * 0.34, w * 0.5, h * 0.16, finCoral);

  // Porthole
  fillCircle(rgba, w, h, w * 0.5, h * 0.48, w * 0.08, ringBlue);
  fillCircle(rgba, w, h, w * 0.5, h * 0.48, w * 0.052, glassCyan);
}

function renderCitrusPop(rgba: Uint8ClampedArray, w: number, h: number): void {
  const backdrop: RgbTuple = [15, 118, 110];
  const leafDark: RgbTuple = [22, 163, 74];
  const leafLight: RgbTuple = [74, 222, 128];
  const peelOrange: RgbTuple = [234, 88, 12];
  const pithCream: RgbTuple = [254, 243, 199];
  const pulpBright: RgbTuple = [249, 115, 22];
  const pulpWarm: RgbTuple = [251, 146, 60];
  const limeRind: RgbTuple = [101, 163, 13];
  const limePulp: RgbTuple = [163, 230, 53];
  const seedGold: RgbTuple = [250, 204, 21];

  fillRect(rgba, w, h, 0, 0, w, h, backdrop);

  // Leaf behind citrus
  fillCircle(rgba, w, h, w * 0.68, h * 0.24, w * 0.14, leafDark);
  fillCircle(rgba, w, h, w * 0.7, h * 0.23, w * 0.08, leafLight);

  // Main orange slice
  const cx = w * 0.48;
  const cy = h * 0.52;
  const rOuter = w * 0.34;
  fillCircle(rgba, w, h, cx, cy, rOuter, peelOrange);
  fillCircle(rgba, w, h, cx, cy, rOuter * 0.89, pithCream);

  // 8 geometric wedges
  const pulpR = rOuter * 0.81;
  const minX = Math.max(0, Math.floor(cx - pulpR));
  const maxX = Math.min(w - 1, Math.ceil(cx + pulpR));
  const minY = Math.max(0, Math.floor(cy - pulpR));
  const maxY = Math.min(h - 1, Math.ceil(cy + pulpR));
  for (let y = minY; y <= maxY; y++) {
    const dy = y - cy;
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - cx;
      const dist = Math.hypot(dx, dy);
      if (dist > pulpR || dist < rOuter * 0.09) continue;
      const angle = Math.atan2(dy, dx) + Math.PI;
      const sliceFloat = (angle / (2 * Math.PI)) * 8;
      const frac = sliceFloat - Math.floor(sliceFloat);
      if (frac < 0.09 || frac > 0.91) continue;
      const rgb = Math.floor(sliceFloat) % 2 === 0 ? pulpBright : pulpWarm;
      const off = (row + x) * 4;
      rgba[off] = rgb[0];
      rgba[off + 1] = rgb[1];
      rgba[off + 2] = rgb[2];
      rgba[off + 3] = 255;
    }
  }

  // Secondary overlapping lime slice
  const lx = w * 0.68;
  const ly = h * 0.69;
  const lr = w * 0.18;
  fillCircle(rgba, w, h, lx, ly, lr, limeRind);
  fillCircle(rgba, w, h, lx, ly, lr * 0.85, pithCream);
  fillCircle(rgba, w, h, lx, ly, lr * 0.74, limePulp);
  fillCircle(rgba, w, h, lx, ly, lr * 0.14, seedGold);
}

function renderNeonArcade(rgba: Uint8ClampedArray, w: number, h: number): void {
  const skyPlum: RgbTuple = [30, 16, 53];
  const sunGold: RgbTuple = [250, 204, 21];
  const sunAmber: RgbTuple = [245, 158, 11];
  const sunCoral: RgbTuple = [244, 63, 94];
  const sunMagenta: RgbTuple = [236, 72, 153];
  const ridgeViolet: RgbTuple = [76, 29, 149];
  const groundDark: RgbTuple = [9, 13, 22];
  const gridCyan: RgbTuple = [6, 182, 212];
  const towerIndigo: RgbTuple = [49, 46, 129];

  fillRect(rgba, w, h, 0, 0, w, h, skyPlum);

  // Striped retro sun
  const sx = w * 0.5;
  const sy = h * 0.36;
  const sr = w * 0.28;
  const minX = Math.max(0, Math.floor(sx - sr));
  const maxX = Math.min(w - 1, Math.ceil(sx + sr));
  const minY = Math.max(0, Math.floor(sy - sr));
  const maxY = Math.min(h - 1, Math.ceil(sy + sr));

  for (let y = minY; y <= maxY; y++) {
    const dy = y - sy;
    const t = (y - (sy - sr)) / (2 * sr);
    if (t > 0.52 && Math.floor(t * 20) % 2 === 1) continue;
    const rgb = t < 0.28 ? sunGold : t < 0.52 ? sunAmber : t < 0.76 ? sunCoral : sunMagenta;
    const row = y * w;
    for (let x = minX; x <= maxX; x++) {
      const dx = x - sx;
      if (dx * dx + dy * dy <= sr * sr) {
        const off = (row + x) * 4;
        rgba[off] = rgb[0];
        rgba[off + 1] = rgb[1];
        rgba[off + 2] = rgb[2];
        rgba[off + 3] = 255;
      }
    }
  }

  // Mountain ridges
  fillTriangle(rgba, w, h, 0, h * 0.62, w * 0.25, h * 0.42, w * 0.55, h * 0.62, ridgeViolet);
  fillTriangle(rgba, w, h, w * 0.4, h * 0.62, w * 0.75, h * 0.38, w, h * 0.62, ridgeViolet);

  // City skyline towers
  fillRect(rgba, w, h, w * 0.14, h * 0.45, w * 0.27, h * 0.62, towerIndigo);
  fillRect(rgba, w, h, w * 0.32, h * 0.36, w * 0.46, h * 0.62, towerIndigo);
  fillRect(rgba, w, h, w * 0.54, h * 0.41, w * 0.69, h * 0.62, towerIndigo);
  fillRect(rgba, w, h, w * 0.74, h * 0.48, w * 0.87, h * 0.62, towerIndigo);

  // Glowing windows
  fillRect(rgba, w, h, w * 0.17, h * 0.49, w * 0.24, h * 0.52, gridCyan);
  fillRect(rgba, w, h, w * 0.35, h * 0.4, w * 0.43, h * 0.44, sunGold);
  fillRect(rgba, w, h, w * 0.35, h * 0.47, w * 0.43, h * 0.51, sunMagenta);
  fillRect(rgba, w, h, w * 0.58, h * 0.45, w * 0.65, h * 0.49, gridCyan);
  fillRect(rgba, w, h, w * 0.77, h * 0.52, w * 0.84, h * 0.55, sunCoral);

  // Horizon grid ground
  fillRect(rgba, w, h, 0, h * 0.62, w, h, groundDark);
  fillRect(rgba, w, h, 0, h * 0.62, w, h * 0.635, gridCyan);
  for (let i = 1; i <= 5; i++) {
    const gy = h * (0.62 + i * i * 0.015);
    fillRect(rgba, w, h, 0, gy, w, gy + 3, gridCyan);
  }
}

/**
 * Generates deterministic, crisp procedural pixel data (no DOM or network required).
 */
export function generateSampleImageData(
  id: SampleImageId,
  width = 480,
  height = 640,
): RawSampleImage {
  const rgba = new Uint8ClampedArray(width * height * 4);

  switch (id) {
    case 'rocket-emblem':
      renderRocketEmblem(rgba, width, height);
      break;
    case 'citrus-pop':
      renderCitrusPop(rgba, width, height);
      break;
    case 'neon-arcade':
      renderNeonArcade(rgba, width, height);
      break;
  }

  return { id, width, height, rgba };
}

/**
 * Encodes a procedural sample image into a PNG Blob in browser environments.
 */
export async function createSampleImageBlob(
  id: SampleImageId,
  width = 540,
  height = 720,
): Promise<Blob> {
  const { rgba } = generateSampleImageData(id, width, height);

  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire OffscreenCanvas 2D context');
    const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imgData, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  }

  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Failed to acquire HTMLCanvasElement 2D context');
    const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imgData, 0, 0);
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas.toBlob returned null'));
      }, 'image/png');
    });
  }

  throw new Error('createSampleImageBlob requires OffscreenCanvas or document');
}
