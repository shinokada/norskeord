/**
 * Remembers that someone dismissed a Plus upsell box, for a fixed number of days.
 * Pure functions over a Storage-like object so they can be unit tested; the component passes
 * `localStorage` (or null when storage is blocked). Nothing here ever throws.
 */

export const UPSELL_DISMISS_DAYS = 7;

const KEY_PREFIX = 'plus-upsell-dismissed:';
const DAY_MS = 24 * 60 * 60 * 1000;

export type DismissStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * True while a dismissal is still within its window. An expired, malformed or future-dated
 * (clock changed) value counts as "not dismissed" and is removed.
 */
export function isDismissed(
  storage: DismissStorage | null,
  key: string,
  now: number,
  days: number = UPSELL_DISMISS_DAYS
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(KEY_PREFIX + key);
    if (raw === null) return false;
    const at = Number(raw);
    if (!Number.isFinite(at) || at > now || now - at >= days * DAY_MS) {
      storage.removeItem(KEY_PREFIX + key);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/** Records a dismissal at `now`. Storage that is blocked or full is ignored. */
export function dismiss(storage: DismissStorage | null, key: string, now: number): void {
  if (!storage) return;
  try {
    storage.setItem(KEY_PREFIX + key, String(now));
  } catch {
    // storage blocked or full — the box comes back next visit, harmless
  }
}
