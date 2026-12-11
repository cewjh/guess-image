<script lang="ts">
  import ArrowCounterClockwise from 'phosphor-svelte/lib/ArrowCounterClockwise';
  import CaretLeft from 'phosphor-svelte/lib/CaretLeft';
  import CaretRight from 'phosphor-svelte/lib/CaretRight';
  import CornersIn from 'phosphor-svelte/lib/CornersIn';
  import CornersOut from 'phosphor-svelte/lib/CornersOut';
  import ImageIcon from 'phosphor-svelte/lib/Image';
  import Pause from 'phosphor-svelte/lib/Pause';
  import Play from 'phosphor-svelte/lib/Play';
  import Plus from 'phosphor-svelte/lib/Plus';
  import type { SampleImageId } from '../engine/sample-image';
  import type { SafeZonePreset } from '../engine/types';
  import { createStageRenderer, type StageRenderer } from '../render/types';
  import { studio } from '../state/studio.svelte';

  const SAMPLE_CHOICES: ReadonlyArray<{ id: SampleImageId; label: string }> = [
    { id: 'rocket-emblem', label: 'Roket Amblemi' },
    { id: 'citrus-pop', label: 'Narenciye' },
    { id: 'neon-arcade', label: 'Retro Şehir' },
  ];

  const SAFE_ZONE_OPTIONS: ReadonlyArray<{ value: SafeZonePreset; label: string }> = [
    { value: 'none', label: 'Güvenli Alan: Kapalı' },
    { value: 'universal', label: 'Güvenli Alan: Evrensel' },
    { value: 'tiktok', label: 'Güvenli Alan: TikTok' },
    { value: 'reels', label: 'Güvenli Alan: Reels' },
    { value: 'shorts', label: 'Güvenli Alan: Shorts' },
  ];

  let fileInputEl: HTMLInputElement | undefined = $state();
  let canvasEl: HTMLCanvasElement | undefined = $state();
  let stageShellEl: HTMLDivElement | undefined = $state();
  let isDragActive = $state(false);
  let cursorHidden = $state(false);

  let renderer = $state.raw<StageRenderer | null>(null);
  let lastLoadedSourceRev = -1;
  let idleTimer: number | null = null;
  let wakeLockSentinel: WakeLockSentinel | null = null;

  function formatTimeTenths(seconds: number): string {
    const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
    const mins = Math.floor(safe / 60);
    const secs = safe % 60;
    const minStr = String(mins).padStart(2, '0');
    const secStr = secs.toFixed(1).padStart(4, '0');
    return `${minStr}:${secStr}`;
  }

  function stageLabel(stage: 'decoding' | 'quantizing' | 'labeling'): string {
    switch (stage) {
      case 'decoding':
        return 'Görsel hazırlanıyor…';
      case 'quantizing':
        return 'Renkler ayrıştırılıyor…';
      case 'labeling':
        return 'Katmanlar oluşturuluyor…';
    }
  }

  function isEditableElement(el: Element | null): boolean {
    if (!el) return false;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return true;
    if (el instanceof HTMLSelectElement) return true;
    return el instanceof HTMLElement && el.isContentEditable;
  }

  async function handleDroppedOrSelectedFile(file: File): Promise<void> {
    if (studio.isAnalyzing) return;
    if (file.name.toLowerCase().endsWith('.guessgame')) {
      await studio.importBundle(file);
      return;
    }
    await studio.loadImageBlob(file, file.name);
  }

  async function handleFileInputChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await handleDroppedOrSelectedFile(file);
    }
  }

  function handleDragOver(event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    isDragActive = true;
  }

  function handleDragLeave(event: DragEvent): void {
    const current = event.currentTarget as HTMLElement | null;
    const related = event.relatedTarget as Node | null;
    if (current && related && current.contains(related)) return;
    isDragActive = false;
  }

  async function handleDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    isDragActive = false;
    if (studio.isAnalyzing) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      await handleDroppedOrSelectedFile(file);
    }
  }

  function clearIdleTimer(): void {
    if (idleTimer !== null) {
      window.clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function resetIdleTimer(): void {
    cursorHidden = false;
    clearIdleTimer();
    if (!studio.isCleanStage) return;
    idleTimer = window.setTimeout(() => {
      cursorHidden = true;
      idleTimer = null;
    }, 2000);
  }

  async function acquireWakeLock(): Promise<void> {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    try {
      const wl = navigator.wakeLock;
      if (!wl || typeof wl.request !== 'function') return;
      if (wakeLockSentinel) return;
      wakeLockSentinel = await wl.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
    } catch {
      // Ignore Wake Lock rejections (low battery, unsupported, or permission policy).
    }
  }

  async function releaseWakeLock(): Promise<void> {
    if (!wakeLockSentinel) return;
    const sentinel = wakeLockSentinel;
    wakeLockSentinel = null;
    try {
      await sentinel.release();
    } catch {
      // Ignore already-released WakeLockSentinel.
    }
  }

  async function toggleFullscreen(): Promise<void> {
    const el = stageShellEl;
    if (!el) return;
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      if (typeof document.exitFullscreen === 'function') {
        await document.exitFullscreen().catch(() => undefined);
      }
      return;
    }
    if (typeof el.requestFullscreen === 'function') {
      await el.requestFullscreen().catch(() => undefined);
    }
  }

  function handleWindowPaste(event: ClipboardEvent): void {
    if (studio.isAnalyzing) return;
    const target = event.target as Element | null;
    const active = document.activeElement;
    if (isEditableElement(target) || isEditableElement(active)) {
      return;
    }
    const items = event.clipboardData?.items;
    const files = event.clipboardData?.files;

    let imageFile: File | null = null;
    if (files && files.length > 0) {
      for (const f of files) {
        if (f.type.startsWith('image/')) {
          imageFile = f;
          break;
        }
      }
    }
    if (!imageFile && items) {
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          imageFile = item.getAsFile();
          if (imageFile) break;
        }
      }
    }

    if (!imageFile) {
      return;
    }

    event.preventDefault();
    void studio.loadImageBlob(imageFile, 'Pano Görseli');
  }

  function handleWindowKeyDown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (studio.exportModalOpen) return;

    const target = event.target as Element | null;
    const active = document.activeElement;
    if (isEditableElement(target) || isEditableElement(active)) {
      return;
    }

    if (event.key === 'Escape' && studio.isCleanStage) {
      event.preventDefault();
      studio.setCleanStage(false);
      return;
    }

    if (!studio.hasSession) return;

    if (studio.isCleanStage) {
      resetIdleTimer();
    }

    switch (event.code) {
      case 'Space': {
        if (active instanceof HTMLButtonElement || active instanceof HTMLAnchorElement) {
          return;
        }
        event.preventDefault();
        studio.togglePlay();
        break;
      }
      case 'KeyR':
        event.preventDefault();
        studio.resetPlayback();
        break;
      case 'KeyG':
        event.preventDefault();
        studio.cycleSafeZone();
        break;
      case 'KeyH':
        event.preventDefault();
        studio.toggleCleanStage();
        break;
      case 'KeyF':
        event.preventDefault();
        void toggleFullscreen();
        break;
      case 'ArrowLeft':
        event.preventDefault();
        studio.stepBackward();
        break;
      case 'ArrowRight':
        event.preventDefault();
        studio.stepForward();
        break;
    }
  }

  $effect(() => {
    if (!canvasEl) {
      renderer = null;
      studio.rendererKind = null;
      lastLoadedSourceRev = -1;
      return;
    }

    const instance = createStageRenderer(canvasEl);
    renderer = instance;
    studio.rendererKind = instance.kind;
    lastLoadedSourceRev = -1;

    return () => {
      instance.dispose();
      if (renderer === instance) {
        renderer = null;
      }
      studio.rendererKind = null;
      lastLoadedSourceRev = -1;
    };
  });

  $effect(() => {
    const activeRenderer = renderer;
    if (
      !activeRenderer ||
      !studio.hasSession ||
      !studio.workingRgba ||
      !studio.labelMap ||
      studio.clusters.length === 0
    ) {
      return;
    }

    const rev = studio.sourceRevision;
    if (lastLoadedSourceRev !== rev) {
      activeRenderer.setSource({
        width: studio.width,
        height: studio.height,
        originalRgba: studio.workingRgba,
        labelMap: studio.labelMap,
        clusters: studio.clusters,
      });
      lastLoadedSourceRev = rev;
    }

    activeRenderer.drawFrame(studio.frameState, studio.effectivePlayback, studio.safeZone);
  });

  $effect(() => {
    if (!studio.isCleanStage) {
      cursorHidden = false;
      clearIdleTimer();
      void releaseWakeLock();
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        if (typeof document.exitFullscreen === 'function') {
          void document.exitFullscreen().catch(() => undefined);
        }
      }
      return;
    }

    let cancelled = false;

    const acquireSafely = async (): Promise<void> => {
      if (cancelled || !studio.isCleanStage) return;
      await acquireWakeLock();
      if ((cancelled || !studio.isCleanStage) && wakeLockSentinel) {
        await releaseWakeLock();
      }
    };

    resetIdleTimer();
    void acquireSafely();

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && studio.isCleanStage && !cancelled) {
        void acquireSafely();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      clearIdleTimer();
      void releaseWakeLock();
    };
  });
</script>

<svelte:window
  onpaste={handleWindowPaste}
  onkeydown={handleWindowKeyDown}
  onpointermove={() => {
    if (studio.isCleanStage) resetIdleTimer();
  }}
  ontouchstart={() => {
    if (studio.isCleanStage) resetIdleTimer();
  }}
/>

<input
  bind:this={fileInputEl}
  type="file"
  accept="image/*"
  class="sr-only"
  aria-label="Sahne için görsel seç"
  onchange={handleFileInputChange}
/>

<div
  bind:this={stageShellEl}
  class={studio.isCleanStage
    ? `fixed inset-0 z-40 flex flex-col bg-canvas p-2 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] sm:p-4 ${
        cursorHidden ? 'cursor-none' : ''
      }`
    : 'flex min-h-0 min-w-0 flex-1 flex-col bg-canvas'}
>
  {#if !studio.isCleanStage}
    <header
      class="flex h-[var(--toolbar-height)] shrink-0 items-center justify-between gap-2 border-b border-subtle bg-panel px-2.5 lg:px-4"
    >
      <div class="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          disabled={studio.isAnalyzing}
          onclick={() => fileInputEl?.click()}
          class="studio-transition flex min-h-[var(--touch-target-min)] shrink-0 items-center gap-1.5 rounded-[var(--btn-radius)] bg-action-bg px-2.5 text-[var(--type-caption)] font-medium text-action-fg hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 lg:hidden"
        >
          <Plus size={16} weight="regular" aria-hidden="true" />
          <span>Görsel Ekle</span>
        </button>

        <h1 class="min-w-0 truncate text-[var(--type-title)] font-semibold text-primary">
          {studio.hasSession ? studio.title : 'guess-image'}
        </h1>

        {#if studio.rendererKind}
          <span
            class="hidden rounded-[var(--chip-radius)] border border-subtle bg-control px-2 py-0.5 text-[var(--type-mono)] text-secondary sm:inline-block"
          >
            {studio.rendererKind === 'webgl2' ? 'WebGL2' : '2D'}
          </span>
        {/if}

        <span
          class="tabular-nums hidden rounded-[var(--chip-radius)] border border-subtle bg-control px-2 py-0.5 text-[var(--type-mono)] text-secondary md:inline-block"
        >
          1080×1920
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <label for="safe-zone-select" class="sr-only">Güvenli alan şablonu</label>
        <select
          id="safe-zone-select"
          name="safeZone"
          value={studio.safeZone}
          onchange={(e) => {
            studio.setSafeZone((e.currentTarget as HTMLSelectElement).value as SafeZonePreset);
          }}
          style="background-color: var(--bg-control); color: var(--text-primary);"
          class="min-h-[var(--touch-target-min)] max-w-[140px] rounded-[var(--btn-radius)] border border-subtle bg-control px-2 text-[var(--type-caption)] font-medium text-primary sm:max-w-none lg:min-h-9"
        >
          {#each SAFE_ZONE_OPTIONS as option (option.value)}
            <option value={option.value} class="bg-panel text-primary">{option.label}</option>
          {/each}
        </select>

        <button
          type="button"
          aria-label="Temiz Sunum"
          title="Temiz Sunum (H)"
          disabled={!studio.hasSession}
          onclick={() => studio.toggleCleanStage()}
          class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-2.5 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-9"
        >
          <CornersOut size={16} weight="regular" aria-hidden="true" />
          <span class="hidden sm:inline">Temiz Sunum</span>
        </button>
      </div>
    </header>
  {/if}

  <!-- 9:16 Sahne Alanı -->
  <main
    id="main-stage"
    tabindex="-1"
    aria-label="9:16 Önizleme Sahnesi"
    ondragover={handleDragOver}
    ondragleave={handleDragLeave}
    ondrop={handleDrop}
    class="relative flex min-h-0 min-w-0 flex-1 items-center justify-center p-2 sm:p-4 lg:p-6"
    style="container-type: size;"
  >
    {#if studio.isCleanStage}
      <button
        type="button"
        aria-label="Temiz sunumdan çık"
        onclick={() => studio.setCleanStage(false)}
        class="studio-transition fixed top-3 right-3 z-50 flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-strong bg-panel px-3 text-[var(--type-caption)] font-medium text-primary hover:bg-control-hover focus-visible:opacity-100 {cursorHidden
          ? 'opacity-15 hover:opacity-100'
          : 'opacity-90 hover:opacity-100'}"
      >
        <CornersIn size={16} weight="regular" aria-hidden="true" />
        <span>Çıkış (Esc)</span>
      </button>
    {/if}

    {#if studio.hasSession}
      <div
        class="relative overflow-hidden rounded-[var(--stage-radius)] border bg-canvas {isDragActive
          ? 'border-primary'
          : 'border-strong'}"
        style="width: min(100cqw, calc(100cqh * 9 / 16)); height: min(100cqh, calc(100cqw * 16 / 9)); aspect-ratio: 9 / 16;"
      >
        <canvas
          bind:this={canvasEl}
          width={1080}
          height={1920}
          aria-label="9:16 renk açılış sahnesi"
          class="block h-full w-full"
        ></canvas>

        {#if studio.isAnalyzing && studio.analyzeProgress}
          <div
            role="status"
            aria-live="polite"
            class="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-canvas/85 p-4 text-center"
          >
            <p class="text-[var(--type-body)] font-medium text-primary">
              {stageLabel(studio.analyzeProgress.stage)}
            </p>
            <p class="tabular-nums text-[var(--type-mono)] text-secondary">
              %{Math.round(studio.analyzeProgress.ratio * 100)}
            </p>
          </div>
        {/if}
      </div>
    {:else}
      <div
        role="region"
        aria-label="Görsel yükleme veya bırakma alanı"
        class="studio-scroll relative flex h-full max-h-full w-full max-w-[360px] flex-col items-center justify-center gap-3 overflow-y-auto rounded-[var(--stage-radius)] border border-dashed p-4 text-center sm:aspect-[9/16] sm:h-full sm:w-auto sm:max-w-full sm:gap-4 sm:p-6 {isDragActive
          ? 'border-primary bg-control'
          : 'border-strong bg-panel'}"
      >
        <div
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary"
        >
          <ImageIcon size={22} weight="regular" aria-hidden="true" />
        </div>

        <div class="flex max-w-[28ch] flex-col gap-1">
          <p class="text-[var(--type-title)] font-semibold text-primary">
            Görseli buraya bırakın veya yapıştırın
          </p>
          <p class="text-[var(--type-caption)] text-secondary">
            Tüm renk ayrıştırma işlemi tarayıcıda yerel çalışır; sunucuya hiçbir görsel gönderilmez.
          </p>
        </div>

        {#if studio.isAnalyzing && studio.analyzeProgress}
          <div role="status" aria-live="polite" class="flex flex-col items-center gap-1 py-2">
            <p class="text-[var(--type-body)] font-medium text-primary">
              {stageLabel(studio.analyzeProgress.stage)}
            </p>
            <p class="tabular-nums text-[var(--type-mono)] text-secondary">
              %{Math.round(studio.analyzeProgress.ratio * 100)}
            </p>
          </div>
        {:else}
          <div class="flex w-full max-w-[260px] flex-col items-center gap-2">
            <button
              type="button"
              onclick={() => fileInputEl?.click()}
              class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-medium text-action-fg hover:bg-action-hover"
            >
              <Plus size={18} weight="regular" aria-hidden="true" />
              <span>Görsel Ekle</span>
            </button>

            <p class="pt-1 text-[var(--type-caption)] text-muted">
              Örnek görsellerle hemen deneyin
            </p>

            <div class="flex w-full flex-wrap items-center justify-center gap-1.5">
              {#each SAMPLE_CHOICES as sample (sample.id)}
                <button
                  type="button"
                  onclick={() => void studio.loadSample(sample.id)}
                  class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover lg:min-h-9"
                >
                  {sample.label}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}
  </main>

  {#if !studio.isCleanStage}
    <div
      role="region"
      aria-label="Oynatma denetimleri"
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-subtle bg-panel px-2.5 py-1.5 lg:h-[var(--toolbar-height)] lg:flex-nowrap lg:justify-center lg:gap-3 lg:px-4 lg:py-0"
    >
      <div class="flex items-center gap-1">
        <button
          type="button"
          aria-label={studio.isPlaying ? 'Duraklat' : 'Oynat'}
          title={studio.isPlaying ? 'Duraklat (Space)' : 'Oynat (Space)'}
          disabled={!studio.hasSession}
          onclick={() => studio.togglePlay()}
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-45 lg:h-9 lg:w-9"
        >
          {#if studio.isPlaying}
            <Pause size={18} weight="regular" aria-hidden="true" />
          {:else}
            <Play size={18} weight="regular" aria-hidden="true" />
          {/if}
        </button>

        <button
          type="button"
          aria-label="Önceki Adım"
          title="Önceki Adım (Sol Ok)"
          disabled={!studio.hasSession}
          onclick={() => studio.stepBackward()}
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:border-strong hover:bg-control-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45 lg:h-9 lg:w-9"
        >
          <CaretLeft size={18} weight="regular" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Sonraki Adım"
          title="Sonraki Adım (Sağ Ok)"
          disabled={!studio.hasSession}
          onclick={() => studio.stepForward()}
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:border-strong hover:bg-control-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45 lg:h-9 lg:w-9"
        >
          <CaretRight size={18} weight="regular" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Sıfırla"
          title="Sıfırla (R)"
          disabled={!studio.hasSession}
          onclick={() => studio.resetPlayback()}
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:border-strong hover:bg-control-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45 lg:h-9 lg:w-9"
        >
          <ArrowCounterClockwise size={18} weight="regular" aria-hidden="true" />
        </button>
      </div>

      <div class="flex min-w-[120px] flex-1 items-center gap-2 lg:max-w-[300px]">
        <label for="timeline-scrubber" class="sr-only">Zaman çizelgesi</label>
        <input
          id="timeline-scrubber"
          name="timelineScrubber"
          type="range"
          min={0}
          max={studio.playback.totalDurationSec}
          step={0.05}
          disabled={!studio.hasSession}
          value={studio.currentTimeSec}
          aria-valuetext="{formatTimeTenths(studio.currentTimeSec)} / {formatTimeTenths(
            studio.playback.totalDurationSec,
          )}"
          oninput={(e) => {
            studio.seek(Number((e.currentTarget as HTMLInputElement).value));
          }}
          class="h-2 w-full cursor-pointer accent-[var(--action-primary-bg)] disabled:cursor-not-allowed disabled:opacity-45"
        />
      </div>

      <span class="tabular-nums shrink-0 text-[var(--type-mono)] text-secondary">
        {formatTimeTenths(studio.currentTimeSec)} / {formatTimeTenths(
          studio.playback.totalDurationSec,
        )}
      </span>
    </div>
  {/if}
</div>
