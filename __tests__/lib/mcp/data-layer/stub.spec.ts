import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createInMemoryDataLayer,
  InMemoryDataLayer,
  loadFixturesFromJson
} from '../../../../src/mcp/data-layer/stub.js'
import type { ModelConfig } from '../../../../src/mcp/tools/base-tool.js'

describe('lib/core/data-layer-stub', () => {
  function makeModels(): Record<string, ModelConfig> {
    return {
      book: {
        attributes: { title: { type: 'string', required: true } },
        required: ['title'],
        api: { endpoint: 'books' }
      }
    }
  }

  describe('listNormalized', () => {
    it('returns fixtures as { records, pagination } without applying a convention', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: {
          book: {
            '1': { id: '1', title: 'A' },
            '2': { id: '2', title: 'B' }
          }
        }
      })

      const result = await layer.listNormalized('book')

      expect(result.records).toHaveLength(2)
      expect(result.pagination.page).toBe(1)
      expect(result.pagination.total).toBe(2)
    })

    it('honors page + perPage', async () => {
      const fixtures: Record<string, Record<string, Record<string, unknown>>> = { book: {} }
      for (let i = 1; i <= 25; i++) {
        fixtures.book![String(i)] = { id: String(i), title: `T${i}` }
      }
      const layer = new InMemoryDataLayer({ models: makeModels(), fixtures })

      const result = await layer.listNormalized('book', undefined, { page: 2, perPage: 10 })

      expect(result.records).toHaveLength(10)
      expect(result.pagination.page).toBe(2)
      expect(result.pagination.total).toBe(25)
    })

    it('filters by exact-match before paginating', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: {
          book: {
            '1': { id: '1', title: 'A', status: 'active' },
            '2': { id: '2', title: 'B', status: 'archived' },
            '3': { id: '3', title: 'C', status: 'active' }
          }
        }
      })

      const result = await layer.listNormalized('book', { status: 'active' })

      expect(result.records).toHaveLength(2)
      expect(result.records.map((r) => r.id)).toEqual(['1', '3'])
    })

    it('a filter given a list of values matches a record holding any of them', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: { book: { '1': { id: '1' }, '2': { id: '2' }, '3': { id: 3 } } }
      })

      const result = await layer.listNormalized('book', { id: ['1', '3'] })

      expect(result.records.map((r) => r.id)).toEqual(['1', 3])
    })
  })

  describe('searchNormalized', () => {
    it('delegates to listNormalized (ignores query, has no search backend)', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: {
          book: { '1': { id: '1', title: 'A' }, '2': { id: '2', title: 'B' } }
        }
      })
      const result = await layer.searchNormalized('book', 'whatever')
      expect(result.records).toHaveLength(2)
    })
  })

  describe('lookupNormalized', () => {
    it('returns a small page from the model bucket regardless of query', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: {
          book: {
            '1': { id: '1', title: 'Alpha' },
            '2': { id: '2', title: 'Beta' },
            '3': { id: '3', title: 'Gamma' }
          }
        }
      })
      const result = await layer.lookupNormalized('book', 'beta', { perPage: 5 })
      expect(result.records).toHaveLength(3)
      expect(result.pagination.per_page).toBe(5)
    })

    it('defaults perPage to 10', async () => {
      const layer = new InMemoryDataLayer({ models: makeModels() })
      const result = await layer.lookupNormalized('book', 'x')
      expect(result.pagination.per_page).toBe(10)
    })
  })

  describe('groupSearchNormalized', () => {
    it('throws a clear error pointing at the search extension', async () => {
      const layer = new InMemoryDataLayer({ models: makeModels() })
      await expect(layer.groupSearchNormalized('any', 'x')).rejects.toThrow(/search ApiExtension/)
    })
  })

  describe('dispatch', () => {
    it('GET on a known endpoint returns the JSON:API list envelope analysis_ingest expects', async () => {
      const fixtures: Record<string, Record<string, Record<string, unknown>>> = { book: {} }
      for (let i = 1; i <= 7; i++) {
        fixtures.book![String(i)] = { id: String(i), title: `T${i}` }
      }
      const layer = new InMemoryDataLayer({ models: makeModels(), fixtures })

      const result = await layer.dispatch('GET', 'books', undefined, { page: 2, per_page: 3 })

      expect(Array.isArray(result.data)).toBe(true)
      expect(result.data as unknown[]).toHaveLength(3)
      expect(result.meta).toMatchObject({ page: 2, per_page: 3, total: 7 })
    })

    it('GET on a record URL returns that record as { data }', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: { book: { '1': { id: '1', title: 'A' } } }
      })

      expect(await layer.dispatch('GET', 'books/1')).toEqual({ data: { id: '1', title: 'A' } })
    })

    it('GET on an unknown endpoint returns {}', async () => {
      const layer = new InMemoryDataLayer({ models: makeModels() })
      const result = await layer.dispatch('GET', 'unknown-endpoint')
      expect(result).toEqual({})
    })

    it('non-GET methods return {} (writes belong to typed CRUD)', async () => {
      const layer = new InMemoryDataLayer({ models: makeModels() })
      const post = await layer.dispatch('POST', 'books', { title: 'A' })
      const patch = await layer.dispatch('PATCH', 'books/1', { title: 'B' })
      expect(post).toEqual({})
      expect(patch).toEqual({})
    })
  })

  describe('create', () => {
    it('gives a created record an id no stored record has', async () => {
      const layer = new InMemoryDataLayer({
        models: makeModels(),
        fixtures: { book: { '1': { id: '1', title: 'A' }, '2': { id: '2', title: 'B' } } }
      })

      const created = await layer.create('book', { title: 'C' })

      expect(created.id).toBe(3)
      expect(await layer.find('book', '1')).toMatchObject({ title: 'A' })
    })
  })

  describe('createInMemoryDataLayer', () => {
    it('serves every request from one store, so a write is read back on a later request', async () => {
      const factory = createInMemoryDataLayer({
        fixtures: { book: { a: { id: 'a', title: 'A' } } }
      })
      const models = makeModels()

      const created = await factory({ models }).create('book', { title: 'B' })
      await factory({ models }).update('book', 'a', { title: 'A2' })

      expect(await factory({ models }).find('book', String(created.id))).toMatchObject({
        title: 'B'
      })
      expect(await factory({ models }).find('book', 'a')).toMatchObject({ title: 'A2' })
    })

    it('reads back exactly what was written, by id, by id list and in a list', async () => {
      const layer = createInMemoryDataLayer({
        fixtures: { book: { a: { id: 'a', title: 'A', tags: ['x'] } } }
      })({ models: makeModels() })

      const created = await layer.create('book', { title: 'B', tags: ['y'] })
      const updated = await layer.update('book', 'a', { title: 'A2' })

      expect(created).toEqual({ id: 1, title: 'B', tags: ['y'] })
      expect(updated).toEqual({ id: 'a', title: 'A2', tags: ['x'] })
      expect(await layer.find('book', '1')).toEqual(created)
      expect(await layer.find('book', 'a')).toEqual(updated)
      const byIds = await layer.listNormalized('book', { id: ['a', '1'] })
      expect(byIds.records).toEqual([updated, created])
      expect((await layer.list('book')).records).toEqual([updated, created])
    })

    it('a caller mutating a record it read changes neither the store nor the fixtures', async () => {
      const fixtures = { book: { a: { id: 'a', title: 'A', tags: ['x'] } } }
      const store = createInMemoryDataLayer({ fixtures })({ models: makeModels() })
      const layer = store as InMemoryDataLayer

      const reads: Record<string, unknown>[] = [
        await store.find('book', 'a'),
        (await store.dispatch('GET', 'books/a')).data as Record<string, unknown>,
        ...((await store.list('book')).records as Record<string, unknown>[]),
        ...(await store.listNormalized('book', { id: ['a'] })).records,
        ...(await store.searchNormalized('book', 'A')).records,
        ...(await store.lookupNormalized('book', 'A')).records,
        ...((await store.dispatch('GET', 'books')).data as Record<string, unknown>[]),
        ...layer.recordsFor('book'),
        await store.update('book', 'a', {}),
        await store.create('book', { title: 'B', tags: ['y'] })
      ]
      for (const record of reads) {
        record.title = 'mutated'
        ;(record.tags as string[]).push('mutated')
      }

      expect(await store.find('book', 'a')).toEqual({ id: 'a', title: 'A', tags: ['x'] })
      expect(await store.find('book', '1')).toEqual({ id: 1, title: 'B', tags: ['y'] })
      expect(fixtures.book.a).toEqual({ id: 'a', title: 'A', tags: ['x'] })
    })

    it('a caller mutating an object after writing it does not change what is read back', async () => {
      const store = createInMemoryDataLayer({})({ models: makeModels() })
      const created = { title: 'B', tags: ['y'] }
      const changes = { title: 'B2', tags: ['z'] }

      await store.create('book', created)
      created.tags.push('mutated')
      await store.update('book', '1', changes)
      changes.tags.push('mutated')

      expect(await store.find('book', '1')).toEqual({ id: 1, title: 'B2', tags: ['z'] })
    })
  })

  describe('loadFixturesFromJson', () => {
    let tmp: string

    beforeEach(() => {
      tmp = mkdtempSync(join(tmpdir(), 'mcp-rune-fixtures-'))
    })
    afterEach(() => {
      rmSync(tmp, { recursive: true, force: true })
    })

    function writeJson(name: string, value: unknown): string {
      const path = join(tmp, name)
      writeFileSync(path, JSON.stringify(value), 'utf8')
      return path
    }

    it('reads the object-keyed shape verbatim', () => {
      const path = writeJson('books.json', {
        book: {
          '1': { id: '1', title: 'A' },
          '2': { id: '2', title: 'B' }
        }
      })

      const fixtures = loadFixturesFromJson(path)
      expect(Object.keys(fixtures.book!)).toEqual(['1', '2'])
      expect(fixtures.book!['1']).toEqual({ id: '1', title: 'A' })
    })

    it('auto-keys array-shaped models by record.id', () => {
      const path = writeJson('books.json', {
        book: [
          { id: 7, title: 'A' },
          { id: 'k-2', title: 'B' }
        ]
      })

      const fixtures = loadFixturesFromJson(path)
      expect(Object.keys(fixtures.book!).sort()).toEqual(['7', 'k-2'])
      expect(fixtures.book!['7']).toEqual({ id: 7, title: 'A' })
    })

    it('throws a clear error when an array entry is missing `id`', () => {
      const path = writeJson('books.json', {
        book: [{ id: 1, title: 'A' }, { title: 'B' }]
      })
      expect(() => loadFixturesFromJson(path)).toThrow(/missing required `id`/)
    })

    it('throws when the file is missing', () => {
      expect(() => loadFixturesFromJson(join(tmp, 'no-such-file.json'))).toThrow(/cannot read/)
    })

    it('throws when the top level is not an object', () => {
      const path = writeJson('arr.json', [{ id: 1 }])
      expect(() => loadFixturesFromJson(path)).toThrow(/top-level object keyed by model/)
    })
  })
})
