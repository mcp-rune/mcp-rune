/**
 * Entries partitioned by principal and addressed by a handle the store mints,
 * with a time to live, a cap per principal and a cap on principals: the
 * in-memory half of the selection and form-data stores.
 *
 * A principal of `undefined` is one partition of its own: token mode and
 * stdio serve one caller, so the process has one partition.
 *
 * Beyond `PRINCIPALS_PER_STORE` principals, writing for one more first drops
 * the expired entries, then, if still at the cap, the whole partition of the
 * principal written to least recently. That is safe: a dropped entry is
 * answered as expired, which every tool reading a store already answers, and
 * the user makes the selection or fills the form again; no handle ever
 * reaches another principal's entries, since a partition is found by its
 * principal and a handle only inside it. What it costs is that callers who
 * write often can push out an idle caller's entries before their time to live.
 */

import { randomBytes } from 'node:crypto'

/** A handle: 128 random bits, base64url. */
export function mintHandle(): string {
  return randomBytes(16).toString('base64url')
}

/**
 * How many principals one in-memory store holds entries for. Writing for one
 * more drops the partition of the principal written to least recently.
 */
export const PRINCIPALS_PER_STORE = 10_000

/**
 * A write a store refuses because it would leave an entry past one of its
 * bounds: `bound` names the constant, `limit` its value and `actual` what
 * the write would have stored. Nothing of the write is stored.
 */
export class StoreBoundError extends Error {
  readonly bound: string
  readonly limit: number
  readonly actual: number

  constructor(bound: string, limit: number, actual: number, what: string) {
    super(
      `${what}: ${bound} is ${limit}, and this write would store ${actual}. ` +
        'Nothing was stored.'
    )
    this.name = 'StoreBoundError'
    this.bound = bound
    this.limit = limit
    this.actual = actual
  }
}

/** The bytes `value` takes as JSON text, as a store over shared storage would write it. */
export function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8')
}

interface Stored<T> {
  value: T
  expiresAt: number
}

export class PrincipalEntries<T> {
  private _partitions = new Map<string | undefined, Map<string, Stored<T>>>()
  private _sweptAt = Date.now()

  private readonly _ttlMs: number
  private readonly _perPrincipal: number
  private readonly _principals: number

  constructor(ttlMs: number, perPrincipal: number, principals: number = PRINCIPALS_PER_STORE) {
    this._ttlMs = ttlMs
    this._perPrincipal = perPrincipal
    this._principals = principals
  }

  get(principal: string | undefined, handle: string): T | undefined {
    return this._live(principal)?.get(handle)?.value
  }

  list(principal: string | undefined): T[] {
    return [...(this._live(principal)?.values() ?? [])].map((stored) => stored.value)
  }

  /** Writes `value` under `handle` as the principal's newest entry, evicting the oldest beyond the cap. */
  put(principal: string | undefined, handle: string, value: T): void {
    this._sweepIfDue()
    let partition = this._live(principal)
    if (partition) {
      // The principal written to last moves to the end of the eviction order.
      this._partitions.delete(principal)
    } else {
      partition = new Map()
      this._makeRoom()
    }
    this._partitions.set(principal, partition)
    partition.delete(handle)
    partition.set(handle, { value, expiresAt: Date.now() + this._ttlMs })
    for (const oldest of partition.keys()) {
      if (partition.size <= this._perPrincipal) break
      partition.delete(oldest)
    }
  }

  delete(principal: string | undefined, handle: string): boolean {
    const partition = this._live(principal)
    if (!partition?.delete(handle)) return false
    if (partition.size === 0) this._partitions.delete(principal)
    return true
  }

  clear(principal: string | undefined): void {
    this._partitions.delete(principal)
  }

  /** At the cap on principals, drops the expired entries, then the partition written to least recently. */
  private _makeRoom(): void {
    if (this._partitions.size < this._principals) return
    for (const principal of [...this._partitions.keys()]) this._live(principal)
    for (const principal of this._partitions.keys()) {
      if (this._partitions.size < this._principals) break
      this._partitions.delete(principal)
    }
  }

  /** Once per time to live, drops the expired entries of principals that have not come back. */
  private _sweepIfDue(): void {
    const now = Date.now()
    if (now - this._sweptAt < this._ttlMs) return
    this._sweptAt = now
    for (const principal of [...this._partitions.keys()]) this._live(principal)
  }

  /** The principal's partition with its expired entries dropped; `undefined` when none is left. */
  private _live(principal: string | undefined): Map<string, Stored<T>> | undefined {
    const partition = this._partitions.get(principal)
    if (!partition) return undefined
    const now = Date.now()
    for (const [handle, stored] of partition) {
      if (stored.expiresAt <= now) partition.delete(handle)
    }
    if (partition.size > 0) return partition
    this._partitions.delete(principal)
    return undefined
  }
}
