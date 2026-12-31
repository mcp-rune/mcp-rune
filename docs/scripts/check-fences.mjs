#!/usr/bin/env node
// check-fences — every `ts` fence in the framework guides compiles, or says
// in its meta why it is not compiled.
//
// Each guide page is one project: its `ts` fences are written, in memory, at
// their `file=` paths, so a fence imports another fence of its page by that
// path as a reader's project would. Every page is compiled in one TypeScript
// program with the compiler options a scaffolded project has, the package's
// subpaths and `#src/*` resolving to `src`, so no build is needed. Each fence
// is asked for its syntactic and its semantic diagnostics, so a syntax error
// in one fence hides nothing in another, and each diagnostic is reported at
// the markdown line it comes from:
//
//   docs/guides/02-the-model/defining-a-model.md:12 TS2305 Module '…' has no exported member 'BookModel'.
//
// A fence that leans on a scaffolded project carries `check=scaffold` and is
// compiled beside that project, modelled by the declaration files under
// scaffold/ at the paths the scaffold's templates have: the fence imports
// what a template exports by the relative path a reader writes, and a
// module-level local of a template file is in scope only for a fence at that
// file. A fence that cannot stand alone carries
// `check=skip reason=<reason>` and is not compiled; the reasons are
// SKIP_REASONS. The site's renderer and dualize.mjs read only `file=`, so
// neither marker changes anything a reader sees.
//
// The check is no more lenient than a reader's project: a bare import
// resolves only for the package itself, Node's built-ins and READER_PACKAGES;
// an import of `#src/`, or a relative import that leaves the page's project,
// fails; a property on its own is not a labelled statement; and a `ts` fence
// the parser cannot read fails.
//
// Usage:
//   node docs/scripts/check-fences.mjs                       # every guide
//   node docs/scripts/check-fences.mjs --guide=<slug>        # one page, as dualize.mjs names it
//   node docs/scripts/check-fences.mjs --chapter=<folder>    # one chapter, e.g. 06-the-three-layers-up-close
//   node docs/scripts/check-fences.mjs --guides-root=<dir>   # guides read from <dir> instead of docs/guides
//
// It prints every failure, then the counts, and exits 1 when any fence fails.
// The convention is stated in docs/README.md, beside the pairing convention.

import { readdirSync, readFileSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { guideSlug, listGuides, parseBlocks, parseMeta } from './guide-blocks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')
const DEFAULT_GUIDES_ROOT = join(REPO_ROOT, 'docs', 'guides')

// The compiler options of a project scaffolded by `@mcp-rune/create`, the
// `tsconfig.json` of both templates (`simple` and `advanced`) in the
// mcp-rune-cli repository, with three settings a fence needs on top:
// `moduleDetection: 'force'` makes a fence with no import or export a module
// of its own rather than a script sharing one global scope with every other
// fence; `types: ['node']` names the one `@types` package a scaffold
// installs, which its TypeScript 5 loads by default and TypeScript 6 does
// not; and `allowUnusedLabels: false` refuses a property on its own, such as
// `steps: [...]`, which would otherwise parse as a labelled statement. The
// check compiles with this repository's TypeScript; a scaffold pins its own.
const SCAFFOLD_COMPILER_OPTIONS = {
  target: 'ES2022',
  module: 'NodeNext',
  moduleResolution: 'NodeNext',
  strict: true,
  noEmit: true,
  esModuleInterop: true,
  skipLibCheck: true,
  resolveJsonModule: true,
  isolatedModules: true,
  moduleDetection: 'force',
  types: ['node'],
  allowUnusedLabels: false
}

// The packages other than mcp-rune and Node's built-ins a guide may import.
// A package belongs here only when the scaffold installs it, or when every
// page that imports it tells the reader to install it; a package a reader
// reaches only because a dependency of the framework is hoisted does not.
//   pg                        — in the advanced scaffold's dependencies
//   vitest                    — in a scaffold's devDependencies
//   @modelcontextprotocol/client — in the devDependencies of a scaffold with apps
//   zod                       — each page that imports it says `npm install zod`
//   @modelcontextprotocol/ext-apps — each page that imports it says to install it for the view's build
const READER_PACKAGES = new Set([
  'pg',
  'vitest',
  '@modelcontextprotocol/client',
  'zod',
  '@modelcontextprotocol/ext-apps'
])

// The packages a scaffold installs that this repository does not, each
// declared under scaffold/packages/ for exactly what the templates use. A
// fence marked check=scaffold imports them, resolved to that declaration; any
// other fence that imports one fails, told to mark itself check=scaffold.
//   dotenv — in a scaffold's dependencies; its server entry points load .env with it
const SCAFFOLD_PACKAGES = new Set(['dotenv'])

// The scaffolded project, for a fence that says `check=scaffold`: one
// declaration file per template file that exports something, at the path the
// template has. A file's imports and module-level locals follow LOCALS_MARKER.
const SCAFFOLD_DIR = join(HERE, 'scaffold')
const SCAFFOLD_PACKAGES_DIR = join(SCAFFOLD_DIR, 'packages')
const LOCALS_MARKER = /^\/\/ ── Module-level imports and locals.*$/m
// Where each page's project holds its copy of the scaffold model; every
// scaffold path of the project re-exports from it.
const SCAFFOLD_COPY = '.scaffold'

// Why a fence is not compiled. Each is the right one when:
//   member   — the fence is a class member or object property on its own
//   elision  — the fence leaves part of its code out with `// ...`
//   output   — the fence shows what the code prints or returns, not code
//   shape    — the fence states a type or call shape for reading, not a file
//   scaffold — the fence needs a file or a name no scaffold has, or a local it cannot reach
export const SKIP_REASONS = ['member', 'elision', 'output', 'shape', 'scaffold']

const TS_TAGS = new Set(['ts', 'typescript'])
const TS_FILE = /\.(ts|mts|cts)$/

// The pages' projects live under this folder of the repository, so their
// bare imports resolve through the repository's node_modules. Nothing is
// written there: every file under it exists only in the program's host.
const VIRTUAL_ROOT = join(REPO_ROOT, '.guide-fences')

// ── The package as a scaffolded project imports it ──────────────────

function packagePaths() {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
  const paths = { '#src/*': [join(REPO_ROOT, 'src', '*')] }
  for (const [subpath, entry] of Object.entries(pkg.exports)) {
    const specifier = subpath === '.' ? pkg.name : `${pkg.name}/${subpath.slice(2)}`
    const source = relative('dist', entry.types).replace(/\.d\.ts$/, '.ts')
    paths[specifier] = [join(REPO_ROOT, 'src', source)]
  }
  return paths
}

// The compiler options, with SCAFFOLD_PACKAGES resolving to their
// declarations when `scaffold` is set.
function compilerOptions({ scaffold = false } = {}) {
  const paths = packagePaths()
  if (scaffold) {
    for (const name of SCAFFOLD_PACKAGES)
      paths[name] = [join(SCAFFOLD_PACKAGES_DIR, `${name}.d.ts`)]
  }
  const { options, errors } = ts.convertCompilerOptionsFromJson(
    { ...SCAFFOLD_COMPILER_OPTIONS, paths },
    REPO_ROOT
  )
  if (errors.length > 0) throw new Error(errors.map(flatMessage).join('\n'))
  return options
}

// ── Reading the fences ─────────────────────────────────────────────

function pageLabel(page) {
  return `docs/guides/${page.split(sep).join('/')}`
}

// The marker's verdict for one fence: compile it, on its own or beside the
// scaffold, skip it for a listed reason, or fail it with the message that
// says what is wrong.
function markerVerdict(meta) {
  if (meta.check === undefined) return { compile: true }
  if (meta.check === 'scaffold') return { compile: true, scaffold: true }
  if (meta.check !== 'skip') {
    return {
      failure: `check=${meta.check} is not a marker: write check=scaffold or check=skip reason=<${SKIP_REASONS.join('|')}>`
    }
  }
  if (meta.reason === undefined) {
    return { failure: `check=skip needs reason=<${SKIP_REASONS.join('|')}>` }
  }
  if (!SKIP_REASONS.includes(meta.reason)) {
    return {
      failure: `check=skip reason=${meta.reason} is not one of reason=<${SKIP_REASONS.join('|')}>`
    }
  }
  return { skip: meta.reason }
}

// A line that opens a `ts` fence the block parser does not read: indented,
// as in a list, quoted, or opened with tildes. The parser reads a fence only
// from the start of a line, so such a fence would be passed over.
const UNREAD_TS_FENCE = /^(?:\s+|(?:>\s*)+)?(?:`{3,}|~{3,})\s*(?:ts|typescript|tsx)\b/

// The opening line of every `ts` fence on the page that the block parser
// cannot read, one-based: those UNREAD_TS_FENCE finds outside a block, a
// fence tagged `tsx`, and a tag set apart from the backticks by a space.
function unreadFenceLines(markdown, blocks) {
  const insideBlock = new Set()
  for (const block of blocks) {
    for (let line = block.startLine; line <= block.endLine; line++) insideBlock.add(line)
  }
  const lines = markdown
    .split('\n')
    .flatMap((text, index) =>
      !insideBlock.has(index) && UNREAD_TS_FENCE.test(text) ? [index] : []
    )
  for (const block of blocks) {
    const spacedTag = block.lang === '' && /^(?:ts|typescript|tsx)\b/.test(block.meta)
    if (block.lang === 'tsx' || spacedTag) lines.push(block.startLine)
  }
  return lines.sort((a, b) => a - b).map((line) => line + 1)
}

// Every `ts` fence of a page, each with its markdown lines (one-based) and
// the path its `file=` gives it in the page's project, and the lines of the
// `ts` fences the parser cannot read. A path repeated on a page is the same
// file shown again: the last fence stands at the path, and each earlier one
// is compiled beside it under a name of its own. A fence marked
// `check=skip` is not compiled, so it never takes the path from one that is.
function readPageFences(guidesRoot, page) {
  const markdown = readFileSync(join(guidesRoot, page), 'utf8')
  const blocks = parseBlocks(markdown)
  const unread = unreadFenceLines(markdown, blocks).map((fenceLine) => ({
    page: pageLabel(page),
    fenceLine
  }))
  const fences = blocks
    .filter((block) => TS_TAGS.has(block.lang))
    .map((block) => ({
      page: pageLabel(page),
      fenceLine: block.startLine + 1,
      bodyLine: block.startLine + 2,
      body: block.body,
      meta: parseMeta(block.meta)
    }))

  const projectDir = join(VIRTUAL_ROOT, page.replace(/\.md$/, ''))
  const lastIndexOfFile = new Map()
  fences.forEach((fence, index) => {
    if (fence.meta.file && fence.meta.check !== 'skip') lastIndexOfFile.set(fence.meta.file, index)
  })
  fences.forEach((fence, index) => {
    const file = fence.meta.file
    if (!file) return
    const path =
      lastIndexOfFile.get(file) === index ? file : file.replace(TS_FILE, `.earlier-${index}.$1`)
    fence.projectDir = projectDir
    fence.projectPath = join(projectDir, path)
  })
  return { fences, unread, projectDir }
}

// ── One program over every page ────────────────────────────────────

// Source files of the package and its dependencies, parsed once per process
// however many times the check runs, since none changes during a run.
const realSourceFiles = new Map()

function compilerHost(options, virtualFiles) {
  const host = ts.createCompilerHost(options)
  // The checker asks for some paths in canonical form, lower case on a file
  // system that ignores case, so the virtual files are looked up that way.
  const canonical = (file) => host.getCanonicalFileName(file)
  const virtualText = new Map([...virtualFiles].map(([file, text]) => [canonical(file), text]))
  const virtualDirs = new Set()
  for (const file of virtualFiles.keys()) {
    for (let dir = dirname(file); dir.startsWith(VIRTUAL_ROOT); dir = dirname(dir))
      virtualDirs.add(canonical(dir))
  }
  const isVirtual = (file) => virtualText.has(canonical(file))
  const isVirtualDir = (dir) => virtualDirs.has(canonical(dir))
  const realFileExists = host.fileExists.bind(host)
  const realReadFile = host.readFile.bind(host)
  const realDirectoryExists = host.directoryExists?.bind(host)
  const realGetSourceFile = host.getSourceFile.bind(host)
  const realRealpath = host.realpath?.bind(host)

  host.fileExists = (file) => isVirtual(file) || realFileExists(file)
  host.readFile = (file) => virtualText.get(canonical(file)) ?? realReadFile(file)
  host.directoryExists = (dir) =>
    isVirtualDir(dir) || (realDirectoryExists ? realDirectoryExists(dir) : true)
  host.realpath = (file) =>
    isVirtual(file) || isVirtualDir(file) || !realRealpath ? file : realRealpath(file)
  host.getSourceFile = (file, languageVersion, onError) => {
    if (isVirtual(file))
      return ts.createSourceFile(file, virtualText.get(canonical(file)), languageVersion, true)
    const key = `${file}\0${JSON.stringify(languageVersion)}`
    if (!realSourceFiles.has(key))
      realSourceFiles.set(key, realGetSourceFile(file, languageVersion, onError))
    return realSourceFiles.get(key)
  }
  return host
}

const WHOLE_FILE = { start: 0, end: Number.POSITIVE_INFINITY, lines: 0 }

// A diagnostic in the scaffold's lines of a fence's file that repeats one
// in the fence itself, as the two halves of a duplicate import do, is
// reported once, at the fence's line.
function notEchoed(failure, _index, failures) {
  return (
    !failure.outside ||
    !failures.some(
      (other) => !other.outside && other.code === failure.code && other.message === failure.message
    )
  )
}

function flatMessage(diagnostic) {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').replace(/\s+/g, ' ').trim()
}

// A diagnostic's line in its fence's file, counted from zero, plus the
// markdown line of the fence's first body line, is its line in the page.
// `body` says where the fence's text sits in its file: after the locals of a
// scaffold file, when the fence is at one, and before the line that
// re-exports the rest of that file.
function fenceDiagnostic(fence, sourceFile, diagnostic, body = WHOLE_FILE) {
  const start = diagnostic.start ?? body.start
  const lineInFile = sourceFile.getLineAndCharacterOfPosition(start).line - body.lines
  const outside = start < body.start || start > body.end
  const line = outside ? fence.fenceLine : fence.bodyLine + lineInFile
  const code = `TS${diagnostic.code}`
  const message = flatMessage(diagnostic)
  const text = `${fence.page}:${line} ${code} ${message}`
  return { page: fence.page, line, code, message, text, outside }
}

// The module specifiers a fence imports from, each with the node that names
// it: import and export declarations, `import()` calls and `import()` types.
function importedSpecifiers(sourceFile) {
  const specifiers = []
  const visit = (node) => {
    const specifier =
      ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) ||
      (ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0]) ||
      (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && node.argument.literal)
    if (specifier && ts.isStringLiteralLike(specifier)) specifiers.push(specifier)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return specifiers
}

// Why a reader's project could not import the specifier, or null when it
// could: a relative path inside the page's project, Node's built-ins, the
// package itself and READER_PACKAGES resolve, and SCAFFOLD_PACKAGES for a
// fence marked check=scaffold; a relative path that leaves the project,
// `#src/` and every other package do not.
function importRefusal(specifier, packageName, fence) {
  if (specifier.startsWith('.')) {
    const target = resolve(dirname(fence.projectPath), specifier)
    if (target.startsWith(fence.projectDir + sep)) return null
    return `imports '${specifier}', a path that leaves the page's project: a reader's project has no file there`
  }
  if (isBuiltin(specifier)) return null
  if (specifier.startsWith('#src/')) {
    return `imports '${specifier}': #src/ resolves only inside this repository, a reader imports '${packageName}' and its subpaths`
  }
  const parts = specifier.split('/')
  const name = specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  if (name === packageName || READER_PACKAGES.has(name)) return null
  if (SCAFFOLD_PACKAGES.has(name)) {
    if (fence.meta.check === 'scaffold') return null
    return `imports '${name}', a package the scaffold installs: mark the fence check=scaffold, so it is compiled beside the scaffold`
  }
  return `imports '${name}', which is not a package a reader's project has: add it to READER_PACKAGES in docs/scripts/check-fences.mjs only if a page tells the reader to install it`
}

// Why a fence compiled on its own may not import the specifier, or null:
// it names a fence of the page marked check=scaffold. Compiled without the
// scaffold, that sibling's own imports fail and its exports read as `any`,
// which would let this fence pass anything, so it must be marked too.
function scaffoldSiblingRefusal(specifier, fence, scaffoldPaths) {
  if (fence.meta.check === 'scaffold' || !specifier.startsWith('.')) return null
  const target = resolve(dirname(fence.projectPath), specifier).replace(/\.(m|c)?js$/, '.$1ts')
  if (!scaffoldPaths.has(target)) return null
  return `imports '${specifier}', a fence marked check=scaffold: mark this fence check=scaffold too, so it is compiled beside the scaffold its sibling leans on`
}

function importFailures(fence, sourceFile, packageName, scaffoldPaths, body = WHOLE_FILE) {
  const inBody = (node) => node.getStart() >= body.start && node.getStart() <= body.end
  return importedSpecifiers(sourceFile).flatMap((specifier) => {
    if (!inBody(specifier)) return []
    const refusal =
      importRefusal(specifier.text, packageName, fence) ??
      scaffoldSiblingRefusal(specifier.text, fence, scaffoldPaths)
    if (!refusal) return []
    const line =
      fence.bodyLine +
      sourceFile.getLineAndCharacterOfPosition(specifier.getStart()).line -
      body.lines
    return [
      {
        page: fence.page,
        line,
        code: 'import',
        message: refusal,
        text: `${fence.page}:${line} ${refusal}`
      }
    ]
  })
}

function markerFailure(fence, message) {
  return {
    page: fence.page,
    line: fence.fenceLine,
    code: 'check',
    message,
    text: `${fence.page}:${fence.fenceLine} ${message}`
  }
}

function selectPages(guidesRoot, { guide, chapter }) {
  const pages = listGuides(guidesRoot).filter(
    (page) => (!guide || guideSlug(page) === guide) && (!chapter || page.split(sep)[0] === chapter)
  )
  if ((guide || chapter) && pages.length === 0) {
    throw new Error(
      `No guide page matched${guide ? ` --guide=${guide}` : ''}${chapter ? ` --chapter=${chapter}` : ''}`
    )
  }
  return pages
}

// ── The scaffolded project ─────────────────────────────────────────

let scaffoldModel

// The declaration files under scaffold/, each with the path its template has
// in a scaffolded project and the text of its module-level locals.
function readScaffoldModel() {
  if (scaffoldModel) return scaffoldModel
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (full !== SCAFFOLD_PACKAGES_DIR) walk(full)
      } else if (entry.name.endsWith('.d.ts')) files.push(full)
    }
  }
  walk(SCAFFOLD_DIR)
  scaffoldModel = files.sort().map((full) => {
    const text = readFileSync(full, 'utf8')
    const marker = LOCALS_MARKER.exec(text)
    return {
      path: relative(SCAFFOLD_DIR, full).replace(/\.d\.ts$/, '.ts'),
      text,
      locals: marker ? text.slice(marker.index + marker[0].length) : ''
    }
  })
  return scaffoldModel
}

function bindingNames(name) {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((element) =>
    ts.isOmittedExpression(element) ? [] : bindingNames(element.name)
  )
}

// The names a top-level statement declares or imports.
function statementNames(statement) {
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause
    if (!clause) return []
    const names = clause.name ? [clause.name.text] : []
    const bindings = clause.namedBindings
    if (bindings && ts.isNamespaceImport(bindings)) names.push(bindings.name.text)
    if (bindings && ts.isNamedImports(bindings))
      names.push(...bindings.elements.map((element) => element.name.text))
    return names
  }
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      bindingNames(declaration.name)
    )
  }
  return statement.name && ts.isIdentifier(statement.name) ? [statement.name.text] : []
}

// The imports and module-level locals of a scaffold file that a fence at
// that file has in scope: every import the template has, so a fence that
// imports one of those names again fails as a duplicate, and every local but
// those the fence declares or imports itself, as a reader's edit replaces
// them. A local of a function is never among them.
function localsPrelude(locals, fenceBody) {
  if (!locals) return ''
  const fenceFile = ts.createSourceFile('fence.ts', fenceBody, ts.ScriptTarget.Latest, true)
  const own = new Set(fenceFile.statements.flatMap(statementNames))
  const localsFile = ts.createSourceFile('locals.ts', locals, ts.ScriptTarget.Latest, true)
  const kept = localsFile.statements.filter(
    (statement) =>
      !ts.isExportDeclaration(statement) &&
      (ts.isImportDeclaration(statement) ||
        !statementNames(statement).some((name) => own.has(name)))
  )
  return kept.map((statement) => `${statement.getText(localsFile)}\n`).join('')
}

function relativeSpecifier(fromFile, toFile) {
  const path = relative(dirname(fromFile), toFile).split(sep).join('/').replace(TS_FILE, '.js')
  return path.startsWith('.') ? path : `./${path}`
}

// The files of each page's project with the scaffold beside its fences: the
// scaffold model, copied under SCAFFOLD_COPY, and at each template path a
// file that re-exports the copy. A fence whose file= is a template path is
// that file as the reader edits it: the template's locals in scope before the
// fence and, for the fence that stands at the path, the template's other
// exports re-exported after it; an earlier fence at the same path, compiled
// aside, has the locals too. Returns the files and, for each such fence,
// where its text sits in its file.
function scaffoldProjectFiles(fences) {
  const model = readScaffoldModel()
  const files = new Map()
  const bodies = new Map()
  for (const projectDir of new Set(fences.map((fence) => fence.projectDir))) {
    for (const file of model) {
      const copy = join(projectDir, SCAFFOLD_COPY, file.path)
      const at = join(projectDir, file.path)
      files.set(copy, file.text)
      const reexport = `export * from '${relativeSpecifier(at, copy)}'\n`
      files.set(at, reexport)
      const editions = fences.filter(
        (fence) => fence.projectDir === projectDir && fence.meta.file === file.path
      )
      for (const fence of editions) {
        const prelude = localsPrelude(file.locals, fence.body)
        const text = `${prelude}${fence.body}\n`
        bodies.set(fence.projectPath, {
          start: prelude.length,
          end: text.length - 1,
          lines: prelude.split('\n').length - 1
        })
        files.set(fence.projectPath, fence.projectPath === at ? `${text}${reexport}` : text)
      }
    }
  }
  return { files, bodies }
}

// ── Building a program ─────────────────────────────────────────────

// One program over the given fences' files, with the scaffold beside them
// when `scaffold` is set. Returns the program and where each fence's text
// sits in a file that holds more than the fence.
function buildProgram(options, fences, { scaffold = false } = {}) {
  const virtualFiles = new Map(fences.map((fence) => [fence.projectPath, `${fence.body}\n`]))
  let bodies = new Map()
  let copies = []
  if (scaffold) {
    const project = scaffoldProjectFiles(fences)
    for (const [file, text] of project.files) virtualFiles.set(file, text)
    bodies = project.bodies
    copies = [...project.files.keys()].filter((file) =>
      file.startsWith(join(fences[0].projectDir, SCAFFOLD_COPY) + sep)
    )
  }
  const program = ts.createProgram({
    rootNames: [...virtualFiles.keys()],
    options,
    host: compilerHost(options, virtualFiles)
  })
  for (const diagnostic of [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics()
  ]) {
    throw new Error(
      `The compiler options are refused: TS${diagnostic.code} ${flatMessage(diagnostic)}`
    )
  }
  // The scaffold model itself compiles, or every fence that leans on it
  // would be checked against a broken project.
  for (const file of copies) {
    const sourceFile = program.getSourceFile(file)
    const [diagnostic] = [
      ...program.getSyntacticDiagnostics(sourceFile),
      ...program.getSemanticDiagnostics(sourceFile)
    ]
    if (diagnostic) {
      throw new Error(
        `The scaffold model does not compile: ${relative(fences[0].projectDir, file)} TS${diagnostic.code} ${flatMessage(diagnostic)}`
      )
    }
  }
  return { program, bodies }
}

/**
 * Checks the `ts` fences of the guides under `guidesRoot`, of one page when
 * `guide` names its slug, of one chapter when `chapter` names its folder.
 * Returns the counts — `fences`, `compiled` (compiled on its own with no
 * diagnostic), `compiledWithScaffold` (marked `check=scaffold` and compiled
 * beside the scaffold and no diagnostic), `marked` by reason and
 * `markedTotal`, and `failing` (fences with at least one failure) — and
 * every failure, ordered by page and line.
 */
export function checkGuideFences({ guidesRoot = DEFAULT_GUIDES_ROOT, guide, chapter } = {}) {
  const pages = selectPages(guidesRoot, { guide, chapter }).map((page) =>
    readPageFences(guidesRoot, page)
  )
  const fences = pages.flatMap((page) => page.fences)
  const marked = {}
  const failures = pages.flatMap((page) =>
    page.unread.map((fence) =>
      markerFailure(
        fence,
        'a ts fence the check cannot read: open it at the start of a line, with three backticks and the tag ts right after them'
      )
    )
  )
  const failingFences = new Set(pages.flatMap((page) => page.unread))
  const compiledFences = []

  for (const fence of fences) {
    const verdict = markerVerdict(fence.meta)
    if (verdict.failure) {
      failures.push(markerFailure(fence, verdict.failure))
      failingFences.add(fence)
    } else if (verdict.skip) {
      marked[verdict.skip] = (marked[verdict.skip] ?? 0) + 1
    } else if (!fence.meta.file || !TS_FILE.test(fence.meta.file)) {
      failures.push(markerFailure(fence, 'a ts fence needs file=<path>.ts to be compiled'))
      failingFences.add(fence)
    } else {
      compiledFences.push(fence)
    }
  }

  if (compiledFences.length > 0) {
    const options = compilerOptions()
    const { name: packageName } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
    // A fence on its own is compiled without the scaffold; a fence marked
    // check=scaffold is compiled in a second program that holds every
    // compiled fence of its page, so it still reaches its siblings, and the
    // scaffolded project beside them.
    const programOf = new Map()
    const scaffoldPaths = new Set(
      compiledFences.filter((f) => f.meta.check === 'scaffold').map((f) => f.projectPath)
    )
    const ownProgram = buildProgram(options, compiledFences)
    const scaffoldPages = new Set(
      compiledFences.filter((f) => f.meta.check === 'scaffold').map((f) => f.page)
    )
    const scaffoldProgram =
      scaffoldPages.size > 0
        ? buildProgram(
            compilerOptions({ scaffold: true }),
            compiledFences.filter((fence) => scaffoldPages.has(fence.page)),
            { scaffold: true }
          )
        : null
    for (const fence of compiledFences) {
      programOf.set(fence, fence.meta.check === 'scaffold' ? scaffoldProgram : ownProgram)
    }
    for (const fence of compiledFences) {
      const { program, bodies } = programOf.get(fence)
      const sourceFile = program.getSourceFile(fence.projectPath)
      const body = bodies.get(fence.projectPath)
      const fenceFailures = [
        ...importFailures(fence, sourceFile, packageName, scaffoldPaths, body),
        ...[
          ...program.getSyntacticDiagnostics(sourceFile),
          ...program.getSemanticDiagnostics(sourceFile)
        ]
          .map((diagnostic) => fenceDiagnostic(fence, sourceFile, diagnostic, body))
          .filter(notEchoed)
      ]
      failures.push(...fenceFailures)
      if (fenceFailures.length > 0) failingFences.add(fence)
    }
  }

  failures.sort((a, b) => a.page.localeCompare(b.page) || a.line - b.line)
  const markedTotal = Object.values(marked).reduce((sum, count) => sum + count, 0)
  const passing = compiledFences.filter((fence) => !failingFences.has(fence))
  return {
    fences: fences.length + pages.reduce((sum, page) => sum + page.unread.length, 0),
    compiled: passing.filter((fence) => fence.meta.check !== 'scaffold').length,
    compiledWithScaffold: passing.filter((fence) => fence.meta.check === 'scaffold').length,
    marked,
    markedTotal,
    failing: failingFences.size,
    failures
  }
}

// ── CLI ─────────────────────────────────────────────────────────────

function flagValue(args, name) {
  const flag = args.find((arg) => arg.startsWith(`--${name}=`))
  return flag ? flag.slice(name.length + 3) : undefined
}

function summaryLine(result) {
  const byReason = SKIP_REASONS.map((reason) => `${reason} ${result.marked[reason] ?? 0}`).join(
    ', '
  )
  return `${result.fences} fences: ${result.compiled} compiled, ${result.compiledWithScaffold} compiled with the scaffold, ${result.markedTotal} marked (${byReason}), ${result.failing} failing`
}

function main() {
  const args = process.argv.slice(2)
  const guidesRoot = flagValue(args, 'guides-root')
  let result
  try {
    result = checkGuideFences({
      guidesRoot: guidesRoot ? resolve(guidesRoot) : DEFAULT_GUIDES_ROOT,
      guide: flagValue(args, 'guide'),
      chapter: flagValue(args, 'chapter')
    })
  } catch (error) {
    console.error(error.message)
    process.exit(2)
  }
  for (const failure of result.failures) console.log(failure.text)
  if (result.failures.length > 0) console.log('')
  console.log(summaryLine(result))
  process.exit(result.failing > 0 ? 1 : 0)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
