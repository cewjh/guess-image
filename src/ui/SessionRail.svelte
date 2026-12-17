<script lang="ts">
  import DownloadSimple from 'phosphor-svelte/lib/DownloadSimple';
  import Info from 'phosphor-svelte/lib/Info';
  import Plus from 'phosphor-svelte/lib/Plus';
  import Trash from 'phosphor-svelte/lib/Trash';
  import UploadSimple from 'phosphor-svelte/lib/UploadSimple';
  import WarningCircle from 'phosphor-svelte/lib/WarningCircle';
  import X from 'phosphor-svelte/lib/X';
  import { studio } from '../state/studio.svelte';

  let imageInputEl: HTMLInputElement | undefined = $state();
  let bundleInputEl: HTMLInputElement | undefined = $state();

  async function handleImageFileChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await studio.loadImageBlob(file, file.name);
    }
  }

  async function handleBundleFileChange(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await studio.importBundle(file);
    }
  }
</script>

<div class="flex h-full min-h-0 flex-col justify-between">
  <div class="studio-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
    <div class="flex items-center justify-between border-b border-subtle pb-3">
      <span class="text-[var(--type-title)] font-semibold tracking-tight text-primary">
        guess-image
      </span>
      <span class="tabular-nums text-[var(--type-mono)] text-muted">9:16</span>
    </div>

    <div class="flex flex-col gap-2">
      <button
        type="button"
        disabled={studio.isAnalyzing}
        onclick={() => imageInputEl?.click()}
        class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center gap-2 rounded-[var(--btn-radius)] bg-action-bg px-3 text-[var(--type-body)] font-medium text-action-fg hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-10"
      >
        <Plus size={18} weight="regular" aria-hidden="true" />
        <span>Görsel Ekle</span>
      </button>
      <input
        bind:this={imageInputEl}
        type="file"
        accept="image/*"
        class="sr-only"
        aria-label="Görsel dosyası seç"
        onchange={handleImageFileChange}
      />

      <button
        type="button"
        disabled={studio.isAnalyzing}
        onclick={() => bundleInputEl?.click()}
        class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-10"
      >
        <UploadSimple size={16} weight="regular" aria-hidden="true" />
        <span class="truncate">.guessgame İçe Aktar</span>
      </button>
      <input
        bind:this={bundleInputEl}
        type="file"
        accept=".guessgame,application/zip,application/octet-stream"
        class="sr-only"
        aria-label=".guessgame dosyası seç"
        onchange={handleBundleFileChange}
      />
    </div>

    <section aria-labelledby="sessions-heading" class="flex flex-col gap-2 pt-1">
      <div class="flex items-center justify-between">
        <h2 id="sessions-heading" class="text-[var(--type-section)] font-semibold text-secondary">
          Oturumlar
        </h2>
        <span class="tabular-nums text-[var(--type-mono)] text-muted">
          {studio.sessions.length}
        </span>
      </div>

      {#if studio.sessions.length === 0}
        <p class="text-[var(--type-caption)] text-muted">
          Henüz kayıtlı oturum yok. Çalışmaya başlamak için görsel ekleyin.
        </p>
      {:else}
        <ul class="flex flex-col gap-1.5" aria-label="Kayıtlı oturumlar">
          {#each studio.sessions as session (session.id)}
            {@const isActive = studio.sessionId === session.id}
            <li
              class="studio-transition flex items-center gap-1 rounded-[var(--btn-radius)] border p-1 {isActive
                ? 'border-strong bg-control-hover'
                : 'border-subtle bg-control'}"
            >
              <button
                type="button"
                onclick={() => void studio.selectSession(session.id)}
                class="flex min-h-[var(--touch-target-min)] min-w-0 flex-1 flex-col items-start justify-center rounded-[var(--chip-radius)] px-2 py-1 text-left hover:bg-panel lg:min-h-9"
              >
                <span class="w-full truncate text-[var(--type-caption)] font-medium text-primary">
                  {session.title}
                </span>
                <span class="tabular-nums text-[11px] text-secondary">
                  {session.clusterCount} renk, {session.width}×{session.height}
                </span>
              </button>

              <button
                type="button"
                aria-label="{session.title} oturumunu .guessgame olarak indir"
                title=".guessgame İndir"
                onclick={() => void studio.exportBundle(session.id)}
                class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] shrink-0 items-center justify-center rounded-[var(--chip-radius)] text-secondary hover:bg-panel hover:text-primary lg:min-h-8 lg:min-w-8"
              >
                <DownloadSimple size={15} weight="regular" aria-hidden="true" />
              </button>

              <button
                type="button"
                aria-label="{session.title} oturumunu sil"
                title="Oturumu Sil"
                onclick={() => void studio.removeSession(session.id)}
                class="studio-transition flex min-h-[var(--touch-target-min)] min-w-[var(--touch-target-min)] shrink-0 items-center justify-center rounded-[var(--chip-radius)] text-secondary hover:bg-panel hover:text-danger lg:min-h-8 lg:min-w-8"
              >
                <Trash size={15} weight="regular" aria-hidden="true" />
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  </div>

  <div class="flex shrink-0 flex-col gap-2 border-t border-subtle p-4">
    {#if studio.storageWarning}
      <div
        role={studio.storageWarning.severity === 'danger' ? 'alert' : 'status'}
        class="flex flex-col gap-1 rounded-[var(--btn-radius)] border bg-control p-2.5 {studio
          .storageWarning.severity === 'danger'
          ? 'border-danger'
          : 'border-warn'}"
      >
        <div class="flex items-center gap-1.5 text-[var(--type-caption)] font-medium text-primary">
          <WarningCircle
            size={14}
            weight="regular"
            class={studio.storageWarning.severity === 'danger'
              ? 'shrink-0 text-danger'
              : 'shrink-0 text-warn'}
            aria-hidden="true"
          />
          <span>Depolama Uyarısı</span>
        </div>
        <p class="tabular-nums text-[11px] leading-snug text-secondary">
          {studio.storageWarning.message}
        </p>
      </div>
    {/if}

    {#if !studio.safariNoticeDismissed}
      <div
        role="note"
        class="flex flex-col gap-1.5 rounded-[var(--btn-radius)] border border-subtle bg-control p-2.5"
      >
        <div class="flex items-start justify-between gap-2">
          <div
            class="flex items-center gap-1.5 text-[var(--type-caption)] font-medium text-primary"
          >
            <Info size={14} weight="regular" aria-hidden="true" />
            <span>Yerel Yedekleme</span>
          </div>
          <button
            type="button"
            aria-label="Depolama uyarısını kapat"
            onclick={() => studio.dismissSafariNotice()}
            class="studio-transition flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--chip-radius)] text-muted hover:bg-control-hover hover:text-primary"
          >
            <X size={13} weight="regular" aria-hidden="true" />
          </button>
        </div>
        <p class="text-[11px] leading-snug text-secondary">
          Safari 7 gün kullanılmayan verileri silebilir. Kalıcı saklama için Ana Ekrana Ekleyin veya
          .guessgame olarak indirin.
        </p>
      </div>
    {/if}

    <button
      type="button"
      disabled={!studio.hasSession}
      onclick={() => void studio.exportBundle()}
      class="studio-transition flex min-h-[var(--touch-target-min)] w-full items-center gap-2 rounded-[var(--btn-radius)] border border-subtle bg-control px-3 text-[var(--type-caption)] font-medium text-primary hover:border-strong hover:bg-control-hover disabled:cursor-not-allowed disabled:opacity-45 lg:min-h-9"
    >
      <DownloadSimple size={16} weight="regular" aria-hidden="true" />
      <span class="truncate">Paketi İndir (.guessgame)</span>
    </button>
  </div>
</div>
