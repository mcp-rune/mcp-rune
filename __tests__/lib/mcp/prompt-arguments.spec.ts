/**
 * The arguments a prompt declares, as a client meets them over a real
 * `HttpServer`, at revisions 2026-07-28 and 2025-11-25.
 *
 * The contract: a prompt declares its arguments in `static arguments` (name,
 * description, required); `prompts/list` lists them; `prompts/get` refuses a
 * request missing a required one with -32602 before the prompt runs, as the
 * specification's error handling says. The specification gives an undeclared
 * argument no error, so it is not refused: a prompt that declares arguments
 * receives only those it declares, and one that declares none receives every
 * argument sent, as a prompt written before declarations existed expects;
 * so does a class a hand-written registry returns that is not a `BasePrompt`.
 * A required argument is present only when the request carries it as its own
 * key, whatever its name.
 *
 * Without it a client building its form from `prompts/list` never sent an
 * argument, and a prompt missing one rendered the text `undefined`.
 *
 * The prompt-creation guide's own example is read from the guide and served.
 */

import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { HttpServer } from '#src/mcp/http-server.js'
import { BasePrompt } from '#src/mcp/prompts/base-prompt.js'
import {
  BasePromptRegistry,
  type PromptClass,
  type PromptRegistry
} from '#src/mcp/prompts/prompt-registry.js'
import { createServer } from '#src/mcp/server-factory.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'

import { postModernRpc, postRpc, rpcMessages } from '../../__fixtures__/oauth-http-server.js'

const INVALID_PARAMS = -32602
const GUIDE = path.resolve(
  import.meta.dirname,
  '../../../docs/guides/03-the-prompt/prompt-creation.md'
)

/** The guide's JavaScript `CoverPrompt`, evaluated against the framework's `BasePrompt`. */
function guideCoverPrompt(): typeof BasePrompt {
  const guide = readFileSync(GUIDE, 'utf8')
  const fence = /```js file=src\/prompts\/cover-prompt\.js\n([\s\S]*?)\n```/.exec(guide)
  if (!fence) throw new Error('The guide has no cover-prompt.js example')
  const body = fence[1]!
    .replace(/^import .*$/m, '')
    .replace('export class CoverPrompt', 'return class CoverPrompt')
  return new Function('BasePrompt', body)(BasePrompt) as typeof BasePrompt
}

class ReviewPrompt extends BasePrompt {
  static override arguments = [
    { name: 'title', description: "The book's title", required: true },
    { name: 'tone', description: 'How the review sounds' }
  ]
  override get promptContent(): string {
    return `Review "${this.args.title}" (${JSON.stringify(this.args)}).`
  }
}

class EchoPrompt extends BasePrompt {
  override get promptContent(): string {
    return JSON.stringify(this.args)
  }
}

class RenamePrompt extends BasePrompt {
  static override arguments = [{ name: 'constructor', description: 'Who built it', required: true }]
  override get promptContent(): string {
    return `Built by ${this.args.constructor}.`
  }
}

/** A prompt a hand-written registry serves, which is not a `BasePrompt`. */
class PlainNote {
  readonly args: Record<string, string>
  constructor(args: Record<string, string> = {}) {
    this.args = args
  }
  get promptContent(): string {
    return `A note: ${JSON.stringify(this.args)}`
  }
}

const listener = await new Promise<http.Server>((resolve) => {
  const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
})
const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
const mcpUrl = `${baseUrl}/mcp`

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('review_book', ReviewPrompt, { description: 'Review a book' })
promptRegistry.register('echo', EchoPrompt, { description: 'Echo the arguments' })
promptRegistry.register('cover_prompt', guideCoverPrompt(), { description: 'Suggest a cover' })
promptRegistry.register('rename', RenamePrompt, { description: 'Name who built it' })

/** A registry written by hand: it serves `plain_note` itself and the rest from `promptRegistry`. */
const handWrittenRegistry: PromptRegistry = {
  getDefinitions: () => [
    ...promptRegistry.getDefinitions(),
    { name: 'plain_note', description: 'A plain note' }
  ],
  getPrompt: (name, args = {}) =>
    name === 'plain_note'
      ? {
          description: 'A plain note',
          messages: [
            { role: 'user', content: { type: 'text', text: new PlainNote(args).promptContent } }
          ]
        }
      : promptRegistry.getPrompt(name, args),
  getPromptClass: (name) =>
    name === 'plain_note'
      ? (PlainNote as unknown as PromptClass)
      : promptRegistry.getPromptClass(name)
}
const toolRegistry = new ToolRegistry({
  models: {},
  promptRegistry,
  toolClasses: {}
})

listener.on(
  'request',
  new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: {
      name: 'bookshelf',
      createServer: (request) =>
        createServer({
          name: 'bookshelf',
          version: '1.0.0',
          ...request,
          toolRegistry,
          promptRegistry: handWrittenRegistry
        })
    }
  }).app
)

afterAll(async () => {
  listener.closeAllConnections()
  await new Promise<void>((resolve) => listener.close(() => resolve()))
})

const revisions: Array<
  [string, (method: string, params: Record<string, unknown>) => Promise<Response>]
> = [
  ['2026-07-28', (method, params) => postModernRpc(mcpUrl, method, params)],
  [
    '2025-11-25',
    (method, params) => postRpc(mcpUrl, method, params, { 'mcp-protocol-version': '2025-11-25' })
  ]
]

describe.each(revisions)('prompt arguments at %s', (_revision, post) => {
  async function reply(
    method: string,
    params: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const [message] = await rpcMessages(await post(method, params))
    return message!
  }

  async function text(name: string, args: Record<string, string>): Promise<unknown> {
    const { result } = (await reply('prompts/get', { name, arguments: args })) as {
      result: { messages: Array<{ content: { text?: string } }> }
    }
    return result.messages.map(({ content }) => content.text ?? content)
  }

  it('prompts/list lists the arguments a prompt declares', async () => {
    const { result } = (await reply('prompts/list', {})) as {
      result: { prompts: Array<Record<string, unknown>> }
    }

    expect(result.prompts).toContainEqual({
      name: 'review_book',
      description: 'Review a book',
      arguments: [
        { name: 'title', description: "The book's title", required: true },
        { name: 'tone', description: 'How the review sounds' }
      ]
    })
    expect(result.prompts).toContainEqual({ name: 'echo', description: 'Echo the arguments' })
  })

  it('a request missing a required argument is refused with invalid params before the prompt runs', async () => {
    const getter = vi.spyOn(ReviewPrompt.prototype, 'promptContent', 'get')

    const answer = await reply('prompts/get', { name: 'review_book', arguments: { tone: 'warm' } })

    expect(answer.error).toMatchObject({
      code: INVALID_PARAMS,
      message: expect.stringContaining('title')
    })
    expect(getter).not.toHaveBeenCalled()
    getter.mockRestore()
  })

  it('an argument the prompt does not declare is ignored', async () => {
    expect(await text('review_book', { title: 'Dune', shelf: 'top' })).toEqual([
      'Review "Dune" ({"title":"Dune"}).'
    ])
  })

  it('a prompt class that declares no arguments, including one that is not a BasePrompt, is served as on master', async () => {
    expect(await text('echo', { title: 'Dune', shelf: 'top' })).toEqual([
      '{"title":"Dune","shelf":"top"}'
    ])
    expect(await text('plain_note', { title: 'Dune' })).toEqual(['A note: {"title":"Dune"}'])
    expect(await text('plain_note', {})).toEqual(['A note: {}'])
  })

  it('a required argument is refused when absent, whatever its name', async () => {
    const refused = await reply('prompts/get', { name: 'rename', arguments: {} })

    expect(refused.error).toMatchObject({
      code: INVALID_PARAMS,
      message: expect.stringContaining('constructor')
    })
    expect(await text('rename', { constructor: 'Ada' })).toEqual(['Built by Ada.'])
  })

  it("the guide's cover prompt declares its arguments and embeds the chapter it is given", async () => {
    const { result } = (await reply('prompts/list', {})) as {
      result: { prompts: Array<{ name: string; arguments?: Array<{ name: string }> }> }
    }
    const cover = result.prompts.find((prompt) => prompt.name === 'cover_prompt')
    const refused = await reply('prompts/get', { name: 'cover_prompt', arguments: {} })

    expect(cover?.arguments?.map((argument) => argument.name)).toEqual(['title', 'chapterUri'])
    expect(refused.error).toMatchObject({ code: INVALID_PARAMS })
    expect(
      await text('cover_prompt', { title: 'Dune', chapterUri: 'books://dune/chapter-1' })
    ).toEqual([
      { type: 'resource', resource: expect.objectContaining({ uri: 'books://dune/chapter-1' }) },
      'Suggest a cover for "Dune".'
    ])
  })
})
