import { buildClassicOrder, buildSmartOrder } from './ordering';
import { assignPixelsToClusters, quantizePixels } from './quantize';
import type { WorkerRequest, WorkerResponse } from './types';

const MAX_WORKING_WIDTH = 1080;
const MAX_WORKING_HEIGHT = 1920;
const MAX_ANALYSIS_EDGE = 384;

const workerCtx = self as unknown as DedicatedWorkerGlobalScope;

function post(message: WorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) {
    workerCtx.postMessage(message, transfer);
  } else {
    workerCtx.postMessage(message);
  }
}

function fitEvenDimensions(
  srcW: number,
  srcH: number,
  maxW: number,
  maxH: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxW / srcW, maxH / srcH);
  const width = Math.max(2, Math.min(maxW, Math.floor((srcW * scale) / 2) * 2));
  const height = Math.max(2, Math.min(maxH, Math.floor((srcH * scale) / 2) * 2));
  return { width, height };
}

function fitMaxEdge(
  srcW: number,
  srcH: number,
  maxEdge: number,
): { width: number; height: number } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return { width: Math.max(1, srcW), height: Math.max(1, srcH) };
  }
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(srcW * scale)),
    height: Math.max(1, Math.round(srcH * scale)),
  };
}

function toExactArrayBuffer(view: Uint8Array | Uint8ClampedArray): ArrayBuffer {
  if (
    view.buffer instanceof ArrayBuffer &&
    view.byteOffset === 0 &&
    view.byteLength === view.buffer.byteLength
  ) {
    return view.buffer;
  }
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function encodeWorkingBlob(canvas: OffscreenCanvas): Promise<Blob> {
  try {
    const webp = await canvas.convertToBlob({ type: 'image/webp', quality: 0.86 });
    if (webp.type === 'image/webp' && webp.size > 0) {
      return webp;
    }
  } catch {
    // Fall back to PNG when WebP encoding is unsupported in OffscreenCanvas.
  }
  return canvas.convertToBlob({ type: 'image/png' });
}

function extractPixelsFromBitmap(
  bitmap: ImageBitmap,
  width: number,
  height: number,
): { canvas: OffscreenCanvas; rgba: Uint8ClampedArray } {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D OffscreenCanvas context');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  const imageData = ctx.getImageData(0, 0, width, height);
  return { canvas, rgba: imageData.data };
}

async function processAnalyze(req: WorkerRequest): Promise<void> {
  const { jobId, imageBlob, options } = req;
  let fullBitmap: ImageBitmap | null = null;
  let workBitmap: ImageBitmap | null = null;
  let anaBitmap: ImageBitmap | null = null;

  try {
    post({ type: 'progress', jobId, stage: 'decoding', ratio: 0.1 });

    try {
      fullBitmap = await createImageBitmap(imageBlob, { imageOrientation: 'from-image' });
    } catch (err) {
      post({
        type: 'error',
        jobId,
        code: 'DECODE_FAILED',
        message: err instanceof Error ? err.message : 'Failed to decode image blob',
      });
      return;
    }

    const srcW = fullBitmap.width;
    const srcH = fullBitmap.height;
    if (srcW <= 0 || srcH <= 0) {
      post({
        type: 'error',
        jobId,
        code: 'DECODE_FAILED',
        message: 'Decoded image has zero dimensions',
      });
      return;
    }

    const workDims = fitEvenDimensions(srcW, srcH, MAX_WORKING_WIDTH, MAX_WORKING_HEIGHT);
    const anaDims = fitMaxEdge(workDims.width, workDims.height, MAX_ANALYSIS_EDGE);

    workBitmap = await createImageBitmap(fullBitmap, {
      resizeWidth: workDims.width,
      resizeHeight: workDims.height,
      resizeQuality: 'high',
    });
    anaBitmap = await createImageBitmap(fullBitmap, {
      resizeWidth: anaDims.width,
      resizeHeight: anaDims.height,
      resizeQuality: 'high',
    });

    // Release full-resolution decode immediately to avoid mobile Safari Jetsam OOM.
    fullBitmap.close();
    fullBitmap = null;

    const { canvas: workCanvas, rgba: workingRgba } = extractPixelsFromBitmap(
      workBitmap,
      workDims.width,
      workDims.height,
    );
    workBitmap.close();
    workBitmap = null;

    const { rgba: analysisRgba } = extractPixelsFromBitmap(
      anaBitmap,
      anaDims.width,
      anaDims.height,
    );
    anaBitmap.close();
    anaBitmap = null;

    const workingWebpBlob = await encodeWorkingBlob(workCanvas);

    post({ type: 'progress', jobId, stage: 'quantizing', ratio: 0.45 });

    const quantized = quantizePixels(analysisRgba, anaDims.width, anaDims.height, options);

    post({ type: 'progress', jobId, stage: 'labeling', ratio: 0.78 });

    const labelMap = assignPixelsToClusters(
      workingRgba,
      workDims.width,
      workDims.height,
      quantized.clusters,
    );

    const defaultSmartOrder = buildSmartOrder(quantized.clusters, quantized.backgroundClusterId);
    const defaultClassicOrder = buildClassicOrder(quantized.clusters);

    const workingBuffer = toExactArrayBuffer(workingRgba);
    const labelBuffer = toExactArrayBuffer(labelMap);

    post(
      {
        type: 'done',
        jobId,
        width: workDims.width,
        height: workDims.height,
        workingWebpBlob,
        workingRgba: workingBuffer,
        labelMap: labelBuffer,
        clusters: quantized.clusters,
        backgroundClusterId: quantized.backgroundClusterId,
        defaultSmartOrder,
        defaultClassicOrder,
      },
      [workingBuffer, labelBuffer],
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Image analysis failed';
    const isOom = /memory|allocation|oom/i.test(message);
    post({
      type: 'error',
      jobId,
      code: isOom ? 'OOM' : 'QUANTIZE_FAILED',
      message,
    });
  } finally {
    fullBitmap?.close();
    workBitmap?.close();
    anaBitmap?.close();
  }
}

const jobQueue: WorkerRequest[] = [];
let isProcessing = false;

async function drainQueue(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;
  try {
    while (jobQueue.length > 0) {
      const next = jobQueue.shift();
      if (next && next.type === 'analyze') {
        await processAnalyze(next);
      }
    }
  } finally {
    isProcessing = false;
  }
}

workerCtx.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'analyze') return;
  jobQueue.push(req);
  void drainQueue();
});
