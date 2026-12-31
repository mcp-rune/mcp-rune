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
// A fence that cannot stand alone carries `check=skip reason=<reason>` and is
// not compiled; the reasons are SKIP_REASONS. The site's renderer and
// dualize.mjs read only `file=`, so the marker changes nothing a reader sees.
//
// Usage:
//   node docs/scripts/check-fences.mjs                       # every guide
//   node docs/scripts/check-fences.mjs --guide=<slug>        # one page, as dualize.mjs names it
//   node docs/scripts/check-fences.mjs --chapter=<folder>    # one chapter, e.g. 06-the-three-layers-up-close
//   node docs/scripts/check-fences.mjs --guides-root=<dir>   # guides read from <dir> instead of docs/guides
//
// It prints every failure, then the counts, and exits 1 when any fence fails.
// The convention is stated in docs/README.md, beside the pairing convention.

import { readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

import { guideSlug, listGuides, parseBlocks, parseMeta } from './guide-blocks.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..', '..')
const DEFAULT_GUIDES_ROOT = join(REPO_ROOT, 'docs', 'guides')

// The compiler options of a project scaffolded by `@mcp-rune/create`, the
// `tsconfig.json` of both templates (`simple` and `advanced`) in the
// mcp-rune-cli repository, with the two settings a fence needs on top:
// `moduleDetection: 'force'` makes a fence with no import or export a module
// of its own rather than a script sharing one global scope with every other
// fence, and `types: ['node']` names the one `@types` package a scaffold
// installs, which its TypeScript 5 loads by default and TypeScript 6 does not.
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
  types: ['node']
}

// Why a fence is not compiled. Each is the right one when:
//   member   — the fence is a class member or object property on its own
//   elision  — the fence leaves part of its code out with `// ...`
//   output   — the fence shows what the code prints or returns, not code
//   shape    — the fence states a type or call shape for reading, not a file
//   scaffold — the fence uses names the scaffold or an earlier step defines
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

function compilerOptions() {
  const { options, errors } = ts.convertCompilerOptionsFromJson(
    { ...SCAFFOLD_COMPILER_OPTIONS, paths: packagePaths() },
    REPO_ROOT
  )
  if (errors.length > 0) throw new Error(errors.map(flatMessage).join('\n'))
  return options
}

// ── Reading the fences ─────────────────────────────────────────────

function pageLabel(page) {
  return `docs/guides/${page.split(sep).join('/')}`
}

// The marker's verdict for one fence: compile it, skip it for a listed
// reason, or fail it with the message that says what is wrong.
function markerVerdict(meta) {
  if (meta.check === undefined) return { compile: true }
  if (meta.check !== 'skip') {
    return {
      failure: `check=${meta.check} is not a marker: write check=skip reason=<${SKIP_REASONS.join('|')}>`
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

// Every `ts` fence of a page, each with its markdown lines (one-based) and
// the path its `file=` gives it in the page's project. A path repeated on a
// page is the same file shown again: the last fence stands at the path, and
// each earlier one is compiled beside it under a name of its own. A marked
// fence is not compiled, so it never takes the path from one that is.
function readPageFences(guidesRoot, page) {
  const markdown = readFileSync(join(guidesRoot, page), 'utf8')
  const fences = parseBlocks(markdown)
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
    if (fence.meta.file && fence.meta.check === undefined)
      lastIndexOfFile.set(fence.meta.file, index)
  })
  fences.forEach((fence, index) => {
    const file = fence.meta.file
    if (!file) return
    const path =
      lastIndexOfFile.get(file) === index ? file : file.replace(TS_FILE, `.earlier-${index}.$1`)
    fence.projectPath = join(projectDir, path)
  })
  return fences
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

function flatMessage(diagnostic) {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ').replace(/\s+/g, ' ').trim()
}

// A diagnostic's line in its fence's file, counted from zero, plus the
// markdown line of the fence's first body line, is its line in the page.
function fenceDiagnostic(fence, sourceFile, diagnostic) {
  const lineInFile =
    diagnostic.start === undefined
      ? 0
      : sourceFile.getLineAndCharacterOfPosition(diagnostic.start).line
  const line = fence.bodyLine + lineInFile
  const code = `TS${diagnostic.code}`
  const message = flatMessage(diagnostic)
  return { page: fence.page, line, code, message, text: `${fence.page}:${line} ${code} ${message}` }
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

/**
 * Checks the `ts` fences of the guides under `guidesRoot`, of one page when
 * `guide` names its slug, of one chapter when `chapter` names its folder.
 * Returns the counts — `fences`, `compiled` (compiled with no diagnostic),
 * `marked` by reason and `markedTotal`, and `failing` (fences with at least
 * one failure) — and every failure, ordered by page and line.
 */
export function checkGuideFences({ guidesRoot = DEFAULT_GUIDES_ROOT, guide, chapter } = {}) {
  const fences = selectPages(guidesRoot, { guide, chapter }).flatMap((page) =>
    readPageFences(guidesRoot, page)
  )
  const marked = {}
  const failures = []
  const failingFences = new Set()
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
    const virtualFiles = new Map(
      compiledFences.map((fence) => [fence.projectPath, `${fence.body}\n`])
    )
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
    for (const fence of compiledFences) {
      const sourceFile = program.getSourceFile(fence.projectPath)
      const diagnostics = [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile)
      ]
      for (const diagnostic of diagnostics)
        failures.push(fenceDiagnostic(fence, sourceFile, diagnostic))
      if (diagnostics.length > 0) failingFences.add(fence)
    }
  }

  failures.sort((a, b) => a.page.localeCompare(b.page) || a.line - b.line)
  const markedTotal = Object.values(marked).reduce((sum, count) => sum + count, 0)
  return {
    fences: fences.length,
    compiled: compiledFences.filter((fence) => !failingFences.has(fence)).length,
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
  return `${result.fences} fences: ${result.compiled} compiled, ${result.markedTotal} marked (${byReason}), ${result.failing} failing`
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
