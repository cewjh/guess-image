import type { ColorCluster, FrameEvalState, PlaybackConfig, SafeZonePreset } from '../engine/types';

export const STAGE_WIDTH = 1080;
export const STAGE_HEIGHT = 1920;

export const STAGE_CENTER_X = STAGE_WIDTH / 2;
const TOP_HUD_MAX_WIDTH = 860;

export interface StageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const ARTWORK_BOX_NO_HUD = {
  x: 80,
  y: 304,
  width: 920,
  height: 844,
} as const;

const ARTWORK_BOX_COUNTER_ONLY = {
  x: 80,
  y: 360,
  width: 920,
  height: 788,
} as const;

const ARTWORK_BOX_HEADLINE_ONLY = {
  x: 80,
  y: 432,
  width: 920,
  height: 716,
} as const;

const ARTWORK_BOX_COUNTER_AND_HEADLINE = {
  x: 80,
  y: 464,
  width: 920,
  height: 684,
} as const;

/** Resolves the centered artwork frame within Y: 288..1248 based on visible HUD elements. */
export function resolveArtworkBox(hasStepCounter: boolean, hasHeadline: boolean): StageRect {
  if (hasStepCounter && hasHeadline) return ARTWORK_BOX_COUNTER_AND_HEADLINE;
  if (hasHeadline) return ARTWORK_BOX_HEADLINE_ONLY;
  if (hasStepCounter) return ARTWORK_BOX_COUNTER_ONLY;
  return ARTWORK_BOX_NO_HUD;
}

const STAGE_PALETTE = {
  backdrop: 'rgb(17, 17, 18)',
  surface: 'rgb(24, 24, 26)',
  track: 'rgb(34, 34, 37)',
  borderSubtle: 'rgb(45, 45, 49)',
  borderStrong: 'rgb(62, 62, 68)',
  textPrimary: 'rgb(242, 242, 240)',
  textSecondary: 'rgb(232, 230, 223)',
  swatchOutline: 'rgba(242, 242, 240, 0.18)',
  safeZoneMask: 'rgba(224, 82, 82, 0.14)',
  safeZoneStroke: 'rgba(242, 242, 240, 0.72)',
  safeZoneBadgeBg: 'rgba(17, 17, 18, 0.85)',
} as const;

export const SAFE_ZONE_INSETS: Record<
  Exclude<SafeZonePreset, 'none'>,
  { top: number; bottom: number; left: number; right: number; label: string }
> = {
  tiktok: { top: 240, bottom: 660, left: 120, right: 300, label: 'TikTok Safe-Zone' },
  reels: { top: 269, bottom: 672, left: 65, right: 65, label: 'Reels Safe-Zone' },
  shorts: { top: 288, bottom: 672, left: 48, right: 192, label: 'Shorts Safe-Zone' },
  universal: { top: 288, bottom: 672, left: 120, right: 300, label: 'Evrensel Safe-Zone' },
};

export type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? 1 : value;
}

/** Creates an offscreen canvas surface compatible with both Window and Worker contexts. */
export function createOffscreenSurface(
  width: number,
  height: number,
): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  if (typeof document !== 'undefined') {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    return el;
  }
  throw new Error('Canvas surface creation is unavailable in this environment.');
}

/** Acquires a 2D rendering context with an explicit typed error if unavailable. */
export function get2DContext(canvas: HTMLCanvasElement | OffscreenCanvas): Context2D {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('2D canvas context could not be initialized.');
  }
  return ctx as Context2D;
}

function drawRoundedRectPath(
  ctx: Context2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.min(radius, w * 0.5, h * 0.5);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, r);
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fillRoundedRect(
  ctx: Context2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fillStyle: string,
): void {
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fillStyle;
  ctx.fill();
}

function strokeRoundedRect(
  ctx: Context2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  strokeStyle: string,
  lineWidth: number,
): void {
  drawRoundedRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function fitContain(
  srcW: number,
  srcH: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
): { x: number; y: number; width: number; height: number } {
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const x = Math.round(boxX + (boxW - width) * 0.5);
  const y = Math.round(boxY + (boxH - height) * 0.5);
  return { x, y, width, height };
}

/**
 * Composes the 1080x1920 9:16 studio stage (backdrop, artwork frame, headline,
 * tabular step counter, live color palette bar, progress bar, and preview-only safe-zone guides).
 */
export class StageComposer {
  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly ctx: Context2D;
  private readonly clusterById = new Map<number, ColorCluster>();

  private cachedHeadlineRaw = '';
  private cachedShowStepCounter = false;
  private cachedHeadlineLines: string[] = [];
  private cachedHeadlineFontSize = 34;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    if (this.canvas.width !== STAGE_WIDTH) {
      this.canvas.width = STAGE_WIDTH;
    }
    if (this.canvas.height !== STAGE_HEIGHT) {
      this.canvas.height = STAGE_HEIGHT;
    }
    this.ctx = get2DContext(canvas);
  }

  setClusters(clusters: readonly ColorCluster[]): void {
    this.clusterById.clear();
    for (const cluster of clusters) {
      this.clusterById.set(cluster.id, cluster);
    }
  }

  compose(
    artworkSurface: CanvasImageSource | null,
    artworkWidth: number,
    artworkHeight: number,
    frame: FrameEvalState,
    config: PlaybackConfig,
    safeZone: SafeZonePreset,
  ): void {
    if (this.canvas.width !== STAGE_WIDTH) {
      this.canvas.width = STAGE_WIDTH;
    }
    if (this.canvas.height !== STAGE_HEIGHT) {
      this.canvas.height = STAGE_HEIGHT;
    }

    const ctx = this.ctx;
    ctx.save();

    // 1. Neutral dark studio backdrop (#111112)
    ctx.fillStyle = STAGE_PALETTE.backdrop;
    ctx.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);

    const totalSteps = config.orderedClusterIds.length;
    const hasStepCounter = config.showStepCounter && totalSteps > 0;
    const trimmedHeadline = config.headlineText.trim().slice(0, 80);
    const hasHeadline = trimmedHeadline.length > 0;

    // 2. Top HUD: Step counter + balanced headline centered at X: 540 (X: 110..970, Y: 300..448)
    this.drawTopHud(ctx, frame, totalSteps, hasStepCounter, trimmedHeadline);

    // 3. Artwork inside centered studio frame (X: 80..1000, Y: 304/360/432/464..1148)
    this.drawArtwork(ctx, artworkSurface, artworkWidth, artworkHeight, hasStepCounter, hasHeadline);

    // 4. Live palette strip (Y: 1166..1206) + subtle timeline progress bar (Y: 1226..1232)
    this.drawPaletteStrip(ctx, frame, config);
    this.drawProgressBar(ctx, frame, config);

    // 5. Preview-only platform safe-zone guides (never drawn when safeZone === 'none')
    if (safeZone !== 'none') {
      this.drawSafeZoneOverlay(ctx, safeZone);
    }

    ctx.restore();
  }

  private drawTopHud(
    ctx: Context2D,
    frame: FrameEvalState,
    totalSteps: number,
    hasStepCounter: boolean,
    trimmedHeadline: string,
  ): void {
    if (hasStepCounter) {
      const rawRevealed = Number.isFinite(frame.revealedCount)
        ? Math.trunc(frame.revealedCount)
        : 0;
      const revealed = Math.max(0, Math.min(totalSteps, rawRevealed));
      const label = `${String(revealed).padStart(2, '0')} / ${String(totalSteps).padStart(2, '0')}`;
      ctx.font = '500 22px "JetBrains Mono", ui-monospace, monospace';
      const metrics = ctx.measureText(label);
      const pillW = Math.min(TOP_HUD_MAX_WIDTH, Math.ceil(metrics.width) + 40);
      const pillH = 40;
      const pillX = Math.round(STAGE_CENTER_X - pillW * 0.5);
      const pillY = 300;

      fillRoundedRect(ctx, pillX, pillY, pillW, pillH, 20, STAGE_PALETTE.surface);
      strokeRoundedRect(ctx, pillX, pillY, pillW, pillH, 20, STAGE_PALETTE.borderSubtle, 1.5);

      ctx.fillStyle = STAGE_PALETTE.textSecondary;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, STAGE_CENTER_X, pillY + pillH * 0.5 + 1, pillW - 20);
    }

    if (!trimmedHeadline) return;

    const { lines, fontSize } = this.getWrappedHeadline(ctx, trimmedHeadline, hasStepCounter);
    if (lines.length === 0) return;

    const lineHeight = Math.round(fontSize * 1.2);
    const totalTextH = lines.length * lineHeight;
    const bandTop = hasStepCounter ? 350 : 300;
    const bandBottom = hasStepCounter ? 448 : 416;
    const startY = Math.round(
      bandTop + (bandBottom - bandTop - totalTextH) * 0.5 + lineHeight * 0.5,
    );

    ctx.font = `700 ${fontSize}px "Instrument Sans", system-ui, -apple-system, sans-serif`;
    ctx.fillStyle = STAGE_PALETTE.textPrimary;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line !== undefined) {
        ctx.fillText(line, STAGE_CENTER_X, startY + i * lineHeight, TOP_HUD_MAX_WIDTH);
      }
    }
  }

  private wrapLinesAtFontSize(
    ctx: Context2D,
    words: readonly string[],
    fontSize: number,
    maxWidth: number,
  ): { lines: string[]; truncated: boolean } {
    ctx.font = `700 ${fontSize}px "Instrument Sans", system-ui, -apple-system, sans-serif`;
    const lines: string[] = [];
    let current = '';
    let truncated = false;

    for (let i = 0; i < words.length; i++) {
      const word = words[i];
      if (!word) continue;

      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word);
        current = '';
      }

      if (lines.length === 3) {
        truncated = current.length > 0 || i < words.length - 1;
        current = '';
        break;
      }
    }

    if (current && lines.length < 3) {
      lines.push(current);
    }

    // Balance two-line headlines visually when the second line is much shorter.
    if (!truncated && lines.length === 2 && words.length >= 4) {
      const mid = Math.ceil(words.length / 2);
      const left = words.slice(0, mid).join(' ');
      const right = words.slice(mid).join(' ');
      if (ctx.measureText(left).width <= maxWidth && ctx.measureText(right).width <= maxWidth) {
        lines[0] = left;
        lines[1] = right;
      }
    }

    if (truncated && lines.length === 3) {
      const lastLine = lines[2] ?? '';
      let clipped = lastLine;
      while (clipped.length > 0 && ctx.measureText(`${clipped}\u2026`).width > maxWidth) {
        clipped = clipped.slice(0, -1).trimEnd();
      }
      lines[2] = `${clipped}\u2026`;
    }

    return { lines, truncated };
  }

  private getWrappedHeadline(
    ctx: Context2D,
    headline: string,
    hasStepCounter: boolean,
  ): { lines: string[]; fontSize: number } {
    if (headline === this.cachedHeadlineRaw && hasStepCounter === this.cachedShowStepCounter) {
      return { lines: this.cachedHeadlineLines, fontSize: this.cachedHeadlineFontSize };
    }

    const words = headline.split(/\s+/).filter(Boolean);
    const primarySize = headline.length > 48 ? 30 : 34;
    let chosenSize = primarySize;
    let wrapped = this.wrapLinesAtFontSize(ctx, words, primarySize, TOP_HUD_MAX_WIDTH);

    // When the step counter is visible, 3 lines at 34px would exceed the 98px band (350..448);
    // step down to 26px (3 * 31px = 93px) so all 3 lines stay strictly inside Y: 350..448.
    // Without the step counter, step down to 30px (3 * 36px = 108px) to stay inside Y: 300..416.
    if (hasStepCounter && wrapped.lines.length >= 3) {
      chosenSize = 26;
      wrapped = this.wrapLinesAtFontSize(ctx, words, chosenSize, TOP_HUD_MAX_WIDTH);
    } else if (!hasStepCounter && wrapped.lines.length >= 3 && primarySize > 30) {
      chosenSize = 30;
      wrapped = this.wrapLinesAtFontSize(ctx, words, chosenSize, TOP_HUD_MAX_WIDTH);
    }

    this.cachedHeadlineRaw = headline;
    this.cachedShowStepCounter = hasStepCounter;
    this.cachedHeadlineLines = wrapped.lines;
    this.cachedHeadlineFontSize = chosenSize;
    return { lines: wrapped.lines, fontSize: chosenSize };
  }

  private drawArtwork(
    ctx: Context2D,
    artworkSurface: CanvasImageSource | null,
    artworkWidth: number,
    artworkHeight: number,
    hasStepCounter: boolean,
    hasHeadline: boolean,
  ): void {
    const box = resolveArtworkBox(hasStepCounter, hasHeadline);

    if (!artworkSurface || artworkWidth <= 0 || artworkHeight <= 0) {
      fillRoundedRect(ctx, box.x, box.y, box.width, box.height, 8, STAGE_PALETTE.surface);
      strokeRoundedRect(ctx, box.x, box.y, box.width, box.height, 8, STAGE_PALETTE.borderSubtle, 2);
      return;
    }

    const rect = fitContain(artworkWidth, artworkHeight, box.x, box.y, box.width, box.height);

    ctx.fillStyle = STAGE_PALETTE.surface;
    ctx.fillRect(rect.x, rect.y, rect.width, rect.height);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(artworkSurface, rect.x, rect.y, rect.width, rect.height);

    ctx.strokeStyle = STAGE_PALETTE.borderSubtle;
    ctx.lineWidth = 2;
    ctx.strokeRect(rect.x - 1, rect.y - 1, rect.width + 2, rect.height + 2);
  }

  private drawPaletteStrip(ctx: Context2D, frame: FrameEvalState, config: PlaybackConfig): void {
    const count = config.orderedClusterIds.length;
    if (count === 0) return;

    const gap = count > 16 ? 6 : 8;
    const maxStripWidth = 860;
    const swatchW = Math.max(
      16,
      Math.min(48, Math.floor((maxStripWidth - gap * (count - 1)) / count)),
    );
    const swatchH = 36;
    const totalW = count * swatchW + (count - 1) * gap;
    const startX = Math.round(STAGE_CENTER_X - totalW * 0.5);
    const baseY = 1170;

    const rawRevealed = Number.isFinite(frame.revealedCount) ? Math.trunc(frame.revealedCount) : 0;
    const revealedCount = Math.max(0, Math.min(count, rawRevealed));
    const activeStepIndex = Number.isFinite(frame.activeStepIndex)
      ? Math.trunc(frame.activeStepIndex)
      : -1;

    for (let i = 0; i < count; i++) {
      const clusterId = config.orderedClusterIds[i];
      const alpha =
        clusterId !== undefined && clusterId >= 0 ? clamp01(frame.stepAlphas[clusterId] ?? 0) : 0;
      const isActive = i === activeStepIndex;
      const isRevealed = i < revealedCount && alpha > 0.01;
      const x = startX + i * (swatchW + gap);
      const y = isActive ? baseY - 4 : baseY;

      fillRoundedRect(ctx, x, y, swatchW, swatchH, 4, STAGE_PALETTE.surface);

      if (isRevealed && clusterId !== undefined) {
        const cluster = this.clusterById.get(clusterId);
        if (cluster) {
          ctx.save();
          ctx.globalAlpha = alpha;
          fillRoundedRect(ctx, x, y, swatchW, swatchH, 4, cluster.hex);
          ctx.restore();
        }
      }

      if (isActive) {
        strokeRoundedRect(ctx, x, y, swatchW, swatchH, 4, STAGE_PALETTE.textPrimary, 2);
      } else if (isRevealed) {
        strokeRoundedRect(ctx, x, y, swatchW, swatchH, 4, STAGE_PALETTE.swatchOutline, 1);
      } else {
        strokeRoundedRect(ctx, x, y, swatchW, swatchH, 4, STAGE_PALETTE.borderSubtle, 1.5);
      }
    }
  }

  private drawProgressBar(ctx: Context2D, frame: FrameEvalState, config: PlaybackConfig): void {
    const barW = 640;
    const barH = 6;
    const barX = Math.round(STAGE_CENTER_X - barW * 0.5);
    const barY = 1226;
    const ratio = config.totalDurationSec > 0 ? clamp01(frame.tSec / config.totalDurationSec) : 0;
    const fillW = Math.round(barW * ratio);

    fillRoundedRect(ctx, barX, barY, barW, barH, 3, STAGE_PALETTE.track);
    if (fillW > 0) {
      fillRoundedRect(ctx, barX, barY, Math.max(barH, fillW), barH, 3, STAGE_PALETTE.textSecondary);
    }
  }

  private drawSafeZoneOverlay(ctx: Context2D, preset: Exclude<SafeZonePreset, 'none'>): void {
    const inset = SAFE_ZONE_INSETS[preset];
    const safeX = inset.left;
    const safeY = inset.top;
    const safeW = STAGE_WIDTH - inset.left - inset.right;
    const safeH = STAGE_HEIGHT - inset.top - inset.bottom;

    ctx.save();
    ctx.fillStyle = STAGE_PALETTE.safeZoneMask;
    // Top unsafe band
    ctx.fillRect(0, 0, STAGE_WIDTH, safeY);
    // Bottom unsafe band
    ctx.fillRect(0, safeY + safeH, STAGE_WIDTH, STAGE_HEIGHT - (safeY + safeH));
    // Left unsafe band
    ctx.fillRect(0, safeY, safeX, safeH);
    // Right unsafe band
    ctx.fillRect(safeX + safeW, safeY, STAGE_WIDTH - (safeX + safeW), safeH);

    // Safe rectangle dashed border
    ctx.setLineDash([12, 8]);
    ctx.strokeStyle = STAGE_PALETTE.safeZoneStroke;
    ctx.lineWidth = 2;
    ctx.strokeRect(safeX, safeY, safeW, safeH);
    ctx.setLineDash([]);

    // Active preset label pill inside top-left corner of safe box
    ctx.font = '500 20px "JetBrains Mono", ui-monospace, monospace';
    const textW = Math.ceil(ctx.measureText(inset.label).width);
    const badgeW = textW + 24;
    const badgeH = 34;
    const badgeX = safeX + 12;
    const badgeY = safeY + 12;

    fillRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 6, STAGE_PALETTE.safeZoneBadgeBg);
    strokeRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 6, STAGE_PALETTE.borderStrong, 1);

    ctx.fillStyle = STAGE_PALETTE.textPrimary;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(inset.label, badgeX + 12, badgeY + badgeH * 0.5 + 1);
    ctx.restore();
  }
}
