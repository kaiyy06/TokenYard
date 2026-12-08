/**
 * A least-recently-used cache.
 *
 * new LruCache({ capacity, ttlMs?, now? })
 *   capacity  most entries kept; setting a new key when full evicts the least recently used
 *   ttlMs     optional; an entry older than this (since it was last set) counts as missing
 *   now       optional clock, () => milliseconds; defaults to Date.now
 *
 * get(key)     the value, or undefined; a hit makes the entry the most recently used
 * set(key, v)  adds or replaces; makes the entry the most recently used; returns this
 * delete(key)  true if an entry was removed
 * has(key)     like get, but does not change the order
 * size         number of live (unexpired) entries
 * keys()       keys from most to least recently used, skipping expired entries
 * onEvict      optional ({ key, value, reason }) => void, reason is "capacity" or "expired"
 */
export class LruCache {
  constructor(options) {
    throw new Error("not implemented");
  }
}
