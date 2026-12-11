import type { FrameEvalState, PlaybackConfig, SafeZonePreset } from '../engine/types';
import {
  clamp01,
  createOffscreenSurface,
  get2DContext,
  StageComposer,
  type Context2D,
} from './stage-composer';
import type { StageRenderer, StageSourceParams } from './types';

const UNREV_R = 24;
const UNREV_G = 24;
const UNREV_B = 26;

const KERNEL_WEIGHTS = [1, 2, 1, 2, 4, 2, 1, 2, 1] as const;

/**
 * CPU Canvas 2D fallback 9:16 stage renderer with pixel-level parity to WebGL2Renderer
 * and zero per-frame heap allocations.
 */
export class Canvas2DRenderer implements StageRenderer {
  readonly kind = 'canvas2d' as const;
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;

  private readonly composer: StageComposer;
  private readonly clusterR = new Uint8Array(256);
  private readonly clusterG = new Uint8Array(256);
  private readonly clusterB = new Uint8Array(256);
  private readonly lutAlpha = new Float32Array(256);

  private sourceWidth = 0;
  private sourceHeight = 0;
  private originalRgba: Uint8ClampedArray | null = null;
  private labelMap: Uint8Array | null = null;

  private offscreenSurface: OffscreenCanvas | HTMLCanvasElement | null = null;
  private offscreenCtx: Context2D | null = null;
  private imageData: ImageData | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    this.composer = new StageComposer(canvas);
  }

  setSource(params: StageSourceParams): void {
    if (this.disposed) return;

    const { width, height, originalRgba, labelMap, clusters } = params;
    if (width <= 0 || height <= 0) {
      throw new Error('Source dimensions must be positive.');
    }
    if (originalRgba.length !== width * height * 4) {
      throw new Error('originalRgba length does not match width * height * 4.');
    }
    if (labelMap.length !== width * height) {
      throw new Error('labelMap length does not match width * height.');
    }

    this.sourceWidth = width;
    this.sourceHeight = height;
    this.originalRgba = new Uint8ClampedArray(originalRgba);
    this.labelMap = new Uint8Array(labelMap);

    this.clusterR.fill(0);
    this.clusterG.fill(0);
    this.clusterB.fill(0);
    for (const cluster of clusters) {
      if (cluster.id >= 0 && cluster.id < 256) {
        this.clusterR[cluster.id] = cluster.rgb[0];
        this.clusterG[cluster.id] = cluster.rgb[1];
        this.clusterB[cluster.id] = cluster.rgb[2];
      }
    }

    if (
      !this.offscreenSurface ||
      !this.offscreenCtx ||
      this.offscreenSurface.width !== width ||
      this.offscreenSurface.height !== height
    ) {
      this.offscreenSurface = createOffscreenSurface(width, height);
      this.offscreenCtx = get2DContext(this.offscreenSurface);
      this.imageData = this.offscreenCtx.createImageData(width, height);
    } else if (
      !this.imageData ||
      this.imageData.width !== width ||
      this.imageData.height !== height
    ) {
      this.imageData = this.offscreenCtx.createImageData(width, height);
    }

    this.composer.setClusters(clusters);
  }

  drawFrame(frame: FrameEvalState, config: PlaybackConfig, safeZone: SafeZonePreset): void {
    if (this.disposed) return;

    const width = this.sourceWidth;
    const height = this.sourceHeight;
    if (
      width <= 0 ||
      height <= 0 ||
      !this.originalRgba ||
      !this.labelMap ||
      !this.offscreenSurface ||
      !this.offscreenCtx ||
      !this.imageData
    ) {
      this.composer.compose(null, 0, 0, frame, config, safeZone);
      return;
    }

    const alphas = frame.stepAlphas;
    const lutAlpha = this.lutAlpha;
    for (let id = 0; id < 256; id++) {
      lutAlpha[id] = id < alphas.length ? clamp01(alphas[id] ?? 0) : 0;
    }

    const trueBlend = clamp01(frame.trueColorBlend);
    const invTrueBlend = 1 - trueBlend;

    const orig = this.originalRgba;
    const labels = this.labelMap;
    const out = this.imageData.data;
    const cR = this.clusterR;
    const cG = this.clusterG;
    const cB = this.clusterB;
    const maxX = width - 1;
    const maxY = height - 1;

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      const interiorY = y > 0 && y < maxY;

      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x;
        const rgbaIdx = idx * 4;
        const origR = orig[rgbaIdx] ?? 0;
        const origG = orig[rgbaIdx + 1] ?? 0;
        const origB = orig[rgbaIdx + 2] ?? 0;
        const centerId = labels[idx] ?? 0;

        // Fast interior path when all 3x3 neighbors share the exact same cluster ID.
        if (
          interiorY &&
          x > 0 &&
          x < maxX &&
          labels[idx - 1] === centerId &&
          labels[idx + 1] === centerId &&
          labels[idx - width] === centerId &&
          labels[idx + width] === centerId &&
          labels[idx - width - 1] === centerId &&
          labels[idx - width + 1] === centerId &&
          labels[idx + width - 1] === centerId &&
          labels[idx + width + 1] === centerId
        ) {
          const alpha = lutAlpha[centerId] ?? 0;
          const invAlpha = 1 - alpha;
          const revR = (cR[centerId] ?? 0) * invTrueBlend + origR * trueBlend;
          const revG = (cG[centerId] ?? 0) * invTrueBlend + origG * trueBlend;
          const revB = (cB[centerId] ?? 0) * invTrueBlend + origB * trueBlend;

          out[rgbaIdx] = (UNREV_R * invAlpha + revR * alpha + 0.5) | 0;
          out[rgbaIdx + 1] = (UNREV_G * invAlpha + revG * alpha + 0.5) | 0;
          out[rgbaIdx + 2] = (UNREV_B * invAlpha + revB * alpha + 0.5) | 0;
          out[rgbaIdx + 3] = 255;
          continue;
        }

        // 3x3 edge-feathered composite matching the WebGL2 fragment shader.
        let accR = 0;
        let accG = 0;
        let accB = 0;
        let kIdx = 0;

        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy < 0 ? 0 : y + dy > maxY ? maxY : y + dy;
          const nRow = ny * width;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx < 0 ? 0 : x + dx > maxX ? maxX : x + dx;
            const nId = labels[nRow + nx] ?? 0;
            const w = KERNEL_WEIGHTS[kIdx++] ?? 1;

            const alpha = lutAlpha[nId] ?? 0;
            const invAlpha = 1 - alpha;
            const revR = (cR[nId] ?? 0) * invTrueBlend + origR * trueBlend;
            const revG = (cG[nId] ?? 0) * invTrueBlend + origG * trueBlend;
            const revB = (cB[nId] ?? 0) * invTrueBlend + origB * trueBlend;

            accR += (UNREV_R * invAlpha + revR * alpha) * w;
            accG += (UNREV_G * invAlpha + revG * alpha) * w;
            accB += (UNREV_B * invAlpha + revB * alpha) * w;
          }
        }

        out[rgbaIdx] = (accR / 16 + 0.5) | 0;
        out[rgbaIdx + 1] = (accG / 16 + 0.5) | 0;
        out[rgbaIdx + 2] = (accB / 16 + 0.5) | 0;
        out[rgbaIdx + 3] = 255;
      }
    }

    this.offscreenCtx.putImageData(this.imageData, 0, 0);
    this.composer.compose(this.offscreenSurface, width, height, frame, config, safeZone);
  }

  dispose(): void {
    this.disposed = true;
    this.originalRgba = null;
    this.labelMap = null;
    this.offscreenSurface = null;
    this.offscreenCtx = null;
    this.imageData = null;
  }
}
