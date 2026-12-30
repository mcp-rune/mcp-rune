import { resolveAssociationOptions } from '../../../../src/mcp/apps/lib/app-form-helpers.js'
import type { AppFormFieldDefinition } from '../../../../src/mcp/apps/lib/app-shared-entities.js'
import { ModelService } from '../../../../src/mcp/data-layer/model-service/model-service.js'

const models = {
  genre: { api: { endpoint: 'genres' }, attributes: {} },
  category: { api: { endpoint: 'categories' }, attributes: {} }
}

function associationField(model: string, extra = {}): AppFormFieldDefinition {
  return {
    name: `${model}_id`,
    label: model,
    group: 'default',
    required: false,
    type: 'select',
    association: { model, endpoint: `${model}s`, labelField: 'name', ...extra }
  }
}

async function resolved(
  field: AppFormFieldDefinition,
  get: ReturnType<typeof vi.fn>,
  defaults: Record<string, unknown> = {}
): Promise<AppFormFieldDefinition> {
  const dataLayer = new ModelService({ apiClient: { get }, models, namespace: 'api/v1' } as never)
  await resolveAssociationOptions([field], dataLayer, defaults)
  return field
}

describe('the options of an association field', () => {
  it("are read at the target model's own endpoint, in its namespace", async () => {
    const get = vi.fn().mockResolvedValue({ data: [] })
    await resolved(associationField('category'), get)
    expect(get).toHaveBeenCalledWith('api/v1/categories', { page: 1, per_page: 200 })
  })

  it('of a nested target are read under the parent, in its namespace', async () => {
    const get = vi.fn().mockResolvedValue({ data: [] })
    const nested = { parentModel: 'genre', childEndpoint: 'categories' }
    await resolved(associationField('category', { endpoint: 'genres', nested }), get, {
      genre_id: 7
    })
    expect(get.mock.calls[0][0]).toBe('api/v1/genres/7/categories')
  })

  it("the parent's id adds no query or fragment to the options path", async () => {
    const nested = { parentModel: 'genre', childEndpoint: 'categories' }
    const get = vi.fn().mockResolvedValue({ data: [] })
    await resolved(associationField('category', { endpoint: 'genres', nested }), get, {
      genre_id: '7?all=1#x'
    })
    expect(get.mock.calls[0][0]).toBe('api/v1/genres/7%3Fall%3D1%23x/categories')

    const refused = vi.fn().mockResolvedValue({ data: [] })
    const field = await resolved(
      associationField('category', { endpoint: 'genres', nested }),
      refused,
      {
        genre_id: '../users'
      }
    )
    expect(refused).not.toHaveBeenCalled()
    expect(field.optionsError).toMatch(/"\.\."/)
  })

  it('carry the reason when they cannot be read', async () => {
    const get = vi.fn().mockRejectedValue(new Error('insufficient_scope (403)'))
    const field = await resolved(associationField('genre'), get)
    expect(field).toMatchObject({ options: [], optionsError: 'insufficient_scope (403)' })
  })

  it('say why when the parent has no value, or is not a registered model', async () => {
    const under = (parentModel: string) =>
      associationField('category', { nested: { parentModel, childEndpoint: 'categories' } })

    expect((await resolved(under('genre'), vi.fn())).optionsError).toBe('genre_id has no value')
    expect((await resolved(under('shelf'), vi.fn(), { shelf_id: 1 })).optionsError).toBe(
      'the parent model "shelf" is not registered'
    )
  })

  it('include every id the record holds, whether or not it was read', async () => {
    const tags = { ...associationField('genre'), name: 'genre_ids', type: 'multiselect' }
    const read = vi.fn().mockResolvedValue({ data: [{ id: 5, name: 'Horror' }] })
    expect((await resolved(tags, read, { genre_ids: [5, 240] })).options).toEqual([
      { value: '240', label: 'ID: 240' },
      { value: '5', label: 'Horror' }
    ])

    const refused = vi.fn().mockRejectedValue(new Error('insufficient_scope (403)'))
    expect((await resolved(associationField('genre'), refused, { genre_id: 7 })).options).toEqual([
      { value: '7', label: 'ID: 7' }
    ])
  })

  it('carry the total only when the backend holds more than the form offers', async () => {
    const answering = (total: number) =>
      vi.fn().mockResolvedValue({ data: [{ id: 1, name: 'Science fiction' }], meta: { total } })

    expect((await resolved(associationField('genre'), answering(450))).optionsTotal).toBe(450)
    expect((await resolved(associationField('genre'), answering(1))).optionsTotal).toBeUndefined()
  })

  it('of a form with several association fields are read at most 1,000 in all', async () => {
    const get = vi.fn().mockResolvedValue({ data: [] })
    const dataLayer = new ModelService({ apiClient: { get }, models, namespace: 'api/v1' } as never)
    const fieldsOf = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        ...associationField(i % 2 === 0 ? 'genre' : 'category'),
        name: `association_${i}_id`
      }))
    const perPage = async (count: number) => {
      get.mockClear()
      await resolveAssociationOptions(fieldsOf(count), dataLayer)
      return get.mock.calls.map(([, params]) => params.per_page)
    }

    // Up to five association fields each read 200, as a field always did.
    expect(await perPage(2)).toEqual([200, 200])
    expect(await perPage(5)).toEqual(Array(5).fill(200))
    // A larger form shares the 1,000 between its fields.
    expect(await perPage(8)).toEqual(Array(8).fill(125))
  })
})
