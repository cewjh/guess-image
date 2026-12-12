# Design System — `guess-image` (Color Separation Desk)

> Bu doküman `guess-image` için tek tasarım doğruluk kaynağıdır (Source of Truth). Tüm UI bileşenleri, stil token'ları ve Blind Reviewer UI denetimleri bu kurallara uymak zorundadır.

---

## 1. Tasarım Konsepti & İki Aşamalı Öz-Eleştiri Kaydı

### Kimlik: *"Serigrafi Karanlık Odası / Renk Ayrıştırma Masası"*
`guess-image` bir SaaS yönetim paneli ya da pazarlama açılış sayfası değildir. Kullanıcıların görselleri algısal renk katmanlarına ayırıp 9:16 kısa video (TikTok / Instagram Reels / YouTube Shorts) ürettiği tek odaklı bir **görsel stüdyo aletidir**.

### Tasarım Planı Öz-Eleştirisi ve Bilinçli Revizyon
- **Reddedilen İlk Öneri:** `ui-ux-pro-max` veri tabanından gelen standart koyu editör önerisi (`#0F172A` lacivert zemin + `#EC4899` neon pembe + `#2563EB` mavi vurgu + `Inter` fontu) bilinçli olarak **reddedilmiştir**.
  1. **Simultane Kontrast Bozulması:** Maviye çalan arka plan (`#0F172A`) ve doygun neon pembe vurgu, insan gözünün sahnedeki fotoğraf renklerini algılayışını büker; renk katmanı düzenleme aracında çalışma yüzeyi **tam akromatik (renksiz nötr)** olmalıdır.
  2. **AI Slop / Şablon Görünümü:** `slate-900` + `Inter` + parlak pembe/mor vurgu, 2025–2026 üretimi yapay zekâ şablonlarının en yaygın imzasıdır.
- **Revize Edilen Karar:**
  - Çalışma alanı tamamen **nötr grafit/karbon grisi** tonlarına oturtulur (`#111112` → `#18181A` → `#222225`). Sayfadaki **tek gerçek renk yıldızı** kullanıcının yüklediği görsel ve ayrıştırılan renk katmanı swatch'larıdır.
  - Tipografide `Inter` yerine daha net, geometrik ve editoryal karakterli **`Instrument Sans`** seçilmiştir; sayısal ölçümlerde ise `JetBrains Mono` (`tabular-nums`) yalnız veri alanlarında kullanılır.

### Kesin AI Slop Yasakları
- Yasaklı renk şablonları: Krem + terakota (`#F4F1EA` / `#D97757`), near-black + neon asit yeşili/kırmızısı, dekoratif gradyan yıkamaları.
- Yasaklı yerleşim kalıpları: Her bölümü aynı yuvarlatılmış SaaS kartlarına ve gri gölgelere (`rgba(0,0,0,0.1)`) bölme; gereksiz sahte istatistik hero'ları; açılışta bölüm bölüm fade-slide-up animasyonları.
- Yasaklı tipografi/kopya kalıpları: Başlıkta tek kelimeyi italik/renkli yapma; her başlığın üstüne `ALL-CAPS` eyebrow etiketi koyma; `A · B · C` orta nokta meta şeritleri; dekoratif monospace etiketler; buton/link metinlerinin sonuna `→` ekleme.
- Yasaklı ikonlar: Yapısal butonlarda, sekmelerde veya başlıklarda emoji (`🎨`, `🚀`, `⚙️` vb.) kullanılmaz.

---

## 2. Üç Katmanlı Token Mimarisi (`Primitive → Semantic → Component`)

Tüm CSS değişkenleri `src/styles/tokens.css` içinde tanımlanır ve Tailwind CSS v4 `@theme` bloğuna bağlanır. Bileşen dosyalarında (`.svelte`, `.ts`) ham hex değeri yazmak **yasaktır**.

### Katman 1 — Primitive Tokens (Ham Değerler)

```css
:root {
  /* Nötr Stüdyo Yüzeyleri (Tam Akromatik) */
  --raw-gray-950: #111112;
  --raw-gray-900: #18181A;
  --raw-gray-850: #222225;
  --raw-gray-800: #28282C;
  --raw-gray-750: #2D2D31;
  --raw-gray-650: #3E3E44;

  /* Nötr Kağıt/Mürekkep Metinleri */
  --raw-paper-100: #F2F2F0;
  --raw-paper-200: #E8E6DF;
  --raw-paper-400: #9C9C96;
  --raw-paper-500: #72726D;

  /* Durum Renkleri (Yalnızca Anlamsal Geribildirim) */
  --raw-red-500: #E05252;
  --raw-amber-400: #D9A441;
  --raw-green-500: #4CAF7D;

  /* Ölçü ve Zaman Sabitleri */
  --raw-space-1: 4px;
  --raw-space-2: 8px;
  --raw-space-3: 12px;
  --raw-space-4: 16px;
  --raw-space-5: 20px;
  --raw-space-6: 24px;
  --raw-space-8: 32px;

  --raw-duration-fast: 150ms;
  --raw-duration-normal: 200ms;
  --raw-ease-standard: cubic-bezier(0.2, 0, 0, 1);
}
```

### Katman 2 — Semantic Tokens (Amaç Takma Adları)

```css
:root {
  color-scheme: dark;

  --bg-canvas: var(--raw-gray-950);
  --bg-panel: var(--raw-gray-900);
  --bg-control: var(--raw-gray-850);
  --bg-control-hover: var(--raw-gray-800);

  --text-primary: var(--raw-paper-100);      /* #F2F2F0 on #111112 -> ~16.5:1 */
  --text-secondary: var(--raw-paper-400);    /* #9C9C96 on #18181A -> ~6.3:1 (>= 4.5:1) */
  --text-muted: var(--raw-paper-500);        /* Yalnızca büyük/ikincil yardımcı çizgiler için >= 3:1 */

  --border-subtle: var(--raw-gray-750);
  --border-strong: var(--raw-gray-650);

  /* Birincil Aksiyon: Fotoğraf renkleriyle çatışmayan sıcak kemik dolgu */
  --action-primary-bg: var(--raw-paper-200);
  --action-primary-fg: var(--raw-gray-950);
  --action-primary-hover: var(--raw-paper-100);

  --focus-ring: var(--raw-paper-100);
  --status-danger: var(--raw-red-500);
  --status-warn: var(--raw-amber-400);
  --status-ok: var(--raw-green-500);
}
```

### Katman 3 — Component Tokens (Bileşen Özelinde)

```css
:root {
  --stage-backdrop: var(--bg-canvas);
  --stage-frame-border: var(--border-strong);

  --rail-width-left: 224px;
  --rail-width-right: 324px;
  --toolbar-height: 48px;

  --panel-radius: 0px;       /* Stüdyo raylarında keskin 1px ayrım */
  --btn-radius: 6px;
  --chip-radius: 4px;
  --stage-radius: 8px;

  --swatch-tile-bg: var(--bg-control);
  --swatch-tile-border: var(--border-subtle);
  --swatch-tile-active: var(--border-strong);

  --icon-sm: 16px;
  --icon-md: 20px;
  --icon-lg: 24px;

  --touch-target-min: 44px;
}
```

`<head>` içinde `<meta name="theme-color" content="#111112">` yer alır.

---

## 3. Tipografi & Sayısal Düzen

- **UI & Başlık Fontu:** `'Instrument Sans', system-ui, -apple-system, sans-serif`
  - Google Fonts variable font (`wght@400..700`, `latin` + `latin-ext` Türkçe karakterler, `font-display: swap`).
  - Başlıklarda `text-wrap: balance`, gövde metinlerinde satır uzunluğu `< 80ch` (genelde kısa stüdyo etiketleri).
- **Ölçüm Fontu:** `'JetBrains Mono', ui-monospace, monospace`
  - **Yalnızca** sayısal/teknik verilerde: zaman kodu (`00:14.2`), adım sayacı (`04 / 16`), alan yüzdesi (`%3.4`), HEX kodu (`#D94126`), çözünürlük (`1080×1920`).
  - Daima `font-variant-numeric: tabular-nums;` uygulanır ki animasyon sırasında sayılar titremesin.

| Rol | Boyut | Ağırlık | Satır Yüksekliği | Kullanım |
|---|---|---|---|---|
| `--type-title` | `15px` | `600` | `1.3` | Stüdyo başlığı / modal başlığı |
| `--type-section` | `13px` | `600` | `1.35` | Sağ panel bölüm başlığı (Sentence case, all-caps YOK) |
| `--type-body` | `13px` | `400–500` | `1.45` | Kontrol etiketleri, açıklamalar, hata metinleri |
| `--type-caption` | `12px` | `400` | `1.4` | Yardımcı ipucu, dosya boyutu |
| `--type-mono` | `12px` | `500` | `1.2` | `tabular-nums` sayaç, süre, % ve HEX |

---

## 4. Yerleşim & ASCII Wireframe

### İlk Açılış / Boş Durum
Pazarlama açılış sayfası, özellik ızgarası veya sahte istatistik **yoktur**. Uygulama doğrudan çalışma masasıyla açılır; orta `9:16` sahne alanı boşken etkileşimli bırakma/yapıştırma çerçevesi olarak çalışır.

### Masaüstü Yerleşimi (`>= 1024px`, `100dvh`, dış sayfa kaydırması yok)

```text
+-------------------+--------------------------------------+------------------------+
| Sol Ray (224px)   | Orta Sahne (1fr)                     | Sağ Denetçi (324px)    |
| [Oturumlar]       | [Üst Çubuk: 48px]                    | [Açılış Kuralları]     |
|                   |  Görsel adı | 1080x1920              |  (Akıllı Tempo/Klasik) |
| + Görsel Ekle     |                                      |  (Posterize/Gerçek)    |
| [İçe Aktar]       |      +------------------------+      |                        |
|                   |      |                        |      | [Renk Katmanları]      |
|  * Kedi (14 renk) |      |      9:16 Sahne        |      |  #1 [swatch] %1.2  ^ v |
|  * Logo (8 renk)  |      |   (WebGL2 / Canvas2D)  |      |  #2 [swatch] %2.8  ^ v |
|  * Araba (16)     |      |                        |      |  ...                   |
|                   |      +------------------------+      |  [BG] Arka Plan        |
|                   |                                      |                        |
| [Safari/Yedek]    | [Transport Çubuğu: 48px]             | [Süre & Ses]           |
|  .guessgame indir |  Play | < > | Reset | 00:08 / 00:18  |  18sn | Ses Açık       |
|                   |  Temiz Sunum (H / F)                 |                        |
|                   |                                      | [   MP4 Dışa Aktar   ] |
+-------------------+--------------------------------------+------------------------+
```

- Hizalama: Tüm kontrol etiketleri ve paneller **sola hizalı**, yalnızca orta `9:16` sahne ve transport çubuğu **merkez hizalı**.
- Paneller arası sınırlar keskin `1px solid var(--border-subtle)` çizgilerle ayrılır; iç içe kutu/gölge yığılması yapılmaz.

### Mobil Yerleşimi (`375px` – `1023px`, `env(safe-area-inset-*)`)

```text
+----------------------------------+
| Üst Bar: Görsel Ekle             |
+----------------------------------+
|                                  |
|       Kompakt 9:16 Sahne         |
|     +----------------------+     |
|     |                      |     |
|     +----------------------+     |
|   Play | < > | 00:08 | Sunum     |
+----------------------------------+
| [Katmanlar] [Ayarlar] [Dışa Akt] |
|  Aktif alt sekme içeriği         |
|  (overscroll-behavior: contain)  |
+----------------------------------+
```

- Tüm dokunma hedefleri en az `44×44px` (`--touch-target-min`).
- Dar alanlarda metinler `min-w-0` ve `truncate` ile korunur; yatay taşma (`overflow-x`) kesinlikle sıfırdır.

---

## 5. İkonlar, Hareket, Copy ve Erişilebilirlik Kuralları

### İkonografi
- Tek kütüphane: **`phosphor-svelte`** (`weight="regular"`, `size={18}` veya `size={20}`).
- Aynı hiyerarşide filled ve outline ikonlar karıştırılmaz.
- Metin yanındaki dekoratif ikonlara `aria-hidden="true"` konur.
- Yalnızca ikon içeren her `<button>` net `aria-label` taşır (ör. `aria-label="Sonraki renk adımına geç"`).

### Hareket & Animasyon (`GSAP` + CSS)
- `transition: all` **yasaktır**. Yalnızca `transform`, `opacity`, `background-color`, `border-color` belirtilir (`150ms var(--ease-standard)`).
- Ekrana ilk girişte kartlara/panellere sırayla fade-slide-up verilmez.
- Ana hareket yalnızca sahnedeki renk katmanı açılışıdır; bu zaman çizelgesi GSAP / saf `timeline.ts` ile kare-doğru yürütülür.
- `@media (prefers-reduced-motion: reduce)` altında UI geçişleri kapatılır ve sahne geçişleri anlık (crossfade olmadan adım atlayarak) gösterilir.

### Arayüz Dili (Copywriting — Türkçe)
- Etken, kısa ve sonuç odaklı fiiller: *"Görsel Ekle"*, *"Örnek Görselle Dene"*, *"MP4 Dışa Aktar"*, *"Temiz Sunum"*, *"Paketi İndir (.guessgame)"*.
- Tekil tutarlılık: Bir aksiyonun adı akış boyunca değişmez (*"MP4 Dışa Aktar"* → modalda *"MP4 oluşturuluyor…"* → sonuçta *"MP4 hazır"*).
- Yükleme ve işlem durumları üç nokta karakteriyle (`…`, `...` değil) biter: *"Renkler ayrıştırılıyor…"*, *"Ses hazırlanıyor…"*.
- Hata mesajları özür dilemez, nedeni ve çözüm adımını söyler: *"Görsel 48 MP sınırını aştığı için küçültülemedi. Daha küçük bir PNG veya WebP seçin."*
- Sayfa/alan boşken öğretici eylem çağrısı gösterilir; kırık boş kutular bırakılmaz.

### Zorunlu Erişilebilirlik & Etkileşim Kapısı
1. Etkileşimler için `<button>` / `<a href>` kullanılır; tıklanabilir `<div>` veya `<span>` yasaktır.
2. Odak göstergesi: `:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }`. `outline: none` asla tek başına kullanılmaz.
3. **Sürükle-bırak alternatifi (WCAG 2.2 AA):** Swatch sırasını değiştirmede sürükle-bırak yanında her satırda **Yukarı Taşı** / **Aşağı Taşı** butonları ve klavye (`ArrowUp`/`ArrowDown`) desteği zorunludur.
4. `Ctrl+V` pano yapıştırması metin input'ları odaklı değilken yakalanır; input içindeyken `preventDefault()` ile asla engellenmez.
5. `touch-action: manipulation` butonlarda çift dokunma gecikmesini önler; panellerde/modallarda `overscroll-behavior: contain` uygulanır.
6. Renk körlüğü desteği (WCAG 1.4.1): Her swatch yanında adım numarası (`#1`), yüzdesi (`%2.4`) ve Arka Plan rozeti metin olarak görünür; sahnede opsiyonel "Adım Sayacı" açık tutulabilir.
