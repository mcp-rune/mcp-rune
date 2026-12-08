/**
 * The protocol seams are the only importers of the MCP packages
 *
 * `src/mcp/protocol/index.ts` (the server) and
 * `src/mcp/apps/shared/apps-client.js` (the view bundles) are the only files
 * under `src` that import a package of the `@modelcontextprotocol/` scope:
 * the SDK, the Apps package, or a package of another SDK line. Moving to
 * another SDK line then changes those two files and nothing else.
 *
 * The source guard reads every script under `src` with TypeScript's own
 * import scanner, so it sees type-only, dynamic and re-exported imports that
 * the lint rule cannot, and it fails if a seam is renamed or emptied without
 * this list following. The lint rule is checked as well, since a pattern that
 * matches nothing goes silently inert.
 */

import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { ESLint } from 'eslint'
import ts from 'typescript'

const PROTOCOL_SCOPE = '@modelcontextprotocol/'
const SEAMS = ['src/mcp/protocol/index.ts', 'src/mcp/apps/shared/apps-client.js']
const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/
const BUILD_OUTPUT = new Set(['dist', 'node_modules'])

function scriptsUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return BUILD_OUTPUT.has(entry.name) ? [] : scriptsUnder(full)
    return SCRIPT.test(entry.name) ? [full] : []
  })
}

function protocolImports(source: string): string[] {
  const { importedFiles, referencedFiles, typeReferenceDirectives } = ts.preProcessFile(
    source,
    true,
    true
  )
  return [...importedFiles, ...referencedFiles, ...typeReferenceDirectives]
    .map((reference) => reference.fileName)
    .filter((specifier) => specifier.startsWith(PROTOCOL_SCOPE))
}

describe('lint/protocol-seam', () => {
  it('only the protocol seam imports the MCP SDK packages', () => {
    const importers = scriptsUnder('src')
      .map((file) => file.split(path.sep).join('/'))
      .filter((file) => protocolImports(readFileSync(file, 'utf8')).length > 0)

    const outsideTheSeams = importers.filter((file) => !SEAMS.includes(file))
    expect(outsideTheSeams).toEqual([])
    expect(importers.sort()).toEqual([...SEAMS].sort())
  })

  it('the source guard sees static, type-only, dynamic and re-exported imports', () => {
    const forms = [
      "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'",
      "import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'",
      "const types = await import('@modelcontextprotocol/sdk/types.js')",
      "export type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'",
      "export { App } from '@modelcontextprotocol/ext-apps'",
      "type Result = import('@modelcontextprotocol/sdk/types.js').CallToolResult",
      "import '@modelcontextprotocol/server'"
    ]
    for (const form of forms) {
      expect(protocolImports(form), form).toHaveLength(1)
    }
    expect(protocolImports("import { McpServer } from '#src/mcp/protocol/index.js'")).toEqual([])
  })

  describe('the lint rule', () => {
    const eslint = new ESLint({ cwd: process.cwd() })

    async function seamHits(code: string, filePath: string): Promise<number> {
      const [result] = await eslint.lintText(code, { filePath, warnIgnored: true })
      return (result?.messages ?? []).filter(
        (message) =>
          message.ruleId === 'no-restricted-imports' && message.message.includes('protocol seam')
      ).length
    }

    it.each([
      ['@modelcontextprotocol/sdk/types.js', 'src/mcp/tools/data/guard-fixture.ts'],
      ['@modelcontextprotocol/sdk/server/mcp.js', 'src/mcp/server-factory.ts'],
      ['@modelcontextprotocol/ext-apps/server', 'src/mcp/apps/lib/registry.ts'],
      ['@modelcontextprotocol/sdk/types.js', 'src/mcp/tools/tool-registry.ts'],
      ['@modelcontextprotocol/ext-apps', 'src/mcp/apps/find-model-app/ui/guard-fixture.js'],
      ['@modelcontextprotocol/server', 'src/mcp/http-server.ts']
    ])('refuses %s in %s', async (specifier, filePath) => {
      const hits = await seamHits(
        `import { X } from '${specifier}'\nexport const y = X\n`,
        filePath
      )
      expect(hits).toBeGreaterThan(0)
    })

    it.each([
      ['@modelcontextprotocol/sdk/types.js', 'src/mcp/protocol/index.ts'],
      ['@modelcontextprotocol/ext-apps', 'src/mcp/apps/shared/apps-client.js']
    ])('allows %s in the seam %s', async (specifier, filePath) => {
      const hits = await seamHits(
        `import { X } from '${specifier}'\nexport const y = X\n`,
        filePath
      )
      expect(hits).toBe(0)
    })
  })
})
