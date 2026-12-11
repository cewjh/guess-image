<script lang="ts">
  import { onMount, tick } from 'svelte';
  import ArrowCounterClockwise from 'phosphor-svelte/lib/ArrowCounterClockwise';
  import CheckCircle from 'phosphor-svelte/lib/CheckCircle';
  import CornersOut from 'phosphor-svelte/lib/CornersOut';
  import DownloadSimple from 'phosphor-svelte/lib/DownloadSimple';
  import FilmSlate from 'phosphor-svelte/lib/FilmSlate';
  import ShareNetwork from 'phosphor-svelte/lib/ShareNetwork';
  import SpeakerHigh from 'phosphor-svelte/lib/SpeakerHigh';
  import SpeakerSlash from 'phosphor-svelte/lib/SpeakerSlash';
  import WarningCircle from 'phosphor-svelte/lib/WarningCircle';
  import X from 'phosphor-svelte/lib/X';
  import type { ColorCluster, PlaybackConfig } from '../engine/types';
  import {
    canShareVideoFile,
    detectExportCapabilities,
    downloadBlob,
    estimateExportSizeBytes,
    ExportAbortedError,
    exportStudioVideo,
    ExportUnsupportedError,
    getDefaultBitrateForFps,
    shareVideoFile,
    type ExportPhase,
    type ExportResult,
  } from '../export/video-exporter';
  import { studio } from '../state/studio.svelte';
  import { loadPrefs, savePrefs } from '../storage/prefs';

  type ModalStatus = 'idle' | 'exporting' | 'done' | 'error';

  const KB_FORMAT = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });
  const MB_FORMAT = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const INT_FORMAT = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 });

  let fps = $state<30 | 60>(loadPrefs().defaultFps);
  let status = $state<ModalStatus>('idle');
  let phase = $state<ExportPhase>('audio');
  let phaseRatio = $state(0);
  let result = $state<ExportResult | null>(null);
  let exportedFile = $state<File | null>(null);
  let errorMessage = $state<string | null>(null);
  let isUnsupported = $state(false);
  let shareBusy = $state(false);

  let dialogEl: HTMLDivElement | undefined = $state();
  let abortController: AbortController | null = null;

  const capabilities = detectExportCapabilities();

  let bitrateBps = $derived(getDefaultBitrateForFps(fps));
  let estimatedBytes = $derived(
    estimateExportSizeBytes(
      studio.playback.totalDurationSec,
      bitrateBps,
      studio.playback.soundEnabled,
    ),
  );
  let overallRatio = $derived.by(() => {
    if (status === 'done') return 1;
    if (status !== 'exporting') return 0;
    const hasSound = studio.playback.soundEnabled;
    if (!hasSound) {
      if (phase === 'video') return Math.min(0.92, phaseRatio * 0.92);
      if (phase === 'muxing') return 0.92 + Math.min(0.08, phaseRatio * 0.08);
      return 0;
    }
    if (phase === 'audio') return Math.min(0.1, phaseRatio * 0.1);
    if (phase === 'video') return 0.1 + Math.min(0.82, phaseRatio * 0.82);
    return 0.92 + Math.min(0.08, phaseRatio * 0.08);
  });
  let progressPercent = $derived(Math.min(100, Math.max(0, Math.round(overallRatio * 100))));
  let canShare = $derived(exportedFile !== null && canShareVideoFile(exportedFile));

  function formatFileSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0\u00A0KB';
    if (bytes < 1024 * 1024) {
      return `${KB_FORMAT.format(Math.max(1, Math.round(bytes / 1024)))}\u00A0KB`;
    }
    return `${MB_FORMAT.format(bytes / (1024 * 1024))}\u00A0MB`;
  }

  function formatPhaseLabel(currentPhase: ExportPhase): string {
    switch (currentPhase) {
      case 'audio':
        return 'Ses hazırlanıyor…';
      case 'video':
        return 'Kareler kodlanıyor…';
      case 'muxing':
        return 'MP4 paketleniyor…';
    }
  }

  function selectFps(nextFps: 30 | 60): void {
    if (status === 'exporting') return;
    fps = nextFps;
    savePrefs({ defaultFps: nextFps });
  }

  function requestClose(): void {
    if (status === 'exporting') return;
    studio.closeExportModal();
  }

  function cancelExport(): void {
    abortController?.abort();
  }

  function switchToCleanStage(): void {
    if (status === 'exporting') {
      abortController?.abort();
    }
    studio.closeExportModal();
    studio.setCleanStage(true);
  }

  function resetToOptions(): void {
    if (status === 'exporting') return;
    status = 'idle';
    phaseRatio = 0;
    result = null;
    exportedFile = null;
    errorMessage = null;
    isUnsupported = false;
  }

  async function startExport(): Promise<void> {
    if (
      status === 'exporting' ||
      !studio.hasSession ||
      !studio.workingRgba ||
      !studio.labelMap ||
      studio.width <= 0 ||
      studio.height <= 0
    ) {
      return;
    }

    const controller = new AbortController();
    abortController = controller;
    status = 'exporting';
    phase = studio.playback.soundEnabled ? 'audio' : 'video';
    phaseRatio = 0;
    result = null;
    exportedFile = null;
    errorMessage = null;
    isUnsupported = false;

    const playbackSnapshot = $state.snapshot(studio.playback) as PlaybackConfig;
    const clustersSnapshot = $state.snapshot(studio.clusters) as ColorCluster[];

    try {
      const exportResult = await exportStudioVideo({
        width: studio.width,
        height: studio.height,
        originalRgba: studio.workingRgba,
        labelMap: studio.labelMap,
        clusters: clustersSnapshot,
        playback: playbackSnapshot,
        title: studio.title,
        options: {
          fps,
          width: 1080,
          height: 1920,
          bitrateBps,
          signal: controller.signal,
          onProgress: (progress) => {
            if (controller.signal.aborted) return;
            phase = progress.phase;
            phaseRatio = progress.ratio;
          },
        },
      });

      if (controller.signal.aborted) {
        return;
      }

      result = exportResult;
      exportedFile = new File([exportResult.blob], exportResult.filename, {
        type: exportResult.mimeType,
      });
      status = 'done';
    } catch (err) {
      if (err instanceof ExportAbortedError || controller.signal.aborted) {
        status = 'idle';
        phaseRatio = 0;
        errorMessage = null;
      } else if (err instanceof ExportUnsupportedError) {
        status = 'error';
        isUnsupported = true;
        errorMessage = err.message;
      } else {
        status = 'error';
        isUnsupported = false;
        errorMessage =
          err instanceof Error && err.message
            ? err.message
            : 'Video oluşturulurken beklenmeyen bir hata oluştu. 30 fps seçeneğini veya Temiz Sunum Modunu deneyin.';
      }
    } finally {
      if (abortController === controller) {
        abortController = null;
      }
    }
  }

  function handleDownload(): void {
    if (!result) return;
    downloadBlob(result.blob, result.filename);
  }

  async function handleShare(): Promise<void> {
    if (!exportedFile || shareBusy) return;
    shareBusy = true;
    try {
      await shareVideoFile(exportedFile, studio.title);
    } catch {
      errorMessage =
        'Paylaşım penceresi açılamadı. Dosyayı indirip manuel olarak paylaşabilirsiniz.';
    } finally {
      shareBusy = false;
    }
  }

  function getFocusableElements(): HTMLElement[] {
    if (!dialogEl) return [];
    return Array.from(
      dialogEl.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    );
  }

  function focusFirstOrDialog(): void {
    if (!dialogEl) return;
    const focusable = getFocusableElements();
    (focusable[0] ?? dialogEl).focus();
  }

  $effect(() => {
    const currentStatus = status;
    void currentStatus;
    void tick().then(() => {
      if (!dialogEl) return;
      const active = document.activeElement;
      if (!active || !dialogEl.contains(active)) {
        focusFirstOrDialog();
      }
    });
  });

  function handleWindowKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (status !== 'exporting') {
        studio.closeExportModal();
      }
      return;
    }

    if (event.key === 'Tab' && dialogEl) {
      const focusable = getFocusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        dialogEl.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (!active || !dialogEl.contains(active)) {
        event.preventDefault();
        ((event.shiftKey ? last : first) ?? dialogEl).focus();
        return;
      }

      if (event.shiftKey) {
        if (active === first || active === dialogEl) {
          event.preventDefault();
          (last ?? dialogEl).focus();
        }
      } else if (active === last) {
        event.preventDefault();
        (first ?? dialogEl).focus();
      }
    }
  }

  onMount(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogEl?.focus();

    return () => {
      abortController?.abort();
      previouslyFocused?.focus();
    };
  });
</script>

<svelte:window onkeydown={handleWindowKeyDown} />

<div
  class="studio-scroll fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-4"
  role="presentation"
  onclick={(e) => {
    if (e.target === e.currentTarget) {
      requestClose();
    }
  }}
>
  <div
    bind:this={dialogEl}
    role="dialog"
    aria-modal="true"
    aria-labelledby="export-modal-title"
    tabindex="-1"
    class="studio-scroll flex max-h-[90dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-[var(--stage-radius)] border border-strong bg-panel p-5"
  >
    <div class="flex items-center justify-between gap-2 border-b border-subtle pb-3">
      <div class="flex min-w-0 items-center gap-2">
        <FilmSlate size={18} weight="regular" class="shrink-0 text-secondary" aria-hidden="true" />
        <h2
          id="export-modal-title"
          class="truncate text-[var(--type-title)] font-semibold text-primary"
        >
          {#if status === 'exporting'}
            MP4 oluşturuluyor…
          {:else if status === 'done'}
            {result?.mimeType === 'video/webm' ? 'Video hazır' : 'MP4 hazır'}
          {:else}
            MP4 Dışa Aktar
          {/if}
        </h2>
      </div>

      <button
        type="button"
        disabled={status === 'exporting'}
        aria-label="Dışa aktarma penceresini kapat"
        onclick={requestClose}
        class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] shrink-0 items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:border-strong hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-8 lg:min-w-8"
      >
        <X size={16} weight="regular" aria-hidden="true" />
      </button>
    </div>

    {#if status === 'idle' || status === 'error'}
      {#if status === 'error' && errorMessage}
        <div
          role="alert"
          class="flex items-start gap-2.5 rounded-[var(--btn-radius)] border border-danger bg-control p-3 text-[var(--type-body)] text-primary"
        >
          <WarningCircle
            size={18}
            weight="regular"
            class="mt-0.5 shrink-0 text-danger"
            aria-hidden="true"
          />
          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <p class="break-words">{errorMessage}</p>
            <div>
              <button
                type="button"
                onclick={switchToCleanStage}
                class="studio-transition inline-flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-panel px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover lg:min-h-8"
              >
                <CornersOut size={15} weight="regular" aria-hidden="true" />
                <span>Temiz Sunum Moduna Geç</span>
              </button>
            </div>
          </div>
        </div>
      {/if}

      {#if !capabilities.webCodecs}
        <div
          class="rounded-[var(--btn-radius)] border border-warn/60 bg-control px-3 py-2.5 text-[var(--type-caption)] text-secondary"
        >
          {#if capabilities.mediaRecorder}
            Bu tarayıcıda WebCodecs H.264 bulunmadığı için kayıt gerçek zamanlı MediaRecorder yedek
            motoruyla alınacaktır.
          {:else}
            Bu tarayıcı doğrudan video kodlamayı desteklemiyor. Temiz Sunum Modu üzerinden ekran
            kaydı alabilirsiniz.
          {/if}
        </div>
      {/if}

      <div class="flex flex-col gap-1.5">
        <span class="text-[var(--type-caption)] text-secondary">Kare Hızı (1080×1920)</span>
        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-pressed={fps === 30}
            onclick={() => selectFps(30)}
            class="studio-transition flex min-h-[var(--touch-target-min)] flex-col items-start justify-center rounded-[var(--btn-radius)] border px-3 py-2 text-left {fps ===
            30
              ? 'border-strong bg-control-hover text-primary'
              : 'border-subtle bg-control text-secondary hover:bg-control-hover'}"
          >
            <span class="tabular-nums text-[var(--type-body)] font-semibold">
              30 fps (Önerilen)
            </span>
            <span class="tabular-nums text-[var(--type-caption)] text-muted">8 Mbps</span>
          </button>

          <button
            type="button"
            aria-pressed={fps === 60}
            onclick={() => selectFps(60)}
            class="studio-transition flex min-h-[var(--touch-target-min)] flex-col items-start justify-center rounded-[var(--btn-radius)] border px-3 py-2 text-left {fps ===
            60
              ? 'border-strong bg-control-hover text-primary'
              : 'border-subtle bg-control text-secondary hover:bg-control-hover'}"
          >
            <span class="tabular-nums text-[var(--type-body)] font-semibold">60 fps</span>
            <span class="tabular-nums text-[var(--type-caption)] text-muted">12 Mbps</span>
          </button>
        </div>
      </div>

      <dl
        class="grid grid-cols-2 gap-y-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 py-2.5 text-[var(--type-caption)]"
      >
        <dt class="text-secondary">Çözünürlük</dt>
        <dd class="tabular-nums text-right text-primary">1080×1920</dd>

        <dt class="text-secondary">Süre</dt>
        <dd class="tabular-nums text-right text-primary">
          {INT_FORMAT.format(Math.round(studio.playback.totalDurationSec))} sn
        </dd>

        <dt class="text-secondary">Ses Durumu</dt>
        <dd class="flex items-center justify-end gap-1.5 text-primary">
          {#if studio.playback.soundEnabled}
            <SpeakerHigh size={14} weight="regular" class="text-secondary" aria-hidden="true" />
            <span>Açık (48 kHz AAC)</span>
          {:else}
            <SpeakerSlash size={14} weight="regular" class="text-muted" aria-hidden="true" />
            <span class="text-secondary">Kapalı (Sessiz)</span>
          {/if}
        </dd>

        <dt class="text-secondary">Tahmini Boyut</dt>
        <dd class="tabular-nums text-right text-primary">~{formatFileSize(estimatedBytes)}</dd>
      </dl>

      <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
        {#if !capabilities.webCodecs && !capabilities.mediaRecorder && !isUnsupported}
          <button
            type="button"
            onclick={switchToCleanStage}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover"
          >
            <CornersOut size={16} weight="regular" aria-hidden="true" />
            <span>Temiz Sunum Modu</span>
          </button>
        {:else}
          <button
            type="button"
            onclick={requestClose}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-secondary hover:border-strong hover:text-primary"
          >
            Vazgeç
          </button>
        {/if}

        <button
          type="button"
          disabled={!studio.hasSession}
          onclick={() => void startExport()}
          class="studio-transition flex min-h-[var(--touch-target-min)] flex-1 items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-semibold text-action-fg hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45 sm:flex-none"
        >
          <FilmSlate size={17} weight="regular" aria-hidden="true" />
          <span>{status === 'error' ? 'Tekrar Dene' : 'MP4 Oluştur'}</span>
        </button>
      </div>
    {:else if status === 'exporting'}
      <div class="flex flex-col gap-3" aria-live="polite">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[var(--type-body)] font-medium text-primary">
            {formatPhaseLabel(phase)}
          </span>
          <span class="tabular-nums text-[var(--type-mono)] text-primary">
            %{progressPercent}
          </span>
        </div>

        <div
          role="progressbar"
          aria-label="MP4 dışa aktarma ilerlemesi"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPercent}
          class="h-2 w-full overflow-hidden rounded-[var(--chip-radius)] border border-subtle bg-control"
        >
          <div
            class="h-full w-full origin-left bg-action-bg transition-transform duration-150 ease-[var(--ease-standard)] motion-reduce:transition-none"
            style:transform={`scaleX(${progressPercent / 100})`}
          ></div>
        </div>

        <p class="text-[var(--type-caption)] text-muted">
          {#if capabilities.webCodecs}
            Kareler tarayıcı içinde deterministik olarak işleniyor. Pencereyi açık tutun.
          {:else}
            Gerçek zamanlı MediaRecorder kaydı sürüyor. İşlem tamamlanana kadar bekleyin.
          {/if}
        </p>

        <div class="flex justify-end pt-1">
          <button
            type="button"
            onclick={cancelExport}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control px-4 text-[var(--type-body)] font-medium text-primary hover:border-danger hover:bg-control-hover"
          >
            İptal
          </button>
        </div>
      </div>
    {:else if status === 'done' && result}
      <div class="flex flex-col gap-3" aria-live="polite">
        <div
          class="flex items-center justify-between gap-2 rounded-[var(--btn-radius)] border border-ok/50 bg-control px-3 py-2.5"
        >
          <div class="flex min-w-0 items-center gap-2">
            <CheckCircle size={18} weight="regular" class="shrink-0 text-ok" aria-hidden="true" />
            <span class="truncate text-[var(--type-body)] font-medium text-primary">
              {result.filename}
            </span>
          </div>
          <span
            class="shrink-0 rounded-[var(--chip-radius)] border border-subtle bg-panel px-2 py-0.5 text-[length:var(--type-caption)] font-medium text-secondary"
          >
            {result.method === 'webcodecs' ? 'WebCodecs MP4' : 'MediaRecorder'}
          </span>
        </div>

        {#if result.warningNote}
          <p
            class="rounded-[var(--btn-radius)] border border-warn/60 bg-control px-3 py-2 text-[var(--type-caption)] text-secondary"
          >
            {result.warningNote}
          </p>
        {/if}

        <dl
          class="grid grid-cols-2 gap-y-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 py-2.5 text-[var(--type-caption)]"
        >
          <dt class="text-secondary">Dosya Boyutu</dt>
          <dd class="tabular-nums text-right text-primary">{formatFileSize(result.blob.size)}</dd>

          <dt class="text-secondary">Kare Hızı</dt>
          <dd class="tabular-nums text-right text-primary">{result.fps} fps</dd>

          <dt class="text-secondary">Ses İzi</dt>
          <dd class="text-right text-primary">{result.hasAudio ? 'Var' : 'Sessiz'}</dd>
        </dl>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onclick={handleDownload}
            class="studio-transition flex min-h-[var(--touch-target-min)] flex-1 items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-semibold text-action-fg hover:bg-action-hover"
          >
            <DownloadSimple size={17} weight="regular" aria-hidden="true" />
            <span>{result.mimeType === 'video/webm' ? 'WebM İndir' : 'MP4 İndir'}</span>
          </button>

          {#if canShare}
            <button
              type="button"
              disabled={shareBusy}
              onclick={() => void handleShare()}
              class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-4 text-[var(--type-body)] font-medium text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <ShareNetwork size={17} weight="regular" aria-hidden="true" />
              <span>Paylaş</span>
            </button>
          {/if}
        </div>

        {#if errorMessage}
          <p class="text-[var(--type-caption)] text-danger">{errorMessage}</p>
        {/if}

        <div class="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onclick={resetToOptions}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-secondary hover:border-strong hover:text-primary lg:min-h-8"
          >
            <ArrowCounterClockwise size={14} weight="regular" aria-hidden="true" />
            <span>Yeniden Oluştur</span>
          </button>

          <button
            type="button"
            onclick={requestClose}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center rounded-[var(--btn-radius)] px-3 text-[var(--type-caption)] font-medium text-secondary hover:bg-control-hover hover:text-primary lg:min-h-8"
          >
            Kapat
          </button>
        </div>
      </div>
    {/if}
  </div>
</div>
