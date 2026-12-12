import { describe, it, expect } from 'vitest';
import {
  dismiss,
  isDismissed,
  UPSELL_DISMISS_DAYS,
  type DismissStorage
} from './plus-upsell-dismiss';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 12, 12, 0, 0);

function memoryStorage(initial: Record<string, string> = {}): DismissStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = v;
    },
    removeItem: (k) => {
      delete data[k];
    }
  };
}

const throwing: DismissStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  }
};

describe('isDismissed', () => {
  it('is false when nothing was stored', () => {
    expect(isDismissed(memoryStorage(), 'flashcard-due', NOW)).toBe(false);
  });

  it('is true for a fresh dismissal', () => {
    const s = memoryStorage();
    dismiss(s, 'flashcard-due', NOW - DAY);
    expect(isDismissed(s, 'flashcard-due', NOW)).toBe(true);
  });

  it('is still true just inside the window and false at its end', () => {
    const s = memoryStorage();
    dismiss(s, 'k', NOW - (UPSELL_DISMISS_DAYS * DAY - 1));
    expect(isDismissed(s, 'k', NOW)).toBe(true);
    const t = memoryStorage();
    dismiss(t, 'k', NOW - UPSELL_DISMISS_DAYS * DAY);
    expect(isDismissed(t, 'k', NOW)).toBe(false);
  });

  it('removes an expired entry', () => {
    const s = memoryStorage();
    dismiss(s, 'k', NOW - 8 * DAY);
    expect(isDismissed(s, 'k', NOW)).toBe(false);
    expect(Object.keys(s.data)).toHaveLength(0);
  });

  it('treats a malformed value as not dismissed and removes it', () => {
    const s = memoryStorage({ 'plus-upsell-dismissed:k': 'yesterday' });
    expect(isDismissed(s, 'k', NOW)).toBe(false);
    expect(Object.keys(s.data)).toHaveLength(0);
  });

  it('treats a future timestamp (clock moved back) as not dismissed', () => {
    const s = memoryStorage();
    dismiss(s, 'k', NOW + 30 * DAY);
    expect(isDismissed(s, 'k', NOW)).toBe(false);
    expect(Object.keys(s.data)).toHaveLength(0);
  });

  it('keeps keys independent', () => {
    const s = memoryStorage();
    dismiss(s, 'a', NOW);
    expect(isDismissed(s, 'a', NOW)).toBe(true);
    expect(isDismissed(s, 'b', NOW)).toBe(false);
  });

  it('honours a custom window', () => {
    // Separate storages: an expired check removes the entry, so reusing one would hide the result.
    const short = memoryStorage();
    dismiss(short, 'k', NOW - 2 * DAY);
    expect(isDismissed(short, 'k', NOW, 1)).toBe(false);
    const long = memoryStorage();
    dismiss(long, 'k', NOW - 2 * DAY);
    expect(isDismissed(long, 'k', NOW, 3)).toBe(true);
  });

  it('does not throw when storage throws or is missing', () => {
    expect(isDismissed(throwing, 'k', NOW)).toBe(false);
    expect(isDismissed(null, 'k', NOW)).toBe(false);
  });
});

describe('dismiss', () => {
  it('stores the timestamp under a prefixed key', () => {
    const s = memoryStorage();
    dismiss(s, 'flashcard-due', NOW);
    expect(s.data['plus-upsell-dismissed:flashcard-due']).toBe(String(NOW));
  });

  it('does not throw when storage throws or is missing', () => {
    expect(() => dismiss(throwing, 'k', NOW)).not.toThrow();
    expect(() => dismiss(null, 'k', NOW)).not.toThrow();
  });
});
