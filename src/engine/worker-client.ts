import {
  DEFAULT_QUANTIZE_OPTIONS,
  type ColorCluster,
  type QuantizeOptions,
  type WorkerRequest,
  type WorkerResponse,
} from './types';

export type AnalyzeStage = 'decoding' | 'quantizing' | 'labeling';

export type AnalyzeProgressCallback = (stage: AnalyzeStage, ratio: number) => void;

export interface AnalyzeImageResult {
  width: number;
  height: number;
  workingWebpBlob: Blob;
  workingRgba: Uint8ClampedArray;
  labelMap: Uint8Array;
  clusters: ColorCluster[];
  backgroundClusterId: number;
  defaultSmartOrder: number[];
  defaultClassicOrder: number[];
}

interface PendingJob {
  resolve: (result: AnalyzeImageResult) => void;
  reject: (reason: Error) => void;
  onProgress?: AnalyzeProgressCallback;
}

export class EngineWorkerError extends Error {
  readonly code: 'DECODE_FAILED' | 'QUANTIZE_FAILED' | 'OOM' | 'WORKER_ERROR';

  constructor(code: 'DECODE_FAILED' | 'QUANTIZE_FAILED' | 'OOM' | 'WORKER_ERROR', message: string) {
    super(message);
    this.name = 'EngineWorkerError';
    this.code = code;
  }
}

/**
 * Promise-based client wrapper around the serialized engine Web Worker.
 */
export class EngineWorkerClient {
  private worker: Worker | null = null;
  private readonly pending = new Map<string, PendingJob>();
  private jobCounter = 0;
  private disposed = false;

  private ensureWorker(): Worker {
    if (this.disposed) {
      throw new EngineWorkerError('WORKER_ERROR', 'EngineWorkerClient has been disposed');
    }
    if (this.worker) return this.worker;

    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

    worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (!msg) return;
      const job = this.pending.get(msg.jobId);
      if (!job) return;

      if (msg.type === 'progress') {
        job.onProgress?.(msg.stage, msg.ratio);
        return;
      }

      this.pending.delete(msg.jobId);

      if (msg.type === 'error') {
        job.reject(new EngineWorkerError(msg.code, msg.message));
        return;
      }

      job.resolve({
        width: msg.width,
        height: msg.height,
        workingWebpBlob: msg.workingWebpBlob,
        workingRgba: new Uint8ClampedArray(msg.workingRgba),
        labelMap: new Uint8Array(msg.labelMap),
        clusters: msg.clusters,
        backgroundClusterId: msg.backgroundClusterId,
        defaultSmartOrder: msg.defaultSmartOrder,
        defaultClassicOrder: msg.defaultClassicOrder,
      });
    });

    worker.addEventListener('error', (event: ErrorEvent) => {
      const err = new EngineWorkerError('WORKER_ERROR', event.message || 'Worker runtime error');
      for (const [, job] of this.pending) {
        job.reject(err);
      }
      this.pending.clear();
    });

    this.worker = worker;
    return worker;
  }

  analyzeImage(
    imageBlob: Blob,
    options?: Partial<QuantizeOptions>,
    onProgress?: AnalyzeProgressCallback,
  ): Promise<AnalyzeImageResult> {
    const worker = this.ensureWorker();
    const jobId = `job-${++this.jobCounter}`;

    const mergedOptions: QuantizeOptions = {
      ...DEFAULT_QUANTIZE_OPTIONS,
      ...options,
    };

    const request: WorkerRequest = {
      type: 'analyze',
      jobId,
      imageBlob,
      options: mergedOptions,
    };

    return new Promise<AnalyzeImageResult>((resolve, reject) => {
      this.pending.set(jobId, { resolve, reject, onProgress });
      worker.postMessage(request);
    });
  }

  dispose(): void {
    this.disposed = true;
    const cancelErr = new EngineWorkerError('WORKER_ERROR', 'Engine worker disposed');
    for (const [, job] of this.pending) {
      job.reject(cancelErr);
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

export function createEngineWorkerClient(): EngineWorkerClient {
  return new EngineWorkerClient();
}
