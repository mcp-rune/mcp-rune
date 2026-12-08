/**
 * Imports point down the layers, and no two modules import each other
 *
 * `LAYERS` in `eslint.config.js` orders the layers of `src` bottom first and
 * names the folders of each. A module imports from its own layer or a lower
 * one, and the import graph between modules has no cycle. A type-only import
 * counts: it ties the declarations together just as a value import ties the
 * code, and it is how an upward dependency first creeps in.
 *
 * The source guard reads every script under `src` with TypeScript's own import
 * scanner, so it sees static, type-only, dynamic and re-exported imports, and
 * it fails on a folder directly under `src` or `src/mcp` that no layer names,
 * and on a table entry whose path no longer exists. The lint rule built from
 * the same table is checked as well, since a pattern that matches nothing
 * goes silently inert.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { ESLint } from 'eslint'
import ts from 'typescript'

import { LAYERS } from '../../eslint.config.js'

interface Layer {
  name: string
  paths: Array<string | { path: string; reason: string }>
}

const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/
const BUILD_OUTPUT = new Set(['dist', 'node_modules'])
const ROOTS = ['src', 'src/mcp']

const layers = LAYERS as Layer[]
const entries = layers.flatMap((layer, rank) =>
  layer.paths.map((entry) => ({
    path: typeof entry === 'string' ? entry : entry.path,
    layer: layer.name,
    rank
  }))
)

function scriptsUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return BUILD_OUTPUT.has(entry.name) ? [] : scriptsUnder(full)
    return SCRIPT.test(entry.name) ? [full.split(path.sep).join('/')] : []
  })
}

function layerOf(file: string) {
  const covering = entries.filter(
    (entry) => file === entry.path || file.startsWith(`${entry.path}/`)
  )
  return covering.sort((a, b) => b.path.length - a.path.length)[0]
}

function specifiers(source: string): string[] {
  const { importedFiles } = ts.preProcessFile(source, true, true)
  return importedFiles.map((reference) => reference.fileName)
}

function resolve(from: string, specifier: string): string | undefined {
  let target: string
  if (specifier.startsWith('#src/')) target = `src/${specifier.slice('#src/'.length)}`
  else if (specifier.startsWith('.')) target = path.posix.join(path.posix.dirname(from), specifier)
  else return undefined
  const candidates = [target.replace(/\.js$/, '.ts'), target, `${target}.ts`, `${target}/index.ts`]
  return candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile())
}

function importGraph(files: string[]): Map<string, string[]> {
  return new Map(
    files.map((file) => {
      const targets = specifiers(readFileSync(file, 'utf8'))
        .map((specifier) => resolve(file, specifier))
        .filter((target): target is string => target !== undefined)
      return [file, [...new Set(targets)]]
    })
  )
}

function upwardImports(graph: Map<string, string[]>): string[] {
  return [...graph].flatMap(([from, targets]) => {
    const own = layerOf(from)
    return targets.flatMap((to) => {
      const theirs = layerOf(to)
      if (!own || !theirs || theirs.rank <= own.rank) return []
      return [`${from} (${own.layer}) -> ${to} (${theirs.layer})`]
    })
  })
}

function cycles(graph: Map<string, string[]>): string[] {
  let next = 0
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const found: string[] = []

  const visit = (file: string) => {
    index.set(file, next)
    low.set(file, next++)
    stack.push(file)
    onStack.add(file)
    for (const target of graph.get(file) ?? []) {
      if (!index.has(target)) {
        visit(target)
        low.set(file, Math.min(low.get(file)!, low.get(target)!))
      } else if (onStack.has(target)) {
        low.set(file, Math.min(low.get(file)!, index.get(target)!))
      }
    }
    if (low.get(file) !== index.get(file)) return
    const component: string[] = []
    let member: string
    do {
      member = stack.pop()!
      onStack.delete(member)
      component.push(member)
    } while (member !== file)
    if (component.length > 1) found.push(component.sort().join(' <-> '))
  }

  for (const file of graph.keys()) if (!index.has(file)) visit(file)
  return found.sort()
}

function unclassifiedFolders(): string[] {
  return ROOTS.flatMap((root) =>
    readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !BUILD_OUTPUT.has(entry.name))
      .map((entry) => `${root}/${entry.name}`)
      .filter((folder) => !ROOTS.includes(folder))
      .filter((folder) => !entries.some((entry) => entry.path === folder))
  )
}

describe('lint/import-direction', () => {
  it('no module imports from a layer above its own', () => {
    const files = scriptsUnder('src')
    const graph = importGraph(files)

    expect(entries.map((entry) => entry.path).filter((p) => !existsSync(p))).toEqual([])
    expect(unclassifiedFolders()).toEqual([])
    expect(files.filter((file) => !layerOf(file))).toEqual([])
    expect(upwardImports(graph)).toEqual([])
    expect(cycles(graph)).toEqual([])
  })

  it('the source guard sees static, type-only, dynamic and re-exported imports', () => {
    const forms = [
      "import { BaseTool } from '#src/mcp/tools/base-tool.js'",
      "import type { ToolResult } from '#src/mcp/tools/tool-result.js'",
      "const tools = await import('#src/mcp/tools/base-tool.js')",
      "export type { ToolClass } from '../tools/base-tool.js'",
      "export * from '../tools/base-tool.js'",
      "type Tool = import('#src/mcp/tools/base-tool.js').BaseTool"
    ]
    for (const form of forms) {
      expect(specifiers(form), form).toHaveLength(1)
    }
  })

  describe('the lint rule', () => {
    const eslint = new ESLint({ cwd: process.cwd() })

    async function layerHits(code: string, filePath: string): Promise<number> {
      const [result] = await eslint.lintText(code, { filePath, warnIgnored: true })
      return (result?.messages ?? []).filter(
        (message) =>
          message.ruleId === 'no-restricted-imports' && message.message.includes('LAYERS')
      ).length
    }

    it.each([
      ['#src/mcp/analysis-layer/edge-extraction.js', 'src/runtime/guard-fixture.ts'],
      ['../../tools/base-tool.js', 'src/mcp/data-layer/model-service/guard-fixture.ts'],
      ['#src/mcp/tools/tool-result.js', 'src/mcp/data-layer/api-conventions/guard-fixture.ts'],
      ['#src/mcp/data-layer/data-layer.js', 'src/mcp/data-layer/types.ts'],
      ['#src/mcp/data-layer/api-extensions/search/index.js', 'src/mcp/data-layer/guard-fixture.ts'],
      ['#src/mcp/model-layer/derived-fields.js', 'src/mcp/models/guard-fixture.ts'],
      ['#src/mcp/prompts/prompt-registry.js', 'src/mcp/model-layer/guard-fixture.ts'],
      ['#src/mcp/schema/validate-registries.js', 'src/mcp/models/guard-fixture.ts'],
      ['../scope-enforcement.js', 'src/mcp/tools/guard-fixture.ts'],
      ['#src/mcp/extensions/tool-flow.js', 'src/mcp/apps/lib/guard-fixture.ts'],
      ['#src/server.js', 'src/mcp/http-server.ts'],
      ['#src/mcp/data-layer/data-layer.js', 'src/mcp/protocol/index.ts'],
      ['#src/mcp/http-server.js', 'src/mcp/apps/shared/apps-client.js'],
      ['./data-layer.js', 'src/mcp/data-layer/types.ts'],
      ['./request-shapers/default.js', 'src/mcp/data-layer/api-extensions/search/types.ts'],
      ['../types.js', 'src/mcp/data-layer/api-extensions/search/capabilities.ts'],
      ['./generators/helpers.js', 'src/mcp/prompts/prompt-definitions.ts'],
      ['../server.js', 'src/mcp/scope-enforcement.ts']
    ])('refuses %s in %s', async (specifier, filePath) => {
      const hits = await layerHits(
        `import { X } from '${specifier}'\nexport const y = X\n`,
        filePath
      )
      expect(hits).toBeGreaterThan(0)
    })

    it('refuses a type-only import from a layer above', async () => {
      const hits = await layerHits(
        "import type { ToolLogger } from '#src/mcp/tools/base-tool.js'\nexport type L = ToolLogger\n",
        'src/mcp/data-layer/guard-fixture.ts'
      )
      expect(hits).toBeGreaterThan(0)
    })

    it.each([
      ['#src/mcp/data-layer/api-conventions/base-convention.js', 'src/mcp/models/guard-fixture.ts'],
      ['#src/mcp/data-layer/types.js', 'src/mcp/data-layer/api-conventions/guard-fixture.ts'],
      [
        '#src/mcp/data-layer/api-extensions/search/capabilities.js',
        'src/mcp/data-layer/guard-fixture.ts'
      ],
      ['#src/mcp/prompts/prompt-definitions.js', 'src/mcp/model-layer/guard-fixture.ts'],
      ['#src/runtime/embedding-text.js', 'src/mcp/analysis-layer/guard-fixture.ts'],
      ['#src/mcp/data-layer/data-layer.js', 'src/mcp/analysis-layer/guard-fixture.ts'],
      ['#src/mcp/tools/tool-result.js', 'src/mcp/apps/lib/guard-fixture.ts'],
      ['#src/mcp/apps/lib/app-form-validator.js', 'src/mcp/schema/validate-registries.ts'],
      ['../tools/tool-registry.js', 'src/mcp/scope-enforcement.ts'],
      ['./mcp/tools/base-tool.js', 'src/tools.ts']
    ])('allows %s in %s', async (specifier, filePath) => {
      const hits = await layerHits(
        `import { X } from '${specifier}'\nexport const y = X\n`,
        filePath
      )
      expect(hits).toBe(0)
    })
  })
})
