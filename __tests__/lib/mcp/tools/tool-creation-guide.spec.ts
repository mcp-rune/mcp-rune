/**
 * The tools guide's examples of a tool asking for input and of a tool
 * declaring an output schema, read from the guide.
 *
 * Each TypeScript copy is type-checked with the project's strict
 * `tsconfig.json`, importing the framework's public `./tools` entry in place
 * of the package; each JavaScript copy is evaluated and served by a real
 * `HttpServer`, over a data layer holding books, and driven at revision
 * 2026-07-28 with raw JSON-RPC. The guide's other chapters are verified by
 * `docs:verify` from a scaffold; this one has no scaffold step to hang on, so
 * it is checked here, the way the prompt guide's example is.
 *
 * Without it the input example did not compile under strict TypeScript, and a
 * call carrying an answer but no state crashed it. A replay of its confirmed
 * retry, which the seal allows, deletes nothing.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'
import { z } from 'zod'

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

import {
  bearer,
  postModernRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../../__fixtures__/oauth-http-server.js'

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..')
const GUIDE = path.join(REPOSITORY, 'docs/guides/04-tools/tool-creation.md')

type Example = 'delete-book-tool' | 'shelf-summary-tool'

function guideExample(example: Example, language: 'ts' | 'js'): string {
  const guide = readFileSync(GUIDE, 'utf8')
  const fence = new RegExp(
    '```' + language + ' file=src/tools/' + example + '\\.' + language + '\\n([\\s\\S]*?)\\n```'
  ).exec(guide)
  if (!fence) throw new Error(`The guide has no ${example}.${language} example`)
  return fence[1]!
}

/** The type errors of a TypeScript example of the guide, compiled as a file of `src`. */
function typeErrors(example: Example): string[] {
  const file = path.join(REPOSITORY, 'src', 'guide-example', `${example}.ts`)
  const source = guideExample(example, 'ts').replace("'@mcp-rune/mcp-rune/tools'", "'../tools.js'")
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(REPOSITORY, 'tsconfig.json'),
    undefined,
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
      }
    }
  )!
  const options = { ...config.options, noEmit: true, incremental: false }
  const host = ts.createCompilerHost(options)
  const { getSourceFile, fileExists, readFile } = host
  host.getSourceFile = (name, language, ...rest) =>
    name === file
      ? ts.createSourceFile(name, source, language)
      : getSourceFile.call(host, name, language, ...rest)
  host.fileExists = (name) => name === file || fileExists.call(host, name)
  host.readFile = (name) => (name === file ? source : readFile.call(host, name))
  const program = ts.createProgram([file], options, host)
  return ts
    .getPreEmitDiagnostics(program, program.getSourceFile(file))
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
}

/** The guide's JavaScript `DeleteBookTool`, evaluated against the framework. */
function guideDeleteBookTool(): typeof BaseTool {
  const body = guideExample('delete-book-tool', 'js')
    .replace(/^import .*$/gm, '')
    .replace('export class DeleteBookTool', 'return class DeleteBookTool')
  return new Function('z', 'BaseTool', 'textResult', body)(z, BaseTool, textResult)
}

/** A shelf of one book, counting the deletions it was asked for. */
function shelf(): { dataLayer: DataLayer; deletions: string[] } {
  const books = new Map([['b1', { id: 'b1', title: 'Dune' }]])
  const deletions: string[] = []
  const dataLayer = {
    find: async (_model: string, id: string) => {
      const book = books.get(id)
      if (!book) throw new Error(`No book found with id "${id}"`)
      return book
    },
    delete: async (_model: string, id: string) => {
      deletions.push(id)
      if (!books.delete(id)) throw new Error(`No book found with id "${id}"`)
      return {}
    }
  } as unknown as DataLayer
  return { dataLayer, deletions }
}

const CONFIRMED = { confirmation: { action: 'accept', content: { confirm: true } } }

describe("the tools guide's example of a tool asking for input", () => {
  let served: ServedOAuthHttpServer
  let books: ReturnType<typeof shelf>
  let token: string

  beforeEach(async () => {
    books = shelf()
    served = await serveOAuthHttpServer({
      toolRegistry: () =>
        new ToolRegistry({
          models: {},
          toolClasses: { delete_book: guideDeleteBookTool() },
          createApiClient: () => ({}) as never,
          dataLayer: () => books.dataLayer
        }),
      requestState: { key: 'a key of at least thirty-two bytes, shared by every process' }
    })
    token = served.authServer.issueToken('books:write')
  })

  afterEach(async () => {
    await served.close()
  })

  async function deleteBook(
    extra: { inputResponses?: unknown; requestState?: string } = {}
  ): Promise<Record<string, any>> {
    const reply = await postModernRpc(
      `${served.baseUrl}/mcp`,
      'tools/call',
      {
        name: 'delete_book',
        arguments: { id: 'b1' },
        ...extra,
        _meta: { 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } }
      },
      bearer(token)
    )
    const [message] = await rpcMessages(reply)
    return (message as Record<string, any>).result
  }

  it('type-checks under the project strict configuration', () => {
    expect(typeErrors('delete-book-tool')).toEqual([])
  }, 60000)

  it('asks for confirmation, then deletes the book once the user confirms', async () => {
    const first = await deleteBook()
    expect(first).toMatchObject({
      resultType: 'input_required',
      inputRequests: { confirmation: { params: { message: 'Delete "Dune"?' } } }
    })
    expect(books.deletions).toEqual([])

    const retry = await deleteBook({
      inputResponses: CONFIRMED,
      requestState: first.requestState
    })

    expect(retry.content).toEqual([{ type: 'text', text: 'Deleted "Dune".' }])
    expect(books.deletions).toEqual(['b1'])
  })

  it('deletes nothing when its confirmed retry is replayed', async () => {
    const first = await deleteBook()
    const retry = { inputResponses: CONFIRMED, requestState: first.requestState }
    await deleteBook(retry)

    const replay = await deleteBook(retry)

    expect(replay).toMatchObject({ isError: true })
    expect(books.deletions).toEqual(['b1'])
  })

  it('asks again when a call carries an answer but no state', async () => {
    const result = await deleteBook({ inputResponses: CONFIRMED })

    expect(result.resultType).toBe('input_required')
    expect(books.deletions).toEqual([])
  })
})

/** The guide's JavaScript `ShelfSummaryTool`, evaluated against the framework. */
function guideShelfSummaryTool(): typeof BaseTool {
  const body = guideExample('shelf-summary-tool', 'js')
    .replace(/^import .*$/gm, '')
    .replace('export class ShelfSummaryTool', 'return class ShelfSummaryTool')
  return new Function('BaseTool', body)(BaseTool)
}

/** A shelf of three books, one of them being read. */
function threeBooks(): DataLayer {
  const books = [
    { id: 'b1', title: 'Dune', status: 'reading' },
    { id: 'b2', title: 'Emma', status: 'completed' },
    { id: 'b3', title: 'Kim', status: 'to_read' }
  ]
  return {
    listNormalized: async (_model: string, filters: Record<string, unknown> = {}) => {
      const records = books.filter((book) => !filters.status || book.status === filters.status)
      return { records, pagination: { page: 1, per_page: 25, total: records.length } }
    }
  } as unknown as DataLayer
}

describe("the tools guide's example of a tool declaring an output schema", () => {
  let served: ServedOAuthHttpServer
  let token: string

  beforeEach(async () => {
    served = await serveOAuthHttpServer({
      toolRegistry: () =>
        new ToolRegistry({
          models: {},
          toolClasses: { shelf_summary: guideShelfSummaryTool() },
          createApiClient: () => ({}) as never,
          dataLayer: () => threeBooks()
        })
    })
    token = served.authServer.issueToken('books:read')
  })

  afterEach(async () => {
    await served.close()
  })

  async function rpc(
    method: string,
    params: Record<string, unknown>
  ): Promise<Record<string, any>> {
    const reply = await postModernRpc(`${served.baseUrl}/mcp`, method, params, bearer(token))
    const [message] = await rpcMessages(reply)
    return (message as Record<string, any>).result
  }

  it('type-checks under the project strict configuration', () => {
    expect(typeErrors('shelf-summary-tool')).toEqual([])
  }, 60000)

  it('lists its title, its icons and its output schema', async () => {
    const { tools } = await rpc('tools/list', {})

    expect(tools).toEqual([
      expect.objectContaining({
        name: 'shelf_summary',
        title: 'Shelf Summary',
        icons: [{ src: 'https://bookshelf.example/icons/shelf.svg', mimeType: 'image/svg+xml' }],
        outputSchema: expect.objectContaining({ required: ['total', 'reading'] })
      })
    ])
  })

  it('answers the count as structured content, serialized as its text', async () => {
    const result = await rpc('tools/call', { name: 'shelf_summary', arguments: {} })

    expect(result.structuredContent).toEqual({ total: 3, reading: 1 })
    expect(JSON.parse(result.content[0].text)).toEqual({ total: 3, reading: 1 })
  })
})
