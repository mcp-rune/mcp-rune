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

  it('carry the reason when they cannot be read', async () => {
    const get = vi.fn().mockRejectedValue(new Error('insufficient_scope (403)'))
    const field = await resolved(associationField('genre'), get)
    expect(field).toMatchObject({ options: [], optionsError: 'insufficient_scope (403)' })
  })

  it('carry the total only when the backend holds more than the form offers', async () => {
    const answering = (total: number) =>
      vi.fn().mockResolvedValue({ data: [{ id: 1, name: 'Science fiction' }], meta: { total } })

    expect((await resolved(associationField('genre'), answering(450))).optionsTotal).toBe(450)
    expect((await resolved(associationField('genre'), answering(1))).optionsTotal).toBeUndefined()
  })
})
