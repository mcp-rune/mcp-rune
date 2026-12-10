/**
 * A bookshelf backend for the data tools: the `book`, `author` and `genre`
 * models, every built-in kind among the book's attributes, a belongs-to and a
 * has-many association, and a fake API client answering the way a JSON
 * backend does. The records cover what a backend returns besides the
 * declared attributes: expanded associations, their ids, a derived field,
 * links, every attribute `null`, and an empty list.
 */

import type { ApiClient } from '#src/core/api-client.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { AttributesConfig } from '#src/mcp/models/model-definitions.js'

import { flatConvention } from './flat-convention.js'

export class Author extends BaseModel {
  static override description = 'A person who writes books'
  static override api = { endpoint: 'authors', convention: flatConvention }
  static override attributes: AttributesConfig = {
    name: { type: 'string', required: true, description: 'Full name' },
    born_on: { type: 'date' },
    email: { type: 'email' },
    website: { type: 'url' }
  }
}

export class Genre extends BaseModel {
  static override description = 'A kind of book'
  static override api = { endpoint: 'genres', convention: flatConvention }
  static override attributes: AttributesConfig = {
    name: { type: 'string', required: true },
    color: { type: 'color' }
  }
}

export class Book extends BaseModel {
  static override description = 'A book on the shelf'
  static override api = { endpoint: 'books', convention: flatConvention }
  static override attributes: AttributesConfig = {
    title: { type: 'string', required: true, description: 'The title on the cover' },
    summary: { type: 'text' },
    pages: { type: 'integer' },
    price: { type: 'decimal' },
    rating: { type: 'integer', format: 'rating', max: 5 },
    available: { type: 'boolean' },
    published_on: { type: 'date' },
    updated_at: { type: 'datetime' },
    reading_time: { type: 'time' },
    status: { type: 'enum', enumValues: ['reading', 'completed', 'wishlist'] },
    tags: { type: 'array' },
    catalogue_id: { type: 'uuid' },
    metadata: { type: 'json' },
    cover: { type: 'base64' },
    author_name: {
      type: 'string',
      derived: { from: 'author', field: 'name' },
      description: "The author's name"
    }
  }
  static override associations = {
    belongsTo: { author: { target_model: 'author', description: 'Who wrote it' } },
    hasMany: { genres: { target_model: 'genre', many: true as const } }
  }
}

export const BOOKSHELF_MODELS = { book: Book, author: Author, genre: Genre }

export const HERBERT = {
  id: 7,
  name: 'Frank Herbert',
  born_on: '1920-10-08',
  email: 'frank@example.com',
  website: 'https://example.com/herbert'
}

export const DUNE = {
  id: 1,
  title: 'Dune',
  summary: 'A desert planet.',
  pages: 412,
  price: '9.99',
  rating: 5,
  available: true,
  published_on: '1965-08-01',
  updated_at: '2026-12-01T10:00:00Z',
  reading_time: '20:30',
  status: 'completed',
  tags: ['classic', 'space'],
  catalogue_id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
  metadata: { edition: 1 },
  cover: 'aGVsbG8=',
  author_name: 'Frank Herbert',
  author_id: 7,
  author: HERBERT,
  genres: [{ id: 3, name: 'Science fiction', color: '#123456' }],
  genre_ids: [3],
  _links: { self: { href: 'https://api.example.com/books/1' } }
}

export const UNTITLED = {
  id: '2',
  title: null,
  summary: null,
  pages: null,
  price: null,
  rating: null,
  available: null,
  published_on: null,
  updated_at: null,
  reading_time: null,
  status: null,
  tags: null,
  catalogue_id: null,
  metadata: null,
  cover: null,
  author_name: null,
  author_id: null,
  author: null,
  genres: [],
  genre_ids: []
}

/** The records the backend holds, by endpoint. */
export interface BookshelfRecords {
  books: Record<string, unknown>[]
  authors: Record<string, unknown>[]
  genres: Record<string, unknown>[]
}

export function bookshelfRecords(): BookshelfRecords {
  return {
    books: [structuredClone(DUNE), structuredClone(UNTITLED)],
    authors: [structuredClone(HERBERT)],
    genres: [{ id: 3, name: 'Science fiction', color: '#123456' }]
  }
}

/**
 * An API client over `records`: `GET <endpoint>` lists, `GET <endpoint>/<id>`
 * finds, `POST` creates with the next id, `PATCH` and `DELETE` answer for a
 * record that exists.
 */
export function bookshelfApiClient(records: BookshelfRecords = bookshelfRecords()): ApiClient {
  const collection = (path: string): Record<string, unknown>[] => {
    const endpoint = path.split('/')[0] as keyof BookshelfRecords
    const found = records[endpoint]
    if (!found) throw new Error(`No collection at ${path}`)
    return found
  }
  const record = (path: string): Record<string, unknown> => {
    const id = path.split('/')[1]
    const found = collection(path).find((item) => String(item.id) === id)
    if (!found) throw new Error(`No record at ${path}`)
    return found
  }
  return {
    get: async (path: string) => (path.includes('/') ? record(path) : collection(path)),
    post: async (path: string, payload: Record<string, unknown>) => {
      const created = { id: collection(path).length + 100, ...payload }
      collection(path).push(created)
      return created
    },
    patch: async (path: string, payload: Record<string, unknown>) =>
      Object.assign(record(path), payload),
    put: async (path: string, payload: Record<string, unknown>) =>
      Object.assign(record(path), payload),
    delete: async (path: string) => {
      record(path)
      return {}
    }
  } as unknown as ApiClient
}
