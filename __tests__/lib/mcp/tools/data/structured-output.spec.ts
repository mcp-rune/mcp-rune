/**
 * The structured results of the data tools, against the output schema each
 * declares.
 *
 * The contract: every data tool declares an output schema and returns
 * structured content that validates against it, for every model, with
 * associations, null attributes, attributes the model does not declare and
 * empty lists; its one text block is that content serialized, so a client
 * or host reading only the text loses nothing. `find_records` types each
 * model's attributes by their kind, in a union keyed by the `model` constant.
 * A backend value that contradicts its attribute's kind fails the call with
 * an error result naming the model, the attribute and the kind, without
 * echoing the record's values.
 *
 * A list answers whatever pagination its convention reports: the default
 * convention passes the backend's `meta` through as it is, so a nested
 * `page`, a `null` total or a string total still returns the records.
 *
 * A tool overriding `sanitizeResponseData` shapes the text only: the
 * structured content stays the complete value.
 *
 * The schemas are checked here with an independent JSON Schema 2020-12
 * validator, not the one the server uses.
 */

import { Ajv2020 } from 'ajv/dist/2020.js'

import type { ApiClient } from '#src/core/api-client.js'
import { sanitizeResponseData } from '#src/core/helpers.js'
import { ModelService } from '#src/mcp/data-layer/model-service/model-service.js'
import { createModelLayerFactory } from '#src/mcp/model-layer/model-layer.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { AttributesConfig } from '#src/mcp/models/model-definitions.js'
import type { BaseTool } from '#src/mcp/tools/base-tool.js'
import { DATA_TOOL_CLASSES } from '#src/mcp/tools/data/index.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'

import {
  BOOKSHELF_MODELS,
  bookshelfApiClient,
  type BookshelfRecords,
  bookshelfRecords,
  DUNE
} from '../../../../__fixtures__/bookshelf-backend.js'

vi.mock('#src/runtime/vector-storage.js', () => ({
  storeOperation: vi.fn().mockResolvedValue(null)
}))

const ajv = new Ajv2020({ strict: false, allErrors: true })

function tool(name: keyof typeof DATA_TOOL_CLASSES, records?: BookshelfRecords): BaseTool {
  const models = BOOKSHELF_MODELS
  return new DATA_TOOL_CLASSES[name]({
    models,
    modelLayer: createModelLayerFactory(models),
    dataLayer: new ModelService({ apiClient: bookshelfApiClient(records), models })
  })
}

async function call(
  name: keyof typeof DATA_TOOL_CLASSES,
  args: Record<string, unknown>,
  records?: BookshelfRecords
): Promise<{ result: ToolResult; tool: BaseTool }> {
  const instance = tool(name, records)
  return { result: (await instance.execute(args)) as ToolResult, tool: instance }
}

const CALLS: Array<[keyof typeof DATA_TOOL_CLASSES, Record<string, unknown>]> = [
  ['list_models', {}],
  ['find_records', { model: 'book', record_id: '1' }],
  ['find_records', { model: 'book', record_id: '2' }],
  ['find_records', { model: 'book', record_id: '1', fields: ['title', 'pages'] }],
  ['find_records', { model: 'author', record_id: '7' }],
  ['find_records', { model: 'book' }],
  ['find_records', { model: 'genre', page: 2 }],
  ['create_model', { model: 'book', attributes: { title: 'Emma' } }],
  ['update_model', { model: 'book', record_id: '1', attributes: { pages: 413 } }],
  ['delete_model', { model: 'book', record_id: '1' }],
  ['bulk_action_models', { model: 'book', action: 'delete', record_ids: ['1', '404'] }]
]

describe('the data tools return structured content', () => {
  it("a data tool's structured result validates against its declared output schema", async () => {
    const outcomes = []
    for (const [name, args] of CALLS) {
      const { result, tool: instance } = await call(name, args)
      const validate = ajv.compile(instance.outputSchema!)
      outcomes.push({
        name,
        args,
        isError: result.isError ?? false,
        valid: validate(result.structuredContent),
        errors: validate.errors ?? null
      })
    }

    expect(outcomes).toEqual(
      CALLS.map(([name, args]) => ({ name, args, isError: false, valid: true, errors: null }))
    )
  })

  it("a data tool's text content is the serialized structured content", async () => {
    for (const [name, args] of CALLS) {
      const { result } = await call(name, args)

      expect({ name, args, structured: typeof result.structuredContent }).toEqual({
        name,
        args,
        structured: 'object'
      })
      expect(result.content).toHaveLength(1)
      expect(result.content[0]!.type).toBe('text')
      expect(JSON.parse((result.content[0] as { text: string }).text)).toEqual(
        result.structuredContent
      )
    }
  })

  it('find_records lists records as an envelope naming the model, with pagination', async () => {
    const { result } = await call('find_records', { model: 'genre' })

    expect(result.structuredContent).toEqual({
      model: 'genre',
      records: [{ id: 3, name: 'Science fiction', color: '#123456' }],
      pagination: expect.objectContaining({ page: 1, per_page: 20, total: 1 })
    })
  })

  it('find_records returns one record as an envelope naming the model', async () => {
    const { result } = await call('find_records', { model: 'author', record_id: '7' })

    expect(result.structuredContent).toEqual({
      model: 'author',
      record: expect.objectContaining({ id: 7, name: 'Frank Herbert' })
    })
  })
})

describe("find_records' output schema", () => {
  const schema = tool('find_records').outputSchema!
  const validate = ajv.compile(schema)
  const accepts = (model: string, record: Record<string, unknown>): boolean =>
    validate({ model, record }) && validate({ model, records: [record] })

  const BOOK_VALUES: Record<string, { fits: unknown[]; contradicts: unknown[] }> = {
    title: { fits: ['Dune'], contradicts: [42, true, ['Dune']] },
    summary: { fits: ['Long'], contradicts: [1] },
    pages: { fits: [412], contradicts: ['412 pages', 4.5, false] },
    price: { fits: [9.99, '9.99'], contradicts: [true, { amount: 9 }] },
    rating: { fits: [4], contradicts: ['four'] },
    available: { fits: [true, false], contradicts: ['yes', 1] },
    published_on: { fits: ['1965-08-01'], contradicts: [19650801] },
    updated_at: { fits: ['2026-12-01T10:00:00Z'], contradicts: [1764583200] },
    reading_time: { fits: ['20:30'], contradicts: [2030] },
    status: { fits: ['reading', 'completed'], contradicts: ['lost', 3] },
    tags: { fits: [[], ['classic']], contradicts: ['classic'] },
    catalogue_id: {
      fits: ['3f2504e0-4f89-11d3-9a0c-0305e82c3301'],
      contradicts: ['not-a-uuid', 12]
    },
    cover: { fits: ['aGVsbG8='], contradicts: [12] },
    author_name: { fits: ['Frank Herbert'], contradicts: [7] }
  }

  it("find_records' output schema types each model's attributes by their kind", () => {
    const verdicts = Object.entries(BOOK_VALUES).map(([attribute, { fits, contradicts }]) => ({
      attribute,
      fits: fits.map((value) => accepts('book', { [attribute]: value })),
      contradicts: contradicts.map((value) => accepts('book', { [attribute]: value }))
    }))

    expect(verdicts).toEqual(
      Object.entries(BOOK_VALUES).map(([attribute, { fits, contradicts }]) => ({
        attribute,
        fits: fits.map(() => true),
        contradicts: contradicts.map(() => false)
      }))
    )
    expect(accepts('book', { metadata: { anything: [1, 'two'] } })).toBe(true)
    expect(accepts('author', { born_on: 19201008 })).toBe(false)
    expect(accepts('author', { pages: 'many' })).toBe(true)
  })

  it('a record carrying an attribute its model does not declare validates', async () => {
    expect(accepts('book', { slug: 'dune', _links: { self: { href: '/books/1' } } })).toBe(true)

    const records = bookshelfRecords()
    records.books[0]!.shelf_position = { row: 2, column: 'B' }
    const { result } = await call('find_records', { model: 'book', record_id: '1' }, records)

    expect(result.isError).toBeFalsy()
    expect(validate(result.structuredContent)).toBe(true)
  })

  it("a null attribute validates against its model's record schema", async () => {
    for (const attribute of Object.keys(BOOK_VALUES)) {
      expect({ attribute, valid: accepts('book', { [attribute]: null }) }).toEqual({
        attribute,
        valid: true
      })
    }

    const { result } = await call('find_records', { model: 'book', record_id: '2' })
    expect(result.isError).toBeFalsy()
    expect(validate(result.structuredContent)).toBe(true)
  })

  it("names each model's attributes with their descriptions", () => {
    const book = JSON.stringify(schema)

    expect(book).toContain('The title on the cover')
    expect(book).toContain('Who wrote it')
    expect(book).toContain("The author's name")
  })

  it('requires the model, and one record or a list of them', () => {
    expect(validate({ model: 'book' })).toBe(false)
    expect(validate({ record: {} })).toBe(false)
    expect(validate({ model: 'shelf', record: {} })).toBe(false)
    expect(validate({ model: 'book', records: [] })).toBe(true)
  })
})

describe('a backend value that contradicts its kind', () => {
  it("a backend value that contradicts its attribute's kind fails the call with an error result", async () => {
    const records = bookshelfRecords()
    records.books[0]!.pages = 'four hundred and twelve'
    const byId = await call('find_records', { model: 'book', record_id: '1' }, records)
    const listed = await call('find_records', { model: 'book' }, records)

    for (const { result } of [byId, listed]) {
      const text = (result.content[0] as { text: string }).text
      expect(result.isError).toBe(true)
      expect(result.structuredContent).toBeUndefined()
      expect(text).toContain('"book"')
      expect(text).toContain('"pages"')
      expect(text).toContain('"integer"')
      expect(text).not.toContain('four hundred')
      expect(text).not.toContain(DUNE.title)
      expect(text).not.toContain(DUNE.summary)
    }
  })
})

describe('a model on the default convention', () => {
  class Reader extends BaseModel {
    static override description = 'A person who borrows books'
    static override api = { endpoint: 'readers' }
    static override attributes: AttributesConfig = {
      name: { type: 'string', required: true },
      visits: { type: 'integer' }
    }
  }
  const READER = { id: 1, name: 'Ada', visits: 3 }

  function defaultConventionTool(listResponse: unknown): BaseTool {
    const models = { reader: Reader }
    const apiClient = {
      get: async (path: string) => (path.includes('/') ? { ...READER } : listResponse)
    } as unknown as ApiClient
    return new DATA_TOOL_CLASSES.find_records({
      models,
      modelLayer: createModelLayerFactory(models),
      dataLayer: new ModelService({ apiClient, models })
    })
  }

  const LIST_RESPONSES: unknown[] = [
    [READER],
    { data: [READER] },
    { data: [READER], meta: { page: 1, per_page: 20, total: 1, total_pages: 1 } },
    { data: [READER], meta: { page: { number: 1, size: 20 } } },
    { data: [READER], meta: { total: null, page: 1 } },
    { data: [READER], meta: { current_page: 1, total: '1' } }
  ]

  it('a list returns its records whatever pagination the backend reports in meta', async () => {
    const outcomes = []
    for (const response of LIST_RESPONSES) {
      const instance = defaultConventionTool(response)
      const result = (await instance.execute({ model: 'reader' })) as ToolResult
      const validate = ajv.compile(instance.outputSchema!)
      outcomes.push({
        response,
        isError: result.isError ?? false,
        records: (result.structuredContent as { records?: unknown[] } | undefined)?.records,
        valid: validate(result.structuredContent),
        errors: validate.errors ?? null
      })
    }

    expect(outcomes).toEqual(
      LIST_RESPONSES.map((response) => ({
        response,
        isError: false,
        records: [READER],
        valid: true,
        errors: null
      }))
    )
  })

  it("a record found by id validates against its model's record schema", async () => {
    const instance = defaultConventionTool([])
    const result = (await instance.execute({ model: 'reader', record_id: '1' })) as ToolResult

    expect(result.isError).toBeFalsy()
    expect(result.structuredContent).toEqual({ model: 'reader', record: READER })
    expect(ajv.compile(instance.outputSchema!)(result.structuredContent)).toBe(true)
  })
})

describe("a tool's own sanitizeResponseData", () => {
  it('a tool overriding sanitizeResponseData with the truncating helper still returns its complete structured content', async () => {
    class TruncatingFindRecords extends DATA_TOOL_CLASSES.find_records {
      override sanitizeResponseData(data: unknown): string {
        return sanitizeResponseData(data)
      }
    }
    const records = bookshelfRecords()
    records.genres = Array.from({ length: 2000 }, (_, index) => ({ id: index + 1, name: 'Saga' }))
    const models = BOOKSHELF_MODELS
    const instance = new TruncatingFindRecords({
      models,
      modelLayer: createModelLayerFactory(models),
      dataLayer: new ModelService({ apiClient: bookshelfApiClient(records), models })
    })

    const result = (await instance.execute({ model: 'genre' })) as ToolResult
    const text = (result.content[0] as { text: string }).text

    expect(result.isError).toBeFalsy()
    expect((result.structuredContent as { records: unknown[] }).records).toHaveLength(2000)
    expect(ajv.compile(instance.outputSchema!)(result.structuredContent)).toBe(true)
    expect(text).toBe(sanitizeResponseData(result.structuredContent))
    expect(text).toContain('[TRUNCATED')
  })
})
