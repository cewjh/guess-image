<script lang="ts">
  import { tick } from 'svelte';
  import ArrowDown from 'phosphor-svelte/lib/ArrowDown';
  import ArrowUp from 'phosphor-svelte/lib/ArrowUp';
  import ArrowsDownUp from 'phosphor-svelte/lib/ArrowsDownUp';
  import ImageSquare from 'phosphor-svelte/lib/ImageSquare';
  import { studio } from '../state/studio.svelte';

  const percentFormatter = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  let dragSourceIdx = $state<number | null>(null);
  let dragOverIdx = $state<number | null>(null);
  let listEl: HTMLOListElement | undefined = $state();

  function formatPercent(ratio: number): string {
    return `%${percentFormatter.format(Math.max(0, ratio) * 100)}`;
  }

  function handleDragStart(event: DragEvent, index: number): void {
    dragSourceIdx = index;
    dragOverIdx = index;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(index));
    }
  }

  function handleDragOver(event: DragEvent, index: number): void {
    if (dragSourceIdx === null) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    dragOverIdx = index;
  }

  function handleDrop(event: DragEvent, targetIndex: number): void {
    event.preventDefault();
    const fromIdx = dragSourceIdx;
    dragSourceIdx = null;
    dragOverIdx = null;
    if (fromIdx !== null && fromIdx !== targetIndex) {
      studio.reorderSwatch(fromIdx, targetIndex);
    }
  }

  function handleDragEnd(): void {
    dragSourceIdx = null;
    dragOverIdx = null;
  }

  async function handleHandleKeyDown(
    event: KeyboardEvent,
    index: number,
    total: number,
    clusterId: number,
  ): Promise<void> {
    if (event.key === 'ArrowUp' && index > 0) {
      event.preventDefault();
      studio.reorderSwatch(index, index - 1);
      await tick();
      listEl?.querySelector<HTMLButtonElement>(`[data-swatch-handle="${clusterId}"]`)?.focus();
    } else if (event.key === 'ArrowDown' && index < total - 1) {
      event.preventDefault();
      studio.reorderSwatch(index, index + 1);
      await tick();
      listEl?.querySelector<HTMLButtonElement>(`[data-swatch-handle="${clusterId}"]`)?.focus();
    }
  }

  async function handleMoveButton(
    fromIdx: number,
    toIdx: number,
    clusterId: number,
    direction: 'up' | 'down',
  ): Promise<void> {
    studio.reorderSwatch(fromIdx, toIdx);
    await tick();
    const total = studio.orderedClusters.length;
    const selector =
      direction === 'up' && toIdx > 0
        ? `[data-swatch-up="${clusterId}"]`
        : direction === 'down' && toIdx < total - 1
          ? `[data-swatch-down="${clusterId}"]`
          : `[data-swatch-handle="${clusterId}"]`;
    listEl?.querySelector<HTMLButtonElement>(selector)?.focus();
  }

  async function handleMarkBackground(clusterId: number): Promise<void> {
    studio.markBackground(clusterId);
    await tick();
    listEl?.querySelector<HTMLButtonElement>(`[data-swatch-handle="${clusterId}"]`)?.focus();
  }
</script>

{#if studio.orderedClusters.length === 0}
  <p class="text-[var(--type-caption)] text-muted">
    Bir görsel eklendiğinde algısal renk katmanları burada sıralanır.
  </p>
{:else}
  <ol
    bind:this={listEl}
    aria-label="Renk katmanı açılış sırası"
    class="flex flex-col gap-1.5 {dragSourceIdx !== null ? 'select-none' : ''}"
  >
    {#each studio.orderedClusters as cluster, index (cluster.id)}
      {@const isBg = cluster.isBackground || cluster.id === studio.backgroundClusterId}
      {@const isActiveStep = studio.hasSession && studio.frameState.activeStepIndex === index}
      {@const isDropTarget =
        dragOverIdx === index && dragSourceIdx !== null && dragSourceIdx !== index}
      <li
        draggable={true}
        ondragstart={(e) => handleDragStart(e, index)}
        ondragover={(e) => handleDragOver(e, index)}
        ondrop={(e) => handleDrop(e, index)}
        ondragend={handleDragEnd}
        class="studio-transition flex items-center justify-between gap-1.5 rounded-[var(--btn-radius)] border px-1.5 py-1.5 {isDropTarget ||
        isActiveStep
          ? 'border-strong bg-control-hover'
          : 'border-subtle bg-control'}"
      >
        <div class="flex min-w-0 flex-1 items-center gap-1.5">
          <button
            type="button"
            data-swatch-handle={cluster.id}
            aria-label="Adım {index + 1} sırasını sürükle veya yukarı aşağı ok tuşlarıyla taşı"
            title="Sürükle veya ok tuşlarıyla taşı"
            onkeydown={(e) =>
              void handleHandleKeyDown(e, index, studio.orderedClusters.length, cluster.id)}
            class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] shrink-0 cursor-grab items-center justify-center rounded-[var(--chip-radius)] text-muted hover:bg-control-hover hover:text-primary active:cursor-grabbing lg:min-h-8 lg:min-w-7"
          >
            <ArrowsDownUp size={14} weight="regular" aria-hidden="true" />
          </button>

          <span class="tabular-nums w-6 shrink-0 text-[var(--type-mono)] text-secondary">
            #{index + 1}
          </span>

          <span
            aria-hidden="true"
            class="h-6 w-6 shrink-0 rounded-[var(--chip-radius)] border border-strong"
            style:background-color={cluster.hex}
          ></span>

          <div class="flex min-w-0 flex-1 flex-col">
            <span class="tabular-nums truncate text-[var(--type-mono)] text-primary">
              {cluster.hex}
            </span>
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="tabular-nums text-[var(--type-mono)] text-secondary">
                {formatPercent(cluster.areaRatio)}
              </span>
              {#if isBg}
                <span
                  class="whitespace-nowrap rounded-[var(--chip-radius)] border border-strong bg-panel px-1 text-[11px] font-medium text-primary"
                >
                  Arka Plan
                </span>
              {/if}
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            data-swatch-up={cluster.id}
            aria-label="Adım {index + 1} rengini yukarı taşı"
            title="Yukarı Taşı"
            disabled={index === 0}
            onclick={() => void handleMoveButton(index, index - 1, cluster.id, 'up')}
            class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] items-center justify-center rounded-[var(--chip-radius)] border border-subtle bg-panel text-secondary hover:border-strong hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-8 lg:min-w-8"
          >
            <ArrowUp size={14} weight="regular" aria-hidden="true" />
          </button>

          <button
            type="button"
            data-swatch-down={cluster.id}
            aria-label="Adım {index + 1} rengini aşağı taşı"
            title="Aşağı Taşı"
            disabled={index === studio.orderedClusters.length - 1}
            onclick={() => void handleMoveButton(index, index + 1, cluster.id, 'down')}
            class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] items-center justify-center rounded-[var(--chip-radius)] border border-subtle bg-panel text-secondary hover:border-strong hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-8 lg:min-w-8"
          >
            <ArrowDown size={14} weight="regular" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label={isBg
              ? `Adım ${index + 1} zaten arka plan katmanı`
              : `Adım ${index + 1} rengini arka plan yap`}
            title={isBg ? 'Arka Plan' : 'Arka Plan Yap'}
            aria-pressed={isBg}
            disabled={isBg}
            onclick={() => void handleMarkBackground(cluster.id)}
            class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] items-center justify-center rounded-[var(--chip-radius)] border lg:min-h-8 lg:min-w-8 {isBg
              ? 'border-strong bg-control-hover text-primary disabled:cursor-default'
              : 'border-subtle bg-panel text-secondary hover:border-strong hover:text-primary'}"
          >
            <ImageSquare size={14} weight="regular" aria-hidden="true" />
          </button>
        </div>
      </li>
    {/each}
  </ol>
{/if}
