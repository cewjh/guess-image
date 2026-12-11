import gsap from 'gsap';
import {
  buildClassicOrder,
  buildSmartOrder,
  moveClusterInOrder,
  setBackgroundCluster,
} from '../engine/ordering';
import { createSampleImageBlob, SAMPLE_IMAGES, type SampleImageId } from '../engine/sample-image';
import { evaluateTimeline } from '../engine/timeline';
import {
  DEFAULT_QUANTIZE_OPTIONS,
  type ColorCluster,
  type FrameEvalState,
  type PlaybackConfig,
  type RevealCurveMode,
  type SafeZonePreset,
  type VisualStyleMode,
} from '../engine/types';
import {
  createEngineWorkerClient,
  EngineWorkerError,
  type AnalyzeStage,
  type EngineWorkerClient,
} from '../engine/worker-client';
import { LiveSoundEngine } from '../audio/sound-engine';
import {
  decodeGuessGameBundle,
  encodeGuessGameBlob,
  GuessGameBundleError,
} from '../storage/bundle';
import {
  deleteSession,
  getSession,
  listSessions,
  saveSession,
  StorageUnavailableError,
  type GameSessionRecord,
  type StudioSessionSummary,
} from '../storage/db';
import { loadPrefs, savePrefs } from '../storage/prefs';

const MIN_CLUSTERS = 6;
const MAX_CLUSTERS = 24;
const MIN_DURATION_SEC = 8;
const MAX_DURATION_SEC = 34;
const MAX_HEADLINE_LEN = 80;
const SAVE_DEBOUNCE_MS = 350;
const TOAST_DURATION_MS = 3800;

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function createSessionId(): string {
  if (
    typeof globalThis.crypto !== 'undefined' &&
    typeof globalThis.crypto.randomUUID === 'function'
  ) {
    return globalThis.crypto.randomUUID();
  }
  return `session-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function cleanTitleHint(hint?: string): string {
  if (!hint) return 'Yeni Çalışma';
  const stripped = hint
    .replace(/\.[a-z0-9]{1,8}$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return stripped.slice(0, 80) || 'Yeni Çalışma';
}

function slugifyFilename(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9çğıöşü]+/gi, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'guess-image';
}

function createDefaultPlayback(soundEnabled: boolean): PlaybackConfig {
  return {
    curveMode: 'smart',
    visualStyle: 'posterize-to-true',
    orderedClusterIds: [],
    totalDurationSec: 18,
    finalHoldSec: 2.0,
    stepTransitionSec: 0.28,
    headlineText: '',
    showStepCounter: true,
    soundEnabled,
  };
}

function readReducedMotionPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

async function decodeBlobToRgba(
  blob: Blob,
  width: number,
  height: number,
): Promise<Uint8ClampedArray> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('ImageBitmap decoding is unavailable in this browser.');
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable.');
      ctx.drawImage(bitmap, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('HTMLCanvasElement 2D context unavailable.');
    ctx.drawImage(bitmap, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  } finally {
    bitmap?.close();
  }
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

function mapAnalyzeErrorToTurkish(err: unknown): string {
  if (err instanceof EngineWorkerError) {
    switch (err.code) {
      case 'DECODE_FAILED':
        return 'Görsel çözümlenemedi. Geçerli bir PNG, JPEG veya WebP dosyası seçin.';
      case 'OOM':
        return 'Görsel cihaz belleğini aştığı için işlenemedi. Daha küçük boyutlu bir görsel deneyin.';
      case 'QUANTIZE_FAILED':
      case 'WORKER_ERROR':
        return 'Renk katmanları ayrıştırılamadı. Başka bir görsel veya farklı renk sayısı deneyin.';
    }
  }
  return 'Görsel işlenirken beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.';
}

export interface AnalyzeProgressState {
  stage: AnalyzeStage;
  ratio: number;
}

/**
 * Reactive Svelte 5 rune store orchestrating studio sessions, playback timeline,
 * Web Audio synthesis, IndexedDB persistence, and `.guessgame` portability.
 */
export class StudioState {
  private readonly workerClient: EngineWorkerClient = createEngineWorkerClient();
  private readonly soundEngine: LiveSoundEngine = new LiveSoundEngine();

  private saveTimer: number | null = null;
  private toastTimer: number | null = null;
  private tickerActive = false;
  private revealChordPlayedForRun = false;
  private activeOpToken = 0;
  private mediaQueryList: MediaQueryList | null = null;
  private mediaQueryListener: ((event: MediaQueryListEvent) => void) | null = null;

  // Active session state
  sessionId = $state<string | null>(null);
  title = $state('Yeni Çalışma');
  createdAt = $state(0);
  width = $state(0);
  height = $state(0);
  workingWebpBlob = $state<Blob | null>(null);
  workingRgba = $state<Uint8ClampedArray | null>(null);
  labelMap = $state<Uint8Array | null>(null);
  clusters = $state<ColorCluster[]>([]);
  backgroundClusterId = $state(0);
  targetClusters = $state(DEFAULT_QUANTIZE_OPTIONS.targetClusters);
  playback = $state<PlaybackConfig>(createDefaultPlayback(loadPrefs().soundEnabled));

  // Playback & UI runtime state
  currentTimeSec = $state(0);
  isPlaying = $state(false);
  safeZone = $state<SafeZonePreset>(loadPrefs().defaultSafeZone);
  isCleanStage = $state(false);
  isAnalyzing = $state(false);
  analyzeProgress = $state<AnalyzeProgressState | null>(null);
  errorMessage = $state<string | null>(null);
  toastMessage = $state<string | null>(null);
  sessions = $state<StudioSessionSummary[]>([]);
  safariNoticeDismissed = $state(loadPrefs().safariNoticeDismissed);
  exportModalOpen = $state(false);
  rendererKind = $state<'webgl2' | 'canvas2d' | null>(null);
  sourceRevision = $state(0);
  reducedMotion = $state(readReducedMotionPreference());

  hasSession = $derived(
    this.sessionId !== null &&
      this.clusters.length > 0 &&
      this.workingRgba !== null &&
      this.labelMap !== null,
  );

  effectivePlayback = $derived<PlaybackConfig>(
    this.reducedMotion ? { ...this.playback, stepTransitionSec: 0 } : this.playback,
  );

  frameState = $derived<FrameEvalState>(
    evaluateTimeline(this.currentTimeSec, this.effectivePlayback, this.clusters),
  );

  orderedClusters = $derived.by(() => {
    const byId: Record<number, ColorCluster> = Object.create(null);
    for (const c of this.clusters) {
      byId[c.id] = c;
    }
    const ordered: ColorCluster[] = [];
    for (const id of this.playback.orderedClusterIds) {
      const cluster = byId[id];
      if (cluster) ordered.push(cluster);
    }
    return ordered;
  });

  private readonly onTick = (_time: number, deltaTimeMs: number): void => {
    if (!this.isPlaying || !this.hasSession) {
      this.stopTicker();
      return;
    }

    const totalDurationSec = this.playback.totalDurationSec;
    if (totalDurationSec <= 0) {
      this.pause();
      return;
    }

    const prevTime = this.currentTimeSec;
    const prevFrame = evaluateTimeline(prevTime, this.effectivePlayback, this.clusters);

    const dtSec = Math.min(0.1, Math.max(0, deltaTimeMs / 1000));
    const nextTime = Math.min(totalDurationSec, prevTime + dtSec);
    const nextFrame = evaluateTimeline(nextTime, this.effectivePlayback, this.clusters);

    this.currentTimeSec = nextTime;

    if (this.playback.soundEnabled && nextTime > prevTime) {
      const totalSteps = this.playback.orderedClusterIds.length;
      if (nextFrame.activeStepIndex > prevFrame.activeStepIndex && nextFrame.activeStepIndex >= 0) {
        const clusterId = this.playback.orderedClusterIds[nextFrame.activeStepIndex];
        const cluster =
          clusterId !== undefined ? this.clusters.find((c) => c.id === clusterId) : undefined;
        this.soundEngine.playStepChime(nextFrame.activeStepIndex, totalSteps, cluster);
      }

      const finalHold = Math.min(this.playback.finalHoldSec, totalDurationSec);
      const revealDurationSec = Math.max(0, totalDurationSec - finalHold);
      if (!this.revealChordPlayedForRun && nextTime >= revealDurationSec) {
        this.revealChordPlayedForRun = true;
        this.soundEngine.playRevealChord();
      }
    }

    if (nextTime >= totalDurationSec) {
      this.isPlaying = false;
      this.stopTicker();
    }
  };

  private startTicker(): void {
    if (this.tickerActive) return;
    this.tickerActive = true;
    gsap.ticker.add(this.onTick);
  }

  private stopTicker(): void {
    if (!this.tickerActive) return;
    this.tickerActive = false;
    gsap.ticker.remove(this.onTick);
  }

  private showToast(message: string): void {
    this.toastMessage = message;
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastMessage = null;
      this.toastTimer = null;
    }, TOAST_DURATION_MS);
  }

  private async refreshSessions(): Promise<void> {
    try {
      this.sessions = await listSessions();
    } catch (err) {
      if (err instanceof StorageUnavailableError) {
        this.showToast(
          'Yerel oturum deposu kullanılamıyor; oturumlar yalnızca bu sekmede tutulur.',
        );
      }
    }
  }

  private buildActiveRecord(): GameSessionRecord | null {
    if (
      !this.sessionId ||
      !this.workingWebpBlob ||
      !this.labelMap ||
      this.clusters.length === 0 ||
      this.width <= 0 ||
      this.height <= 0
    ) {
      return null;
    }

    return {
      id: this.sessionId,
      title: this.title,
      createdAt: this.createdAt || Date.now(),
      updatedAt: Date.now(),
      width: this.width,
      height: this.height,
      imageWebp: this.workingWebpBlob,
      labelMap: this.labelMap,
      clusters: $state.snapshot(this.clusters) as ColorCluster[],
      backgroundClusterId: this.backgroundClusterId,
      playback: $state.snapshot(this.playback) as PlaybackConfig,
    };
  }

  private async persistActiveSessionNow(): Promise<void> {
    const record = this.buildActiveRecord();
    if (!record) return;
    try {
      await saveSession(record);
      await this.refreshSessions();
    } catch (err) {
      if (err instanceof StorageUnavailableError) {
        this.showToast('Oturum tarayıcıya kaydedilemedi; yedek için .guessgame indirin.');
      }
    }
  }

  private cancelScheduledSave(): void {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }

  private async flushScheduledSave(): Promise<void> {
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
      this.saveTimer = null;
      await this.persistActiveSessionNow();
    }
  }

  private scheduleSaveActiveSession(): void {
    this.cancelScheduledSave();
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.persistActiveSessionNow();
    }, SAVE_DEBOUNCE_MS);
  }

  async init(): Promise<void> {
    const prefs = loadPrefs();
    this.safeZone = prefs.defaultSafeZone;
    this.safariNoticeDismissed = prefs.safariNoticeDismissed;
    this.playback = { ...this.playback, soundEnabled: prefs.soundEnabled };

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      this.mediaQueryList = window.matchMedia('(prefers-reduced-motion: reduce)');
      this.reducedMotion = this.mediaQueryList.matches;
      this.mediaQueryListener = (event: MediaQueryListEvent) => {
        this.reducedMotion = event.matches;
      };
      this.mediaQueryList.addEventListener('change', this.mediaQueryListener);
    }

    await this.refreshSessions();
  }

  private async analyzeAndApplyBlob(
    blob: Blob,
    titleHint: string | undefined,
    token: number,
  ): Promise<void> {
    try {
      const result = await this.workerClient.analyzeImage(
        blob,
        { targetClusters: clampInt(this.targetClusters, MIN_CLUSTERS, MAX_CLUSTERS) },
        (stage, ratio) => {
          if (token === this.activeOpToken) {
            this.analyzeProgress = { stage, ratio };
          }
        },
      );

      if (token !== this.activeOpToken) return;

      const now = Date.now();
      const prefs = loadPrefs();
      const nextCurveMode = this.playback.curveMode;
      const orderedIds =
        nextCurveMode === 'classic'
          ? [...result.defaultClassicOrder]
          : [...result.defaultSmartOrder];

      this.sessionId = createSessionId();
      this.title = cleanTitleHint(titleHint);
      this.createdAt = now;
      this.width = result.width;
      this.height = result.height;
      this.workingWebpBlob = result.workingWebpBlob;
      this.workingRgba = result.workingRgba;
      this.labelMap = result.labelMap;
      this.clusters = result.clusters;
      this.backgroundClusterId = result.backgroundClusterId;
      this.playback = {
        ...createDefaultPlayback(prefs.soundEnabled),
        curveMode: nextCurveMode,
        visualStyle: this.playback.visualStyle,
        totalDurationSec: this.playback.totalDurationSec,
        showStepCounter: this.playback.showStepCounter,
        headlineText: this.playback.headlineText,
        orderedClusterIds: orderedIds,
      };
      this.currentTimeSec = 0;
      this.revealChordPlayedForRun = false;
      this.sourceRevision += 1;

      await this.persistActiveSessionNow();
      if (token === this.activeOpToken) {
        this.showToast(`${this.clusters.length} renk katmanı ayrıştırıldı.`);
      }
    } catch (err) {
      if (token === this.activeOpToken) {
        this.errorMessage = mapAnalyzeErrorToTurkish(err);
      }
    } finally {
      if (token === this.activeOpToken) {
        this.isAnalyzing = false;
        this.analyzeProgress = null;
      }
    }
  }

  async loadImageBlob(blob: Blob, titleHint?: string): Promise<void> {
    if (this.isAnalyzing) return;
    this.pause();
    await this.flushScheduledSave();
    const token = ++this.activeOpToken;
    this.errorMessage = null;
    this.isAnalyzing = true;
    this.analyzeProgress = { stage: 'decoding', ratio: 0.05 };

    await this.analyzeAndApplyBlob(blob, titleHint, token);
  }

  async loadSample(sampleId: SampleImageId): Promise<void> {
    if (this.isAnalyzing) return;
    const meta = SAMPLE_IMAGES.find((item) => item.id === sampleId);
    this.pause();
    await this.flushScheduledSave();
    const token = ++this.activeOpToken;
    this.errorMessage = null;
    this.isAnalyzing = true;
    this.analyzeProgress = { stage: 'decoding', ratio: 0.02 };

    try {
      const blob = await createSampleImageBlob(sampleId);
      if (token !== this.activeOpToken) return;
      await this.analyzeAndApplyBlob(blob, meta?.title ?? 'Örnek Görsel', token);
    } catch {
      if (token === this.activeOpToken) {
        this.isAnalyzing = false;
        this.analyzeProgress = null;
        this.errorMessage = 'Örnek görsel oluşturulamadı. Lütfen cihazınızdan bir görsel seçin.';
      }
    }
  }

  async selectSession(id: string): Promise<void> {
    this.pause();
    await this.flushScheduledSave();
    const token = ++this.activeOpToken;
    this.isAnalyzing = false;
    this.analyzeProgress = null;
    this.errorMessage = null;

    try {
      const record = await getSession(id);
      if (token !== this.activeOpToken) return;
      if (!record) {
        this.errorMessage = 'Seçilen oturum bulunamadı. Liste güncellendi.';
        await this.refreshSessions();
        return;
      }

      const rgba = await decodeBlobToRgba(record.imageWebp, record.width, record.height);
      if (token !== this.activeOpToken) return;

      this.sessionId = record.id;
      this.title = record.title;
      this.createdAt = record.createdAt;
      this.width = record.width;
      this.height = record.height;
      this.workingWebpBlob = record.imageWebp;
      this.workingRgba = rgba;
      this.labelMap = record.labelMap;
      this.clusters = record.clusters;
      this.backgroundClusterId = record.backgroundClusterId;
      this.targetClusters = clampInt(record.clusters.length, MIN_CLUSTERS, MAX_CLUSTERS);
      this.playback = record.playback;
      this.currentTimeSec = 0;
      this.revealChordPlayedForRun = false;
      this.sourceRevision += 1;
    } catch {
      if (token === this.activeOpToken) {
        this.errorMessage = 'Kayıtlı oturum açılamadı. Dosyayı silip yeniden eklemeyi deneyin.';
      }
    }
  }

  async removeSession(id: string): Promise<void> {
    this.errorMessage = null;
    if (this.sessionId === id) {
      this.cancelScheduledSave();
      this.activeOpToken += 1;
      this.isAnalyzing = false;
      this.analyzeProgress = null;
    }
    try {
      await deleteSession(id);
      if (this.sessionId === id) {
        this.pause();
        this.sessionId = null;
        this.title = 'Yeni Çalışma';
        this.createdAt = 0;
        this.width = 0;
        this.height = 0;
        this.workingWebpBlob = null;
        this.workingRgba = null;
        this.labelMap = null;
        this.clusters = [];
        this.backgroundClusterId = 0;
        this.playback = createDefaultPlayback(loadPrefs().soundEnabled);
        this.currentTimeSec = 0;
        this.isCleanStage = false;
        this.sourceRevision += 1;
      }
      await this.refreshSessions();
      this.showToast('Oturum silindi.');
    } catch {
      this.errorMessage = 'Oturum silinemedi. Tarayıcı depolama izinlerini kontrol edin.';
    }
  }

  updatePlayback(partial: Partial<PlaybackConfig>): void {
    const nextTotal =
      partial.totalDurationSec !== undefined
        ? clampNumber(partial.totalDurationSec, MIN_DURATION_SEC, MAX_DURATION_SEC)
        : this.playback.totalDurationSec;
    const nextHeadline =
      partial.headlineText !== undefined
        ? partial.headlineText.slice(0, MAX_HEADLINE_LEN)
        : this.playback.headlineText;

    this.playback = {
      ...this.playback,
      ...partial,
      totalDurationSec: nextTotal,
      headlineText: nextHeadline,
    };

    if (this.currentTimeSec > nextTotal) {
      this.currentTimeSec = nextTotal;
    }

    if (partial.soundEnabled !== undefined) {
      savePrefs({ soundEnabled: partial.soundEnabled });
    }

    this.scheduleSaveActiveSession();
  }

  setVisualStyle(style: VisualStyleMode): void {
    this.updatePlayback({ visualStyle: style });
  }

  setCurveMode(mode: RevealCurveMode): void {
    if (this.clusters.length === 0) {
      this.updatePlayback({ curveMode: mode });
      return;
    }
    const orderedClusterIds =
      mode === 'classic'
        ? buildClassicOrder(this.clusters)
        : buildSmartOrder(this.clusters, this.backgroundClusterId);

    this.updatePlayback({ curveMode: mode, orderedClusterIds });
  }

  reorderSwatch(fromIdx: number, toIdx: number): void {
    if (!this.hasSession) return;
    const nextOrder = moveClusterInOrder(this.playback.orderedClusterIds, fromIdx, toIdx);
    this.playback = {
      ...this.playback,
      orderedClusterIds: nextOrder,
    };
    this.scheduleSaveActiveSession();
  }

  markBackground(clusterId: number): void {
    if (!this.hasSession) return;
    const updated = setBackgroundCluster(this.clusters, this.playback.orderedClusterIds, clusterId);
    this.clusters = updated.clusters;
    this.backgroundClusterId = clusterId;
    this.playback = {
      ...this.playback,
      orderedClusterIds: updated.order,
    };
    this.sourceRevision += 1;
    this.scheduleSaveActiveSession();
  }

  async reanalyzeClusters(nextTarget: number): Promise<void> {
    const clamped = clampInt(nextTarget, MIN_CLUSTERS, MAX_CLUSTERS);
    this.targetClusters = clamped;
    if (this.isAnalyzing || !this.workingWebpBlob || !this.sessionId) return;

    this.pause();
    this.cancelScheduledSave();
    const token = ++this.activeOpToken;
    this.errorMessage = null;
    this.isAnalyzing = true;
    this.analyzeProgress = { stage: 'quantizing', ratio: 0.2 };

    try {
      const result = await this.workerClient.analyzeImage(
        this.workingWebpBlob,
        { targetClusters: clamped },
        (stage, ratio) => {
          if (token === this.activeOpToken) {
            this.analyzeProgress = { stage, ratio };
          }
        },
      );

      if (token !== this.activeOpToken) return;

      const orderedIds =
        this.playback.curveMode === 'classic'
          ? [...result.defaultClassicOrder]
          : [...result.defaultSmartOrder];

      this.width = result.width;
      this.height = result.height;
      this.workingWebpBlob = result.workingWebpBlob;
      this.workingRgba = result.workingRgba;
      this.labelMap = result.labelMap;
      this.clusters = result.clusters;
      this.backgroundClusterId = result.backgroundClusterId;
      this.playback = {
        ...this.playback,
        orderedClusterIds: orderedIds,
      };
      this.currentTimeSec = 0;
      this.revealChordPlayedForRun = false;
      this.sourceRevision += 1;

      await this.persistActiveSessionNow();
      if (token === this.activeOpToken) {
        this.showToast(`${this.clusters.length} renk katmanı ile yeniden ayrıştırıldı.`);
      }
    } catch (err) {
      if (token === this.activeOpToken) {
        this.errorMessage = mapAnalyzeErrorToTurkish(err);
      }
    } finally {
      if (token === this.activeOpToken) {
        this.isAnalyzing = false;
        this.analyzeProgress = null;
      }
    }
  }

  async exportBundle(targetSessionId?: string): Promise<void> {
    this.errorMessage = null;
    try {
      let record: GameSessionRecord | undefined;
      if (!targetSessionId || targetSessionId === this.sessionId) {
        record = this.buildActiveRecord() ?? undefined;
      } else {
        record = await getSession(targetSessionId);
      }

      if (!record) {
        this.errorMessage = 'İndirilecek aktif bir oturum bulunamadı.';
        return;
      }

      const blob = await encodeGuessGameBlob({
        title: record.title,
        createdAt: record.createdAt,
        width: record.width,
        height: record.height,
        imageWebp: record.imageWebp,
        labelMap: record.labelMap,
        clusters: record.clusters,
        backgroundClusterId: record.backgroundClusterId,
        playback: record.playback,
      });

      triggerBlobDownload(blob, `${slugifyFilename(record.title)}.guessgame`);
      this.showToast('Yedek paketi (.guessgame) indirildi.');
    } catch {
      this.errorMessage = 'Oturum paketi oluşturulamadı. Lütfen tekrar deneyin.';
    }
  }

  async importBundle(file: File | Blob): Promise<void> {
    if (this.isAnalyzing) return;
    this.pause();
    await this.flushScheduledSave();
    const token = ++this.activeOpToken;
    this.errorMessage = null;

    try {
      const buffer = await file.arrayBuffer();
      const decoded = await decodeGuessGameBundle(new Uint8Array(buffer));
      const { manifest, imageBlob, labelMap } = decoded;
      const rgba = await decodeBlobToRgba(imageBlob, manifest.width, manifest.height);
      if (token !== this.activeOpToken) return;

      const newId = createSessionId();
      this.sessionId = newId;
      this.title = manifest.title || 'İçe Aktarılan Çalışma';
      this.createdAt = manifest.createdAt || Date.now();
      this.width = manifest.width;
      this.height = manifest.height;
      this.workingWebpBlob = imageBlob;
      this.workingRgba = rgba;
      this.labelMap = labelMap;
      this.clusters = manifest.clusters;
      this.backgroundClusterId = manifest.backgroundClusterId;
      this.targetClusters = clampInt(manifest.clusters.length, MIN_CLUSTERS, MAX_CLUSTERS);
      this.playback = manifest.playback;
      this.currentTimeSec = 0;
      this.revealChordPlayedForRun = false;
      this.sourceRevision += 1;

      await this.persistActiveSessionNow();
      this.showToast(`"${this.title}" oturumu içe aktarıldı.`);
    } catch (err) {
      if (token !== this.activeOpToken) return;
      if (err instanceof GuessGameBundleError) {
        this.errorMessage =
          'Seçilen .guessgame paketi geçersiz veya bozuk. Sağlam bir yedek dosyası seçin.';
      } else {
        this.errorMessage =
          'Paket içe aktarılamadı. Dosyanın geçerli bir .guessgame arşivi olduğundan emin olun.';
      }
    }
  }

  play(): void {
    if (!this.hasSession) return;
    this.soundEngine.ensureContext();
    if (this.currentTimeSec >= this.playback.totalDurationSec - 0.005) {
      this.currentTimeSec = 0;
      this.revealChordPlayedForRun = false;
    }
    this.isPlaying = true;
    this.startTicker();
  }

  pause(): void {
    this.isPlaying = false;
    this.stopTicker();
  }

  togglePlay(): void {
    if (this.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  stepForward(): void {
    if (!this.hasSession) return;
    this.pause();

    const stepCount = this.playback.orderedClusterIds.length;
    if (stepCount === 0) return;

    const total = this.playback.totalDurationSec;
    const hold = Math.min(this.playback.finalHoldSec, total);
    const revealDur = Math.max(0, total - hold);
    const stepDur = revealDur / stepCount;

    const currentRevealed = this.frameState.revealedCount;
    if (currentRevealed < stepCount) {
      const targetStepIdx = currentRevealed;
      const startSec = targetStepIdx * stepDur;
      const settleOffset = Math.min(
        stepDur * 0.92,
        Math.max(0.02, this.playback.stepTransitionSec),
      );
      this.currentTimeSec = Math.min(revealDur, startSec + settleOffset);
    } else {
      this.currentTimeSec = total;
    }
  }

  stepBackward(): void {
    if (!this.hasSession) return;
    this.pause();

    const stepCount = this.playback.orderedClusterIds.length;
    if (stepCount === 0) return;

    const total = this.playback.totalDurationSec;
    const hold = Math.min(this.playback.finalHoldSec, total);
    const revealDur = Math.max(0, total - hold);
    const stepDur = revealDur / stepCount;

    if (this.currentTimeSec > revealDur + 0.05) {
      const lastStart = (stepCount - 1) * stepDur;
      const settleOffset = Math.min(
        stepDur * 0.92,
        Math.max(0.02, this.playback.stepTransitionSec),
      );
      this.currentTimeSec = Math.min(revealDur, lastStart + settleOffset);
      return;
    }

    const currentRevealed = this.frameState.revealedCount;
    if (currentRevealed <= 1) {
      this.currentTimeSec = 0;
      return;
    }

    const prevStepIdx = currentRevealed - 2;
    const startSec = prevStepIdx * stepDur;
    const settleOffset = Math.min(stepDur * 0.92, Math.max(0.02, this.playback.stepTransitionSec));
    this.currentTimeSec = Math.min(revealDur, startSec + settleOffset);
  }

  resetPlayback(): void {
    this.pause();
    this.currentTimeSec = 0;
    this.revealChordPlayedForRun = false;
  }

  seek(tSec: number): void {
    if (!this.hasSession) return;
    const clamped = clampNumber(tSec, 0, this.playback.totalDurationSec);
    this.currentTimeSec = clamped;
    const finalHold = Math.min(this.playback.finalHoldSec, this.playback.totalDurationSec);
    const revealDur = Math.max(0, this.playback.totalDurationSec - finalHold);
    this.revealChordPlayedForRun = clamped >= revealDur;
  }

  setSafeZone(preset: SafeZonePreset): void {
    this.safeZone = preset;
    savePrefs({ defaultSafeZone: preset });
  }

  cycleSafeZone(): void {
    const order: SafeZonePreset[] = ['none', 'universal', 'tiktok', 'reels', 'shorts'];
    const idx = order.indexOf(this.safeZone);
    const next = order[(idx + 1) % order.length] ?? 'universal';
    this.setSafeZone(next);
  }

  setCleanStage(active: boolean): void {
    this.isCleanStage = active && this.hasSession;
  }

  toggleCleanStage(): void {
    this.setCleanStage(!this.isCleanStage);
  }

  dismissSafariNotice(): void {
    this.safariNoticeDismissed = true;
    savePrefs({ safariNoticeDismissed: true });
  }

  openExportModal(): void {
    if (!this.hasSession) return;
    this.pause();
    this.exportModalOpen = true;
  }

  closeExportModal(): void {
    this.exportModalOpen = false;
  }

  clearError(): void {
    this.errorMessage = null;
  }

  dispose(): void {
    this.activeOpToken += 1;
    this.stopTicker();
    this.cancelScheduledSave();
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.mediaQueryList && this.mediaQueryListener) {
      this.mediaQueryList.removeEventListener('change', this.mediaQueryListener);
      this.mediaQueryList = null;
      this.mediaQueryListener = null;
    }
    this.workerClient.dispose();
    this.soundEngine.dispose();
  }
}

export function createStudioState(): StudioState {
  return new StudioState();
}

export const studio = createStudioState();
