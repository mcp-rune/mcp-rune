/**
 * A memo that keeps at most `limit` values: a value used again moves to the
 * end, and deriving one past the limit drops the one used least recently,
 * which the next request needing it derives again.
 */
export class BoundedMemo<K, V> {
  private _entries = new Map<K, V>()
  private readonly _limit: number

  constructor(limit: number) {
    this._limit = limit
  }

  /** The value kept for `key`, or the one `derive` answers, kept from then on. */
  get(key: K, derive: () => V): V {
    if (this._entries.has(key)) {
      const kept = this._entries.get(key) as V
      this._entries.delete(key)
      this._entries.set(key, kept)
      return kept
    }
    const value = derive()
    this._entries.set(key, value)
    for (const oldest of this._entries.keys()) {
      if (this._entries.size <= this._limit) break
      this._entries.delete(oldest)
    }
    return value
  }

  get size(): number {
    return this._entries.size
  }

  clear(): void {
    this._entries.clear()
  }
}
