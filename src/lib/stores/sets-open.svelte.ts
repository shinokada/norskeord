// src/lib/stores/sets-open.svelte.ts
// Which rows on /my-progress (grammar topics, vocabulary categories) have their practice sets
// open (ai-docs/implementation/grammar-practice-sets.md and vocabulary-practice-sets.md, Phase 3).
//
// Rows start collapsed on a fresh visit, even when the user has progress in them. A row the
// user opens stays open for the browser session: it survives going to another page and
// back, and a reload. A new tab or a later visit starts collapsed again.
//
// Backed by sessionStorage, which ends with the browser session and holds no personal data
// (just "1" under a key), so it is not part of parked-progress.ts and is not cleared on
// logout. Storage can be blocked or unavailable: every read and write is wrapped, and the
// rows then simply start collapsed.
//
// The state lives in an instance, not at module level: a module-level $state would be shared
// between requests on the server. The component creates one instance and calls `load()` from
// an $effect, which only runs in the browser, so the server always renders everything collapsed.

/**
 * sessionStorage key for one row, e.g. `grammar-sets-open:uttrykk:C` or
 * `vocab-sets-open:household-items:A1`. The content type keeps a grammar topic and a vocabulary
 * category with the same slug apart.
 */
export function openKeyFor(contentType: string, rowKey: string, level: string): string {
  return `${contentType}-sets-open:${rowKey}:${level}`;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function browserStorage(): StorageLike | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    // Accessing sessionStorage can throw (blocked cookies, sandboxed iframe).
    return null;
  }
}

/** True when the row was opened earlier in this browser session. Never throws. */
export function readOpenFlag(key: string, storage?: StorageLike | null): boolean {
  try {
    return (storage === undefined ? browserStorage() : storage)?.getItem(key) === '1';
  } catch {
    // Blocked storage: the row just starts collapsed.
    return false;
  }
}

/** Remembers (or forgets) that a row is open. Never throws. */
export function writeOpenFlag(key: string, open: boolean, storage?: StorageLike | null): void {
  try {
    const target = storage === undefined ? browserStorage() : storage;
    if (!target) return;
    if (open) target.setItem(key, '1');
    else target.removeItem(key);
  } catch {
    // Blocked or full storage: the toggle still works for this page view.
  }
}

export class SetsOpen {
  /** Open rows by storage key. Reactive; empty until `load()` or `toggle()`. */
  open = $state<Record<string, boolean>>({});

  // Keys already read from storage or toggled. Deliberately not reactive (and a plain object,
  // not a Set: svelte/prefer-svelte-reactivity would want a SvelteSet, which the load() effect
  // would then track). Keys are prefixed, so they cannot collide with Object.prototype names.
  #loaded: Record<string, true> = {};
  #storage: StorageLike | null | undefined;

  /** Pass a storage only in tests; by default sessionStorage is used when it is available. */
  constructor(storage?: StorageLike | null) {
    this.#storage = storage;
  }

  /**
   * Reads the remembered state for these keys. Call from the browser only (an $effect).
   * A key that was already loaded or toggled is left alone, so a click is never overwritten.
   */
  load(keys: Iterable<string>): void {
    for (const key of keys) {
      if (this.#loaded[key]) continue;
      this.#loaded[key] = true;
      if (readOpenFlag(key, this.#storage)) this.open[key] = true;
    }
  }

  isOpen(key: string): boolean {
    return this.open[key] === true;
  }

  toggle(key: string): void {
    const next = !this.isOpen(key);
    this.#loaded[key] = true;
    this.open[key] = next;
    writeOpenFlag(key, next, this.#storage);
  }
}
