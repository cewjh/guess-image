<script lang="ts">
  import { onMount } from 'svelte';
  import Export from 'phosphor-svelte/lib/Export';
  import SlidersHorizontal from 'phosphor-svelte/lib/SlidersHorizontal';
  import Swatches from 'phosphor-svelte/lib/Swatches';
  import WarningCircle from 'phosphor-svelte/lib/WarningCircle';
  import X from 'phosphor-svelte/lib/X';
  import { studio } from './state/studio.svelte';
  import ExportModal from './ui/ExportModal.svelte';
  import InspectorPanel from './ui/InspectorPanel.svelte';
  import SessionRail from './ui/SessionRail.svelte';
  import StageViewport from './ui/StageViewport.svelte';

  type MobileTab = 'layers' | 'settings' | 'export';

  const MOBILE_TABS: ReadonlyArray<{ id: MobileTab; label: string }> = [
    { id: 'layers', label: 'Katmanlar' },
    { id: 'settings', label: 'Ayarlar' },
    { id: 'export', label: 'Dışa Aktar' },
  ];

  let activeMobileTab = $state<MobileTab>('layers');

  function handleTabKeyDown(event: KeyboardEvent, currentIndex: number): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (currentIndex + delta + MOBILE_TABS.length) % MOBILE_TABS.length;
    const nextTab = MOBILE_TABS[nextIdx];
    if (!nextTab) return;
    activeMobileTab = nextTab.id;
    const btn = document.getElementById(`mobile-tab-${nextTab.id}`);
    btn?.focus();
  }

  onMount(() => {
    void studio.init();
    return () => {
      studio.dispose();
    };
  });
</script>

<a
  href="#main-stage"
  class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[var(--btn-radius)] focus:border focus:border-strong focus:bg-panel focus:px-3 focus:py-2 focus:text-[var(--type-body)] focus:font-medium focus:text-primary"
>
  Ana sahneye atla
</a>

<div
  class="flex h-dvh w-full flex-col overflow-hidden bg-canvas text-primary lg:grid lg:grid-cols-[var(--rail-width-left)_minmax(0,1fr)_var(--rail-width-right)]"
>
  <!-- Sol Ray: Oturumlar ve Yedekleme (Masaüstü) -->
  <aside
    aria-label="Oturumlar"
    class="hidden min-h-0 flex-col border-r border-subtle bg-panel lg:flex"
  >
    <SessionRail />
  </aside>

  <!-- Orta Sahne -->
  <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
    {#if studio.errorMessage}
      <div
        role="alert"
        class="flex shrink-0 items-center justify-between gap-2 border-b border-danger bg-panel px-3 py-2 text-[var(--type-caption)] text-primary lg:px-4"
      >
        <div class="flex min-w-0 items-center gap-2">
          <WarningCircle
            size={16}
            weight="regular"
            class="shrink-0 text-danger"
            aria-hidden="true"
          />
          <span class="min-w-0 break-words">{studio.errorMessage}</span>
        </div>
        <button
          type="button"
          aria-label="Hata mesajını kapat"
          onclick={() => studio.clearError()}
          class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] shrink-0 items-center justify-center rounded-[var(--chip-radius)] text-secondary hover:bg-control-hover hover:text-primary lg:h-8 lg:w-8 lg:min-h-0 lg:min-w-0"
        >
          <X size={15} weight="regular" aria-hidden="true" />
        </button>
      </div>
    {/if}

    <StageViewport />
  </div>

  <!-- Sağ Denetçi: Katmanlar, Ayarlar ve Dışa Aktarma (Masaüstü) -->
  <aside
    aria-label="Sahne Denetçisi"
    class="hidden min-h-0 flex-col border-l border-subtle bg-panel lg:flex"
  >
    <InspectorPanel mode="full" idPrefix="desktop" />
  </aside>

  <!-- Mobil Alt Sekme Paneli (< 1024px) -->
  {#if !studio.isCleanStage}
    <section
      aria-label="Mobil Denetçi"
      class="flex shrink-0 flex-col border-t border-subtle bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <div
        role="tablist"
        aria-label="Stüdyo sekmeleri"
        class="grid grid-cols-3 border-b border-subtle"
      >
        {#each MOBILE_TABS as tab, index (tab.id)}
          {@const selected = activeMobileTab === tab.id}
          <button
            id="mobile-tab-{tab.id}"
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls="mobile-panel-{tab.id}"
            tabindex={selected ? 0 : -1}
            onclick={() => (activeMobileTab = tab.id)}
            onkeydown={(e) => handleTabKeyDown(e, index)}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-1.5 px-2 text-[var(--type-caption)] font-medium {tab.id ===
            'settings'
              ? 'border-x border-subtle'
              : ''} {selected
              ? 'bg-control-hover text-primary'
              : 'text-secondary hover:bg-control'}"
          >
            {#if tab.id === 'layers'}
              <Swatches size={16} weight="regular" aria-hidden="true" />
            {:else if tab.id === 'settings'}
              <SlidersHorizontal size={16} weight="regular" aria-hidden="true" />
            {:else}
              <Export size={16} weight="regular" aria-hidden="true" />
            {/if}
            <span>{tab.label}</span>
          </button>
        {/each}
      </div>

      <div
        id="mobile-panel-{activeMobileTab}"
        role="tabpanel"
        aria-labelledby="mobile-tab-{activeMobileTab}"
        class="studio-scroll max-h-56 overflow-y-auto"
      >
        {#if activeMobileTab === 'layers'}
          <InspectorPanel mode="layers" idPrefix="mobile" />
        {:else if activeMobileTab === 'settings'}
          <InspectorPanel mode="settings" idPrefix="mobile" />
        {:else}
          <InspectorPanel mode="export" idPrefix="mobile" />
        {/if}
      </div>
    </section>
  {/if}
</div>

<!-- Erişilebilir durum bildirimi -->
<div class="pointer-events-none fixed bottom-3 left-1/2 z-50 -translate-x-1/2">
  {#if studio.toastMessage}
    <div
      role="status"
      aria-live="polite"
      class="rounded-[var(--btn-radius)] border border-strong bg-panel px-3.5 py-2 text-[var(--type-caption)] font-medium text-primary"
    >
      {studio.toastMessage}
    </div>
  {/if}
</div>

<!-- MP4 Dışa Aktarma Modalı -->
{#if studio.exportModalOpen}
  <ExportModal />
{/if}
