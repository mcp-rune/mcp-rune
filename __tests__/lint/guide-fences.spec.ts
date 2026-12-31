/**
 * Every ts fence in the guides compiles, or says why it is not compiled
 *
 * A guide's code example is a `ts` fence with a `file=` path. The check in
 * `docs/scripts/check-fences.mjs` writes each page's fences into one
 * in-memory project at their `file=` paths and compiles every page in one
 * TypeScript program, with the compiler options a scaffolded project has and
 * the package's subpaths resolving to `src`. A diagnostic is reported at the
 * markdown line it comes from. A fence that cannot stand alone carries
 * `check=skip reason=<member|elision|output|shape|scaffold>` and is not
 * compiled; `SKIP_CEILING` holds how many do, so that count moves only in a
 * diff. The convention is stated in `docs/README.md`.
 *
 * Each test but the last builds its guides in a temporary directory, so it
 * depends on the check and the package's sources, never on the real guides.
 */

import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, test } from 'vitest'

import { checkGuideFences } from '../../docs/scripts/check-fences.mjs'

// The number of fences in docs/guides marked `check=skip`.
const SKIP_CEILING = 142

const COMPILE_TIMEOUT = 120_000

function ceilingFailure(marked: number, ceiling: number): string | null {
  if (marked > ceiling) {
    return `${marked} fences are marked check=skip, more than SKIP_CEILING ${ceiling}: make a fence compile rather than mark it`
  }
  if (marked < ceiling) {
    return `${marked} fences are marked check=skip, fewer than SKIP_CEILING ${ceiling}: lower SKIP_CEILING to ${marked}`
  }
  return null
}

const fixtureRoots: string[] = []

function guidesFixture(pages: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'guide-fences-'))
  fixtureRoots.push(root)
  for (const [page, markdown] of Object.entries(pages)) {
    const file = path.join(root, page)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, markdown)
  }
  return root
}

function page(...lines: string[]): string {
  return `${lines.join('\n')}\n`
}

afterEach(() => {
  for (const root of fixtureRoots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('the guide fence check', () => {
  test(
    'a ts fence that imports an export the package does not have fails the check and names its page and line',
    () => {
      const guidesRoot = guidesFixture({
        '02-the-model/defining-a-model.md': page(
          '# Defining a model',
          '',
          '```ts file=src/models/book.ts',
          "import { BookShelfModel } from '@mcp-rune/mcp-rune'",
          '',
          'export class Book extends BookShelfModel {}',
          '```'
        )
      })

      const result = checkGuideFences({ guidesRoot })

      expect(result.failures.map((failure) => failure.text)).toEqual([
        expect.stringMatching(
          /^docs\/guides\/02-the-model\/defining-a-model\.md:4 TS(2305|2724) .*BookShelfModel/
        )
      ])
      expect(result.failing).toBe(1)
    },
    COMPILE_TIMEOUT
  )

  test(
    'a ts fence that passes an option its type does not declare fails with the markdown line of that option',
    () => {
      const guidesRoot = guidesFixture({
        '02-the-model/attributes.md': page(
          '# Attributes',
          '',
          'A model declares its attributes.',
          '',
          '```ts file=src/models/book.ts',
          "import { BaseModel } from '@mcp-rune/mcp-rune'",
          "import type { AttributeDefinition } from '@mcp-rune/mcp-rune/models'",
          '',
          'export class Book extends BaseModel {',
          '  static override attributes: Record<string, AttributeDefinition> = {',
          "    title: { type: 'string', required: true, colour: 'red' }",
          '  }',
          '}',
          '```'
        )
      })

      const result = checkGuideFences({ guidesRoot })

      expect(result.failures.map((failure) => failure.text)).toEqual([
        expect.stringMatching(/^docs\/guides\/02-the-model\/attributes\.md:11 TS2353 .*colour/)
      ])
    },
    COMPILE_TIMEOUT
  )

  test(
    'a fence that imports a sibling fence by its file= path resolves when both are on one page',
    () => {
      const guidesRoot = guidesFixture({
        '04-tools/listing-books.md': page(
          '# Listing books',
          '',
          '```ts file=src/models/book.ts',
          'export interface Book {',
          '  title: string',
          '}',
          '```',
          '',
          '```ts file=src/tools/list-books.ts',
          "import type { Book } from '../models/book.js'",
          '',
          'export function listTitles(books: Book[]): string[] {',
          '  return books.map((book) => book.title)',
          '}',
          '```'
        )
      })

      const result = checkGuideFences({ guidesRoot })

      expect(result.failures).toEqual([])
      expect(result.fences).toBe(2)
      expect(result.compiled).toBe(2)
    },
    COMPILE_TIMEOUT
  )

  test(
    'a fence marked check=skip with a listed reason is not compiled',
    () => {
      const guidesRoot = guidesFixture({
        '02-the-model/attributes.md': page(
          '# Attributes',
          '',
          '```ts file=src/models/book.ts check=skip reason=member',
          'static override attributes = {',
          "  title: { type: 'string', required: true }",
          '}',
          '```'
        )
      })

      const result = checkGuideFences({ guidesRoot })

      expect(result.failures).toEqual([])
      expect(result.fences).toBe(1)
      expect(result.compiled).toBe(0)
      expect(result.marked).toEqual({ member: 1 })
    },
    COMPILE_TIMEOUT
  )

  test(
    'a fence marked check=skip without a reason, or with an unlisted one, fails the check',
    () => {
      const guidesRoot = guidesFixture({
        '02-the-model/attributes.md': page(
          '# Attributes',
          '',
          '```ts file=src/models/book.ts check=skip',
          'static override attributes = {}',
          '```',
          '',
          '```ts file=src/models/shelf.ts check=skip reason=later',
          'static override attributes = {}',
          '```'
        )
      })

      const result = checkGuideFences({ guidesRoot })

      expect(result.failures.map((failure) => failure.text)).toEqual([
        expect.stringMatching(/^docs\/guides\/02-the-model\/attributes\.md:3 check=skip .*reason=/),
        expect.stringMatching(/^docs\/guides\/02-the-model\/attributes\.md:7 check=skip .*later/)
      ])
      expect(result.compiled).toBe(0)
      expect(result.failing).toBe(2)
    },
    COMPILE_TIMEOUT
  )

  test(
    'more skips than SKIP_CEILING fail, and fewer fail with the number to lower it to',
    () => {
      const guidesRoot = guidesFixture({
        '02-the-model/attributes.md': page(
          '```ts file=src/models/book.ts check=skip reason=member',
          'static override attributes = {}',
          '```',
          '',
          '```ts file=src/models/shelf.ts check=skip reason=elision',
          'export class Shelf {',
          '  // ...',
          '```'
        )
      })

      const { markedTotal } = checkGuideFences({ guidesRoot })

      expect(markedTotal).toBe(2)
      expect(ceilingFailure(markedTotal, 1)).toMatch(/more than SKIP_CEILING 1/)
      expect(ceilingFailure(markedTotal, 3)).toMatch(/lower SKIP_CEILING to 2$/)
      expect(ceilingFailure(markedTotal, 2)).toBeNull()
    },
    COMPILE_TIMEOUT
  )

  test(
    'a syntax error in one fence does not hide a type error in another fence on the same page',
    () => {
      const guidesRoot = guidesFixture({
        '03-the-prompt/prompt-creation.md': page(
          '```ts file=src/models/book.ts',
          'export const = 1',
          '```',
          '',
          '```ts file=src/models/shelf.ts',
          "export const capacity: number = 'twelve'",
          '```'
        )
      })

      const result = checkGuideFences({ guidesRoot })
      const texts = result.failures.map((failure) => failure.text)

      expect(texts).toContainEqual(
        expect.stringMatching(/^docs\/guides\/03-the-prompt\/prompt-creation\.md:2 TS1\d{3} /)
      )
      expect(texts).toContainEqual(
        expect.stringMatching(/^docs\/guides\/03-the-prompt\/prompt-creation\.md:6 TS2322 /)
      )
    },
    COMPILE_TIMEOUT
  )

  test('dualize keeps check=skip on a fence it pairs', () => {
    const guidesRoot = guidesFixture({
      '02-the-model/attributes.md': page(
        '# Attributes',
        '',
        '```ts file=src/models/book.ts check=skip reason=member',
        'static override attributes = {}',
        '```'
      )
    })

    execFileSync(process.execPath, ['docs/scripts/dualize.mjs', `--guides-root=${guidesRoot}`])

    const paired = readFileSync(path.join(guidesRoot, '02-the-model/attributes.md'), 'utf8')
    expect(paired).toContain('```ts file=src/models/book.ts check=skip reason=member\n')
    expect(paired).toContain('```js file=src/models/book.js\n')
    expect(paired).not.toMatch(/```js [^\n]*check=skip/)
  })

  test(
    'every ts fence in docs/guides compiles or is marked',
    () => {
      const result = checkGuideFences({ guidesRoot: path.resolve('docs/guides') })

      expect(result.failures.map((failure) => failure.text)).toEqual([])
      expect(ceilingFailure(result.markedTotal, SKIP_CEILING)).toBeNull()
    },
    COMPILE_TIMEOUT
  )
})
