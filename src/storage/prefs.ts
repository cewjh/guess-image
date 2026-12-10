import type { SafeZonePreset } from '../engine/types';

export const STUDIO_PREFS_KEY = 'studio-prefs';

export interface StudioPrefs {
  defaultSafeZone: SafeZonePreset;
  defaultFps: 30 | 60;
  soundEnabled: boolean;
  safariNoticeDismissed: boolean;
}

export const DEFAULT_STUDIO_PREFS: Readonly<StudioPrefs> = {
  defaultSafeZone: 'universal',
  defaultFps: 30,
  soundEnabled: true,
  safariNoticeDismissed: false,
};

const VALID_SAFE_ZONES = new Set<SafeZonePreset>([
  'none',
  'tiktok',
  'reels',
  'shorts',
  'universal',
]);

function isSafeZonePreset(value: unknown): value is SafeZonePreset {
  return typeof value === 'string' && VALID_SAFE_ZONES.has(value as SafeZonePreset);
}

function normalizePrefs(raw: unknown): StudioPrefs {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_STUDIO_PREFS };
  }

  const candidate = raw as Record<string, unknown>;
  return {
    defaultSafeZone: isSafeZonePreset(candidate.defaultSafeZone)
      ? candidate.defaultSafeZone
      : DEFAULT_STUDIO_PREFS.defaultSafeZone,
    defaultFps:
      candidate.defaultFps === 30 || candidate.defaultFps === 60
        ? candidate.defaultFps
        : DEFAULT_STUDIO_PREFS.defaultFps,
    soundEnabled:
      typeof candidate.soundEnabled === 'boolean'
        ? candidate.soundEnabled
        : DEFAULT_STUDIO_PREFS.soundEnabled,
    safariNoticeDismissed:
      typeof candidate.safariNoticeDismissed === 'boolean'
        ? candidate.safariNoticeDismissed
        : DEFAULT_STUDIO_PREFS.safariNoticeDismissed,
  };
}

function getStorage(): Storage | null {
  try {
    const storage = globalThis.localStorage;
    if (
      typeof storage === 'undefined' ||
      storage === null ||
      typeof storage.getItem !== 'function' ||
      typeof storage.setItem !== 'function'
    ) {
      return null;
    }
    return storage;
  } catch {
    return null;
  }
}

/**
 * Load UI preferences from `localStorage`, returning safe defaults on missing storage or invalid JSON.
 */
export function loadPrefs(): StudioPrefs {
  const storage = getStorage();
  if (!storage) {
    return { ...DEFAULT_STUDIO_PREFS };
  }

  try {
    const raw = storage.getItem(STUDIO_PREFS_KEY);
    if (!raw) {
      return { ...DEFAULT_STUDIO_PREFS };
    }
    const parsed: unknown = JSON.parse(raw);
    return normalizePrefs(parsed);
  } catch {
    return { ...DEFAULT_STUDIO_PREFS };
  }
}

/**
 * Merge and persist UI preferences to `localStorage`, swallowing storage/quota errors safely.
 */
export function savePrefs(partial: Partial<StudioPrefs>): StudioPrefs {
  const current = loadPrefs();
  const next = normalizePrefs({
    ...current,
    ...partial,
  });

  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(STUDIO_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore QuotaExceededError / SecurityError in restricted environments.
    }
  }

  return next;
}

/**
 * Clear persisted UI preferences and return defaults.
 */
export function resetPrefs(): StudioPrefs {
  const storage = getStorage();
  if (storage) {
    try {
      storage.removeItem(STUDIO_PREFS_KEY);
    } catch {
      // Ignore restricted storage errors.
    }
  }
  return { ...DEFAULT_STUDIO_PREFS };
}
