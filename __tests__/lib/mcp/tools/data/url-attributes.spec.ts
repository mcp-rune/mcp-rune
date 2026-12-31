/**
 * A write of a `url` attribute: the tools that write attributes refuse a
 * scheme other than http or https, the schemes a web address has, and
 * check only the attributes the call supplies.
 */

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { createInMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { registerKind } from '#src/mcp/models/kinds/index.js'
import { BulkActionModelsTool } from '#src/mcp/tools/data/bulk-action-models-tool.js'
import { CreateModelTool } from '#src/mcp/tools/data/create-model-tool.js'
import { UpdateModelTool } from '#src/mcp/tools/data/update-model-tool.js'

vi.mock('#src/runtime/vector-storage.js', () => ({
  storeOperation: vi.fn().mockResolvedValue(null)
}))

class Author extends BaseModel {
  static override api = { endpoint: 'authors' }
  static override attributes = {
    name: { type: 'string', label: 'Name' },
    website: { type: 'url', label: 'Website' },
    photo: { type: 'string', format: 'url', label: 'Photo' },
    homepage: { type: 'url', format: 'homepage', label: 'Homepage' }
  }
}
registerKind('url', { label: 'Homepage' }, { format: 'homepage' })
const models = { author: Author }
const REFUSED = [
  'javascript:alert(1)',
  ' JaVaScript:alert(1)',
  'java\tscript:alert(1)',
  'data:text/html,<p>x</p>',
  'vbscript:x',
  'mailto:a@b.c'
]
const WRITTEN = ['example.com/a', '/uploads/cover.png', 'www.example.com', 'https://example.com']

function setUp() {
  const dataLayer: DataLayer = createInMemoryDataLayer({
    fixtures: {
      author: { '7': { id: '7', name: 'Frank Herbert', website: 'https://dune.example' } }
    }
  })({ models })
  const deps = { dataLayer, models }
  return {
    dataLayer,
    create: new CreateModelTool(deps),
    update: new UpdateModelTool(deps),
    bulk: new BulkActionModelsTool(deps)
  }
}

const text = (result: { content: Array<{ text?: string }> }) => result.content[0]!.text!

describe('a write of a url attribute', () => {
  it('create_model refuses a url attribute whose scheme is not http or https', async () => {
    const { create, dataLayer } = setUp()
    for (const website of REFUSED) {
      const result = await create.execute({ model: 'author', attributes: { name: 'X', website } })

      expect(result.isError, website).toBe(true)
      expect(text(result)).toMatch(/website must be an http or https URL/)
    }
    expect((await dataLayer.list('author')).records).toHaveLength(1)

    const accepted = await create.execute({
      model: 'author',
      attributes: { name: 'Ada', website: 'https://ada.example' }
    })
    expect(accepted.isError).toBeFalsy()
  })

  it('a mailto URL in a url attribute is refused on write', async () => {
    const { create, update, dataLayer } = setUp()

    const created = await create.execute({
      model: 'author',
      attributes: { name: 'Ada', website: 'mailto:ada@example.com' }
    })
    expect(created.isError).toBe(true)
    expect(text(created)).toMatch(/website must be an http or https URL/)
    expect((await dataLayer.list('author')).records).toHaveLength(1)

    const updated = await update.execute({
      model: 'author',
      record_id: '7',
      attributes: { website: 'mailto:ada@example.com' }
    })
    expect(updated.isError).toBe(true)
    expect(text(updated)).toMatch(/website must be an http or https URL/)
    expect((await dataLayer.find('author', '7')).website).toBe('https://dune.example')
  })

  it('a value that is not an absolute URL is written as before', async () => {
    const { create } = setUp()
    for (const website of WRITTEN) {
      const result = await create.execute({ model: 'author', attributes: { name: 'X', website } })
      expect(result.isError, website).toBeFalsy()
    }
  })

  it('create_model refuses a scheme outside http and https in an attribute of the url kind by its format', async () => {
    const { create, dataLayer } = setUp()
    for (const attributes of [
      { name: 'X', photo: 'javascript:alert(1)' },
      { name: 'X', homepage: 'javascript:alert(1)' },
      { name: 'X', photo: 'mailto:a@b.c' },
      { name: 'X', homepage: 'mailto:a@b.c' }
    ]) {
      const result = await create.execute({ model: 'author', attributes })
      expect(result.isError, JSON.stringify(attributes)).toBe(true)
      expect(text(result)).toMatch(/must be an http or https URL/)
    }
    expect((await dataLayer.list('author')).records).toHaveLength(1)
    const accepted = await create.execute({
      model: 'author',
      attributes: { name: 'Ada', photo: '/uploads/ada.png', homepage: 'https://ada.example' }
    })
    expect(accepted.isError).toBeFalsy()
  })

  it('bulk_action_models refuses the url kind by its format in a per-record update', async () => {
    const { bulk, dataLayer } = setUp()
    const dispatch = vi.spyOn(dataLayer, 'dispatch')

    const result = await bulk.execute({
      model: 'author',
      action: 'update',
      records: [
        { record_id: '7', photo: 'javascript:alert(1)' },
        { record_id: '7', homepage: 'data:text/html,x' }
      ]
    })

    const { results } = JSON.parse(text(result))
    expect(results.map((r: { status: string }) => r.status)).toEqual([
      'validation_error',
      'validation_error'
    ])
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('update_model refuses a url attribute whose scheme is not http or https', async () => {
    const { update, dataLayer } = setUp()

    const result = await update.execute({
      model: 'author',
      record_id: '7',
      attributes: { website: 'javascript:alert(1)' }
    })

    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(/website must be an http or https URL/)
    expect((await dataLayer.find('author', '7')).website).toBe('https://dune.example')
  })

  it('a write checks only the attributes it supplies', async () => {
    const { update, dataLayer } = setUp()

    const result = await update.execute({
      model: 'author',
      record_id: '7',
      attributes: { name: 'Frank' }
    })

    expect(result.isError).toBeFalsy()
    expect((await dataLayer.find('author', '7')).name).toBe('Frank')
  })

  it('bulk_action_models refuses a url attribute whose scheme is not http or https', async () => {
    const { bulk, dataLayer } = setUp()
    const dispatch = vi.spyOn(dataLayer, 'dispatch')

    const created = await bulk.execute({
      model: 'author',
      action: 'create',
      records: [
        { name: 'X', website: 'javascript:alert(1)' },
        { name: 'Y', website: 'https://y.example' },
        { name: 'Z', website: 'mailto:z@example.com' }
      ]
    })
    const { results } = JSON.parse(text(created))
    expect(results[0]).toMatchObject({ status: 'validation_error' })
    expect(results[0].errors[0]).toMatch(/website must be an http or https URL/)
    expect(results[1]).toMatchObject({ status: 'created' })
    expect(results[2]).toMatchObject({ status: 'validation_error' })
    expect(results[2].errors[0]).toMatch(/website must be an http or https URL/)
    expect(dispatch).toHaveBeenCalledTimes(1)

    const uniform = await bulk.execute({
      model: 'author',
      action: 'update',
      record_ids: ['7'],
      attributes: { website: 'data:text/html,x' }
    })
    expect(uniform.isError).toBe(true)

    const perRecord = await bulk.execute({
      model: 'author',
      action: 'update',
      records: [
        { record_id: '7', website: 'vbscript:x' },
        { record_id: '7', website: 'mailto:a@b.c' }
      ]
    })
    expect(JSON.parse(text(perRecord)).results.map((r: { status: string }) => r.status)).toEqual([
      'validation_error',
      'validation_error'
    ])
    expect(dispatch).toHaveBeenCalledTimes(1)
  })
})
