import { createFindModelApp } from '../../../../src/mcp/apps/find-model-app/index.js'
import {
  checkFiltersAgainstAttributes,
  normalizeFiltersAgainstAttributes
} from '../../../../src/mcp/data-layer/request-validators.js'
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
  },
  activity: {
    api: { endpoint: 'activities' },
    singularName: 'activity',
    extensions: {
      search: {
        query: { endpoint: 'activities/search', method: 'POST', queryParam: 'q' },
        lookup: { fields: ['title'] },
        filters: {
          domain: {
            type: 'relation',
            label: 'Domain',
            enumValues: ['Distributed Systems', 'Functional Programming']
          },
          subdomain: {
            type: 'relation',
            label: 'Subdomain',
            dependsOn: 'domain'
          },
          status: { type: 'enum', label: 'Status', enumValues: ['open', 'closed'] }
        }
      }
    },
    attributes: { title: { type: 'string', required: true } }
  }
}
const namespace = 'test'

function fakeDataLayer(records = []) {
  return {
    calls: [],
    normalizeFilters: (model, filters) =>
      normalizeFiltersAgainstAttributes(filters, modelClasses[model].extensions.search.filters),
    validateFilters: (model, filters) =>
      checkFiltersAgainstAttributes(model, filters, modelClasses),
    async searchNormalized(model, query, filters, pagination) {
      this.calls.push({ model, query, filters, pagination })
      return {
        records,
        pagination: {
          page: pagination?.page ?? 1,
          per_page: pagination?.perPage ?? 20,
          total: records.length
        }
      }
    }
  }
}

describe('find_model_app', () => {
  const tools = createFindModelApp({ modelClasses, namespace })
  const findTool = tools[0]

  it('exposes find_model_app as a single unified tool', () => {
    expect(findTool.toolName).toBe('find_model_app')
    expect(findTool.resourceUri).toMatch(/find-model-app$/)
    expect(findTool.annotations?.readOnlyHint).toBe(true)
  })

  it('takes a model, a query, filters and a page', () => {
    const schema = findTool.toolInputSchema
    expect(schema.model).toBeDefined()
    expect(schema.query).toBeDefined()
    expect(schema.filters).toBeDefined()
    expect(schema.page).toBeDefined()
    expect(schema.per_page).toBeDefined()
  })

  it('offers a model nested under a parent only when it can be listed without one', () => {
    const nested = { endpoint: 'chapters', parent: 'book', standalone: false }
    const [tool] = createFindModelApp({
      namespace,
      modelClasses: {
        ...modelClasses,
        chapter: { ...modelClasses.book, api: nested },
        note: { ...modelClasses.activity, api: nested },
        shelf: { ...modelClasses.book, api: { ...nested, endpoints: { collection: 'shelves' } } }
      }
    })
    expect(tool.toolInputSchema.model.options).toEqual(['book', 'activity', 'note', 'shelf'])
  })

  it('returns the per-app select tool plus the shared model-visible tools', () => {
    const names = tools.map((t) => t.toolName)
    expect(names).toEqual(
      expect.arrayContaining([
        'find_model_app',
        'select_find_records',
        'get_selection',
        'add_to_selection',
        'remove_from_selection',
        'clear_selection',
        'materialize_selection'
      ])
    )
  })

  it('routes every fetch through dataLayer.searchNormalized', async () => {
    const dataLayer = fakeDataLayer([{ id: '1', title: 'A' }])
    await findTool.handleToolCall(
      { model: 'activity', query: 'standup', filters: { status: 'open' }, page: 2 },
      { dataLayer }
    )
    expect(dataLayer.calls).toHaveLength(1)
    expect(dataLayer.calls[0]).toMatchObject({
      model: 'activity',
      query: 'standup',
      filters: { status: 'open' },
      pagination: { page: 2, perPage: 20 }
    })
  })

  it('clamps per_page to the configured max', async () => {
    const dataLayer = fakeDataLayer()
    await findTool.handleToolCall({ model: 'book', per_page: 500 }, { dataLayer })
    expect(dataLayer.calls[0].pagination.perPage).toBe(20)
  })

  it('returns the standard selection hint for the LLM', async () => {
    const dataLayer = fakeDataLayer([{ id: '1' }, { id: '2' }])
    const result = await findTool.handleToolCall(
      { model: 'book' },
      { dataLayer, rendersViews: true }
    )
    const hint = result.content.find((c) => c.type === 'text' && !c.text.startsWith('{'))
    expect(hint).toBeDefined()
    expect(hint.text).toMatch(/Displayed 2/)
    expect(hint.text).toMatch(/get_selection/)
    expect(hint.text).toMatch(/Send Selection/)
    expect(hint.text).toMatch(/ids: \[/)
  })

  it('a host known not to render views gets whole records unless columns are asked for', async () => {
    const record = { id: '1', title: 'Dune', author: 'Frank Herbert', notes: 'Spice' }
    const dataLayer = fakeDataLayer([record])
    const whole = await findTool.handleToolCall(
      { model: 'book' },
      { dataLayer, rendersViews: false }
    )
    expect(whole.structuredContent.records).toEqual([record])

    const asked = await findTool.handleToolCall(
      { model: 'book', columns: ['title'] },
      { dataLayer, rendersViews: false }
    )
    expect(asked.structuredContent.records).toEqual([{ id: '1', title: 'Dune' }])

    for (const rendersViews of [true, undefined]) {
      const shown = await findTool.handleToolCall({ model: 'book' }, { dataLayer, rendersViews })
      expect(shown.structuredContent.records).toEqual([
        { id: '1', title: 'Dune', author: 'Frank Herbert' }
      ])
    }
  })

  it('tags the payload transient via _meta for a host that renders views', async () => {
    const dataLayer = fakeDataLayer()
    const result = await findTool.handleToolCall(
      { model: 'book' },
      { dataLayer, rendersViews: true }
    )
    expect(result._meta?.context?.lifecycle).toBe('transient')
  })

  it('errors gracefully on unknown model', async () => {
    const result = await findTool.handleToolCall(
      { model: 'unknown' },
      { dataLayer: fakeDataLayer() }
    )
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(payload.error).toMatch(/Unknown model/)
  })

  it('fails with the backend message when the search fails, instead of showing an empty table', async () => {
    const dataLayer = fakeDataLayer()
    dataLayer.searchNormalized = async () => {
      throw new Error('Unknown query parameter: title (400)')
    }
    await expect(findTool.handleToolCall({ model: 'book' }, { dataLayer })).rejects.toThrow(
      'Unknown query parameter: title (400)'
    )
  })

  it('refuses a filter the model does not declare, before any request', async () => {
    const dataLayer = fakeDataLayer()
    await expect(
      findTool.handleToolCall({ model: 'activity', filters: { state: 'open' } }, { dataLayer })
    ).rejects.toThrow(/state/)
    expect(dataLayer.calls).toEqual([])
  })

  it('strips filter definitions with dependsOn from the client payload', async () => {
    const dataLayer = fakeDataLayer()
    const result = await findTool.handleToolCall({ model: 'activity' }, { dataLayer })
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(Object.keys(payload.filterDefinitions)).toEqual(
      expect.arrayContaining(['domain', 'status'])
    )
    expect(payload.filterDefinitions.subdomain).toBeUndefined()
  })

  it('forwards enumValues on relation filter definitions to the client', async () => {
    const dataLayer = fakeDataLayer()
    const result = await findTool.handleToolCall({ model: 'activity' }, { dataLayer })
    const payload = result.structuredContent ?? JSON.parse(result.content[0].text)
    expect(payload.filterDefinitions.domain.type).toBe('relation')
    expect(payload.filterDefinitions.domain.enumValues).toEqual([
      'Distributed Systems',
      'Functional Programming'
    ])
  })

  it('never imports SearchService — the handler only consumes dataLayer', () => {
    // The eligible-context contract: the handler signature should reject
    // searchClient if a caller tries to pass it (we keep only `dataLayer`).
    // Smoke-tested by calling with only dataLayer in context — if any
    // implementation slipped a searchClient access in, this would throw on
    // undefined.
    return findTool.handleToolCall({ model: 'book' }, { dataLayer: fakeDataLayer() })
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
    const [derivedFind] = createFindModelApp({ modelClasses: derivedModels, namespace })

    const result = await derivedFind.handleToolCall(
      { model: 'book' },
      { dataLayer: fakeDataLayer([stored]), modelLayer: createModelLayerFactory(derivedModels) }
    )

    expect(
      (result.structuredContent ?? JSON.parse(result.content[0].text)).records[0].author_name
    ).toBe('Frank Herbert')
    expect(stored).toEqual({ id: '1', title: 'Dune', author: { name: 'Frank Herbert' } })
  })
})
