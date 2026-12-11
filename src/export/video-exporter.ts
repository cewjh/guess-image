import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  Quality,
  canEncodeAudio,
  canEncodeVideo,
} from 'mediabunny';
import { renderOfflineAudioTrack } from '../audio/sound-engine';
import { evaluateTimeline } from '../engine/timeline';
import type { ColorCluster, PlaybackConfig } from '../engine/types';
import { createStageRenderer, type StageRenderer } from '../render/types';

export type ExportPhase = 'audio' | 'video' | 'muxing';

export interface ExportOptions {
  fps: 30 | 60;
  width: 1080;
  height: 1920;
  bitrateBps: number; // 8_000_000 (30fps) | 12_000_000 (60fps)
  signal?: AbortSignal;
  onProgress?: (progress: { phase: ExportPhase; ratio: number }) => void;
}

export interface ExportStudioVideoParams {
  width: number;
  height: number;
  originalRgba: Uint8ClampedArray;
  labelMap: Uint8Array;
  clusters: ColorCluster[];
  playback: PlaybackConfig;
  title?: string;
  options: ExportOptions;
}

export interface ExportResult {
  blob: Blob;
  mimeType: 'video/mp4' | 'video/webm';
  filename: string;
  method: 'webcodecs' | 'mediarecorder';
  durationSec: number;
  fps: number;
  hasAudio: boolean;
  warningNote?: string;
}

export interface ExportCapabilities {
  webCodecs: boolean;
  mediaRecorder: boolean;
  canShareFiles: boolean;
}

export const H264_PROFILE_CANDIDATES = ['avc1.4d002a', 'avc1.42002a'] as const;
export const DEFAULT_AUDIO_SAMPLE_RATE = 48_000;
export const DEFAULT_AUDIO_BITRATE_BPS = 128_000;

export class ExportAbortedError extends Error {
  constructor(message = 'Video dışa aktarma işlemi iptal edildi.') {
    super(message);
    this.name = 'ExportAbortedError';
  }
}

export class ExportUnsupportedError extends Error {
  constructor(
    message = 'Bu tarayıcı doğrudan video dışa aktarmayı desteklemiyor. Temiz Sunum Modu üzerinden ekran kaydı alabilirsiniz.',
  ) {
    super(message);
    this.name = 'ExportUnsupportedError';
  }
}

class ZeroEncodedPacketsError extends Error {
  constructor(
    message = 'Video kodlayıcı hiç kare üretmedi. 30 fps seçeneğini veya Temiz Sunum Modunu deneyin.',
  ) {
    super(message);
    this.name = 'ZeroEncodedPacketsError';
  }
}

function normalizeBitrateBps(bitrateBps: number): number {
  return Number.isFinite(bitrateBps) && bitrateBps > 0
    ? Math.max(1, Math.round(bitrateBps))
    : 8_000_000;
}

/**
 * Returns the recommended H.264 target bitrate in bits per second for 1080x1920 export.
 */
export function getDefaultBitrateForFps(fps: 30 | 60): number {
  return fps === 60 ? 12_000_000 : 8_000_000;
}

/**
 * Estimates output file size in bytes from duration, video bitrate, and audio track inclusion.
 */
export function estimateExportSizeBytes(
  durationSec: number,
  bitrateBps: number,
  includeAudio: boolean,
): number {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeBitrate = Number.isFinite(bitrateBps) && bitrateBps > 0 ? bitrateBps : 8_000_000;
  const totalBps = safeBitrate + (includeAudio ? DEFAULT_AUDIO_BITRATE_BPS : 0);
  return Math.round(((totalBps * safeDuration) / 8) * 1.02);
}

/**
 * Builds a clean ASCII-safe export filename matching the chosen container MIME type.
 */
export function buildExportFilename(
  title: string | undefined,
  mimeType: 'video/mp4' | 'video/webm',
): string {
  const normalized = (title ?? '')
    .trim()
    .replace(/ğ/g, 'g')
    .replace(/Ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/Ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/Ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/Ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/Ç/g, 'c')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const stem = normalized || 'guess-image';
  const ext = mimeType === 'video/webm' ? 'webm' : 'mp4';
  return `${stem}-9x16.${ext}`;
}

/**
 * Detects browser capabilities for WebCodecs MP4 export, MediaRecorder fallback, and Web Share files.
 */
export function detectExportCapabilities(): ExportCapabilities {
  const webCodecs =
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined' &&
    typeof VideoEncoder.isConfigSupported === 'function';

  const hasCaptureStream =
    typeof HTMLCanvasElement === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream === 'function';
  const mediaRecorder = typeof MediaRecorder !== 'undefined' && hasCaptureStream;

  const canShareFiles =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function';

  return {
    webCodecs,
    mediaRecorder,
    canShareFiles,
  };
}

/**
 * Checks whether the current browser supports sharing a rendered video File via OS share sheet.
 */
export function canShareVideoFile(file: File): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    typeof navigator.canShare !== 'function'
  ) {
    return false;
  }

  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * Triggers native Web Share API for a rendered video File, ignoring user-initiated cancellations.
 */
export async function shareVideoFile(file: File, title?: string): Promise<boolean> {
  if (!canShareVideoFile(file)) {
    return false;
  }

  try {
    await navigator.share({
      files: [file],
      title: title?.trim() || 'guess-image',
    });
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return false;
    }
    throw err;
  }
}

/**
 * Triggers a browser file download for a Blob and revokes the temporary object URL afterwards.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof document === 'undefined') {
    throw new Error('Dosya indirme yalnızca tarayıcı ortamında kullanılabilir.');
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new ExportAbortedError();
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, 0);
  });
}

function createExportCanvas(width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  throw new ExportUnsupportedError('Tuval yüzeyi bu ortamda oluşturulamıyor.');
}

async function probeH264CodecProfile(params: {
  width: number;
  height: number;
  fps: number;
  bitrateBps: number;
}): Promise<{ supported: boolean; fullCodecString: string | undefined }> {
  if (
    typeof VideoEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    typeof VideoEncoder.isConfigSupported !== 'function'
  ) {
    return { supported: false, fullCodecString: undefined };
  }

  const normalizedBitrate = normalizeBitrateBps(params.bitrateBps);
  const quality = new Quality({ bitrate: normalizedBitrate });

  for (const profile of H264_PROFILE_CANDIDATES) {
    try {
      const supported = await canEncodeVideo('avc', {
        width: params.width,
        height: params.height,
        frameRate: params.fps,
        quality,
        latencyMode: 'realtime',
        fullCodecString: profile,
      });
      if (supported) {
        return { supported: true, fullCodecString: profile };
      }
    } catch {
      // Probe next H.264 profile.
    }
  }

  try {
    const autoSupported = await canEncodeVideo('avc', {
      width: params.width,
      height: params.height,
      frameRate: params.fps,
      quality,
      latencyMode: 'realtime',
    });
    if (autoSupported) {
      return { supported: true, fullCodecString: undefined };
    }
  } catch {
    // H.264 WebCodecs unsupported.
  }

  return { supported: false, fullCodecString: undefined };
}

async function prepareAacAudioTrack(
  playback: PlaybackConfig,
  clusters: ColorCluster[],
  signal?: AbortSignal,
): Promise<{ audioBuffer: AudioBuffer | null; warningNote?: string }> {
  if (!playback.soundEnabled) {
    return { audioBuffer: null };
  }

  throwIfAborted(signal);

  const audioQuality = new Quality({ bitrate: DEFAULT_AUDIO_BITRATE_BPS });
  let aacSupported: boolean;

  try {
    aacSupported = await canEncodeAudio('aac', {
      numberOfChannels: 2,
      sampleRate: DEFAULT_AUDIO_SAMPLE_RATE,
      quality: audioQuality,
    });
  } catch {
    aacSupported = false;
  }

  if (!aacSupported) {
    try {
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
      registerAacEncoder();
      aacSupported = await canEncodeAudio('aac', {
        numberOfChannels: 2,
        sampleRate: DEFAULT_AUDIO_SAMPLE_RATE,
        quality: audioQuality,
      });
    } catch {
      aacSupported = false;
    }
  }

  throwIfAborted(signal);

  if (!aacSupported) {
    return {
      audioBuffer: null,
      warningNote:
        'Bu tarayıcıda AAC ses kodlaması desteklenmediği için video sessiz MP4 olarak oluşturuldu.',
    };
  }

  try {
    const buffer = await renderOfflineAudioTrack(playback, clusters, DEFAULT_AUDIO_SAMPLE_RATE);
    throwIfAborted(signal);
    if (!buffer) {
      return {
        audioBuffer: null,
        warningNote:
          'Çevrimdışı ses motoru kullanılamadığı için video sessiz MP4 olarak oluşturuldu.',
      };
    }
    return { audioBuffer: buffer };
  } catch (err) {
    if (err instanceof ExportAbortedError) {
      throw err;
    }
    return {
      audioBuffer: null,
      warningNote: 'Ses izi oluşturulamadı; video sessiz MP4 olarak dışa aktarıldı.',
    };
  }
}

async function renderWebCodecsMp4(params: {
  studioParams: ExportStudioVideoParams;
  fullCodecString: string | undefined;
  audioBuffer: AudioBuffer | null;
}): Promise<{ blob: Blob; encodedVideoPackets: number; totalFrames: number }> {
  const { studioParams, fullCodecString, audioBuffer } = params;
  const { playback, clusters, options } = studioParams;
  const { fps, width, height, bitrateBps, signal, onProgress } = options;

  throwIfAborted(signal);

  const exportCanvas = createExportCanvas(width, height);
  const normalizedBitrate = normalizeBitrateBps(bitrateBps);
  const totalFrames = Math.max(1, Math.round(playback.totalDurationSec * fps));
  const keyFrameInterval = Math.max(60, Math.ceil(playback.totalDurationSec) + 1);
  let encodedVideoPackets = 0;
  let renderer: StageRenderer | null = null;
  let output: Output<Mp4OutputFormat, BufferTarget> | null = null;
  let finalized = false;

  try {
    renderer = createStageRenderer(exportCanvas, true);
    renderer.setSource({
      width: studioParams.width,
      height: studioParams.height,
      originalRgba: studioParams.originalRgba,
      labelMap: studioParams.labelMap,
      clusters,
    });

    const target = new BufferTarget();
    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    const videoSource = new CanvasSource(exportCanvas, {
      codec: 'avc',
      quality: new Quality({ bitrate: normalizedBitrate }),
      latencyMode: 'realtime',
      keyFrameInterval,
      onEncodedPacket: () => {
        encodedVideoPackets += 1;
      },
      ...(fullCodecString ? { fullCodecString } : {}),
    });

    output.addVideoTrack(videoSource, { frameRate: fps });

    let audioSource: AudioBufferSource | null = null;
    if (audioBuffer) {
      audioSource = new AudioBufferSource({
        codec: 'aac',
        quality: new Quality({ bitrate: DEFAULT_AUDIO_BITRATE_BPS }),
      });
      output.addAudioTrack(audioSource);
    }

    await output.start();
    throwIfAborted(signal);

    if (audioSource && audioBuffer) {
      onProgress?.({ phase: 'audio', ratio: 0.5 });
      await audioSource.add(audioBuffer);
      audioSource.close();
      onProgress?.({ phase: 'audio', ratio: 1 });
      throwIfAborted(signal);
    }

    const frameDurationSec = 1 / fps;
    let lastYieldAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    for (let i = 0; i < totalFrames; i += 1) {
      throwIfAborted(signal);

      const tSec = i / fps;
      const frame = evaluateTimeline(tSec, playback, clusters);
      renderer.drawFrame(frame, playback, 'none');

      await videoSource.add(tSec, frameDurationSec);
      onProgress?.({ phase: 'video', ratio: (i + 1) / totalFrames });

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (i % 4 === 3 || now - lastYieldAt >= 16) {
        await yieldToMainThread();
        lastYieldAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
      }
    }

    videoSource.close();
    throwIfAborted(signal);

    onProgress?.({ phase: 'muxing', ratio: 0.5 });
    await output.finalize();
    finalized = true;
    throwIfAborted(signal);
    onProgress?.({ phase: 'muxing', ratio: 1 });

    if (encodedVideoPackets === 0) {
      throw new ZeroEncodedPacketsError();
    }

    if (!target.buffer) {
      throw new Error('MP4 çıktısı bellekte oluşturulamadı.');
    }

    return {
      blob: new Blob([target.buffer], { type: 'video/mp4' }),
      encodedVideoPackets,
      totalFrames,
    };
  } finally {
    renderer?.dispose();
    if (output && !finalized) {
      await output.cancel().catch(() => undefined);
    }
  }
}

function pickMediaRecorderMimeType(): {
  recorderMimeType: string;
  normalizedMimeType: 'video/mp4' | 'video/webm';
} | null {
  if (typeof MediaRecorder === 'undefined') {
    return null;
  }

  const candidates: Array<{ raw: string; normalized: 'video/mp4' | 'video/webm' }> = [
    { raw: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', normalized: 'video/mp4' },
    { raw: 'video/mp4;codecs=avc1.42E01E', normalized: 'video/mp4' },
    { raw: 'video/mp4', normalized: 'video/mp4' },
    { raw: 'video/webm;codecs=vp9,opus', normalized: 'video/webm' },
    { raw: 'video/webm;codecs=vp8,opus', normalized: 'video/webm' },
    { raw: 'video/webm', normalized: 'video/webm' },
  ];

  const isSupported =
    typeof MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : () => true;

  for (const candidate of candidates) {
    if (isSupported(candidate.raw)) {
      return {
        recorderMimeType: candidate.raw,
        normalizedMimeType: candidate.normalized,
      };
    }
  }

  return null;
}

async function exportWithMediaRecorder(params: ExportStudioVideoParams): Promise<ExportResult> {
  const { playback, clusters, options } = params;
  const { fps, width, height, bitrateBps, signal, onProgress } = options;

  throwIfAborted(signal);

  if (
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  ) {
    throw new ExportUnsupportedError();
  }

  const mimeSelection = pickMediaRecorderMimeType();
  if (!mimeSelection) {
    throw new ExportUnsupportedError();
  }

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width;
  exportCanvas.height = height;
  const normalizedBitrate = normalizeBitrateBps(bitrateBps);

  let renderer: StageRenderer | null = null;
  let canvasStream: MediaStream | null = null;
  let combinedStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let audioSourceNode: AudioBufferSourceNode | null = null;
  const abortCleanups: Array<() => void> = [];
  let rafId = 0;

  try {
    renderer = createStageRenderer(exportCanvas, true);
    renderer.setSource({
      width: params.width,
      height: params.height,
      originalRgba: params.originalRgba,
      labelMap: params.labelMap,
      clusters,
    });

    const initialFrame = evaluateTimeline(0, playback, clusters);
    renderer.drawFrame(initialFrame, playback, 'none');

    canvasStream = exportCanvas.captureStream(fps);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];
    let hasAudio = false;

    if (playback.soundEnabled) {
      onProgress?.({ phase: 'audio', ratio: 0.4 });
      try {
        const audioBuffer = await renderOfflineAudioTrack(
          playback,
          clusters,
          DEFAULT_AUDIO_SAMPLE_RATE,
        );
        throwIfAborted(signal);
        const AudioCtx = globalThis.AudioContext;
        if (audioBuffer && typeof AudioCtx === 'function') {
          audioCtx = new AudioCtx({ sampleRate: DEFAULT_AUDIO_SAMPLE_RATE });
          if (audioCtx.state === 'suspended') {
            await audioCtx.resume().catch(() => undefined);
          }
          const dest = audioCtx.createMediaStreamDestination();
          const source = audioCtx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(dest);
          const audioTracks = dest.stream.getAudioTracks();
          if (audioTracks.length > 0) {
            tracks.push(...audioTracks);
            audioSourceNode = source;
            hasAudio = true;
          }
        }
      } catch (err) {
        if (err instanceof ExportAbortedError) throw err;
        hasAudio = false;
      }
      onProgress?.({ phase: 'audio', ratio: 1 });
    }

    combinedStream = new MediaStream(tracks);
    const recorder = new MediaRecorder(combinedStream, {
      mimeType: mimeSelection.recorderMimeType,
      videoBitsPerSecond: normalizedBitrate,
    });

    const chunks: Blob[] = [];
    const totalDurationSec = Math.max(0.5, playback.totalDurationSec);

    const recordedBlob = await new Promise<Blob>((resolve, reject) => {
      let aborted = false;

      const onAbort = () => {
        aborted = true;
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
        try {
          audioSourceNode?.stop();
        } catch {
          // Ignore stop errors after abort.
        }
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        reject(new ExportAbortedError());
      };

      const cleanupAbort = () => {
        signal?.removeEventListener('abort', onAbort);
      };
      abortCleanups.push(cleanupAbort);

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onerror = () => {
        cleanupAbort();
        if (!aborted) {
          reject(new Error('MediaRecorder video kaydı sırasında hata oluştu.'));
        }
      };

      recorder.onstop = () => {
        cleanupAbort();
        if (aborted) return;
        onProgress?.({ phase: 'muxing', ratio: 1 });
        resolve(new Blob(chunks, { type: mimeSelection.normalizedMimeType }));
      };

      recorder.start(250);
      audioSourceNode?.start();
      const startMs = performance.now();

      const step = () => {
        if (aborted) return;
        const elapsedSec = Math.min(totalDurationSec, (performance.now() - startMs) / 1000);
        const frame = evaluateTimeline(elapsedSec, playback, clusters);
        renderer?.drawFrame(frame, playback, 'none');
        onProgress?.({ phase: 'video', ratio: Math.min(1, elapsedSec / totalDurationSec) });

        if (elapsedSec >= totalDurationSec) {
          onProgress?.({ phase: 'muxing', ratio: 0.5 });
          try {
            audioSourceNode?.stop();
          } catch {
            // Ignore already-stopped source.
          }
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          return;
        }

        rafId = requestAnimationFrame(step);
      };

      rafId = requestAnimationFrame(step);
    });

    const filename = buildExportFilename(params.title, mimeSelection.normalizedMimeType);
    const warningNote =
      mimeSelection.normalizedMimeType === 'video/webm'
        ? 'Tarayıcı MP4 WebCodecs desteklemediği için kayıt WebM (MediaRecorder) formatında oluşturuldu.'
        : 'WebCodecs desteklenmediği için gerçek zamanlı MediaRecorder yedek yolu kullanıldı.';

    return {
      blob: recordedBlob,
      mimeType: mimeSelection.normalizedMimeType,
      filename,
      method: 'mediarecorder',
      durationSec: playback.totalDurationSec,
      fps,
      hasAudio,
      warningNote,
    };
  } finally {
    for (const cleanup of abortCleanups) {
      cleanup();
    }
    if (rafId) {
      cancelAnimationFrame(rafId);
    }
    if (combinedStream) {
      for (const track of combinedStream.getTracks()) {
        track.stop();
      }
    }
    if (canvasStream) {
      for (const track of canvasStream.getTracks()) {
        track.stop();
      }
    }
    if (audioCtx && audioCtx.state !== 'closed') {
      await audioCtx.close().catch(() => undefined);
    }
    renderer?.dispose();
  }
}

/**
 * Deterministically exports the active 9:16 reveal timeline as a 1080x1920 MP4 (WebCodecs + mediabunny)
 * with graceful AAC-fallback and MediaRecorder fallback when WebCodecs H.264 is unavailable.
 */
export async function exportStudioVideo(params: ExportStudioVideoParams): Promise<ExportResult> {
  const { options, playback, clusters } = params;
  throwIfAborted(options.signal);

  const probe = await probeH264CodecProfile({
    width: options.width,
    height: options.height,
    fps: options.fps,
    bitrateBps: options.bitrateBps,
  });

  throwIfAborted(options.signal);

  if (probe.supported) {
    options.onProgress?.({ phase: 'audio', ratio: 0 });
    const audioPrep = await prepareAacAudioTrack(playback, clusters, options.signal);
    if (audioPrep.audioBuffer) {
      options.onProgress?.({ phase: 'audio', ratio: 0.4 });
    } else if (playback.soundEnabled) {
      options.onProgress?.({ phase: 'audio', ratio: 1 });
    }

    try {
      const rendered = await renderWebCodecsMp4({
        studioParams: params,
        fullCodecString: probe.fullCodecString,
        audioBuffer: audioPrep.audioBuffer,
      });

      const notes: string[] = [];
      if (audioPrep.warningNote) {
        notes.push(audioPrep.warningNote);
      }
      if (rendered.encodedVideoPackets < rendered.totalFrames) {
        notes.push(
          `Video kodlayıcı bazı kareleri atladı (${rendered.encodedVideoPackets}/${rendered.totalFrames}). Sonucu kontrol edin veya 30 fps deneyin.`,
        );
      }

      return {
        blob: rendered.blob,
        mimeType: 'video/mp4',
        filename: buildExportFilename(params.title, 'video/mp4'),
        method: 'webcodecs',
        durationSec: playback.totalDurationSec,
        fps: options.fps,
        hasAudio: audioPrep.audioBuffer !== null,
        ...(notes.length > 0 ? { warningNote: notes.join(' ') } : {}),
      };
    } catch (err) {
      if (err instanceof ExportAbortedError || options.signal?.aborted) {
        throw new ExportAbortedError();
      }
      if (err instanceof ZeroEncodedPacketsError) {
        throw err;
      }
      // If AAC encoding threw mid-pipeline (e.g., strict worker CSP), retry cleanly as video-only MP4.
      if (audioPrep.audioBuffer !== null) {
        const rendered = await renderWebCodecsMp4({
          studioParams: params,
          fullCodecString: probe.fullCodecString,
          audioBuffer: null,
        });
        const notes = ['Ses kodlayıcı başlatılamadığı için video sessiz MP4 olarak oluşturuldu.'];
        if (rendered.encodedVideoPackets < rendered.totalFrames) {
          notes.push(
            `Video kodlayıcı bazı kareleri atladı (${rendered.encodedVideoPackets}/${rendered.totalFrames}).`,
          );
        }
        return {
          blob: rendered.blob,
          mimeType: 'video/mp4',
          filename: buildExportFilename(params.title, 'video/mp4'),
          method: 'webcodecs',
          durationSec: playback.totalDurationSec,
          fps: options.fps,
          hasAudio: false,
          warningNote: notes.join(' '),
        };
      }
      throw err;
    }
  }

  return exportWithMediaRecorder(params);
}
