/**
 * Entries partitioned by principal and addressed by a handle the store mints,
 * with a time to live and a cap per principal: the in-memory half of the
 * selection and form-data stores.
 *
 * A principal of `undefined` is one partition of its own: token mode and
 * stdio serve one caller, so the process has one partition.
 */

import { randomBytes } from 'node:crypto'

/** A handle: 128 random bits, base64url. */
export function mintHandle(): string {
  return randomBytes(16).toString('base64url')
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

  constructor(ttlMs: number, perPrincipal: number) {
    this._ttlMs = ttlMs
    this._perPrincipal = perPrincipal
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
    if (!partition) {
      partition = new Map()
      this._partitions.set(principal, partition)
    }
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
