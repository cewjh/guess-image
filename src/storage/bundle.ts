import { strFromU8, strToU8, unzipSync, zipSync, type Unzipped } from 'fflate';
import type { ColorCluster, PlaybackConfig } from '../engine/types';
import type { GameSessionRecord } from './db';

export const BUNDLE_FORMAT_VERSION = 1 as const;
export const MAX_IMAGE_DIMENSION = 4096;
export const MAX_BUNDLE_COMPRESSED_BYTES = 64 * 1024 * 1024;
export const MAX_MANIFEST_BYTES = 1024 * 1024;
export const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
export const MAX_LABELS_BYTES = MAX_IMAGE_DIMENSION * MAX_IMAGE_DIMENSION;

const ENTRY_MANIFEST = 'manifest.json';
const ENTRY_IMAGE = 'image.webp';
const ENTRY_LABELS = 'labels.bin';

const ENTRY_MAX_BYTES: Record<string, number> = {
  [ENTRY_MANIFEST]: MAX_MANIFEST_BYTES,
  [ENTRY_IMAGE]: MAX_IMAGE_BYTES,
  [ENTRY_LABELS]: MAX_LABELS_BYTES,
};

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export interface GuessGameManifest {
  formatVersion: 1;
  title: string;
  createdAt: number;
  width: number;
  height: number;
  clusters: ColorCluster[];
  backgroundClusterId: number;
  playback: PlaybackConfig;
}

export interface DecodedGuessGameBundle {
  manifest: GuessGameManifest;
  imageBlob: Blob;
  labelMap: Uint8Array;
}

export class GuessGameBundleError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'GuessGameBundleError';
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Number.isFinite(value);
}

function isValidNumberTuple3(
  value: unknown,
  min?: number,
  max?: number,
): value is [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) {
    return false;
  }
  for (let i = 0; i < 3; i++) {
    const item = value[i];
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      return false;
    }
    if (min !== undefined && item < min) {
      return false;
    }
    if (max !== undefined && item > max) {
      return false;
    }
  }
  return true;
}

function validateDimensions(width: unknown, height: unknown): { width: number; height: number } {
  if (
    !isFiniteInt(width) ||
    !isFiniteInt(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_IMAGE_DIMENSION ||
    height > MAX_IMAGE_DIMENSION ||
    width % 2 !== 0 ||
    height % 2 !== 0
  ) {
    throw new GuessGameBundleError(
      `Invalid dimensions (${String(width)}x${String(height)}): width and height must be positive even integers <= ${MAX_IMAGE_DIMENSION}.`,
    );
  }
  return { width, height };
}

function validateCluster(raw: unknown, index: number): ColorCluster {
  if (!isPlainRecord(raw)) {
    throw new GuessGameBundleError(`Invalid cluster at index ${index}: expected object.`);
  }

  const { id, oklab, rgb, hex, pixelCount, areaRatio, isBackground } = raw;

  if (!isFiniteInt(id) || id < 0 || id > 255) {
    throw new GuessGameBundleError(`Invalid cluster[${index}].id: expected integer 0..255.`);
  }
  if (!isValidNumberTuple3(rgb, 0, 255)) {
    throw new GuessGameBundleError(`Invalid cluster[${index}].rgb: expected [r, g, b] in 0..255.`);
  }
  if (typeof hex !== 'string' || !HEX_COLOR_RE.test(hex)) {
    throw new GuessGameBundleError(`Invalid cluster[${index}].hex: expected #RRGGBB string.`);
  }
  if (!isValidNumberTuple3(oklab)) {
    throw new GuessGameBundleError(
      `Invalid cluster[${index}].oklab: expected finite [L, a, b] tuple.`,
    );
  }
  if (!isFiniteInt(pixelCount) || pixelCount < 0) {
    throw new GuessGameBundleError(
      `Invalid cluster[${index}].pixelCount: expected non-negative integer.`,
    );
  }
  if (
    typeof areaRatio !== 'number' ||
    !Number.isFinite(areaRatio) ||
    areaRatio < 0 ||
    areaRatio > 1
  ) {
    throw new GuessGameBundleError(
      `Invalid cluster[${index}].areaRatio: expected finite number in 0..1.`,
    );
  }
  if (typeof isBackground !== 'boolean') {
    throw new GuessGameBundleError(`Invalid cluster[${index}].isBackground: expected boolean.`);
  }

  return {
    id,
    oklab: [oklab[0], oklab[1], oklab[2]],
    rgb: [rgb[0], rgb[1], rgb[2]],
    hex,
    pixelCount,
    areaRatio,
    isBackground,
  };
}

function validatePlayback(raw: unknown, validClusterIds: Set<number>): PlaybackConfig {
  if (!isPlainRecord(raw)) {
    throw new GuessGameBundleError('Invalid manifest.playback: expected object.');
  }

  const {
    curveMode,
    visualStyle,
    orderedClusterIds,
    totalDurationSec,
    finalHoldSec,
    stepTransitionSec,
    headlineText,
    showStepCounter,
    soundEnabled,
  } = raw;

  if (curveMode !== 'smart' && curveMode !== 'classic') {
    throw new GuessGameBundleError(`Invalid playback.curveMode: expected 'smart' or 'classic'.`);
  }
  if (visualStyle !== 'posterize-to-true' && visualStyle !== 'true-direct') {
    throw new GuessGameBundleError(
      `Invalid playback.visualStyle: expected 'posterize-to-true' or 'true-direct'.`,
    );
  }
  if (!Array.isArray(orderedClusterIds) || orderedClusterIds.length === 0) {
    throw new GuessGameBundleError(
      'Invalid playback.orderedClusterIds: expected non-empty array of cluster IDs.',
    );
  }

  const seenOrderIds = new Set<number>();
  const validatedOrder: number[] = [];
  for (let i = 0; i < orderedClusterIds.length; i++) {
    const cid = orderedClusterIds[i];
    if (!isFiniteInt(cid) || !validClusterIds.has(cid)) {
      throw new GuessGameBundleError(
        `Invalid playback.orderedClusterIds[${i}]: unknown cluster ID ${String(cid)}.`,
      );
    }
    if (seenOrderIds.has(cid)) {
      throw new GuessGameBundleError(
        `Invalid playback.orderedClusterIds: duplicate cluster ID ${cid}.`,
      );
    }
    seenOrderIds.add(cid);
    validatedOrder.push(cid);
  }

  if (
    typeof totalDurationSec !== 'number' ||
    !Number.isFinite(totalDurationSec) ||
    totalDurationSec <= 0
  ) {
    throw new GuessGameBundleError(
      'Invalid playback.totalDurationSec: expected positive finite number.',
    );
  }
  if (typeof finalHoldSec !== 'number' || !Number.isFinite(finalHoldSec) || finalHoldSec < 0) {
    throw new GuessGameBundleError(
      'Invalid playback.finalHoldSec: expected non-negative finite number.',
    );
  }
  if (
    typeof stepTransitionSec !== 'number' ||
    !Number.isFinite(stepTransitionSec) ||
    stepTransitionSec < 0
  ) {
    throw new GuessGameBundleError(
      'Invalid playback.stepTransitionSec: expected non-negative finite number.',
    );
  }
  if (typeof headlineText !== 'string') {
    throw new GuessGameBundleError('Invalid playback.headlineText: expected string.');
  }
  if (typeof showStepCounter !== 'boolean') {
    throw new GuessGameBundleError('Invalid playback.showStepCounter: expected boolean.');
  }
  if (typeof soundEnabled !== 'boolean') {
    throw new GuessGameBundleError('Invalid playback.soundEnabled: expected boolean.');
  }

  return {
    curveMode,
    visualStyle,
    orderedClusterIds: validatedOrder,
    totalDurationSec,
    finalHoldSec,
    stepTransitionSec,
    headlineText,
    showStepCounter,
    soundEnabled,
  };
}

function validateManifest(raw: unknown): GuessGameManifest {
  if (!isPlainRecord(raw)) {
    throw new GuessGameBundleError('Invalid manifest.json: expected JSON object.');
  }

  if (raw.formatVersion !== BUNDLE_FORMAT_VERSION) {
    throw new GuessGameBundleError(
      `Unsupported .guessgame formatVersion: ${String(raw.formatVersion)} (expected ${BUNDLE_FORMAT_VERSION}).`,
    );
  }
  if (typeof raw.title !== 'string' || raw.title.length > 200) {
    throw new GuessGameBundleError('Invalid manifest.title: expected string (<= 200 chars).');
  }
  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt) || raw.createdAt < 0) {
    throw new GuessGameBundleError('Invalid manifest.createdAt: expected non-negative timestamp.');
  }

  const { width, height } = validateDimensions(raw.width, raw.height);

  if (!Array.isArray(raw.clusters) || raw.clusters.length === 0 || raw.clusters.length > 256) {
    throw new GuessGameBundleError(
      'Invalid manifest.clusters: expected non-empty array of 1..256 clusters.',
    );
  }

  const clusterIdSet = new Set<number>();
  const clusters: ColorCluster[] = [];
  for (let i = 0; i < raw.clusters.length; i++) {
    const cluster = validateCluster(raw.clusters[i], i);
    if (clusterIdSet.has(cluster.id)) {
      throw new GuessGameBundleError(`Duplicate cluster ID ${cluster.id} in manifest.clusters.`);
    }
    clusterIdSet.add(cluster.id);
    clusters.push(cluster);
  }

  if (!isFiniteInt(raw.backgroundClusterId) || !clusterIdSet.has(raw.backgroundClusterId)) {
    throw new GuessGameBundleError(
      `Invalid manifest.backgroundClusterId: ${String(raw.backgroundClusterId)} is not in clusters.`,
    );
  }

  const playback = validatePlayback(raw.playback, clusterIdSet);

  return {
    formatVersion: BUNDLE_FORMAT_VERSION,
    title: raw.title,
    createdAt: raw.createdAt,
    width,
    height,
    clusters,
    backgroundClusterId: raw.backgroundClusterId,
    playback,
  };
}

/**
 * Encode a studio session into a portable `.guessgame` ZIP archive byte buffer.
 */
export async function encodeGuessGameBundle(
  session: Omit<GameSessionRecord, 'id' | 'updatedAt'>,
): Promise<Uint8Array<ArrayBuffer>> {
  const manifestInput: GuessGameManifest = {
    formatVersion: BUNDLE_FORMAT_VERSION,
    title: session.title,
    createdAt: session.createdAt,
    width: session.width,
    height: session.height,
    clusters: session.clusters,
    backgroundClusterId: session.backgroundClusterId,
    playback: session.playback,
  };

  const manifest = validateManifest(manifestInput);
  if (!(session.labelMap instanceof Uint8Array)) {
    throw new GuessGameBundleError('Invalid session.labelMap: expected Uint8Array.');
  }
  const expectedLabelLength = manifest.width * manifest.height;
  if (session.labelMap.byteLength !== expectedLabelLength) {
    throw new GuessGameBundleError(
      `Invalid session.labelMap length ${session.labelMap.byteLength}: expected ${expectedLabelLength}.`,
    );
  }

  const imageBuffer = await session.imageWebp.arrayBuffer();
  const imageBytes = new Uint8Array(imageBuffer);
  if (imageBytes.byteLength === 0) {
    throw new GuessGameBundleError('Invalid session.imageWebp: image blob is empty.');
  }
  if (imageBytes.byteLength > MAX_IMAGE_BYTES) {
    throw new GuessGameBundleError(
      `Image payload (${imageBytes.byteLength} bytes) exceeds maximum allowed size (${MAX_IMAGE_BYTES} bytes).`,
    );
  }

  const manifestBytes = strToU8(JSON.stringify(manifest));

  return zipSync({
    [ENTRY_MANIFEST]: [manifestBytes, { level: 6 }],
    [ENTRY_IMAGE]: [imageBytes, { level: 0 }],
    [ENTRY_LABELS]: [session.labelMap, { level: 6 }],
  });
}

/**
 * Encode a studio session into a `.guessgame` Blob suitable for download or sharing.
 */
export async function encodeGuessGameBlob(
  session: Omit<GameSessionRecord, 'id' | 'updatedAt'>,
): Promise<Blob> {
  const bytes = await encodeGuessGameBundle(session);
  return new Blob([bytes], { type: 'application/octet-stream' });
}

/**
 * Decode and strictly validate a `.guessgame` ZIP archive byte buffer.
 */
export async function decodeGuessGameBundle(bytes: Uint8Array): Promise<DecodedGuessGameBundle> {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new GuessGameBundleError('Invalid .guessgame payload: expected non-empty Uint8Array.');
  }
  if (bytes.byteLength > MAX_BUNDLE_COMPRESSED_BYTES) {
    throw new GuessGameBundleError(
      `Archive size (${bytes.byteLength} bytes) exceeds maximum allowed compressed size (${MAX_BUNDLE_COMPRESSED_BYTES} bytes).`,
    );
  }

  let entries: Unzipped;
  try {
    entries = unzipSync(bytes, {
      filter(file) {
        const cap = ENTRY_MAX_BYTES[file.name];
        if (cap === undefined) {
          throw new GuessGameBundleError(`Unexpected entry "${file.name}" in .guessgame archive.`);
        }
        if (file.originalSize > cap) {
          throw new GuessGameBundleError(
            `Archive entry "${file.name}" (${file.originalSize} bytes) exceeds size limit (${cap} bytes).`,
          );
        }
        return true;
      },
    });
  } catch (error: unknown) {
    if (error instanceof GuessGameBundleError) {
      throw error;
    }
    throw new GuessGameBundleError('Corrupted or unreadable .guessgame ZIP archive.', {
      cause: error,
    });
  }

  const manifestBytes = entries[ENTRY_MANIFEST];
  if (!manifestBytes) {
    throw new GuessGameBundleError(`Missing required archive entry "${ENTRY_MANIFEST}".`);
  }
  if (manifestBytes.byteLength > MAX_MANIFEST_BYTES) {
    throw new GuessGameBundleError(
      `Archive entry "${ENTRY_MANIFEST}" exceeds size limit (${MAX_MANIFEST_BYTES} bytes).`,
    );
  }

  const imageBytes = entries[ENTRY_IMAGE];
  if (!imageBytes) {
    throw new GuessGameBundleError(`Missing required archive entry "${ENTRY_IMAGE}".`);
  }
  if (imageBytes.byteLength === 0) {
    throw new GuessGameBundleError(`Archive entry "${ENTRY_IMAGE}" is empty.`);
  }
  if (imageBytes.byteLength > MAX_IMAGE_BYTES) {
    throw new GuessGameBundleError(
      `Archive entry "${ENTRY_IMAGE}" exceeds size limit (${MAX_IMAGE_BYTES} bytes).`,
    );
  }

  const labelBytes = entries[ENTRY_LABELS];
  if (!labelBytes) {
    throw new GuessGameBundleError(`Missing required archive entry "${ENTRY_LABELS}".`);
  }
  if (labelBytes.byteLength > MAX_LABELS_BYTES) {
    throw new GuessGameBundleError(
      `Archive entry "${ENTRY_LABELS}" exceeds size limit (${MAX_LABELS_BYTES} bytes).`,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(strFromU8(manifestBytes));
  } catch (error: unknown) {
    throw new GuessGameBundleError('Invalid JSON in manifest.json.', { cause: error });
  }

  const manifest = validateManifest(parsedJson);
  const expectedLabelLength = manifest.width * manifest.height;
  if (labelBytes.byteLength !== expectedLabelLength) {
    throw new GuessGameBundleError(
      `Label map byte length (${labelBytes.byteLength}) does not match ${manifest.width}x${manifest.height} (${expectedLabelLength} bytes).`,
    );
  }

  const imageBlob = new Blob([new Uint8Array(imageBytes)], { type: 'image/webp' });
  const labelMap = new Uint8Array(labelBytes);

  return {
    manifest,
    imageBlob,
    labelMap,
  };
}
