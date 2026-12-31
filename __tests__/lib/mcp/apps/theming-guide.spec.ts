/**
 * The apps guide's example of loading a font from another origin, read from the guide.
 *
 * A bundled view declares a policy with no `resourceDomains`, so a host
 * blocks a font a deployer's `themeOverrides.css` loads from another origin.
 * The guide shows the way out: re-register each app with that origin added
 * to its `ui.csp`. Its TypeScript copy is type-checked with the project's
 * strict `tsconfig.json`, importing the framework's public `./apps` entry in
 * place of the package; its JavaScript copy is evaluated and applied to the
 * default apps, and every view the server then serves must declare the
 * origin its injected font is loaded from.
 *
 * Without it, the guide said nothing of the block, and an example written
 * against the registry could drift from what the registry accepts.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import ts from 'typescript'

import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import type { AppRegistry, ThemeOverrides } from '#src/mcp/apps/lib/registry.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { createServer } from '#src/mcp/server-factory.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { configureLogging } from '#src/runtime/logger.js'

configureLogging({ level: 'error' })

const REPOSITORY = path.resolve(import.meta.dirname, '../../../..')
const GUIDE = path.join(REPOSITORY, 'docs/guides/05-apps/mcp-apps-arch.md')

function guideExample(language: 'ts' | 'js'): string {
  const guide = readFileSync(GUIDE, 'utf8')
  const fence = new RegExp(
    '```' +
      language +
      ' file=examples/mcp-apps-theming-font\\.' +
      language +
      '\\n([\\s\\S]*?)\\n```'
  ).exec(guide)
  if (!fence) throw new Error(`The guide has no mcp-apps-theming-font.${language} example`)
  return fence[1]!
}

/** The type errors of the guide's TypeScript example, compiled as a file of `src`. */
function typeErrors(): string[] {
  const file = path.join(REPOSITORY, 'src', 'guide-example', 'mcp-apps-theming-font.ts')
  const source = guideExample('ts').replace("'@mcp-rune/mcp-rune/apps'", "'../apps.js'")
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

interface FontExample {
  FONT_ORIGIN: string
  fontOverrides: ThemeOverrides
  allowFontOrigin(registry: AppRegistry): AppRegistry
}

/** The guide's JavaScript example, evaluated. */
function guideFontExample(): FontExample {
  const body = guideExample('js').replace(/^export /gm, '')
  return new Function(`${body}\nreturn { FONT_ORIGIN, fontOverrides, allowFontOrigin }`)()
}

class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override attributes = { title: { type: 'string', label: 'Title', required: true } }
}

// Type-checking the whole public entry takes seconds, many on a loaded machine.
vi.setConfig({ testTimeout: 60_000 })

describe("the apps guide's example of loading a font from another origin", () => {
  it("the guide's font example type-checks against the public apps entry", () => {
    expect(typeErrors()).toEqual([])
  })

  it('a font loaded through theme overrides is declared on every view the server serves', async () => {
    const { FONT_ORIGIN, fontOverrides, allowFontOrigin } = guideFontExample()
    const appRegistry = allowFontOrigin(
      createDefaultAppRegistry({
        modelClasses: { book: Book },
        namespace: 'bookshelf',
        themeOverrides: fontOverrides
      })
    )
    const server = createServer({
      name: 'bookshelf',
      version: '1.0.0',
      transport: 'in-memory',
      client: { rendersViews: true },
      toolRegistry: new ToolRegistry({ toolClasses: {}, models: { book: Book } }),
      appRegistry,
      getAccessToken: async () => 'token'
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'host', version: '1.0.0' })
    await client.connect(clientTransport)

    // A re-registered app keeps its handler with the output schema it answers.
    const form = appRegistry.getApp('new_model_app')!
    const opened = await form.handleToolCall!({ model: 'book', mode: 'form' }, {})
    expect(form.outputSchema).toBeDefined()
    expect(opened.isError).toBeFalsy()
    expect(opened.structuredContent).toMatchObject({ mode: 'create' })

    const { resources } = await client.listResources()
    const views = resources.filter((resource) => resource.uri.startsWith('ui://'))
    expect(views.length).toBeGreaterThan(0)
    for (const { uri } of views) {
      const { contents } = await client.readResource({ uri })
      const item = contents[0] as {
        text: string
        _meta?: { ui?: { csp?: { resourceDomains?: string[] } } }
      }
      expect({ uri, loadsFont: item.text.includes(`url('${FONT_ORIGIN}/`) }).toEqual({
        uri,
        loadsFont: true
      })
      expect({ uri, declared: item._meta?.ui?.csp?.resourceDomains }).toEqual({
        uri,
        declared: [FONT_ORIGIN]
      })
    }
    await client.close()
  })
})
