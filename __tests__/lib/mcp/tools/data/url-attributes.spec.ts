/**
 * A write of a `url` attribute: the tools that write attributes refuse a
 * scheme other than http, https or mailto, the schemes a view links to, and
 * check only the attributes the call supplies.
 */

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { createInMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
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
    website: { type: 'url', label: 'Website' }
  }
}
const models = { author: Author }
const REFUSED = ['javascript:alert(1)', 'data:text/html,<p>x</p>', 'vbscript:x']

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
  it('create_model refuses a url attribute whose scheme is not http, https or mailto', async () => {
    const { create, dataLayer } = setUp()
    for (const website of REFUSED) {
      const result = await create.execute({ model: 'author', attributes: { name: 'X', website } })

      expect(result.isError, website).toBe(true)
      expect(text(result)).toMatch(/website must be an http, https or mailto URL/)
    }
    expect((await dataLayer.list('author')).records).toHaveLength(1)

    const accepted = await create.execute({
      model: 'author',
      attributes: { name: 'Ada', website: 'mailto:ada@example.com' }
    })
    expect(accepted.isError).toBeFalsy()
  })

  it('update_model refuses a url attribute whose scheme is not http, https or mailto', async () => {
    const { update, dataLayer } = setUp()

    const result = await update.execute({
      model: 'author',
      record_id: '7',
      attributes: { website: 'javascript:alert(1)' }
    })

    expect(result.isError).toBe(true)
    expect(text(result)).toMatch(/website must be an http, https or mailto URL/)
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

  it('bulk_action_models refuses a url attribute whose scheme is not http, https or mailto', async () => {
    const { bulk, dataLayer } = setUp()
    const dispatch = vi.spyOn(dataLayer, 'dispatch')

    const created = await bulk.execute({
      model: 'author',
      action: 'create',
      records: [
        { name: 'X', website: 'javascript:alert(1)' },
        { name: 'Y', website: 'https://y.example' }
      ]
    })
    const { results } = JSON.parse(text(created))
    expect(results[0]).toMatchObject({ status: 'validation_error' })
    expect(results[0].errors[0]).toMatch(/website must be an http, https or mailto URL/)
    expect(results[1]).toMatchObject({ status: 'created' })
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
      records: [{ record_id: '7', website: 'vbscript:x' }]
    })
    expect(JSON.parse(text(perRecord)).results[0]).toMatchObject({ status: 'validation_error' })
    expect(dispatch).toHaveBeenCalledTimes(1)
  })
})
