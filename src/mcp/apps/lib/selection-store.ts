/**
 * The selection store: record selections a view stores for later tool calls.
 *
 * A selection outlives the request that stored it, and a later request may
 * reach another server build, so the store lives once per process: the
 * `AppRegistry` holds it and hands it to every app tool's context with the
 * caller's `principal`. Each stored selection gets a `selectionId` the store
 * mints, which the tools take as an argument; a selection is found only by
 * the principal that stored it.
 *
 * `InMemorySelectionStore` is the default. A deployer running several nodes
 * implements `SelectionStore` over shared storage and passes it as the
 * `selectionStore` option of `AppRegistry` (or `createDefaultAppRegistry`),
 * keeping the same rules: handles of 128 random bits, one partition per
 * principal, entries dropped `SELECTION_TTL_MS` after their last write and
 * beyond `SELECTIONS_PER_PRINCIPAL`, oldest first, and no selection holding
 * more than `IDS_PER_SELECTION` IDs. A filter-mode selection keeps the text
 * `query` it was stored with beside its filters, since together they name the
 * records the user saw, and its `total`, the count the user selected; a
 * `total` of 0 means the selection was stored without one.
 *
 * Each `set()` call accepts a `strategy`:
 *   - `'replace'` (default): store the selection under a new handle, or over
 *     the one `selectionId` names.
 *   - `'add'`: union the IDs with the selection `selectionId` names. Filter
 *     mode is refused on either side, because a predicate and an ID list
 *     cannot be merged losslessly.
 */

import { mintHandle, PrincipalEntries } from './principal-entries.js'

/** How long a selection lives after its last write. */
export const SELECTION_TTL_MS = 30 * 60 * 1000

/** How many selections one principal holds; storing one more drops the oldest. */
export const SELECTIONS_PER_PRINCIPAL = 100

/**
 * How many IDs one selection holds. A write that would leave more is refused
 * with `SelectionSizeError` and leaves the selection as it was; a larger set
 * of records is selected as a filter.
 */
export const IDS_PER_SELECTION = 10_000

export interface SelectionEntry {
  selectionId: string
  model: string
  mode: string
  ids: string[]
  filters: Record<string, unknown>
  /** The text query a filter-mode selection was made under, with its filters. */
  query?: string
  total: number
  createdAt: number
}

export type SelectionStrategy = 'replace' | 'add'

export interface SelectionInput {
  /** The selection to replace or add to; omitted, a new selection is stored. */
  selectionId?: string
  model: string
  mode: string
  ids?: string[]
  filters?: Record<string, unknown>
  /** The text query of a filter-mode selection; ignored in ids mode. */
  query?: string
  total?: number
  strategy?: SelectionStrategy
}

export class SelectionMergeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SelectionMergeError'
  }
}

export class SelectionSizeError extends Error {
  constructor(count: number) {
    super(
      `A selection holds at most ${IDS_PER_SELECTION} IDs; this one would hold ${count}. ` +
        'Select the records as a filter instead.'
    )
    this.name = 'SelectionSizeError'
  }
}

/**
 * Every method takes the caller's principal (`undefined` in token mode and
 * over stdio) and answers only from that principal's selections.
 */
export interface SelectionStore {
  /**
   * Stores a selection and answers it with its `selectionId`; `undefined`
   * when `input.selectionId` names no selection of the principal. Rejects
   * with `SelectionMergeError` when an `'add'` cannot be merged, and with
   * `SelectionSizeError` when the selection would hold more than
   * `IDS_PER_SELECTION` IDs.
   */
  set(principal: string | undefined, input: SelectionInput): Promise<SelectionEntry | undefined>
  get(principal: string | undefined, selectionId: string): Promise<SelectionEntry | undefined>
  /** The principal's live selections, oldest first. */
  list(principal: string | undefined): Promise<SelectionEntry[]>
  /**
   * Drops `ids` from an ids-mode selection, leaving a filter-mode one as it
   * is. Answers the resulting selection, `null` when no ID was left and the
   * selection was deleted, `undefined` when none was found.
   */
  removeIds(
    principal: string | undefined,
    selectionId: string,
    ids: string[]
  ): Promise<SelectionEntry | null | undefined>
  /** Deletes one selection; `false` when none was found. */
  delete(principal: string | undefined, selectionId: string): Promise<boolean>
  /** Deletes every selection of the principal. */
  clear(principal: string | undefined): Promise<void>
}

export class InMemorySelectionStore implements SelectionStore {
  private _entries = new PrincipalEntries<SelectionEntry>(
    SELECTION_TTL_MS,
    SELECTIONS_PER_PRINCIPAL
  )

  async set(
    principal: string | undefined,
    { selectionId, model, mode, ids, filters, query, total, strategy = 'replace' }: SelectionInput
  ): Promise<SelectionEntry | undefined> {
    const existing = selectionId ? this._entries.get(principal, selectionId) : undefined
    if (selectionId && !existing) return undefined
    const handle = selectionId ?? mintHandle()
    if ((ids?.length ?? 0) > IDS_PER_SELECTION) throw new SelectionSizeError(ids!.length)

    if (strategy === 'add') {
      if (mode !== 'ids') {
        throw new SelectionMergeError(
          `Cannot add a filter-mode submission to a selection of "${model}". ` +
            `Filter-mode and add-strategy are mutually exclusive — use replace, ` +
            `or materialize the filter to IDs first via materialize_selection.`
        )
      }
      if (existing && existing.mode !== 'ids') {
        throw new SelectionMergeError(
          `Cannot add to a filter-mode selection of "${existing.model}". ` +
            `The existing selection is a predicate; materialize it first via materialize_selection ` +
            `or use replace.`
        )
      }
      if (existing && existing.model !== model) {
        throw new SelectionMergeError(
          `Cannot add ${model} records to a selection of "${existing.model}".`
        )
      }
      const union = new Set<string>(existing?.ids ?? [])
      for (const id of ids ?? []) union.add(String(id))
      if (union.size > IDS_PER_SELECTION) throw new SelectionSizeError(union.size)
      return this._put(principal, {
        selectionId: handle,
        model,
        mode: 'ids',
        ids: Array.from(union),
        filters: {},
        total: union.size,
        createdAt: Date.now()
      })
    }

    return this._put(principal, {
      selectionId: handle,
      model,
      mode,
      ids: ids ?? [],
      filters: filters ?? {},
      ...(mode === 'filter' && query ? { query } : {}),
      total: total ?? 0,
      createdAt: Date.now()
    })
  }

  async get(
    principal: string | undefined,
    selectionId: string
  ): Promise<SelectionEntry | undefined> {
    return this._entries.get(principal, selectionId)
  }

  async list(principal: string | undefined): Promise<SelectionEntry[]> {
    return this._entries.list(principal)
  }

  async removeIds(
    principal: string | undefined,
    selectionId: string,
    ids: string[]
  ): Promise<SelectionEntry | null | undefined> {
    const existing = this._entries.get(principal, selectionId)
    if (!existing) return undefined
    if (existing.mode !== 'ids') return existing

    const drop = new Set(ids.map(String))
    const remaining = existing.ids.filter((id) => !drop.has(String(id)))
    if (remaining.length === 0) {
      this._entries.delete(principal, selectionId)
      return null
    }
    return this._put(principal, {
      ...existing,
      ids: remaining,
      total: remaining.length,
      createdAt: Date.now()
    })
  }

  async delete(principal: string | undefined, selectionId: string): Promise<boolean> {
    return this._entries.delete(principal, selectionId)
  }

  async clear(principal: string | undefined): Promise<void> {
    this._entries.clear(principal)
  }

  private _put(principal: string | undefined, entry: SelectionEntry): SelectionEntry {
    this._entries.put(principal, entry.selectionId, entry)
    return entry
  }
}
