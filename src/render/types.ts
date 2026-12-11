import type { ColorCluster, FrameEvalState, PlaybackConfig, SafeZonePreset } from '../engine/types';
import { Canvas2DRenderer } from './canvas2d-renderer';
import { WebGL2Renderer } from './webgl2-renderer';

export interface StageSourceParams {
  width: number;
  height: number;
  originalRgba: Uint8ClampedArray;
  labelMap: Uint8Array;
  clusters: ColorCluster[];
}

export interface StageRenderer {
  readonly kind: 'webgl2' | 'canvas2d';
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  setSource(params: StageSourceParams): void;
  drawFrame(frame: FrameEvalState, config: PlaybackConfig, safeZone: SafeZonePreset): void;
  dispose(): void;
}

/**
 * Instantiates the 9:16 stage renderer, preferring GPU WebGL2 shader compositing
 * and seamlessly falling back to Canvas 2D if WebGL2 or shader compilation fails.
 */
export function createStageRenderer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  preferWebGL2 = true,
): StageRenderer {
  if (preferWebGL2) {
    try {
      return new WebGL2Renderer(canvas);
    } catch {
      // Seamless fallback to Canvas2DRenderer when WebGL2 context or shader init fails.
    }
  }
  return new Canvas2DRenderer(canvas);
}
