/**
 * The in-memory store of collected form data
 *
 * Each collected form gets a handle the store mints, in the partition of the
 * principal that collected it, under the same limits as selections: an entry
 * expires `FORM_DATA_TTL_MS` after it was written, and a partition keeps at
 * most `FORM_DATA_PER_PRINCIPAL` entries, dropping the oldest.
 */

import {
  FORM_DATA_PER_PRINCIPAL,
  FORM_DATA_TTL_MS,
  InMemoryAppFormDataStore
} from '#src/mcp/apps/lib/app-form-data-store.js'

const ADA = 'ada'

describe('InMemoryAppFormDataStore', () => {
  let store: InMemoryAppFormDataStore

  beforeEach(() => {
    store = new InMemoryAppFormDataStore()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('answers each collected form with a new handle, and reads it back by that handle', async () => {
    const first = await store.set(ADA, { model: 'book', fields: { title: 'Dune' }, mode: 'create' })
    const second = await store.set(ADA, { model: 'book', fields: { title: 'Emma' } })

    expect(second.formDataId).not.toBe(first.formDataId)
    expect(await store.get(ADA, first.formDataId)).toMatchObject({
      model: 'book',
      fields: { title: 'Dune' },
      mode: 'create'
    })
  })

  it('defaults fields to {} and mode to "create"', async () => {
    expect(await store.set(ADA, { model: 'book' })).toMatchObject({ fields: {}, mode: 'create' })
  })

  it("finds no entry by another principal's handle, and lists only the caller's", async () => {
    const { formDataId } = await store.set(ADA, { model: 'book', fields: { title: 'Dune' } })
    await store.set('grace', { model: 'book', fields: { title: 'Emma' } })

    expect(await store.get('grace', formDataId)).toBeUndefined()
    expect((await store.list(ADA)).map((entry) => entry.fields)).toEqual([{ title: 'Dune' }])
  })

  it('an entry expires after its time to live', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { formDataId } = await store.set(ADA, { model: 'book' })

    vi.advanceTimersByTime(FORM_DATA_TTL_MS)

    expect(await store.get(ADA, formDataId)).toBeUndefined()
  })

  it("a principal's oldest entry is evicted beyond the cap", async () => {
    const first = await store.set(ADA, { model: 'book' })
    for (let i = 0; i < FORM_DATA_PER_PRINCIPAL; i++) await store.set(ADA, { model: 'book' })

    expect(await store.list(ADA)).toHaveLength(FORM_DATA_PER_PRINCIPAL)
    expect(await store.get(ADA, first.formDataId)).toBeUndefined()
  })
})
