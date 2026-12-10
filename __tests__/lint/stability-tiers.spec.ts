/**
 * Every public export has a stability tier
 *
 * The stability tiers in the subpath imports reference are the package's
 * promise of what a minor release may break. Each subpath of package.json's
 * `exports` is stable or experimental there, and the experimental symbols
 * inside a stable subpath are listed by name, each with the subpath that
 * exports it. `@experimental` in a symbol's JSDoc is what an editor shows the
 * person calling it, so the tag and the table name the same symbols.
 *
 * The guard reads the tagged declarations from the sources with the compiler
 * options of tsconfig.json, and asks the type checker which subpaths export
 * each one, following re-exports. Without it, the guides called contracts
 * "pre-1.0, may change in any minor release" that nothing else marked, and no
 * export said whether a minor release could break it.
 */

import { readFileSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

const TIERS_PAGE = 'docs/guides/11-reference/subpath-imports.md'
const PACKAGE_NAME = '@mcp-rune/mcp-rune'
const TIERS = ['stable', 'experimental']
const SOURCE_ROOT = path.resolve('src')

interface PackageJson {
  exports: Record<string, { types: string }>
}

function publicEntries(): Map<string, string> {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson
  return new Map(
    Object.entries(pkg.exports).map(([subpath, entry]) => [
      subpath,
      path.resolve('src', path.relative('dist', entry.types).replace(/\.d\.ts$/, '.ts'))
    ])
  )
}

function tableRows(markdown: string, headerStart: string): string[][] {
  const lines = markdown.split('\n')
  const header = lines.findIndex((line) => line.startsWith(headerStart))
  if (header === -1) throw new Error(`${TIERS_PAGE} has no table starting "${headerStart}"`)
  const rows: string[][] = []
  for (const line of lines.slice(header + 2)) {
    if (!line.startsWith('|')) break
    rows.push(
      line
        .slice(1, -1)
        .split(' | ')
        .map((cell) => cell.trim())
    )
  }
  return rows
}

function codeSpans(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!)
}

function subpathOf(packageSpecifier: string): string {
  return packageSpecifier === PACKAGE_NAME
    ? '.'
    : `./${packageSpecifier.slice(PACKAGE_NAME.length + 1)}`
}

function declaredTiers(markdown: string): Map<string, string> {
  return new Map(
    tableRows(markdown, '| Subpath | Tier |').map(([specifier, tier]) => [
      subpathOf(codeSpans(specifier!)[0]!),
      tier!
    ])
  )
}

function listedExperimental(markdown: string): Map<string, string> {
  const listed = new Map<string, string>()
  for (const [, specifier, symbols] of tableRows(markdown, '| Experimental surface |')) {
    const subpath = subpathOf(codeSpans(specifier!)[0]!)
    for (const symbol of codeSpans(symbols!)) listed.set(symbol, subpath)
  }
  return listed
}

const NAMED_DECLARATION = new Set([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.InterfaceDeclaration,
  ts.SyntaxKind.TypeAliasDeclaration,
  ts.SyntaxKind.EnumDeclaration,
  ts.SyntaxKind.VariableDeclaration,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.PropertyDeclaration,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.PropertySignature
])

interface TaggedDeclaration {
  name: string
  topLevel: ts.Node
  file: string
}

function experimentalDeclarations(program: ts.Program): TaggedDeclaration[] {
  const tagged: TaggedDeclaration[] = []
  for (const sourceFile of program.getSourceFiles()) {
    if (!sourceFile.fileName.startsWith(SOURCE_ROOT)) continue
    const visit = (node: ts.Node): void => {
      if (
        NAMED_DECLARATION.has(node.kind) &&
        ts.getJSDocTags(node).some((tag) => tag.tagName.text === 'experimental')
      ) {
        const name = ts.getNameOfDeclaration(node as ts.Declaration)?.getText(sourceFile) ?? '?'
        const owner = node.parent
        const isMember =
          (ts.isClassDeclaration(owner) || ts.isInterfaceDeclaration(owner)) && owner.name
        tagged.push({
          name: isMember ? `${owner.name!.text}.${name}` : name,
          topLevel: isMember ? owner : node,
          file: path.relative(process.cwd(), sourceFile.fileName)
        })
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
  }
  return tagged
}

function subpathsExporting(
  program: ts.Program,
  entries: Map<string, string>
): Map<ts.Node, string[]> {
  const checker = program.getTypeChecker()
  const exportedBy = new Map<ts.Node, string[]>()
  for (const [subpath, file] of entries) {
    const sourceFile = program.getSourceFile(file)
    if (!sourceFile) throw new Error(`${subpath}: no source file at ${file}`)
    for (const symbol of checker.getExportsOfModule(checker.getSymbolAtLocation(sourceFile)!)) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
      for (const declaration of target.declarations ?? []) {
        exportedBy.set(declaration, [...(exportedBy.get(declaration) ?? []), subpath])
      }
    }
  }
  return exportedBy
}

function createProgram(rootNames: string[]): ts.Program {
  const config = ts.getParsedCommandLineOfConfigFile('tsconfig.json', undefined, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
    }
  })!
  return ts.createProgram(rootNames, {
    ...config.options,
    noEmit: true,
    incremental: false,
    tsBuildInfoFile: undefined
  })
}

describe('lint/stability-tiers', () => {
  const markdown = readFileSync(TIERS_PAGE, 'utf8')
  const entries = publicEntries()
  const tiers = declaredTiers(markdown)
  const listed = listedExperimental(markdown)
  let tagged: Array<TaggedDeclaration & { subpaths: string[] }>

  beforeAll(() => {
    const program = createProgram([...entries.values()])
    const exportedBy = subpathsExporting(program, entries)
    tagged = experimentalDeclarations(program).map((declaration) => ({
      ...declaration,
      subpaths: exportedBy.get(declaration.topLevel) ?? []
    }))
  }, 120_000)

  it('every subpath of exports declares one stability tier', () => {
    expect([...tiers.keys()].sort()).toEqual([...entries.keys()].sort())
    const unknownTiers = [...tiers].filter(([, tier]) => !TIERS.includes(tier))
    expect(unknownTiers).toEqual([])
  })

  it('a symbol tagged @experimental is exported by a public subpath', () => {
    const unexported = tagged.filter(({ subpaths }) => subpaths.length === 0)
    expect(unexported.map(({ name, file }) => `${name} (${file})`)).toEqual([])
  })

  it('a symbol tagged @experimental in a stable subpath is listed as experimental in the tier table', () => {
    const unlisted = tagged.filter(
      ({ name, subpaths }) =>
        !listed.has(name) && !subpaths.some((subpath) => tiers.get(subpath) === 'experimental')
    )
    expect(unlisted.map(({ name, file }) => `${name} (${file})`)).toEqual([])
  })

  it('a symbol the tier table lists as experimental is tagged and exported by the subpath it names', () => {
    const misplaced = [...listed].filter(
      ([name, subpath]) =>
        !tagged.some(
          (declaration) => declaration.name === name && declaration.subpaths.includes(subpath)
        )
    )
    expect(misplaced.map(([name, subpath]) => `${name} (${subpath})`)).toEqual([])
  })
})
