import type { CatalogCache, CatalogCacheEntry } from "../../src/catalog.js";

/** How `read` behaves: resolve the stored value, reject, or throw before returning a promise. */
export type FakeCacheReadMode = "resolve" | "reject" | "throw";

export interface FakeCatalogCacheOptions {
  /** What `read` resolves; any value, so tests can hand the loader garbage. Default `null`. */
  readonly entry?: unknown;
  readonly read?: FakeCacheReadMode;
  /** When true, `write` logs the entry, then rejects and keeps the stored value unchanged. */
  readonly rejectWrite?: boolean;
}

/** In-memory `CatalogCache` that counts reads and logs every write in order. */
export class FakeCatalogCache implements CatalogCache {
  readonly writes: CatalogCacheEntry[] = [];
  reads = 0;
  #entry: unknown;
  readonly #readMode: FakeCacheReadMode;
  readonly #rejectWrite: boolean;

  constructor(options: FakeCatalogCacheOptions = {}) {
    // `"entry" in` keeps an explicit `undefined`, a garbage value of its own.
    this.#entry = "entry" in options ? options.entry : null;
    this.#readMode = options.read ?? "resolve";
    this.#rejectWrite = options.rejectWrite ?? false;
  }

  /** The value the next `read` resolves. */
  get entry(): unknown {
    return this.#entry;
  }

  read(): Promise<CatalogCacheEntry | null> {
    this.reads += 1;
    if (this.#readMode === "throw") throw new Error("fake-catalog-cache: read threw");
    if (this.#readMode === "reject") {
      return Promise.reject(new Error("fake-catalog-cache: read rejected"));
    }
    // The port is caller code: the loader must check whatever it resolves.
    return Promise.resolve(this.#entry as CatalogCacheEntry | null);
  }

  write(entry: CatalogCacheEntry): Promise<void> {
    this.writes.push(entry);
    if (this.#rejectWrite) return Promise.reject(new Error("fake-catalog-cache: write rejected"));
    this.#entry = entry;
    return Promise.resolve();
  }
}

/** A cache object with no `read` function (caller code gone wrong); logs writes. */
export function cacheWithoutRead(writes: CatalogCacheEntry[] = []): CatalogCache {
  const partial = {
    write(entry: CatalogCacheEntry): Promise<void> {
      writes.push(entry);
      return Promise.resolve();
    },
  };
  return partial as unknown as CatalogCache;
}
