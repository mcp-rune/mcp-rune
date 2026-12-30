import {
  IDS_PER_SELECTION,
  InMemorySelectionStore
} from '../../../../src/mcp/apps/lib/selection-store.js'
import { createSelectionTools } from '../../../../src/mcp/apps/lib/selection-tools.js'
import { createInMemoryDataLayer } from '../../../../src/mcp/data-layer/stub.js'

// ─── Fixtures ───────────────────────────────────────────────────────────────

const resourceUri = 'app://find-model-app'
const modelNames = ['activity', 'contact', 'deal']
const getHtml = () => '<html></html>'
const principal = 'ada'

function parse(result) {
  return JSON.parse(result.content[0].text)
}

/** The filter checks of a data layer that accepts every filter as it is. */
const acceptingFilters = {
  normalizeFilters: (_model, filters) => filters,
  validateFilters: () => ({ valid: true })
}

async function stored(selectionStore, input) {
  return (await selectionStore.set(principal, input)).selectionId
}

describe('createSelectionTools', () => {
  let tools, selectTool, getSelectionTool, addTool, removeTool, clearTool, materializeTool

  beforeEach(() => {
    tools = createSelectionTools('select_search_records', resourceUri, modelNames, { getHtml })
    selectTool = tools[0]
    getSelectionTool = tools.find((t) => t.toolName === 'get_selection')
    addTool = tools.find((t) => t.toolName === 'add_to_selection')
    removeTool = tools.find((t) => t.toolName === 'remove_from_selection')
    clearTool = tools.find((t) => t.toolName === 'clear_selection')
    materializeTool = tools.find((t) => t.toolName === 'materialize_selection')
  })

  it('returns the per-app select tool plus the five shared model-visible tools', () => {
    expect(tools).toHaveLength(6)
    expect(selectTool.toolName).toBe('select_search_records')
    expect(getSelectionTool).toBeDefined()
    expect(addTool).toBeDefined()
    expect(removeTool).toBeDefined()
    expect(clearTool).toBeDefined()
    expect(materializeTool).toBeDefined()
  })

  describe('select tool', () => {
    it('has correct toolName', () => {
      expect(selectTool.toolName).toBe('select_search_records')
    })

    it('has correct resourceUri', () => {
      expect(selectTool.resourceUri).toBe(resourceUri)
    })

    it('has visibility app-only', () => {
      expect(selectTool.visibility).toEqual(['app'])
    })

    it('does not need auth', () => {
      expect(selectTool.needsAuth).toBe(false)
    })

    it('has getHtml function', () => {
      expect(selectTool.getHtml).toBe(getHtml)
    })

    it('stores the selection and answers its handle', async () => {
      const selectionStore = new InMemorySelectionStore()
      const args = { model: 'activity', mode: 'ids', ids: ['1', '2'], total: 2 }

      const parsed = parse(await selectTool.handleToolCall(args, { selectionStore, principal }))

      expect(parsed.ok).toBe(true)
      expect(parsed.selection).toMatchObject({ model: 'activity', mode: 'ids', ids: ['1', '2'] })
      expect(parsed.message).toContain(parsed.selection.selectionId)
      expect(await selectionStore.get(principal, parsed.selection.selectionId)).toBeDefined()
    })

    it('replaces the selection a handle names', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['1']
      })

      const parsed = parse(
        await selectTool.handleToolCall(
          { selectionId, model: 'activity', mode: 'ids', ids: ['2'], total: 1 },
          { selectionStore, principal }
        )
      )

      expect(parsed.selection).toMatchObject({ selectionId, ids: ['2'] })
    })

    it('answers a handle the caller does not hold as not found', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['1']
      })

      const result = await selectTool.handleToolCall(
        { selectionId, model: 'activity', mode: 'ids', ids: ['2'] },
        { selectionStore, principal: 'grace' }
      )

      expect(result.isError).toBe(true)
      expect(parse(result).error).toMatch(/not found/)
    })

    it('returns error when no selectionStore', async () => {
      const result = await selectTool.handleToolCall({ model: 'activity', mode: 'ids' })
      expect(parse(result).error).toBe('Selection store not available')
    })

    it('returns error when selectionStore is undefined in context', async () => {
      const result = await selectTool.handleToolCall({ model: 'activity', mode: 'ids' }, {})
      expect(parse(result).error).toBe('Selection store not available')
    })
  })

  describe('selection flow contract', () => {
    it('select tools are app-only (LLM cannot call)', () => {
      expect(selectTool.visibility).toEqual(['app'])
    })

    it('get_selection is model-only (LLM can call, app cannot)', () => {
      expect(getSelectionTool.visibility).toEqual(['model'])
    })

    it('get_selection description instructs LLM to call first for "selected" records', () => {
      expect(getSelectionTool.toolDescription).toMatch(/FIRST/)
      expect(getSelectionTool.toolDescription).toMatch(/selected/)
      expect(getSelectionTool.toolDescription).toMatch(/bulk_action_models/)
    })
  })

  describe('get_selection tool', () => {
    it('has correct toolName', () => {
      expect(getSelectionTool.toolName).toBe('get_selection')
    })

    it('has visibility model-only', () => {
      expect(getSelectionTool.visibility).toEqual(['model'])
    })

    it('does not need auth', () => {
      expect(getSelectionTool.needsAuth).toBe(false)
    })

    it('does not have getHtml', () => {
      expect(getSelectionTool.getHtml).toBeUndefined()
    })

    it('does not have resourceUri', () => {
      expect(getSelectionTool.resourceUri).toBeUndefined()
    })

    it('returns the selection a handle names', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['1'],
        total: 1
      })

      const parsed = parse(
        await getSelectionTool.handleToolCall({ selectionId }, { selectionStore, principal })
      )

      expect(parsed.selection).toMatchObject({ selectionId, model: 'activity', ids: ['1'] })
    })

    it('answers an unknown handle as not found', async () => {
      const selectionStore = new InMemorySelectionStore()

      const result = await getSelectionTool.handleToolCall(
        { selectionId: 'unknown' },
        { selectionStore, principal }
      )

      expect(result.isError).toBe(true)
      expect(parse(result).error).toMatch(/Selection unknown was not found/)
    })

    it("lists the caller's live selections when the handle is omitted", async () => {
      const selectionStore = new InMemorySelectionStore()
      await stored(selectionStore, { model: 'activity', mode: 'ids', ids: ['1'], total: 1 })
      await stored(selectionStore, {
        model: 'contact',
        mode: 'filter',
        filters: { city: 'NY' },
        total: 5
      })
      await selectionStore.set('grace', { model: 'deal', mode: 'ids', ids: ['9'] })

      const parsed = parse(await getSelectionTool.handleToolCall({}, { selectionStore, principal }))

      expect(parsed.count).toBe(2)
      expect(parsed.selections.map((s) => s.model)).toEqual(['activity', 'contact'])
      expect(parsed.message).toBe('2 active selection(s)')
    })

    it('returns empty message when no selections and the handle is omitted', async () => {
      const selectionStore = new InMemorySelectionStore()

      const parsed = parse(await getSelectionTool.handleToolCall({}, { selectionStore, principal }))

      expect(parsed.count).toBe(0)
      expect(parsed.message).toBe('No active selections')
    })

    it('returns error when no selectionStore', async () => {
      const result = await getSelectionTool.handleToolCall({ selectionId: 'x' })
      expect(parse(result).error).toBe('Selection store not available')
    })

    it('returns error when selectionStore is undefined in context', async () => {
      const result = await getSelectionTool.handleToolCall({}, {})
      expect(parse(result).error).toBe('Selection store not available')
    })
  })

  describe('add_to_selection', () => {
    it('is model-visible', () => {
      expect(addTool.visibility).toEqual(['model'])
    })

    it('unions ids with the selection a handle names', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['1', '2']
      })

      const parsed = parse(
        await addTool.handleToolCall(
          { selectionId, model: 'activity', ids: ['3'] },
          { selectionStore, principal }
        )
      )

      expect(parsed.ok).toBe(true)
      expect(parsed.selection).toMatchObject({ selectionId, ids: ['1', '2', '3'], total: 3 })
    })

    it('starts a new selection when the handle is omitted', async () => {
      const selectionStore = new InMemorySelectionStore()

      const parsed = parse(
        await addTool.handleToolCall(
          { model: 'activity', ids: ['3'] },
          { selectionStore, principal }
        )
      )

      expect(parsed.selection).toMatchObject({ model: 'activity', ids: ['3'] })
      expect(await selectionStore.list(principal)).toHaveLength(1)
    })

    it('answers an add past the bound on one selection as an error result naming it', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: Array.from({ length: IDS_PER_SELECTION }, (_, i) => String(i))
      })

      const result = await addTool.handleToolCall(
        { selectionId, model: 'activity', ids: ['one-more'] },
        { selectionStore, principal }
      )

      expect(result.isError).toBe(true)
      expect(parse(result).error).toMatch(`at most ${IDS_PER_SELECTION} IDs`)
    })

    it('returns error when the selection is filter-mode', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'filter',
        filters: { status: 'open' },
        total: 5
      })

      const result = await addTool.handleToolCall(
        { selectionId, model: 'activity', ids: ['1'] },
        { selectionStore, principal }
      )

      expect(result.isError).toBe(true)
      expect(parse(result).error).toMatch(/filter-mode/i)
    })
  })

  describe('remove_from_selection', () => {
    it('is visible to the model and to views', () => {
      expect(removeTool.visibility).toEqual(['model', 'app'])
    })

    it('drops the given ids from the selection', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['1', '2', '3']
      })

      const parsed = parse(
        await removeTool.handleToolCall({ selectionId, ids: ['2'] }, { selectionStore, principal })
      )

      expect(parsed.ok).toBe(true)
      expect(parsed.selection).toMatchObject({ ids: ['1', '3'], total: 2 })
    })

    it('returns null selection and deletes it when every id is removed', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['1']
      })

      const parsed = parse(
        await removeTool.handleToolCall({ selectionId, ids: ['1'] }, { selectionStore, principal })
      )

      expect(parsed.selection).toBeNull()
      expect(await selectionStore.get(principal, selectionId)).toBeUndefined()
    })

    it('answers an unknown handle as not found', async () => {
      const result = await removeTool.handleToolCall(
        { selectionId: 'unknown', ids: ['1'] },
        { selectionStore: new InMemorySelectionStore(), principal }
      )

      expect(result.isError).toBe(true)
    })
  })

  describe('clear_selection', () => {
    it('is visible to the model and to views', () => {
      expect(clearTool.visibility).toEqual(['model', 'app'])
    })

    it('deletes the selection a handle names', async () => {
      const selectionStore = new InMemorySelectionStore()
      const dropped = await stored(selectionStore, { model: 'activity', mode: 'ids', ids: ['1'] })
      const kept = await stored(selectionStore, { model: 'contact', mode: 'ids', ids: ['2'] })

      await clearTool.handleToolCall({ selectionId: dropped }, { selectionStore, principal })

      expect(await selectionStore.get(principal, dropped)).toBeUndefined()
      expect(await selectionStore.get(principal, kept)).toBeDefined()
    })

    it('deletes every selection of the caller when the handle is omitted', async () => {
      const selectionStore = new InMemorySelectionStore()
      await stored(selectionStore, { model: 'activity', mode: 'ids', ids: ['1'] })
      await stored(selectionStore, { model: 'contact', mode: 'ids', ids: ['2'] })

      await clearTool.handleToolCall({}, { selectionStore, principal })

      expect(await selectionStore.list(principal)).toEqual([])
    })
  })

  describe('materialize_selection', () => {
    it('is visible to the model and to views, and needs auth', () => {
      expect(materializeTool.visibility).toEqual(['model', 'app'])
      expect(materializeTool.needsAuth).toBe(true)
    })

    it('rewrites a filter-mode selection as the resolved ids, under the same handle', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'filter',
        filters: { status: 'open' },
        total: 2
      })

      const dataLayer = {
        ...acceptingFilters,
        async searchNormalized(_model, _query, _filters, _pagination) {
          return {
            records: [{ id: 'a1' }, { id: 'a2' }],
            pagination: { page: 1, per_page: 20, total: 2 }
          }
        }
      }

      const parsed = parse(
        await materializeTool.handleToolCall(
          { selectionId },
          { selectionStore, dataLayer, principal }
        )
      )

      expect(parsed.ok).toBe(true)
      expect(parsed.selection).toMatchObject({
        selectionId,
        mode: 'ids',
        ids: ['a1', 'a2'],
        total: 2
      })
    })

    describe('with more records than a page', () => {
      const all = Array.from({ length: 230 }, (_, i) => ({ id: i }))

      // `selected` is the count the user selected; the backend may report another `total`.
      async function materialize(
        pageOf,
        total = all.length,
        selected = Math.max(total, all.length)
      ) {
        const selectionStore = new InMemorySelectionStore()
        const selectionId = await stored(selectionStore, {
          model: 'activity',
          mode: 'filter',
          filters: { status: 'open' },
          total: selected
        })
        const dataLayer = {
          ...acceptingFilters,
          searchNormalized: async (_model, _query, _filters, { page, perPage }) => ({
            records: pageOf(page, perPage),
            pagination: { page, per_page: perPage, total }
          })
        }
        const result = await materializeTool.handleToolCall(
          { selectionId },
          { selectionStore, dataLayer, principal }
        )
        return { result, selection: await selectionStore.get(principal, selectionId) }
      }

      it('stores every matching id, though the backend caps the page below what is asked', async () => {
        const { selection } = await materialize((page) => all.slice((page - 1) * 20, page * 20))
        expect(selection.ids).toEqual(all.map(({ id }) => String(id)))
      })

      it('stores every matching id when the backend also reports no total', async () => {
        const { selection } = await materialize((page) => all.slice((page - 1) * 20, page * 20), 0)
        expect(selection.ids).toHaveLength(all.length)
      })

      it('keeps the filter when the backend answers fewer records than it counts', async () => {
        const { result, selection } = await materialize(() => all.slice(0, 20))
        expect(result.isError).toBe(true)
        expect(parse(result).error).toMatch(/Only 20 of the 230/)
        expect(selection.mode).toBe('filter')
      })

      it('refuses more than a selection holds after one page', async () => {
        const pageOf = vi.fn((page, perPage) => all.slice(0, perPage))
        const { result, selection } = await materialize(pageOf, 10_001)
        expect(parse(result).error).toMatch(/at most 10000 IDs/)
        expect(pageOf).toHaveBeenCalledTimes(1)
        expect(selection.mode).toBe('filter')
      })
    })

    it('a selection that now matches more records than it stored is refused, not materialized', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'filter',
        filters: { status: 'open' },
        total: 2
      })
      const dataLayer = {
        ...acceptingFilters,
        async searchNormalized() {
          return {
            records: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }],
            pagination: { page: 1, per_page: 100, total: 3 }
          }
        }
      }

      const result = await materializeTool.handleToolCall(
        { selectionId },
        { selectionStore, dataLayer, principal }
      )

      expect(result.isError).toBe(true)
      expect(parse(result).error).toMatch(/made of 2 activity record\(s\).*now match 3/)
      expect(await selectionStore.get(principal, selectionId)).toMatchObject({
        mode: 'filter',
        ids: [],
        total: 2
      })
    })

    it('a filter selection stored without a total materializes every matching record', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'filter',
        filters: { status: 'open' }
      })
      const dataLayer = {
        ...acceptingFilters,
        async searchNormalized() {
          return {
            records: [{ id: 'a1' }, { id: 'a2' }],
            pagination: { page: 1, per_page: 100, total: 2 }
          }
        }
      }

      const result = await materializeTool.handleToolCall(
        { selectionId },
        { selectionStore, dataLayer, principal }
      )

      expect(result.isError).toBeFalsy()
      expect(await selectionStore.get(principal, selectionId)).toMatchObject({
        mode: 'ids',
        ids: ['a1', 'a2']
      })
    })

    describe('against the filters a model declares', () => {
      class Activity {
        static api = { endpoint: 'activities' }
        static attributes = { subject: { type: 'string' }, status: { type: 'string' } }
        static extensions = {
          search: { filters: { status: { type: 'enum', enumValues: ['open', 'done'] } } }
        }
      }
      const fixtures = {
        activity: {
          a1: { id: 'a1', subject: 'Call', status: 'open' },
          a2: { id: 'a2', subject: 'Mail', status: 'done' }
        }
      }

      async function materializeFilters(filters, total = 1) {
        const selectionStore = new InMemorySelectionStore()
        const selectionId = await stored(selectionStore, {
          model: 'activity',
          mode: 'filter',
          filters,
          total
        })
        const dataLayer = createInMemoryDataLayer({ fixtures })({ models: { activity: Activity } })
        const search = vi.spyOn(dataLayer, 'searchNormalized')
        const result = await materializeTool.handleToolCall(
          { selectionId },
          { selectionStore, dataLayer, principal }
        )
        return { result, search, selection: await selectionStore.get(principal, selectionId) }
      }

      it('stored selection filters are validated as a find validates them', async () => {
        for (const [filters, refusal] of [
          [{ owner: 'ada' }, /Unknown filter\(s\) for activity: owner/],
          [{ status: 'archived' }, /Invalid value\(s\) for enum filter "status"/]
        ]) {
          const { result, search, selection } = await materializeFilters(filters)

          expect(result.isError, JSON.stringify(filters)).toBe(true)
          expect(parse(result).error).toMatch(refusal)
          expect(search).not.toHaveBeenCalled()
          expect(selection.mode).toBe('filter')
        }
      })

      it('stored selection filters are normalised as a find normalises them', async () => {
        const { result, search } = await materializeFilters({ status: 'open,done' }, 2)

        expect(result.isError).toBeUndefined()
        expect(search.mock.calls[0][2]).toEqual({ status: ['open', 'done'] })
        expect(parse(result).error).toBeUndefined()
      })
    })

    it('returns ids-mode selection unchanged with an explanatory message', async () => {
      const selectionStore = new InMemorySelectionStore()
      const selectionId = await stored(selectionStore, {
        model: 'activity',
        mode: 'ids',
        ids: ['x']
      })

      const dataLayer = {
        async searchNormalized() {
          throw new Error('should not be called')
        }
      }

      const parsed = parse(
        await materializeTool.handleToolCall(
          { selectionId },
          { selectionStore, dataLayer, principal }
        )
      )

      expect(parsed.ok).toBe(true)
      expect(parsed.selection.ids).toEqual(['x'])
      expect(parsed.message).toMatch(/already ids-mode/)
    })

    it('errors when no selection exists', async () => {
      const dataLayer = {
        async searchNormalized() {
          return { records: [], pagination: {} }
        }
      }

      const result = await materializeTool.handleToolCall(
        { selectionId: 'unknown' },
        { selectionStore: new InMemorySelectionStore(), dataLayer, principal }
      )

      expect(result.isError).toBe(true)
      expect(parse(result).error).toMatch(/not found/)
    })
  })
})
