export type RevealCurveMode = 'smart' | 'classic';
export type VisualStyleMode = 'posterize-to-true' | 'true-direct';
export type SafeZonePreset = 'none' | 'tiktok' | 'reels' | 'shorts' | 'universal';

export interface ColorCluster {
  id: number; // Stable cluster ID 0..K-1
  oklab: [number, number, number];
  rgb: [number, number, number]; // 0..255 sRGB centroid
  hex: string; // Uppercase #RRGGBB
  pixelCount: number; // Analysis pixel count
  areaRatio: number; // 0..1 fraction of total pixels
  isBackground: boolean; // Detected border-ring dominant cluster
}

export interface QuantizeOptions {
  targetClusters: number; // Default 14 (clamped 6..24)
  minDeltaE: number; // Default 0.04 in OKLab
  minAreaRatio: number; // Default 0.004 (0.4%)
  edgeWeightAlpha: number; // Default 4.0 (Sobel gradient suppression)
}

export const DEFAULT_QUANTIZE_OPTIONS: QuantizeOptions = {
  targetClusters: 14,
  minDeltaE: 0.04,
  minAreaRatio: 0.004,
  edgeWeightAlpha: 4.0,
};

export interface QuantizedImage {
  width: number; // Working image width (even, <= 1080)
  height: number; // Working image height (even, <= 1920)
  clusters: ColorCluster[]; // Unordered raw clusters indexed by id
  labelMap: Uint8Array; // Length width * height; each byte = ColorCluster.id
  backgroundClusterId: number;
}

export interface PlaybackConfig {
  curveMode: RevealCurveMode;
  visualStyle: VisualStyleMode;
  orderedClusterIds: number[]; // Current reveal order (front = step 0, back = last)
  totalDurationSec: number; // Default 18 (range 8..34)
  finalHoldSec: number; // Default 2.0 (full original image hold at end)
  stepTransitionSec: number; // Default 0.28 (fade-in per color step)
  headlineText: string; // Optional stage prompt (max 80 chars)
  showStepCounter: boolean;
  soundEnabled: boolean;
}

export interface FrameEvalState {
  tSec: number;
  activeStepIndex: number; // -1 before step 0, 0..N-1 during reveal
  revealedCount: number; // 0..N
  stepAlphas: Float32Array; // Length = max cluster id + 1, values 0..1
  trueColorBlend: number; // 0 = posterized centroid, 1 = true original photo
}

export type WorkerRequest = {
  type: 'analyze';
  jobId: string;
  imageBlob: Blob;
  options: QuantizeOptions;
};

export type WorkerResponse =
  | {
      type: 'progress';
      jobId: string;
      stage: 'decoding' | 'quantizing' | 'labeling';
      ratio: number;
    }
  | {
      type: 'done';
      jobId: string;
      width: number;
      height: number;
      workingWebpBlob: Blob;
      workingRgba: ArrayBuffer; // Transferable RGBA8 buffer (length = width * height * 4)
      labelMap: ArrayBuffer; // Transferable Uint8Array buffer (length = width * height)
      clusters: ColorCluster[];
      backgroundClusterId: number;
      defaultSmartOrder: number[];
      defaultClassicOrder: number[];
    }
  | {
      type: 'error';
      jobId: string;
      code: 'DECODE_FAILED' | 'QUANTIZE_FAILED' | 'OOM';
      message: string;
    };
