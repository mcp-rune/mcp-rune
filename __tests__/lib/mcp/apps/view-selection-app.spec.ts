import { InMemorySelectionStore } from '../../../../src/mcp/apps/lib/selection-store.js'
import { createViewSelectionApp } from '../../../../src/mcp/apps/view-selection-app/index.js'
import { createModelLayerFactory } from '../../../../src/mcp/model-layer/model-layer.js'

const modelClasses = {
  book: {
    api: { endpoint: 'books' },
    singularName: 'book',
    extensions: { search: { lookup: { fields: ['title'] } } },
    attributes: {
      title: { type: 'string', required: true },
      author: { type: 'string' }
    }
  }
}
const namespace = 'test'
const principal = 'ada'

async function storedIn(selectionStore, input) {
  return (await selectionStore.set(principal, input)).selectionId
}

function fakeDataLayer(records = []) {
  return {
    calls: [],
    async find(model, id) {
      this.calls.push(id)
      const record = records.find((r) => r.id === id)
      if (!record) throw new Error(`No ${model} found with id "${id}"`)
      return record
    }
  }
}

describe('view_selection_app', () => {
  const tools = createViewSelectionApp({ modelClasses, namespace })
  const viewTool = tools[0]

  it('exposes view_selection_app as the primary tool', () => {
    expect(viewTool.toolName).toBe('view_selection_app')
    expect(viewTool.resourceUri).toMatch(/view-selection-app$/)
    expect(viewTool.annotations?.readOnlyHint).toBe(true)
  })

  it('errors without a selectionStore', async () => {
    const result = await viewTool.handleToolCall({ selectionId: 'x' }, {})
    const parsed = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(parsed.error).toMatch(/Selection store/)
  })

  it('returns an empty view for a handle the caller does not hold', async () => {
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, { model: 'book', mode: 'ids', ids: ['1'] })
    const result = await viewTool.handleToolCall(
      { selectionId },
      { selectionStore, dataLayer: fakeDataLayer(), principal: 'grace' }
    )
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(payload).toEqual({ view: 'empty', selectionId, summary: result.content[0].text })
    expect(result.content[0].text).toMatch(/was not found/)
  })

  it("returns the summary of the caller's selections when the handle is omitted", async () => {
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'ids',
      ids: ['1', '2'],
      total: 2
    })
    await selectionStore.set('grace', { model: 'book', mode: 'ids', ids: ['3'] })
    const result = await viewTool.handleToolCall({}, { selectionStore, principal })
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(payload.view).toBe('summary')
    expect(payload.selections).toEqual([
      expect.objectContaining({ selectionId, model: 'book', mode: 'ids', total: 2 })
    ])
  })

  it('reads each record by id, and names the ones it could not read', async () => {
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'ids',
      ids: ['1', '2']
    })
    const result = await viewTool.handleToolCall(
      { selectionId },
      { selectionStore, dataLayer: fakeDataLayer([{ id: '1', title: 'A' }]), principal }
    )
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)

    expect(payload.records).toEqual([{ id: '1', title: 'A' }, { id: '2' }])
    expect(payload.errors).toEqual({ 2: 'No book found with id "2"' })
    expect(result.content[0].text).toMatch(/1 of them could not be read/)
  })

  it('reads only the records it shows of a large selection', async () => {
    const selectionStore = new InMemorySelectionStore()
    const ids = Array.from({ length: 300 }, (_, i) => String(i))
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'ids',
      ids,
      total: 300
    })
    const dataLayer = fakeDataLayer(ids.map((id) => ({ id })))
    const result = await viewTool.handleToolCall(
      { selectionId },
      { selectionStore, dataLayer, principal }
    )

    expect(dataLayer.calls).toEqual(ids.slice(0, 50))
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(payload).toMatchObject({ total: 300 })
    expect(payload).not.toHaveProperty('ids')
  })

  it('sends the values of the columns its table shows, not the whole record', async () => {
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, { model: 'book', mode: 'ids', ids: ['1'] })
    const record = { id: '1', title: 'Dune', author: 'Frank Herbert', notes: 'x'.repeat(10_000) }
    for (const rendersViews of [true, undefined]) {
      const result = await viewTool.handleToolCall(
        { selectionId },
        { selectionStore, dataLayer: fakeDataLayer([record]), principal, rendersViews }
      )
      expect(result.structuredContent.records).toEqual([
        { id: '1', title: 'Dune', author: 'Frank Herbert' }
      ])
    }

    const withoutViews = await viewTool.handleToolCall(
      { selectionId },
      { selectionStore, dataLayer: fakeDataLayer([record]), principal, rendersViews: false }
    )
    expect(withoutViews.structuredContent.records).toEqual([record])
    const asked = await viewTool.handleToolCall(
      { selectionId, columns: ['title'] },
      { selectionStore, dataLayer: fakeDataLayer([record]), principal, rendersViews: false }
    )
    expect(asked.structuredContent.records).toEqual([{ id: '1', title: 'Dune' }])
  })

  it('says how many of the selection it lists, and where the rest are', async () => {
    const selectionStore = new InMemorySelectionStore()
    const ids = Array.from({ length: 300 }, (_, i) => String(i))
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'ids',
      ids,
      total: 300
    })
    const dataLayer = fakeDataLayer(ids.slice(1).map((id) => ({ id, title: `Book ${id}` })))
    for (const rendersViews of [true, false, undefined]) {
      const result = await viewTool.handleToolCall(
        { selectionId },
        { selectionStore, dataLayer, principal, rendersViews }
      )
      const text = result.content[0].text
      expect(text).toMatch(/50 of 300 records/)
      expect(text).toMatch(/first 20 of 300 ids/)
      expect(text).toContain(`get_selection with selectionId ${selectionId}`)
      // The reason a record could not be read is in the text, where every host shows it.
      expect(text).toContain('0: No book found with id "0"')
      expect(text).not.toMatch(/`errors`/)
    }
  })

  it('returns filter-mode view without fetching records', async () => {
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'filter',
      filters: { author: 'Asimov' },
      total: 12
    })
    const dataLayer = fakeDataLayer()
    const result = await viewTool.handleToolCall(
      { selectionId },
      { selectionStore, dataLayer, principal }
    )
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)

    expect(payload.view).toBe('filter')
    expect(payload.filters).toEqual({ author: 'Asimov' })
    expect(payload.total).toBe(12)
    expect(dataLayer.calls).toHaveLength(0)
  })

  it('a filter selection made under a text query names the query', async () => {
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'filter',
      filters: {},
      query: 'dune',
      total: 2
    })
    const result = await viewTool.handleToolCall(
      { selectionId },
      { selectionStore, dataLayer: fakeDataLayer(), principal }
    )

    expect((result.structuredContent ?? JSON.parse(result.content[0].text)).query).toBe('dune')
    expect(result.content[0].text).toMatch(/2 record\(s\) match the text query "dune"/)
    expect(result.content[0].text).not.toMatch(/0 filter/)
  })

  it('returns the per-app select tool plus the shared model-visible surface', () => {
    const names = tools.map((t) => t.toolName)
    expect(names).toEqual(
      expect.arrayContaining([
        'view_selection_app',
        'select_view_records',
        'get_selection',
        'add_to_selection',
        'remove_from_selection',
        'clear_selection',
        'materialize_selection'
      ])
    )
  })

  it('resolves derived fields onto its own copies, leaving the records its data layer returned', async () => {
    const derivedModels = {
      book: {
        api: { endpoint: 'books' },
        singularName: 'book',
        extensions: { search: { lookup: { fields: ['title'] } } },
        attributes: {
          title: { type: 'string', required: true },
          author_name: { type: 'string', derived: { from: 'author', field: 'name' } }
        }
      }
    }
    const stored = { id: '1', title: 'Dune', author: { name: 'Frank Herbert' } }
    const selectionStore = new InMemorySelectionStore()
    const selectionId = await storedIn(selectionStore, {
      model: 'book',
      mode: 'ids',
      ids: ['1'],
      total: 1
    })
    const [derivedView] = createViewSelectionApp({ modelClasses: derivedModels, namespace })

    const result = await derivedView.handleToolCall(
      { selectionId },
      {
        selectionStore,
        principal,
        dataLayer: fakeDataLayer([stored]),
        modelLayer: createModelLayerFactory(derivedModels)
      }
    )

    expect(
      (result.structuredContent ?? JSON.parse(result.content[0].text)).records[0].author_name
    ).toBe('Frank Herbert')
    expect(stored).toEqual({ id: '1', title: 'Dune', author: { name: 'Frank Herbert' } })
  })
})
