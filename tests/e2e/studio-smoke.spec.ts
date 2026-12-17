import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  process.env.QA_SCREENSHOT_DIR ?? path.join(process.cwd(), 'test-results', 'qa');

interface CanvasSample {
  width: number;
  height: number;
  distinctColors: number;
  artworkDigest: string;
}

function attachErrorMonitors(page: Page, baseUrl: string): { assertClean: () => void } {
  const baseOrigin = new URL(baseUrl).origin;
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on('response', (res) => {
    try {
      const url = new URL(res.url());
      if (url.origin === baseOrigin && res.status() >= 400) {
        httpErrors.push(`${res.status()} ${res.url()}`);
      }
    } catch {
      // Ignore non-standard URLs such as blob: or data:.
    }
  });

  return {
    assertClean: () => {
      expect(consoleErrors, 'console.error events').toEqual([]);
      expect(pageErrors, 'uncaught pageerror events').toEqual([]);
      expect(httpErrors, 'local HTTP >= 400 responses').toEqual([]);
    },
  };
}

async function sampleCanvasPixels(canvas: Locator): Promise<CanvasSample> {
  return canvas.evaluate((node) => {
    const el = node as HTMLCanvasElement;
    const ctx = el.getContext('2d');
    if (!ctx) {
      throw new Error('2D context unavailable on stage canvas');
    }

    const { width, height } = el;
    const image = ctx.getImageData(0, 0, width, height);
    const data = image.data;

    const seen = new Set<number>();
    for (let y = 0; y < height; y += 16) {
      for (let x = 0; x < width; x += 16) {
        const idx = (y * width + x) * 4;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        seen.add((r << 16) | (g << 8) | b);
      }
    }

    // Sample the 9:16 artwork region (covering both HUD and non-HUD vertical bounds).
    let hash = 2166136261;
    let nonBackdropSamples = 0;
    for (let y = 212; y <= 1412; y += 8) {
      for (let x = 60; x <= 1020; x += 8) {
        const idx = (y * width + x) * 4;
        const r = data[idx] ?? 0;
        const g = data[idx + 1] ?? 0;
        const b = data[idx + 2] ?? 0;
        if (r !== 17 || g !== 17 || b !== 18) {
          nonBackdropSamples += 1;
        }
        hash ^= r;
        hash = Math.imul(hash, 16777619);
        hash ^= g;
        hash = Math.imul(hash, 16777619);
        hash ^= b;
        hash = Math.imul(hash, 16777619);
      }
    }

    return {
      width,
      height,
      distinctColors: seen.size,
      artworkDigest: `${nonBackdropSamples}:${hash >>> 0}`,
    };
  });
}

async function expectNoHorizontalOverflow(page: Page, maxWidth?: number): Promise<void> {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  const limit = maxWidth ?? dims.innerWidth;
  expect(dims.scrollWidth).toBeLessThanOrEqual(limit);
}

async function expectMinTouchHeight(locator: Locator, minPx = 44): Promise<void> {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(minPx - 0.5);
}

test.describe('guess-image Studio E2E Smoke', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test('desktop (1440x900) full studio, reorder, bundle and export flow', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const baseUrl = (testInfo.project.use.baseURL as string | undefined) ?? 'http://localhost:4173';
    const monitor = attachErrorMonitors(page, baseUrl);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');

    // 1. Empty state dropzone + 3 sample buttons + zero horizontal overflow
    const dropzone = page.getByRole('region', { name: 'Görsel yükleme veya bırakma alanı' });
    await expect(dropzone).toBeVisible();
    await expect(page.getByRole('button', { name: 'Roket Amblemi' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Narenciye' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Retro Şehir' })).toBeVisible();
    await expectNoHorizontalOverflow(page, 1440);
    monitor.assertClean();

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'qa-desktop-empty.png'),
      fullPage: true,
    });

    // 2. Load sample image -> wait for quantization worker -> verify canvas, swatches, step & time
    await page.getByRole('button', { name: 'Roket Amblemi' }).click();

    const canvas = page.getByLabel('9:16 renk açılış sahnesi');
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('main [role="status"]')).toBeHidden({ timeout: 20_000 });

    const desktopInspector = page.getByLabel('Sahne Denetçisi');
    const swatchList = desktopInspector.getByRole('list', { name: 'Renk katmanı açılış sırası' });
    const swatchItems = swatchList.getByRole('listitem');
    const swatchCount = await swatchItems.count();
    expect(swatchCount).toBeGreaterThanOrEqual(3);

    const stepCounter = desktopInspector
      .locator('section')
      .filter({ hasText: 'Renk Katmanları' })
      .locator('span')
      .first();
    await expect(stepCounter).toHaveText(/^00 \/ \d{2}$/);

    const playbackBar = page.getByRole('region', { name: 'Oynatma denetimleri' });
    const timeReadout = playbackBar.locator('span').last();
    await expect(timeReadout).toHaveText(/^00:00\.0 \/ 00:18\.0$/);

    const step0Sample = await sampleCanvasPixels(canvas);
    expect(step0Sample.width).toBe(1080);
    expect(step0Sample.height).toBe(1920);
    expect(step0Sample.distinctColors).toBeGreaterThanOrEqual(3);
    monitor.assertClean();

    // 3. Play & pause + step forward -> verify timeline advances & canvas pixels change
    await page.getByRole('button', { name: 'Oynat' }).click();
    await expect(timeReadout).not.toHaveText(/^00:00\.0 \//, { timeout: 5000 });
    await page.getByRole('button', { name: 'Duraklat' }).click();

    await page.getByRole('button', { name: 'Sonraki Adım' }).click();
    await page.getByRole('button', { name: 'Sonraki Adım' }).click();

    await expect(stepCounter).not.toHaveText(/^00 \/ \d{2}$/);
    const midStepSample = await sampleCanvasPixels(canvas);
    expect(midStepSample.artworkDigest).not.toBe(step0Sample.artworkDigest);
    monitor.assertClean();

    // 4. Reorder swatches via WCAG Up/Down buttons and keyboard handle -> verify order & focus
    const firstHexBefore = await swatchItems.nth(0).locator('span.truncate').innerText();
    const secondHexBefore = await swatchItems.nth(1).locator('span.truncate').innerText();
    expect(firstHexBefore).not.toBe(secondHexBefore);

    const moveDownBtn = desktopInspector.getByRole('button', {
      name: 'Adım 1 rengini aşağı taşı',
    });
    await moveDownBtn.focus();
    await moveDownBtn.click();

    await expect(swatchItems.nth(0).locator('span.truncate')).toHaveText(secondHexBefore);
    await expect(swatchItems.nth(1).locator('span.truncate')).toHaveText(firstHexBefore);
    const focusInsideListAfterClick = await swatchList.evaluate((list) =>
      list.contains(document.activeElement),
    );
    expect(
      focusInsideListAfterClick,
      'Focus should remain inside SwatchOrderList after Yukarı/Aşağı Taşı reorder',
    ).toBe(true);

    // Move back up with WCAG Yukarı Taşı button and verify handle keyboard ArrowDown/ArrowUp
    const moveUpBtn = desktopInspector.getByRole('button', {
      name: 'Adım 2 rengini yukarı taşı',
    });
    await moveUpBtn.click();
    await expect(swatchItems.nth(0).locator('span.truncate')).toHaveText(firstHexBefore);
    await expect(swatchItems.nth(1).locator('span.truncate')).toHaveText(secondHexBefore);

    const secondHandle = swatchItems.nth(1).locator('[data-swatch-handle]');
    const movedClusterId = await secondHandle.getAttribute('data-swatch-handle');
    await secondHandle.focus();
    await page.keyboard.press('ArrowUp');
    await expect(swatchItems.nth(0).locator('span.truncate')).toHaveText(secondHexBefore);
    const focusedHandleAttr = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-swatch-handle'),
    );
    expect(focusedHandleAttr).toBe(movedClusterId);
    monitor.assertClean();

    // 5. Confirm safe-zone selector is absent and toggle Temiz Sunum mode on/off
    await expect(page.getByLabel('Güvenli alan şablonu')).toHaveCount(0);

    await page.getByRole('button', { name: 'Temiz Sunum' }).click();
    const exitCleanBtn = page.getByRole('button', { name: 'Temiz sunumdan çık' });
    await expect(exitCleanBtn).toBeVisible();
    await expect(page.locator('header')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(exitCleanBtn).toBeHidden();
    await expect(page.locator('header')).toBeVisible();
    monitor.assertClean();

    // 6. Save desktop loaded screenshot
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'qa-desktop-loaded.png'),
      fullPage: true,
    });

    // 7. Export .guessgame bundle -> verify download & non-empty size -> re-import cleanly
    const sessionsRail = page.getByLabel('Oturumlar');
    const sessionCountBadge = sessionsRail
      .locator('section')
      .filter({ hasText: 'Oturumlar' })
      .locator('span')
      .first();
    await expect(sessionCountBadge).toHaveText('1');

    const bundleDownloadPromise = page.waitForEvent('download');
    await sessionsRail.getByRole('button', { name: 'Paketi İndir (.guessgame)' }).click();
    const bundleDownload = await bundleDownloadPromise;
    expect(bundleDownload.suggestedFilename()).toMatch(/\.guessgame$/i);

    const bundlePath = testInfo.outputPath(bundleDownload.suggestedFilename());
    await bundleDownload.saveAs(bundlePath);
    expect(fs.statSync(bundlePath).size).toBeGreaterThan(0);

    await sessionsRail.getByLabel('.guessgame dosyası seç').setInputFiles(bundlePath);
    await expect(sessionCountBadge).toHaveText('2', { timeout: 10_000 });
    await expect(page.locator('div[role="alert"]')).toHaveCount(0);
    monitor.assertClean();

    // 8. MP4 Export modal: focus trap, short duration export (success or clean fallback), screenshot
    const durationSlider = desktopInspector.locator('#desktop-duration');
    await durationSlider.fill('8');
    await expect(desktopInspector.getByText('8 sn')).toBeVisible();

    await desktopInspector.getByRole('button', { name: 'MP4 Dışa Aktar' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');

    // Verify focus trap stays inside the modal across Tab and Shift+Tab cycles
    await expect
      .poll(() => dialog.evaluate((el) => el.contains(document.activeElement)))
      .toBe(true);
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(inside).toBe(true);
    }
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Shift+Tab');
      const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      expect(inside).toBe(true);
    }

    await dialog.getByRole('button', { name: 'MP4 Oluştur' }).click();

    const exportHeadingDone = dialog.getByRole('heading', { name: /^(MP4 hazır|Video hazır)$/ });
    const exportAlert = dialog.getByRole('alert');
    await expect(exportHeadingDone.or(exportAlert)).toBeVisible({ timeout: 45_000 });

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'qa-desktop-export.png'),
      fullPage: true,
    });

    if (await exportHeadingDone.isVisible()) {
      const downloadVideoBtn = dialog.getByRole('button', { name: /^(MP4 İndir|WebM İndir)$/ });
      await expect(downloadVideoBtn).toBeVisible();
      const videoDownloadPromise = page.waitForEvent('download');
      await downloadVideoBtn.click();
      const videoDownload = await videoDownloadPromise;
      expect(videoDownload.suggestedFilename()).toMatch(/\.(mp4|webm)$/i);
      const videoPath = testInfo.outputPath(videoDownload.suggestedFilename());
      await videoDownload.saveAs(videoPath);
      expect(fs.statSync(videoPath).size).toBeGreaterThan(0);
    } else {
      await expect(dialog.getByRole('button', { name: 'Temiz Sunum Moduna Geç' })).toBeVisible();
    }

    await dialog.getByRole('button', { name: 'Dışa aktarma penceresini kapat' }).click();
    await expect(dialog).toBeHidden();
    monitor.assertClean();

    // 9. Verify real Chromium IndexedDB v2 split schema and reload persistence
    const idbSchema = await page.evaluate(
      () =>
        new Promise<{ version: number; stores: string[] }>((resolve, reject) => {
          const req = indexedDB.open('guess-image-db');
          req.onerror = () => reject(req.error ?? new Error('indexedDB.open failed'));
          req.onsuccess = () => {
            const db = req.result;
            const info = {
              version: db.version,
              stores: Array.from(db.objectStoreNames),
            };
            db.close();
            resolve(info);
          };
        }),
    );
    expect(idbSchema.version).toBe(2);
    expect(idbSchema.stores).toContain('sessions');
    expect(idbSchema.stores).toContain('session-assets');

    await page.reload();
    await expect(sessionCountBadge).toHaveText('2', { timeout: 10_000 });
    await sessionsRail
      .getByRole('list', { name: 'Kayıtlı oturumlar' })
      .getByRole('listitem')
      .first()
      .locator('button')
      .first()
      .click();

    await expect(canvas).toBeVisible({ timeout: 20_000 });
    const reloadedSample = await sampleCanvasPixels(canvas);
    expect(reloadedSample.width).toBe(1080);
    expect(reloadedSample.height).toBe(1920);
    expect(reloadedSample.distinctColors).toBeGreaterThanOrEqual(3);
    await expect(desktopInspector.getByText('8 sn')).toBeVisible();
    monitor.assertClean();
  });

  test('mobile (375x812) tab switching, touch targets and zero horizontal overflow', async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    const baseUrl = (testInfo.project.use.baseURL as string | undefined) ?? 'http://localhost:4173';
    const monitor = attachErrorMonitors(page, baseUrl);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/');

    await expectNoHorizontalOverflow(page, 375);

    // 1. Load sample image on mobile
    await page.getByRole('button', { name: 'Roket Amblemi' }).click();
    const canvas = page.getByLabel('9:16 renk açılış sahnesi');
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('main [role="status"]')).toBeHidden({ timeout: 20_000 });

    // 2. Verify mobile role="tablist" / role="tab" / role="tabpanel" switching
    const tablist = page.getByRole('tablist', { name: 'Stüdyo sekmeleri' });
    await expect(tablist).toBeVisible();

    const layersTab = tablist.getByRole('tab', { name: 'Katmanlar' });
    const settingsTab = tablist.getByRole('tab', { name: 'Ayarlar' });
    const exportTab = tablist.getByRole('tab', { name: 'Dışa Aktar' });

    await expect(layersTab).toHaveAttribute('aria-selected', 'true');
    const mobilePanel = page.getByRole('tabpanel');
    await expect(
      mobilePanel
        .getByRole('list', { name: 'Renk katmanı açılış sırası' })
        .getByRole('listitem')
        .first(),
    ).toBeVisible();

    // Check touch target height >= 44px on primary mobile buttons & tabs
    await expectMinTouchHeight(page.getByRole('button', { name: 'Görsel Ekle' }));
    await expectMinTouchHeight(page.locator('header button').nth(1));
    await expectMinTouchHeight(page.getByRole('button', { name: 'Oynat' }));
    await expectMinTouchHeight(page.getByRole('button', { name: 'Sonraki Adım' }));
    await expectMinTouchHeight(layersTab);
    await expectMinTouchHeight(settingsTab);
    await expectMinTouchHeight(exportTab);
    await expectMinTouchHeight(
      mobilePanel.getByRole('button', { name: 'Adım 1 rengini aşağı taşı' }),
    );

    // Switch to Ayarlar tab
    await settingsTab.click();
    await expect(settingsTab).toHaveAttribute('aria-selected', 'true');
    await expect(mobilePanel.getByRole('heading', { name: 'Açılış Kuralları' })).toBeVisible();
    await expectNoHorizontalOverflow(page, 375);

    // Switch to Dışa Aktar tab
    await exportTab.click();
    await expect(exportTab).toHaveAttribute('aria-selected', 'true');
    const mobileMp4Btn = mobilePanel.getByRole('button', { name: 'MP4 Dışa Aktar' });
    await expect(mobileMp4Btn).toBeVisible();
    await expectMinTouchHeight(mobileMp4Btn);
    await expectMinTouchHeight(mobilePanel.getByRole('button', { name: 'Paketi İndir' }));
    await expectMinTouchHeight(mobilePanel.getByRole('button', { name: 'İçe Aktar' }));
    await expectNoHorizontalOverflow(page, 375);

    // Return to Katmanlar tab and advance one step so canvas shows color layers clearly in screenshot
    await layersTab.click();
    await expect(layersTab).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('button', { name: 'Sonraki Adım' }).click();
    await expectNoHorizontalOverflow(page, 375);

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'qa-mobile-loaded.png'),
      fullPage: true,
    });
    monitor.assertClean();
  });
});
