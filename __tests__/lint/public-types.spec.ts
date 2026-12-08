/**
 * The public API is declared in the framework's own types
 *
 * No declaration a public subpath exports, directly or through the
 * declarations it re-exports and imports, references a package of the
 * `@modelcontextprotocol/` scope. A deployer's code then compiles against
 * types the framework owns, so moving to another SDK line changes the
 * protocol seam and not the public API. Before this held, `ToolResult` was
 * the SDK's `CallToolResult` and `createServer` returned the SDK's
 * `McpServer`.
 *
 * The guard walks the built declarations in `dist` from each `types` entry
 * of package.json's `exports`, following relative and `#src/` specifiers, as
 * TypeScript's import scanner reports them (static, type-only and
 * `import()` type references alike).
 *
 * The seam's own declaration file is read too, whether or not a public
 * declaration reaches it: a seam export whose type the compiler infers from
 * the SDK is written there as an `import()` of the SDK, and would reach a
 * public module the moment one re-exports or names it. An inferred shape the
 * compiler inlines leaves no specifier at all; the lint rule requiring
 * explicit types on every seam export covers that.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

const PROTOCOL_SCOPE = '@modelcontextprotocol/'
const SEAM_DECLARATION = path.join('dist', 'mcp', 'protocol', 'index.d.ts')
// ADR 0020 lets the two transport classes through the seam, for the HTTP and
// stdio servers to construct.
const SDK_EXPORTS_OF_THE_SEAM = [
  '@modelcontextprotocol/sdk/server/stdio.js',
  '@modelcontextprotocol/sdk/server/streamableHttp.js'
]

interface PackageJson {
  exports: Record<string, { types: string }>
}

function publicEntries(): string[] {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson
  return Object.values(pkg.exports).map((entry) => path.normalize(entry.types))
}

function specifiersIn(declarationFile: string): string[] {
  const { importedFiles, referencedFiles, typeReferenceDirectives, ambientExternalModules } =
    ts.preProcessFile(readFileSync(declarationFile, 'utf8'), true, true)
  return [
    ...[...importedFiles, ...referencedFiles, ...typeReferenceDirectives].map(
      (reference) => reference.fileName
    ),
    ...(ambientExternalModules ?? [])
  ]
}

function resolveDeclaration(fromFile: string, specifier: string): string | undefined {
  let target: string
  if (specifier.startsWith('#src/')) target = path.join('dist', specifier.slice('#src/'.length))
  else if (specifier.startsWith('.')) target = path.join(path.dirname(fromFile), specifier)
  else return undefined

  const stem = target.replace(/\.js$/, '')
  return [`${stem}.d.ts`, path.join(stem, 'index.d.ts')].find((candidate) => existsSync(candidate))
}

function sourceOf(declarationFile: string): string {
  return path.join('src', path.relative('dist', declarationFile).replace(/\.d\.ts$/, '.ts'))
}

interface Reference {
  declaration: string
  specifier: string
  via: string[]
}

function walkPublicDeclarations(): { reached: string[]; protocolReferences: Reference[] } {
  const reachedVia = new Map<string, string[]>()
  const queue = publicEntries().map((entry) => ({ file: entry, via: [entry] }))
  const protocolReferences: Reference[] = []

  while (queue.length > 0) {
    const { file, via } = queue.shift()!
    if (reachedVia.has(file)) continue
    reachedVia.set(file, via)
    for (const specifier of specifiersIn(file)) {
      if (specifier.startsWith(PROTOCOL_SCOPE)) {
        protocolReferences.push({ declaration: file, specifier, via })
        continue
      }
      const next = resolveDeclaration(file, specifier)
      if (next) queue.push({ file: next, via: [...via, next] })
    }
  }
  return { reached: [...reachedVia.keys()], protocolReferences }
}

describe('lint/public-types', () => {
  it('no public subpath exports a type declared by the MCP SDK', () => {
    const missing = publicEntries().filter((entry) => !existsSync(entry))
    expect(missing, 'run `npm run build` first').toEqual([])

    const { reached, protocolReferences } = walkPublicDeclarations()

    const stale = reached.filter((declaration) => {
      const source = sourceOf(declaration)
      return existsSync(source) && statSync(source).mtimeMs > statSync(declaration).mtimeMs
    })
    expect(stale, 'declarations older than their sources: run `npm run build`').toEqual([])

    expect(reached.length).toBeGreaterThan(publicEntries().length)
    expect(
      protocolReferences.map(
        ({ declaration, specifier, via }) =>
          `${declaration} imports ${specifier} (${via.join(' > ')})`
      )
    ).toEqual([])
  })

  it("the protocol seam's declarations name no SDK package beyond what ADR 0020 lets through", () => {
    expect(existsSync(SEAM_DECLARATION), 'run `npm run build` first').toBe(true)
    const source = sourceOf(SEAM_DECLARATION)
    expect(
      statSync(source).mtimeMs <= statSync(SEAM_DECLARATION).mtimeMs,
      'the seam declaration is older than its source: run `npm run build`'
    ).toBe(true)

    const sdkSpecifiers = specifiersIn(SEAM_DECLARATION).filter((specifier) =>
      specifier.startsWith(PROTOCOL_SCOPE)
    )
    expect(
      sdkSpecifiers.filter((specifier) => !SDK_EXPORTS_OF_THE_SEAM.includes(specifier))
    ).toEqual([])
  })
})
