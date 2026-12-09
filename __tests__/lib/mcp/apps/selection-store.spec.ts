/**
 * The in-memory selection store
 *
 * Each stored selection gets a handle the store mints, and lives in the
 * partition of the principal that stored it: a handle is found only in its
 * own partition. An entry expires `SELECTION_TTL_MS` after it was last
 * written, and a partition keeps at most `SELECTIONS_PER_PRINCIPAL` entries,
 * dropping the one written longest ago. Without the limits, a process-wide
 * store would grow with every selection any caller ever made.
 */

import {
  IDS_PER_SELECTION,
  InMemorySelectionStore,
  SELECTION_TTL_MS,
  SELECTIONS_PER_PRINCIPAL
} from '#src/mcp/apps/lib/selection-store.js'

const ADA = 'ada'

describe('InMemorySelectionStore', () => {
  let store: InMemorySelectionStore

  beforeEach(() => {
    store = new InMemorySelectionStore()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('storing a selection', () => {
    it('answers the selection with a new handle of 128 random bits in base64url', async () => {
      const first = await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'], total: 1 })
      const second = await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'], total: 1 })

      expect(first!.selectionId).toMatch(/^[A-Za-z0-9_-]{22}$/)
      expect(second!.selectionId).not.toBe(first!.selectionId)
    })

    it('reads a selection back by its handle', async () => {
      const stored = await store.set(ADA, {
        model: 'book',
        mode: 'filter',
        filters: { status: 'reading' },
        total: 5
      })

      expect(await store.get(ADA, stored!.selectionId)).toMatchObject({
        model: 'book',
        mode: 'filter',
        filters: { status: 'reading' },
        total: 5
      })
    })

    it('defaults ids to [], filters to {}, total to 0', async () => {
      const stored = await store.set(ADA, { model: 'book', mode: 'ids' })

      expect(stored).toMatchObject({ ids: [], filters: {}, total: 0 })
    })

    it('replaces the selection a handle names', async () => {
      const { selectionId } = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!

      await store.set(ADA, { selectionId, model: 'book', mode: 'ids', ids: ['3', '4'], total: 2 })

      expect(await store.get(ADA, selectionId)).toMatchObject({ ids: ['3', '4'], total: 2 })
      expect(await store.list(ADA)).toHaveLength(1)
    })

    it('answers a write to a handle it does not hold as not found', async () => {
      expect(
        await store.set(ADA, { selectionId: 'unknown', model: 'book', mode: 'ids', ids: ['1'] })
      ).toBeUndefined()
      expect(await store.list(ADA)).toEqual([])
    })
  })

  describe('partitions', () => {
    it('lists only the selections of the principal asking', async () => {
      await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] })
      await store.set('grace', { model: 'book', mode: 'ids', ids: ['2'] })

      expect((await store.list(ADA)).map((s) => s.ids)).toEqual([['1']])
    })

    it("finds no selection by another principal's handle, and changes nothing through it", async () => {
      const { selectionId } = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!

      expect(await store.get('grace', selectionId)).toBeUndefined()
      expect(await store.removeIds('grace', selectionId, ['1'])).toBeUndefined()
      expect(await store.delete('grace', selectionId)).toBe(false)
      await store.clear('grace')

      expect(await store.get(ADA, selectionId)).toMatchObject({ ids: ['1'] })
    })

    it('keeps one partition for callers without a principal', async () => {
      const { selectionId } = (await store.set(undefined, {
        model: 'book',
        mode: 'ids',
        ids: ['1']
      }))!

      expect(await store.get(undefined, selectionId)).toMatchObject({ ids: ['1'] })
      expect(await store.get(ADA, selectionId)).toBeUndefined()
    })
  })

  describe('limits', () => {
    it('a selection expires after its time to live', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { selectionId } = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!

      vi.advanceTimersByTime(SELECTION_TTL_MS - 1)
      expect(await store.get(ADA, selectionId)).toBeDefined()

      vi.advanceTimersByTime(1)
      expect(await store.get(ADA, selectionId)).toBeUndefined()
      expect(await store.list(ADA)).toEqual([])
    })

    it('a write restarts the time to live', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { selectionId } = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!

      vi.advanceTimersByTime(SELECTION_TTL_MS - 1)
      await store.set(ADA, { selectionId, model: 'book', mode: 'ids', ids: ['2'], strategy: 'add' })
      vi.advanceTimersByTime(SELECTION_TTL_MS - 1)

      expect(await store.get(ADA, selectionId)).toMatchObject({ ids: ['1', '2'] })
    })

    it("a principal's oldest selection is evicted beyond the cap", async () => {
      const handles: string[] = []
      for (let i = 0; i <= SELECTIONS_PER_PRINCIPAL; i++) {
        const stored = await store.set(ADA, { model: 'book', mode: 'ids', ids: [String(i)] })
        handles.push(stored!.selectionId)
      }
      await store.set('grace', { model: 'book', mode: 'ids', ids: ['g'] })

      expect(await store.list(ADA)).toHaveLength(SELECTIONS_PER_PRINCIPAL)
      expect(await store.get(ADA, handles[0])).toBeUndefined()
      expect(await store.get(ADA, handles[1])).toMatchObject({ ids: ['1'] })
      expect(await store.list('grace')).toHaveLength(1)
    })
  })

  describe('the IDs one selection holds', () => {
    const idsFrom = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => String(start + i))

    it('an add past the bound is refused and leaves the selection as it was', async () => {
      const { selectionId } = (await store.set(ADA, {
        model: 'book',
        mode: 'ids',
        ids: idsFrom(0, IDS_PER_SELECTION - 1)
      }))!

      await expect(
        store.set(ADA, {
          selectionId,
          model: 'book',
          mode: 'ids',
          ids: idsFrom(IDS_PER_SELECTION, 2),
          strategy: 'add'
        })
      ).rejects.toThrow(`at most ${IDS_PER_SELECTION} IDs`)
      expect((await store.get(ADA, selectionId))!.ids).toHaveLength(IDS_PER_SELECTION - 1)
    })

    it('a selection of more IDs than the bound is refused', async () => {
      await expect(
        store.set(ADA, { model: 'book', mode: 'ids', ids: idsFrom(0, IDS_PER_SELECTION + 1) })
      ).rejects.toThrow(/Select the records as a filter/)
      expect(await store.list(ADA)).toEqual([])
    })

    it('a selection may hold exactly the bound', async () => {
      const stored = await store.set(ADA, {
        model: 'book',
        mode: 'ids',
        ids: idsFrom(0, IDS_PER_SELECTION)
      })

      expect(stored!.ids).toHaveLength(IDS_PER_SELECTION)
    })
  })

  describe("adding to a selection (strategy 'add')", () => {
    it('unions the IDs with the selection the handle names', async () => {
      const { selectionId } = (await store.set(ADA, {
        model: 'book',
        mode: 'ids',
        ids: ['1', '2']
      }))!

      const merged = await store.set(ADA, {
        selectionId,
        model: 'book',
        mode: 'ids',
        ids: ['2', '3'],
        strategy: 'add'
      })

      expect(merged).toMatchObject({ selectionId, mode: 'ids', ids: ['1', '2', '3'], total: 3 })
    })

    it('starts a new selection when no handle is given', async () => {
      const seeded = await store.set(ADA, {
        model: 'book',
        mode: 'ids',
        ids: ['1', '2'],
        strategy: 'add'
      })

      expect(seeded).toMatchObject({ ids: ['1', '2'], total: 2 })
    })

    it('refuses a selection of another model', async () => {
      const { selectionId } = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!

      await expect(
        store.set(ADA, { selectionId, model: 'author', mode: 'ids', ids: ['2'], strategy: 'add' })
      ).rejects.toThrow(/book/)
    })

    it('refuses a filter-mode submission', async () => {
      await expect(
        store.set(ADA, {
          model: 'book',
          mode: 'filter',
          filters: { status: 'reading' },
          strategy: 'add'
        })
      ).rejects.toThrow(/filter-mode/i)
    })

    it('refuses to add to a filter-mode selection', async () => {
      const { selectionId } = (await store.set(ADA, {
        model: 'book',
        mode: 'filter',
        filters: { status: 'reading' },
        total: 5
      }))!

      await expect(
        store.set(ADA, { selectionId, model: 'book', mode: 'ids', ids: ['1'], strategy: 'add' })
      ).rejects.toThrow(/filter-mode/i)
    })
  })

  describe('removing IDs', () => {
    it('drops the given IDs from an ids-mode selection', async () => {
      const { selectionId } = (await store.set(ADA, {
        model: 'book',
        mode: 'ids',
        ids: ['1', '2', '3']
      }))!

      expect(await store.removeIds(ADA, selectionId, ['2'])).toMatchObject({
        ids: ['1', '3'],
        total: 2
      })
    })

    it('deletes the selection when every ID is removed', async () => {
      const { selectionId } = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!

      expect(await store.removeIds(ADA, selectionId, ['1'])).toBeNull()
      expect(await store.get(ADA, selectionId)).toBeUndefined()
    })

    it('leaves a filter-mode selection as it is', async () => {
      const { selectionId } = (await store.set(ADA, {
        model: 'book',
        mode: 'filter',
        filters: { status: 'reading' },
        total: 5
      }))!

      expect(await store.removeIds(ADA, selectionId, ['1'])).toMatchObject({
        mode: 'filter',
        filters: { status: 'reading' }
      })
    })
  })

  describe('deleting and clearing', () => {
    it('deletes one selection by its handle', async () => {
      const kept = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] }))!
      const dropped = (await store.set(ADA, { model: 'book', mode: 'ids', ids: ['2'] }))!

      expect(await store.delete(ADA, dropped.selectionId)).toBe(true)
      expect((await store.list(ADA)).map((s) => s.selectionId)).toEqual([kept.selectionId])
    })

    it("clears every selection of the principal and no one else's", async () => {
      await store.set(ADA, { model: 'book', mode: 'ids', ids: ['1'] })
      await store.set('grace', { model: 'book', mode: 'ids', ids: ['2'] })

      await store.clear(ADA)

      expect(await store.list(ADA)).toEqual([])
      expect(await store.list('grace')).toHaveLength(1)
    })
  })
})
