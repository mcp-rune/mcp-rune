/**
 * Every public export has a stability tier
 *
 * `src/stability-tiers.ts` is the package's promise of what a minor release
 * may break: it gives each subpath of package.json's `exports` a tier, stable
 * or experimental, and lists the experimental symbols inside a stable
 * subpath by name, each with the subpaths that export it and its reason.
 * `@experimental` in a symbol's JSDoc is what an editor shows the person
 * calling it, so the tags and that module name the same symbols. A member
 * whose type is experimental is tagged too, also when its owner is a config
 * interface no subpath exports by name but a public signature reaches.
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

import { EXPERIMENTAL_SYMBOLS, SUBPATH_TIERS } from '#src/stability-tiers.js'

const SOURCE_ROOT = path.resolve('src')
const TIERS_POINTER = 'Its tier is declared in `src/stability-tiers.ts`.'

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
  comment: string
  node: ts.Node
  topLevel: ts.Node
  file: string
}

const MEMBER = new Set([
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.PropertyDeclaration,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
  ts.SyntaxKind.MethodSignature,
  ts.SyntaxKind.PropertySignature
])

function isInternalMember(member: ts.Node): boolean {
  const name = ts.getNameOfDeclaration(member as ts.Declaration)
  return (
    (ts.canHaveModifiers(member) &&
      (ts.getModifiers(member) ?? []).some(({ kind }) => kind === ts.SyntaxKind.PrivateKeyword)) ||
    (name !== undefined && (ts.isPrivateIdentifier(name) || name.getText().startsWith('_'))) ||
    ts.getJSDocTags(member).some(({ tagName }) => tagName.text === 'internal')
  )
}

function referencedDeclarations(checker: ts.TypeChecker, node: ts.Node): ts.Declaration[] {
  const referenced: ts.Declaration[] = []
  const visit = (child: ts.Node): void => {
    if (ts.isBlock(child)) return
    if (MEMBER.has(child.kind) && isInternalMember(child)) return
    const name = ts.isTypeReferenceNode(child)
      ? child.typeName
      : ts.isExpressionWithTypeArguments(child)
        ? child.expression
        : ts.isTypeQueryNode(child)
          ? child.exprName
          : undefined
    const symbol = name && checker.getSymbolAtLocation(name)
    if (symbol) {
      const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
      for (const declaration of target.declarations ?? []) {
        if (declaration.getSourceFile().fileName.startsWith(SOURCE_ROOT)) {
          referenced.push(declaration)
        }
      }
    }
    ts.forEachChild(child, visit)
  }
  ts.forEachChild(node, visit)
  return referenced
}

function subpathsReaching(
  checker: ts.TypeChecker,
  exportedBy: Map<ts.Node, string[]>
): Map<ts.Node, Set<string>> {
  const reachedBy = new Map<ts.Node, Set<string>>()
  const queue: Array<[ts.Node, string]> = []
  for (const [declaration, subpaths] of exportedBy) {
    for (const subpath of subpaths) queue.push([declaration, subpath])
  }
  for (let next = queue.pop(); next; next = queue.pop()) {
    const [declaration, subpath] = next
    const reached = reachedBy.get(declaration) ?? new Set()
    if (reached.has(subpath)) continue
    reachedBy.set(declaration, reached.add(subpath))
    for (const referenced of referencedDeclarations(checker, declaration)) {
      queue.push([referenced, subpath])
    }
  }
  return reachedBy
}

function experimentalDeclarations(program: ts.Program): TaggedDeclaration[] {
  const tagged: TaggedDeclaration[] = []
  for (const sourceFile of program.getSourceFiles()) {
    if (!sourceFile.fileName.startsWith(SOURCE_ROOT)) continue
    const visit = (node: ts.Node): void => {
      const tag = NAMED_DECLARATION.has(node.kind)
        ? ts.getJSDocTags(node).find(({ tagName }) => tagName.text === 'experimental')
        : undefined
      if (tag) {
        const name = ts.getNameOfDeclaration(node as ts.Declaration)?.getText(sourceFile) ?? '?'
        const owner = node.parent
        const isMember =
          (ts.isClassDeclaration(owner) || ts.isInterfaceDeclaration(owner)) && owner.name
        tagged.push({
          name: isMember ? `${owner.name!.text}.${name}` : name,
          comment: ts.getTextOfJSDocComment(tag.comment) ?? '',
          node,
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
  const entries = publicEntries()
  let tagged: Array<TaggedDeclaration & { subpaths: string[] }>
  let untaggedMembers: string[]

  beforeAll(() => {
    const program = createProgram([...entries.values()])
    const checker = program.getTypeChecker()
    const exportedBy = subpathsExporting(program, entries)
    const reachedBy = subpathsReaching(checker, exportedBy)
    const subpathsOf = ({ node, topLevel }: TaggedDeclaration): string[] =>
      exportedBy.get(topLevel) ??
      (node === topLevel ? [] : [...(reachedBy.get(topLevel) ?? [])].sort())
    tagged = experimentalDeclarations(program).map((declaration) => ({
      ...declaration,
      subpaths: subpathsOf(declaration)
    }))

    const taggedNodes = new Set(tagged.map(({ node }) => node))
    const experimentalTypes = new Set(
      tagged.filter(({ node, topLevel }) => node === topLevel).map(({ node }) => node)
    )
    untaggedMembers = []
    for (const owner of reachedBy.keys()) {
      if (!(ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) || !owner.name)
        continue
      if (taggedNodes.has(owner)) continue
      for (const member of owner.members) {
        if (!MEMBER.has(member.kind) || isInternalMember(member) || taggedNodes.has(member))
          continue
        const namesExperimentalType = referencedDeclarations(checker, member).some((declaration) =>
          experimentalTypes.has(declaration)
        )
        if (namesExperimentalType) {
          untaggedMembers.push(`${owner.name.text}.${member.name?.getText() ?? '?'}`)
        }
      }
    }
  }, 120_000)

  it('every subpath of exports declares one stability tier', () => {
    expect(Object.keys(SUBPATH_TIERS).sort()).toEqual([...entries.keys()].sort())
  })

  it('an @experimental tag states its reason and names the module that declares the tiers', () => {
    const unexplained = tagged.filter(
      ({ comment }) => !comment.endsWith(TIERS_POINTER) || !/\w.*\.\s/.test(comment)
    )
    expect(unexplained.map(({ name, file }) => `${name} (${file})`)).toEqual([])
  })

  it('a public member whose type names an experimental type is tagged @experimental', () => {
    expect(untaggedMembers.sort()).toEqual([])
  })

  it('a symbol tagged @experimental is exported by a public subpath, or is a member of a type a public signature reaches', () => {
    const unexported = tagged.filter(({ subpaths }) => subpaths.length === 0)
    expect(unexported.map(({ name, file }) => `${name} (${file})`)).toEqual([])
  })

  it('a symbol tagged @experimental in a stable subpath is listed as experimental', () => {
    const unlisted = tagged.filter(
      ({ name, subpaths }) =>
        !(name in EXPERIMENTAL_SYMBOLS) &&
        !subpaths.some((subpath) => SUBPATH_TIERS[subpath] === 'experimental')
    )
    expect(unlisted.map(({ name, file }) => `${name} (${file})`)).toEqual([])
  })

  it('a symbol listed as experimental is tagged and reached by exactly the subpaths it names', () => {
    const mismatched = Object.entries(EXPERIMENTAL_SYMBOLS).flatMap(([name, { subpaths }]) => {
      const reaching = [
        ...new Set(
          tagged.filter((declaration) => declaration.name === name).flatMap((d) => d.subpaths)
        )
      ].sort()
      const listed = [...subpaths].sort()
      return reaching.join() === listed.join()
        ? []
        : [`${name}: listed ${listed.join(', ')}, reached by ${reaching.join(', ') || 'none'}`]
    })
    expect(mismatched).toEqual([])
  })
})
