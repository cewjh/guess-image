import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STUDIO_PREFS,
  loadPrefs,
  resetPrefs,
  savePrefs,
  STUDIO_PREFS_KEY,
} from '../../src/storage/prefs';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('studio prefs resilience', () => {
  it('handles missing or throwing localStorage safely', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
    expect(savePrefs({ defaultFps: 60 })).toEqual({
      ...DEFAULT_STUDIO_PREFS,
      defaultFps: 60,
    });
    expect(resetPrefs()).toEqual(DEFAULT_STUDIO_PREFS);

    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('Disabled', 'SecurityError');
      },
    });
    try {
      expect(() => loadPrefs()).not.toThrow();
      expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
      expect(savePrefs({ soundEnabled: false })).toEqual({
        ...DEFAULT_STUDIO_PREFS,
        soundEnabled: false,
      });
      expect(resetPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });

  it('loads, merges, saves, and resets valid preferences', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('localStorage', storage);

    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);

    const saved = savePrefs({ defaultFps: 60, safariNoticeDismissed: true });
    expect(saved).toEqual({
      defaultFps: 60,
      soundEnabled: true,
      safariNoticeDismissed: true,
    });

    expect(JSON.parse(storage.getItem(STUDIO_PREFS_KEY) ?? '{}')).toEqual(saved);
    expect(loadPrefs()).toEqual(saved);

    const updated = savePrefs({ soundEnabled: false });
    expect(updated).toEqual({
      defaultFps: 60,
      soundEnabled: false,
      safariNoticeDismissed: true,
    });

    const reset = resetPrefs();
    expect(reset).toEqual(DEFAULT_STUDIO_PREFS);
    expect(storage.getItem(STUDIO_PREFS_KEY)).toBeNull();
  });

  it('falls back to defaults on corrupt JSON or non-object payloads', () => {
    const storage = createMemoryStorage({
      [STUDIO_PREFS_KEY]: '{not-valid-json',
    });
    vi.stubGlobal('localStorage', storage);
    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);

    storage.setItem(STUDIO_PREFS_KEY, JSON.stringify([1, 2, 3]));
    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);

    storage.setItem(STUDIO_PREFS_KEY, JSON.stringify('hello'));
    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
  });

  it('normalizes invalid field values to safe defaults', () => {
    const storage = createMemoryStorage({
      [STUDIO_PREFS_KEY]: JSON.stringify({
        defaultFps: 99,
        soundEnabled: 'yes',
        safariNoticeDismissed: 1,
      }),
    });
    vi.stubGlobal('localStorage', storage);

    expect(loadPrefs()).toEqual(DEFAULT_STUDIO_PREFS);

    const merged = savePrefs({
      defaultFps: 99 as unknown as 30,
      soundEnabled: false,
    });
    expect(merged).toEqual({
      defaultFps: 30,
      soundEnabled: false,
      safariNoticeDismissed: false,
    });
  });

  it('swallows QuotaExceededError and SecurityError on savePrefs and resetPrefs', () => {
    const storage = createMemoryStorage();
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage quota exceeded', 'QuotaExceededError');
    });
    vi.spyOn(storage, 'removeItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    vi.stubGlobal('localStorage', storage);

    const saved = savePrefs({ defaultFps: 60, soundEnabled: false });
    expect(saved).toEqual({
      defaultFps: 60,
      soundEnabled: false,
      safariNoticeDismissed: false,
    });

    expect(resetPrefs()).toEqual(DEFAULT_STUDIO_PREFS);
  });
});
