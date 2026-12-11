<script lang="ts">
  import DownloadSimple from 'phosphor-svelte/lib/DownloadSimple';
  import Export from 'phosphor-svelte/lib/Export';
  import SlidersHorizontal from 'phosphor-svelte/lib/SlidersHorizontal';
  import SpeakerHigh from 'phosphor-svelte/lib/SpeakerHigh';
  import SpeakerSlash from 'phosphor-svelte/lib/SpeakerSlash';
  import UploadSimple from 'phosphor-svelte/lib/UploadSimple';
  import { studio } from '../state/studio.svelte';
  import SwatchOrderList from './SwatchOrderList.svelte';

  interface Props {
    mode?: 'full' | 'layers' | 'settings' | 'export';
    idPrefix?: string;
  }

  let { mode = 'full', idPrefix = 'inspector' }: Props = $props();

  let draftClusterCount = $state(studio.targetClusters);
  let lastSessionId = $state<string | null>(studio.sessionId);
  let lastClusterTotal = $state(studio.clusters.length);
  let bundleInputEl: HTMLInputElement | undefined = $state();

  $effect(() => {
    if (studio.sessionId !== lastSessionId || studio.clusters.length !== lastClusterTotal) {
      lastSessionId = studio.sessionId;
      lastClusterTotal = studio.clusters.length;
      draftClusterCount = studio.targetClusters;
    }
  });

  function formatStepCounter(): string {
    const total = studio.orderedClusters.length;
    if (!studio.hasSession || total === 0) return '00 / 00';
    const current = Math.max(0, Math.min(total, studio.frameState.revealedCount));
    return `${String(current).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
  }

  async function handleBundleImportChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await studio.importBundle(file);
    }
  }
</script>

<div class="flex h-full min-h-0 flex-col justify-between">
  <div class="studio-scroll flex min-h-0 flex-1 flex-col divide-y divide-subtle overflow-y-auto">
    {#if mode === 'full' || mode === 'settings'}
      <section class="flex flex-col gap-3 p-4">
        <h2 class="text-[var(--type-section)] font-semibold text-secondary">Açılış Kuralları</h2>

        <div class="flex flex-col gap-1.5">
          <span class="text-[var(--type-caption)] text-secondary">Açılış Modu</span>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              aria-pressed={studio.playback.curveMode === 'smart'}
              onclick={() => studio.setCurveMode('smart')}
              class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border px-2 text-center text-[var(--type-caption)] font-medium lg:min-h-9 {studio
                .playback.curveMode === 'smart'
                ? 'border-strong bg-control-hover text-primary'
                : 'border-subtle bg-control text-secondary hover:bg-control-hover'}"
            >
              Akıllı Tempo
            </button>
            <button
              type="button"
              aria-pressed={studio.playback.curveMode === 'classic'}
              onclick={() => studio.setCurveMode('classic')}
              class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border px-2 text-center text-[var(--type-caption)] font-medium lg:min-h-9 {studio
                .playback.curveMode === 'classic'
                ? 'border-strong bg-control-hover text-primary'
                : 'border-subtle bg-control text-secondary hover:bg-control-hover'}"
            >
              Klasik (Azdan Çoğa)
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-1.5">
          <span class="text-[var(--type-caption)] text-secondary">Görsel Stil</span>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              aria-pressed={studio.playback.visualStyle === 'posterize-to-true'}
              onclick={() => studio.setVisualStyle('posterize-to-true')}
              class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border px-2 text-center text-[var(--type-caption)] font-medium lg:min-h-9 {studio
                .playback.visualStyle === 'posterize-to-true'
                ? 'border-strong bg-control-hover text-primary'
                : 'border-subtle bg-control text-secondary hover:bg-control-hover'}"
            >
              Posterizeden Gerçeğe
            </button>
            <button
              type="button"
              aria-pressed={studio.playback.visualStyle === 'true-direct'}
              onclick={() => studio.setVisualStyle('true-direct')}
              class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border px-2 text-center text-[var(--type-caption)] font-medium lg:min-h-9 {studio
                .playback.visualStyle === 'true-direct'
                ? 'border-strong bg-control-hover text-primary'
                : 'border-subtle bg-control text-secondary hover:bg-control-hover'}"
            >
              Doğrudan Gerçek
            </button>
          </div>
        </div>

        <div class="flex flex-col gap-1.5 pt-1">
          <div class="flex items-center justify-between gap-2">
            <label for="{idPrefix}-cluster-count" class="text-[var(--type-caption)] text-secondary">
              Renk Sayısı
            </label>
            <span class="tabular-nums text-[var(--type-mono)] text-primary">
              {draftClusterCount} renk
            </span>
          </div>
          <div class="flex items-center gap-2">
            <input
              id="{idPrefix}-cluster-count"
              name="targetClusters"
              type="range"
              min={6}
              max={24}
              step={1}
              bind:value={draftClusterCount}
              class="h-2 min-w-0 flex-1 cursor-pointer accent-[var(--action-primary-bg)]"
            />
            <button
              type="button"
              disabled={!studio.hasSession || studio.isAnalyzing}
              onclick={() => void studio.reanalyzeClusters(draftClusterCount)}
              class="studio-transition flex min-h-[var(--touch-target-min)] shrink-0 items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-2.5 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-8"
            >
              <SlidersHorizontal size={14} weight="regular" aria-hidden="true" />
              <span>Yeniden Ayrıştır</span>
            </button>
          </div>
        </div>
      </section>

      <section class="flex flex-col gap-3 p-4">
        <h2 class="text-[var(--type-section)] font-semibold text-secondary">Süre, Başlık ve Ses</h2>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="{idPrefix}-duration" class="text-[var(--type-caption)] text-secondary">
              Toplam Süre
            </label>
            <span class="tabular-nums text-[var(--type-mono)] text-primary">
              {studio.playback.totalDurationSec} sn
            </span>
          </div>
          <input
            id="{idPrefix}-duration"
            name="totalDurationSec"
            type="range"
            min={8}
            max={34}
            step={1}
            value={studio.playback.totalDurationSec}
            oninput={(e) => {
              const val = Number((e.currentTarget as HTMLInputElement).value);
              studio.updatePlayback({ totalDurationSec: val });
            }}
            class="h-2 w-full cursor-pointer accent-[var(--action-primary-bg)]"
          />
        </div>

        <div class="flex flex-col gap-1.5">
          <label for="{idPrefix}-headline" class="text-[var(--type-caption)] text-secondary">
            Sahne Başlığı
          </label>
          <input
            id="{idPrefix}-headline"
            name="headlineText"
            type="text"
            maxlength={80}
            autocomplete="off"
            placeholder="Hangi görsel olduğunu tahmin et…"
            value={studio.playback.headlineText}
            oninput={(e) => {
              studio.updatePlayback({ headlineText: (e.currentTarget as HTMLInputElement).value });
            }}
            class="min-h-[var(--touch-target-min)] w-full rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-body)] text-primary placeholder:text-muted focus-visible:border-strong lg:min-h-9"
          />
        </div>

        <div class="flex flex-col gap-2 pt-1">
          <label
            for="{idPrefix}-step-counter"
            class="flex min-h-[var(--touch-target-min)] cursor-pointer items-center justify-between gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 lg:min-h-9"
          >
            <span class="text-[var(--type-caption)] font-medium text-primary">
              Adım Sayacını Göster
            </span>
            <input
              id="{idPrefix}-step-counter"
              name="showStepCounter"
              type="checkbox"
              checked={studio.playback.showStepCounter}
              onchange={(e) => {
                studio.updatePlayback({
                  showStepCounter: (e.currentTarget as HTMLInputElement).checked,
                });
              }}
              class="h-4 w-4 cursor-pointer accent-[var(--action-primary-bg)]"
            />
          </label>

          <label
            for="{idPrefix}-sound-enabled"
            class="flex min-h-[var(--touch-target-min)] cursor-pointer items-center justify-between gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 lg:min-h-9"
          >
            <span
              class="flex items-center gap-1.5 text-[var(--type-caption)] font-medium text-primary"
            >
              {#if studio.playback.soundEnabled}
                <SpeakerHigh size={15} weight="regular" aria-hidden="true" />
              {:else}
                <SpeakerSlash size={15} weight="regular" aria-hidden="true" />
              {/if}
              <span>Ses Efektleri</span>
            </span>
            <input
              id="{idPrefix}-sound-enabled"
              name="soundEnabled"
              type="checkbox"
              checked={studio.playback.soundEnabled}
              onchange={(e) => {
                studio.updatePlayback({
                  soundEnabled: (e.currentTarget as HTMLInputElement).checked,
                });
              }}
              class="h-4 w-4 cursor-pointer accent-[var(--action-primary-bg)]"
            />
          </label>
        </div>
      </section>
    {/if}

    {#if mode === 'full' || mode === 'layers'}
      <section class="flex flex-col gap-3 p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-[var(--type-section)] font-semibold text-secondary">Renk Katmanları</h2>
          <span class="tabular-nums text-[var(--type-mono)] text-muted">
            {formatStepCounter()}
          </span>
        </div>

        <SwatchOrderList />
      </section>
    {/if}

    {#if mode === 'export'}
      <section class="flex flex-col gap-3 p-4">
        <h2 class="text-[var(--type-section)] font-semibold text-secondary">
          Dışa Aktar ve Yedekle
        </h2>
        <button
          type="button"
          disabled={!studio.hasSession || studio.isAnalyzing}
          onclick={() => studio.openExportModal()}
          class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-semibold text-action-fg hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Export size={18} weight="regular" aria-hidden="true" />
          <span>MP4 Dışa Aktar</span>
        </button>

        <div class="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!studio.hasSession}
            onclick={() => void studio.exportBundle()}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <DownloadSimple size={16} weight="regular" aria-hidden="true" />
            <span class="truncate">Paketi İndir</span>
          </button>

          <button
            type="button"
            onclick={() => bundleInputEl?.click()}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover"
          >
            <UploadSimple size={16} weight="regular" aria-hidden="true" />
            <span class="truncate">İçe Aktar</span>
          </button>
          <input
            bind:this={bundleInputEl}
            type="file"
            accept=".guessgame,application/zip,application/octet-stream"
            class="sr-only"
            aria-label=".guessgame yedek paketi seç"
            onchange={handleBundleImportChange}
          />
        </div>
      </section>
    {/if}
  </div>

  {#if mode === 'full'}
    <div class="shrink-0 border-t border-subtle bg-panel p-4">
      <button
        type="button"
        disabled={!studio.hasSession || studio.isAnalyzing}
        onclick={() => studio.openExportModal()}
        class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-semibold text-action-fg hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
      >
        <Export size={18} weight="regular" aria-hidden="true" />
        <span>MP4 Dışa Aktar</span>
      </button>
    </div>
  {/if}
</div>
