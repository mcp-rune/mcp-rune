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
 * The guard emits the project's declarations itself, with the compiler
 * options of tsconfig.json, into a temporary directory and with the
 * incremental cache off, so it judges the sources as they are and never a
 * `dist` or a build cache left by an earlier build. It walks that output from
 * each `types` entry of package.json's `exports`, remapped from `dist` into
 * the temporary directory, following relative and `#src/` specifiers, as
 * TypeScript's import scanner reports them (static, type-only and `import()`
 * type references alike).
 *
 * The seam's own declaration file is read too, whether or not a public
 * declaration reaches it: a seam export whose type the compiler infers from
 * the SDK is written there as an `import()` of the SDK, and would reach a
 * public module the moment one re-exports or names it. An inferred shape the
 * compiler inlines leaves no specifier at all; the lint rule requiring
 * explicit types on every seam export covers that.
 *
 * Every type the definitions file declares is exported by name from a public
 * subpath, so a deployer can name each type a public signature carries.
 * `HttpServer.sessions` held a transport type no subpath exported, leaving a
 * helper that named the SDK's transport class nothing to move to.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import ts from 'typescript'

const PROTOCOL_SCOPE = '@modelcontextprotocol/'
const SOURCE_ROOT = path.resolve('src')
const DEFINITIONS = path.join(SOURCE_ROOT, 'mcp', 'protocol', 'protocol-definitions.ts')

interface PackageJson {
  exports: Record<string, { types: string }>
}

function publicTypesEntries(): string[] {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson
  return Object.values(pkg.exports).map((entry) => path.relative('dist', entry.types))
}

function createProject(outDir: string): ts.Program {
  const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    }
  })!
  return ts.createProgram(config.fileNames, {
    ...config.options,
    outDir,
    declaration: true,
    emitDeclarationOnly: true,
    declarationMap: false,
    sourceMap: false,
    noEmit: false,
    incremental: false,
    composite: false,
    tsBuildInfoFile: undefined
  })
}

function emitDeclarations(program: ts.Program): void {
  const { emitSkipped, diagnostics } = program.emit()
  if (emitSkipped) {
    throw new Error(
      ts.formatDiagnostics(diagnostics, {
        getCanonicalFileName: (fileName) => fileName,
        getCurrentDirectory: () => process.cwd(),
        getNewLine: () => '\n'
      })
    )
  }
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

interface Reference {
  declaration: string
  specifier: string
  via: string[]
}

function walkPublicDeclarations(outDir: string): {
  reached: string[]
  protocolReferences: Reference[]
} {
  const resolveDeclaration = (fromFile: string, specifier: string): string | undefined => {
    let target: string
    if (specifier.startsWith('#src/')) target = path.join(outDir, specifier.slice('#src/'.length))
    else if (specifier.startsWith('.')) target = path.join(path.dirname(fromFile), specifier)
    else return undefined

    const stem = target.replace(/\.js$/, '')
    return [`${stem}.d.ts`, path.join(stem, 'index.d.ts')].find((candidate) =>
      existsSync(candidate)
    )
  }

  const reachedVia = new Map<string, string[]>()
  const queue = publicTypesEntries().map((entry) => ({
    file: path.join(outDir, entry),
    via: [entry]
  }))
  const protocolReferences: Reference[] = []

  while (queue.length > 0) {
    const { file, via } = queue.shift()!
    if (reachedVia.has(file)) continue
    reachedVia.set(file, via)
    for (const specifier of specifiersIn(file)) {
      const declaration = path.relative(outDir, file)
      if (specifier.startsWith(PROTOCOL_SCOPE)) {
        protocolReferences.push({ declaration, specifier, via })
        continue
      }
      const next = resolveDeclaration(file, specifier)
      if (next) queue.push({ file: next, via: [...via, path.relative(outDir, next)] })
    }
  }
  return { reached: [...reachedVia.keys()], protocolReferences }
}

function exportedNames(checker: ts.TypeChecker, sourceFile: ts.SourceFile): ts.Symbol[] {
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile)
  return moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []
}

function definitionsExportedPublicly(program: ts.Program): {
  declared: string[]
  exported: string[]
} {
  const checker = program.getTypeChecker()
  const definitions = program.getSourceFile(DEFINITIONS)!
  const declared = exportedNames(checker, definitions).map((symbol) => symbol.name)

  const exported = new Set<string>()
  for (const entry of publicTypesEntries()) {
    const source = program.getSourceFile(path.join(SOURCE_ROOT, entry.replace(/\.d\.ts$/, '.ts')))!
    for (const symbol of exportedNames(checker, source)) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
      const declaredInDefinitions = target.declarations?.some(
        (declaration) => path.resolve(declaration.getSourceFile().fileName) === DEFINITIONS
      )
      if (declaredInDefinitions) exported.add(target.name)
    }
  }
  return { declared: declared.sort(), exported: [...exported].sort() }
}

describe('lint/public-types', () => {
  let outDir: string
  let program: ts.Program

  beforeAll(() => {
    outDir = mkdtempSync(path.join(os.tmpdir(), 'mcp-rune-public-types-'))
    try {
      program = createProject(outDir)
      emitDeclarations(program)
    } catch (error) {
      rmSync(outDir, { recursive: true, force: true })
      throw error
    }
  }, 120_000)

  afterAll(() => {
    if (outDir) rmSync(outDir, { recursive: true, force: true })
  })

  it('no public subpath exports a type declared by the MCP SDK', () => {
    const missing = publicTypesEntries().filter((entry) => !existsSync(path.join(outDir, entry)))
    expect(missing, 'a `types` entry the declaration emit does not produce').toEqual([])

    const { reached, protocolReferences } = walkPublicDeclarations(outDir)

    expect(reached.length).toBeGreaterThan(publicTypesEntries().length)
    expect(
      protocolReferences.map(
        ({ declaration, specifier, via }) =>
          `${declaration} imports ${specifier} (${via.join(' > ')})`
      )
    ).toEqual([])
  })

  it("the protocol seam's declarations name no SDK package", () => {
    const seamDeclaration = path.join(outDir, 'mcp', 'protocol', 'index.d.ts')
    expect(existsSync(seamDeclaration)).toBe(true)

    expect(
      specifiersIn(seamDeclaration).filter((specifier) => specifier.startsWith(PROTOCOL_SCOPE))
    ).toEqual([])
  })

  it('every type the definitions file declares is exported by name from a public subpath', () => {
    const { declared, exported } = definitionsExportedPublicly(program)

    expect(declared.length).toBeGreaterThan(0)
    expect(declared.filter((name) => !exported.includes(name))).toEqual([])
  })
})
