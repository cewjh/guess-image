import { describe, expect, it } from 'vitest';
import type { ColorCluster, FrameEvalState, PlaybackConfig } from '../../src/engine/types';
import {
  resolveArtworkBox,
  STAGE_CENTER_X,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  StageComposer,
} from '../../src/render/stage-composer';

interface DrawImageCall {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

interface FillTextCall {
  text: string;
  x: number;
  y: number;
}

function createMock2DContext() {
  const drawImageCalls: DrawImageCall[] = [];
  const fillTextCalls: FillTextCall[] = [];
  const setLineDashCalls: number[][] = [];

  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    save: () => {},
    restore: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    arcTo: () => {},
    roundRect: () => {},
    fill: () => {},
    stroke: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    setLineDash: (segments: number[]) => {
      setLineDashCalls.push([...segments]);
    },
    measureText: (text: string) => ({ width: text.length * 14 }),
    fillText: (text: string, x: number, y: number) => {
      fillTextCalls.push({ text, x, y });
    },
    drawImage: (_img: CanvasImageSource, dx: number, dy: number, dw: number, dh: number) => {
      drawImageCalls.push({ dx, dy, dw, dh });
    },
  };

  const canvas = {
    width: STAGE_WIDTH,
    height: STAGE_HEIGHT,
    getContext: (type: string) => (type === '2d' ? ctx : null),
  } as unknown as HTMLCanvasElement;

  return { canvas, drawImageCalls, fillTextCalls, setLineDashCalls };
}

function createFixtures(overrides: Partial<PlaybackConfig> = {}): {
  clusters: ColorCluster[];
  frame: FrameEvalState;
  config: PlaybackConfig;
} {
  const clusters: ColorCluster[] = [
    {
      id: 0,
      oklab: [0.4, 0.05, 0.05],
      rgb: [120, 90, 80],
      hex: '#785A50',
      pixelCount: 100,
      areaRatio: 0.25,
      isBackground: false,
    },
    {
      id: 1,
      oklab: [0.6, -0.02, 0.04],
      rgb: [150, 160, 140],
      hex: '#96A08C',
      pixelCount: 100,
      areaRatio: 0.25,
      isBackground: false,
    },
    {
      id: 2,
      oklab: [0.7, 0.01, -0.03],
      rgb: [170, 175, 190],
      hex: '#AAAFBE',
      pixelCount: 100,
      areaRatio: 0.25,
      isBackground: false,
    },
    {
      id: 3,
      oklab: [0.85, 0, 0],
      rgb: [220, 220, 220],
      hex: '#DCDCDC',
      pixelCount: 100,
      areaRatio: 0.25,
      isBackground: true,
    },
  ];

  const frame: FrameEvalState = {
    tSec: 4.5,
    activeStepIndex: 1,
    revealedCount: 2,
    stepAlphas: new Float32Array([1, 0.85, 0, 0]),
    trueColorBlend: 0,
  };

  const config: PlaybackConfig = {
    curveMode: 'smart',
    visualStyle: 'posterize-to-true',
    orderedClusterIds: [0, 1, 2, 3],
    totalDurationSec: 18,
    finalHoldSec: 2,
    stepTransitionSec: 0.28,
    headlineText: '',
    showStepCounter: true,
    soundEnabled: true,
    ...overrides,
  };

  return { clusters, frame, config };
}

describe('stage-composer layout', () => {
  it('centers STAGE_CENTER_X at 540 for 1080x1920 stage', () => {
    expect(STAGE_WIDTH).toBe(1080);
    expect(STAGE_HEIGHT).toBe(1920);
    expect(STAGE_CENTER_X).toBe(540);
  });

  it('resolves centered artwork boxes within Y: 288..1248 and removes dead headline gap', () => {
    const noHud = resolveArtworkBox(false, false);
    const counterOnly = resolveArtworkBox(true, false);
    const headlineOnly = resolveArtworkBox(false, true);
    const both = resolveArtworkBox(true, true);

    for (const box of [noHud, counterOnly, headlineOnly, both]) {
      expect(box.x + box.width / 2).toBe(STAGE_CENTER_X);
      expect(box.y).toBeGreaterThanOrEqual(288);
      expect(box.y + box.height).toBeLessThanOrEqual(1248);
    }

    // Without a headline, counter-only starts higher and gives artwork more vertical space
    expect(counterOnly.y).toBeLessThan(both.y);
    expect(counterOnly.height).toBeGreaterThan(both.height);

    // Strictly decreasing height as more top HUD bands are occupied
    expect(noHud.height).toBeGreaterThan(counterOnly.height);
    expect(counterOnly.height).toBeGreaterThan(headlineOnly.height);
    expect(headlineOnly.height).toBeGreaterThan(both.height);
  });

  it('centers portrait, square, and landscape artworks at X=540', () => {
    const mockSurface = {} as CanvasImageSource;
    const sizes: Array<[number, number]> = [
      [600, 800],
      [800, 800],
      [1200, 800],
    ];

    for (const [w, h] of sizes) {
      const { canvas, drawImageCalls } = createMock2DContext();
      const composer = new StageComposer(canvas);
      const { clusters, frame, config } = createFixtures({ headlineText: 'Hangi Resim?' });
      composer.setClusters(clusters);

      composer.compose(mockSurface, w, h, frame, config, 'none');

      expect(drawImageCalls).toHaveLength(1);
      const call = drawImageCalls[0]!;
      const centerX = call.dx + call.dw / 2;
      expect(Math.abs(centerX - STAGE_CENTER_X)).toBeLessThanOrEqual(1);
    }
  });

  it('centers step counter and headline text at X=540 and omits safe-zone overlay when none', () => {
    const mockSurface = {} as CanvasImageSource;
    const { canvas, fillTextCalls, setLineDashCalls } = createMock2DContext();
    const composer = new StageComposer(canvas);
    const { clusters, frame, config } = createFixtures({
      showStepCounter: true,
      headlineText: 'Renkleri Tahmin Et',
    });
    composer.setClusters(clusters);

    composer.compose(mockSurface, 600, 800, frame, config, 'none');

    const counterCall = fillTextCalls.find((c) => c.text === '02 / 04');
    const headlineCall = fillTextCalls.find((c) => c.text.includes('Renkleri'));
    expect(counterCall).toBeDefined();
    expect(counterCall!.x).toBe(STAGE_CENTER_X);
    expect(headlineCall).toBeDefined();
    expect(headlineCall!.x).toBe(STAGE_CENTER_X);
    expect(setLineDashCalls).toHaveLength(0);
  });

  it('draws dashed safe-zone overlay and badge only in preview presets', () => {
    const mockSurface = {} as CanvasImageSource;
    const { canvas, fillTextCalls, setLineDashCalls } = createMock2DContext();
    const composer = new StageComposer(canvas);
    const { clusters, frame, config } = createFixtures();
    composer.setClusters(clusters);

    composer.compose(mockSurface, 600, 800, frame, config, 'reels');

    expect(setLineDashCalls.length).toBeGreaterThanOrEqual(2);
    expect(setLineDashCalls[0]).toEqual([12, 8]);
    expect(fillTextCalls.some((c) => c.text === 'Reels Safe-Zone')).toBe(true);
  });
});
