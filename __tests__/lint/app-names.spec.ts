/**
 * A bundled app's name is written once
 *
 * An app's name is four things at once: the directory its view lives in
 * (`src/mcp/apps/<name>/ui`), which the build names its bundle after; the
 * argument its factory loads that bundle by; the last segment of the `ui://`
 * resource the view is served as; and a member of the name union the
 * factories are typed against. `appView(name)` in
 * `src/mcp/apps/lib/app-view.ts` derives the loader and the resource URI
 * from one literal, typed by the union, so three of the four cannot differ.
 * The directory is the one the compiler cannot see, and this guard holds it:
 * it reads the directories and the sources, and fails when a directory is
 * renamed without the union following, when a factory names a view no
 * directory holds, or when a factory writes a bundle path or a resource URI
 * by hand again.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

import { APP_VIEW_NAMES, appView } from '#src/mcp/apps/lib/app-view.js'

const APPS = 'src/mcp/apps'
const NAME_SOURCE = `${APPS}/lib/app-view.ts`
/** Where a bundle's file is read, by the loaders `appView` and a deployer's app take. */
const LOADER_SOURCE = `${APPS}/lib/html-loader.ts`
/** The loaders that read a file, which no factory calls with a bundle's name itself. */
const LOADERS = new Set(['createHtmlLoader', 'bundledViewLoader'])
/** Not server sources: the views themselves, their bundles, and the build's scripts. */
const NOT_FACTORIES = new Set(['ui', 'shared', 'dist', 'scripts'])

/** Every directory that holds a view: `src/mcp/apps/<name>/ui/index.html`. */
function appDirectories(): string[] {
  return readdirSync(APPS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(path.join(APPS, name, 'ui', 'index.html')))
    .sort()
}

function factorySources(dir = APPS): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return NOT_FACTORIES.has(entry.name) ? [] : factorySources(full)
    return entry.name.endsWith('.ts') ? [full.split(path.sep).join('/')] : []
  })
}

interface NamesWritten {
  /** The argument of each `appView(…)` call: a literal's text, or `<computed>`. */
  viewNames: string[]
  /** Whether the file loads a bundle itself, through `createHtmlLoader` or `bundledViewLoader`. */
  loadsABundle: boolean
  /** Whether the file writes a `ui://` resource URI itself. */
  writesAResourceUri: boolean
}

function namesWritten(text: string): NamesWritten {
  const source = ts.createSourceFile('factory.ts', text, ts.ScriptTarget.Latest)
  const written: NamesWritten = { viewNames: [], loadsABundle: false, writesAResourceUri: false }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const [argument] = node.arguments
      if (node.expression.text === 'appView') {
        written.viewNames.push(
          argument && ts.isStringLiteralLike(argument) ? argument.text : '<computed>'
        )
      }
      if (LOADERS.has(node.expression.text)) written.loadsABundle = true
    }
    const text = ts.isStringLiteralLike(node)
      ? node.text
      : ts.isTemplateExpression(node)
        ? node.head.text
        : ''
    if (text.startsWith('ui://')) written.writesAResourceUri = true
    ts.forEachChild(node, visit)
  }
  visit(source)
  return written
}

describe('lint/app-names', () => {
  test("every app's name agrees across its directory, its loader argument, its resource URI and the name union", () => {
    const directories = appDirectories()
    const factories = factorySources().filter(
      (file) => file !== NAME_SOURCE && file !== LOADER_SOURCE
    )
    const written = factories.map((file) => ({ file, ...namesWritten(readFileSync(file, 'utf8')) }))

    // The directory and the name union.
    expect(directories).toEqual([...APP_VIEW_NAMES].sort())

    // The loader argument: every view is named by exactly one factory, as a literal.
    expect(written.flatMap((entry) => entry.viewNames).sort()).toEqual(directories)

    // The resource URI: `appView` gives it, from the same name as the loader.
    for (const name of APP_VIEW_NAMES) {
      expect(appView(name).resourceUri('bookshelf')).toBe(`ui://bookshelf/${name}`)
    }

    // And no factory writes either by hand, where it could name another view.
    expect(written.filter((entry) => entry.loadsABundle).map((entry) => entry.file)).toEqual([])
    expect(written.filter((entry) => entry.writesAResourceUri).map((entry) => entry.file)).toEqual(
      []
    )
  })

  test('the source reader sees a name written by hand', () => {
    const byHand = [
      "const view = appView('find-model-app')",
      'const other = appView(name)',
      "const getHtml = createHtmlLoader('find-model-app')",
      'const resourceUri = `ui://${namespace}/find-model-app`'
    ]
    expect(namesWritten(byHand.join('\n'))).toEqual({
      viewNames: ['find-model-app', '<computed>'],
      loadsABundle: true,
      writesAResourceUri: true
    })
    expect(namesWritten("const view = appView('find-model-app')")).toEqual({
      viewNames: ['find-model-app'],
      loadsABundle: false,
      writesAResourceUri: false
    })
  })
})
