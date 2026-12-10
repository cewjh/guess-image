<script lang="ts">
  import ArrowCounterClockwise from 'phosphor-svelte/lib/ArrowCounterClockwise';
  import CaretLeft from 'phosphor-svelte/lib/CaretLeft';
  import CaretRight from 'phosphor-svelte/lib/CaretRight';
  import CornersOut from 'phosphor-svelte/lib/CornersOut';
  import DownloadSimple from 'phosphor-svelte/lib/DownloadSimple';
  import Export from 'phosphor-svelte/lib/Export';
  import FrameCorners from 'phosphor-svelte/lib/FrameCorners';
  import ImageIcon from 'phosphor-svelte/lib/Image';
  import Play from 'phosphor-svelte/lib/Play';
  import Plus from 'phosphor-svelte/lib/Plus';
  import SlidersHorizontal from 'phosphor-svelte/lib/SlidersHorizontal';
  import SpeakerHigh from 'phosphor-svelte/lib/SpeakerHigh';
  import Swatches from 'phosphor-svelte/lib/Swatches';
  import UploadSimple from 'phosphor-svelte/lib/UploadSimple';

  type MobileTab = 'layers' | 'settings' | 'export';

  let activeMobileTab = $state<MobileTab>('layers');
  let safeZoneActive = $state(false);
  let soundEnabled = $state(true);
</script>

<div
  class="flex h-dvh w-full flex-col overflow-hidden bg-canvas text-primary lg:grid lg:grid-cols-[var(--rail-width-left)_minmax(0,1fr)_var(--rail-width-right)]"
>
  <!-- Sol Ray: Oturumlar ve Yedekleme (Masaüstü) -->
  <aside
    aria-label="Oturumlar"
    class="studio-scroll hidden flex-col justify-between overflow-y-auto border-r border-subtle bg-panel lg:flex"
  >
    <div class="flex flex-col gap-4 p-4">
      <div class="flex items-center justify-between border-b border-subtle pb-3">
        <h1 class="text-[var(--type-title)] font-semibold tracking-tight text-primary">
          guess-image
        </h1>
        <span class="tabular-nums text-[var(--type-mono)] text-muted">9:16</span>
      </div>

      <div class="flex flex-col gap-2">
        <button
          type="button"
          class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-3 text-[var(--type-body)] font-medium text-action-fg hover:bg-action-hover"
        >
          <Plus size={18} weight="regular" aria-hidden="true" />
          <span>Görsel Ekle</span>
        </button>

        <button
          type="button"
          class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-body)] font-medium text-primary hover:bg-control-hover"
        >
          <UploadSimple size={18} weight="regular" aria-hidden="true" />
          <span>İçe Aktar</span>
        </button>
      </div>

      <section aria-labelledby="sessions-heading" class="flex flex-col gap-2 pt-2">
        <h2 id="sessions-heading" class="text-[var(--type-section)] font-semibold text-secondary">
          Oturumlar
        </h2>
        <p class="text-[var(--type-caption)] text-muted">
          Henüz kayıtlı oturum yok. Çalışmaya başlamak için görsel ekleyin.
        </p>
      </section>
    </div>

    <div class="border-t border-subtle p-4">
      <div class="flex flex-col gap-2">
        <p class="text-[var(--type-caption)] text-secondary">
          Tarayıcı verileri cihazda saklanır. Yedeklemek için paketi indirin.
        </p>
        <button
          type="button"
          disabled
          class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-secondary disabled:cursor-not-allowed disabled:opacity-50"
        >
          <DownloadSimple size={16} weight="regular" aria-hidden="true" />
          <span class="truncate">Paketi İndir (.guessgame)</span>
        </button>
      </div>
    </div>
  </aside>

  <!-- Orta Sahne -->
  <div class="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
    <!-- Üst Araç Çubuğu -->
    <header
      class="flex h-[var(--toolbar-height)] shrink-0 items-center justify-between gap-2 border-b border-subtle bg-panel px-3 lg:px-4"
    >
      <div class="flex min-w-0 items-center gap-2">
        <button
          type="button"
          class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-3 text-[var(--type-body)] font-medium text-action-fg hover:bg-action-hover lg:hidden"
        >
          <Plus size={18} weight="regular" aria-hidden="true" />
          <span>Görsel Ekle</span>
        </button>
        <span class="hidden truncate text-[var(--type-body)] font-medium text-primary lg:inline">
          Yeni Çalışma
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <button
          type="button"
          aria-pressed={safeZoneActive}
          onclick={() => (safeZoneActive = !safeZoneActive)}
          class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle px-3 text-[var(--type-caption)] font-medium {safeZoneActive
            ? 'border-strong bg-control-hover text-primary'
            : 'bg-control text-secondary hover:bg-control-hover'}"
        >
          <FrameCorners size={16} weight="regular" aria-hidden="true" />
          <span>Güvenli Alan</span>
        </button>

        <span
          class="tabular-nums hidden rounded-[var(--chip-radius)] border border-subtle bg-control px-2.5 py-1 text-[var(--type-mono)] text-secondary sm:inline-block"
        >
          1080×1920
        </span>
      </div>
    </header>

    <!-- 9:16 Sahne Alanı -->
    <main
      class="flex min-h-0 flex-1 flex-col items-center justify-center p-3 lg:p-6"
      aria-label="9:16 Önizleme Sahnesi"
    >
      <div
        class="relative flex aspect-[9/16] h-full max-h-full max-w-full flex-col items-center justify-center gap-4 rounded-[var(--stage-radius)] border border-dashed border-strong bg-panel p-6 text-center"
      >
        <div
          class="flex h-12 w-12 items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary"
        >
          <ImageIcon size={24} weight="regular" aria-hidden="true" />
        </div>

        <div class="flex max-w-[26ch] flex-col gap-1.5">
          <p class="text-[var(--type-title)] font-semibold text-primary">Görseli buraya bırakın</p>
          <p class="text-[var(--type-caption)] text-secondary">
            Cihazda yerel olarak renk katmanlarına ayrılır. Hiçbir görsel sunucuya yüklenmez.
          </p>
        </div>

        <div class="flex flex-col items-center gap-2">
          <button
            type="button"
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-medium text-action-fg hover:bg-action-hover"
          >
            <Plus size={18} weight="regular" aria-hidden="true" />
            <span>Görsel Ekle</span>
          </button>

          <button
            type="button"
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-4 text-[var(--type-body)] font-medium text-primary hover:bg-control-hover"
          >
            <span>Örnek Görselle Dene</span>
          </button>
        </div>
      </div>
    </main>

    <!-- Transport Çubuğu -->
    <div
      role="region"
      aria-label="Oynatma denetimleri"
      class="flex h-[var(--toolbar-height)] shrink-0 items-center justify-between gap-2 border-t border-subtle bg-panel px-3 lg:justify-center lg:gap-4 lg:px-4"
    >
      <div class="flex items-center gap-1">
        <button
          type="button"
          aria-label="Oynat"
          disabled
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-primary hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play size={18} weight="regular" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Önceki renk adımına geç"
          disabled
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CaretLeft size={18} weight="regular" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Sonraki renk adımına geç"
          disabled
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <CaretRight size={18} weight="regular" aria-hidden="true" />
        </button>

        <button
          type="button"
          aria-label="Başa sar"
          disabled
          class="studio-transition flex h-[var(--touch-target-min)] w-[var(--touch-target-min)] items-center justify-center rounded-[var(--btn-radius)] border border-subtle bg-control text-secondary hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ArrowCounterClockwise size={18} weight="regular" aria-hidden="true" />
        </button>
      </div>

      <span class="tabular-nums text-[var(--type-mono)] text-secondary">00:00 / 00:18</span>

      <button
        type="button"
        disabled
        class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50"
      >
        <CornersOut size={16} weight="regular" aria-hidden="true" />
        <span class="hidden sm:inline">Temiz Sunum</span>
      </button>
    </div>
  </div>

  <!-- Sağ Denetçi: Katmanlar, Ayarlar ve Dışa Aktarma (Masaüstü) -->
  <aside
    aria-label="Sahne Denetçisi"
    class="studio-scroll hidden flex-col justify-between overflow-y-auto border-l border-subtle bg-panel lg:flex"
  >
    <div class="flex flex-col divide-y divide-subtle">
      <section class="flex flex-col gap-3 p-4">
        <h2 class="text-[var(--type-section)] font-semibold text-secondary">Açılış Kuralları</h2>
        <div class="grid grid-cols-2 gap-2">
          <span
            class="rounded-[var(--btn-radius)] border border-strong bg-control-hover px-3 py-2 text-center text-[var(--type-caption)] font-medium text-primary"
          >
            Akıllı Tempo
          </span>
          <span
            class="rounded-[var(--btn-radius)] border border-subtle bg-control px-3 py-2 text-center text-[var(--type-caption)] font-medium text-secondary"
          >
            Klasik Sıra
          </span>
        </div>
      </section>

      <section class="flex flex-col gap-3 p-4">
        <div class="flex items-center justify-between">
          <h2 class="text-[var(--type-section)] font-semibold text-secondary">Renk Katmanları</h2>
          <span class="tabular-nums text-[var(--type-mono)] text-muted">00 / 00</span>
        </div>
        <p class="text-[var(--type-caption)] text-muted">
          Bir görsel eklendiğinde algısal renk katmanları burada sıralanır.
        </p>
      </section>

      <section class="flex flex-col gap-3 p-4">
        <h2 class="text-[var(--type-section)] font-semibold text-secondary">Süre ve Ses</h2>
        <div class="flex items-center justify-between">
          <span class="tabular-nums text-[var(--type-mono)] text-secondary">18 sn</span>
          <button
            type="button"
            aria-pressed={soundEnabled}
            onclick={() => (soundEnabled = !soundEnabled)}
            class="studio-transition flex min-h-[var(--touch-target-min)] items-center gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:bg-control-hover"
          >
            <SpeakerHigh size={16} weight="regular" aria-hidden="true" />
            <span>{soundEnabled ? 'Ses Açık' : 'Ses Kapalı'}</span>
          </button>
        </div>
      </section>
    </div>

    <div class="border-t border-subtle p-4">
      <button
        type="button"
        disabled
        class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-semibold text-action-fg hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Export size={18} weight="regular" aria-hidden="true" />
        <span>MP4 Dışa Aktar</span>
      </button>
    </div>
  </aside>

  <!-- Mobil Alt Sekme Paneli (< 1024px) -->
  <section
    aria-label="Mobil Denetçi"
    class="flex shrink-0 flex-col border-t border-subtle bg-panel pb-[env(safe-area-inset-bottom)] lg:hidden"
  >
    <div
      role="tablist"
      aria-label="Stüdyo sekmeleri"
      class="grid grid-cols-3 border-b border-subtle"
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeMobileTab === 'layers'}
        onclick={() => (activeMobileTab = 'layers')}
        class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-1.5 px-2 text-[var(--type-caption)] font-medium {activeMobileTab ===
        'layers'
          ? 'bg-control-hover text-primary'
          : 'text-secondary hover:bg-control'}"
      >
        <Swatches size={16} weight="regular" aria-hidden="true" />
        <span>Katmanlar</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeMobileTab === 'settings'}
        onclick={() => (activeMobileTab = 'settings')}
        class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-1.5 border-x border-subtle px-2 text-[var(--type-caption)] font-medium {activeMobileTab ===
        'settings'
          ? 'bg-control-hover text-primary'
          : 'text-secondary hover:bg-control'}"
      >
        <SlidersHorizontal size={16} weight="regular" aria-hidden="true" />
        <span>Ayarlar</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeMobileTab === 'export'}
        onclick={() => (activeMobileTab = 'export')}
        class="studio-transition flex min-h-[var(--touch-target-min)] items-center justify-center gap-1.5 px-2 text-[var(--type-caption)] font-medium {activeMobileTab ===
        'export'
          ? 'bg-control-hover text-primary'
          : 'text-secondary hover:bg-control'}"
      >
        <Export size={16} weight="regular" aria-hidden="true" />
        <span>Dışa Aktar</span>
      </button>
    </div>

    <div class="studio-scroll max-h-36 overflow-y-auto p-3">
      {#if activeMobileTab === 'layers'}
        <p class="text-[var(--type-caption)] text-muted">
          Renk katmanları görsel yüklendikten sonra burada listelenir.
        </p>
      {:else if activeMobileTab === 'settings'}
        <div class="flex items-center justify-between gap-2">
          <span class="text-[var(--type-caption)] text-secondary">Açılış: Akıllı Tempo</span>
          <span class="tabular-nums text-[var(--type-mono)] text-secondary">18 sn</span>
        </div>
      {:else}
        <button
          type="button"
          disabled
          class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-4 text-[var(--type-body)] font-semibold text-action-fg disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Export size={18} weight="regular" aria-hidden="true" />
          <span>MP4 Dışa Aktar</span>
        </button>
      {/if}
    </div>
  </section>
</div>
