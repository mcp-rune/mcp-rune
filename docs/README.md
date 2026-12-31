# Authoring framework guides

The guides under [`docs/guides/`](./guides) are the user-facing documentation for mcp-rune, rendered as the public docs by [mcp-rune-site](https://github.com/mcp-rune/mcp-rune-site).

Every concrete code example ships both a TypeScript and a JavaScript variant, switched in place on the site. This document describes how to author the pairs, how to keep them in sync, and how a tutorial is verified. The rules for a document's prose are in [`AGENTS.md`](../AGENTS.md#documents), and the illustrations are in [`illustrations/README.md`](./illustrations/README.md).

---

## The pairing convention

A paired snippet is two adjacent fenced code blocks tagged `ts` and `js`, both carrying a `file=...` meta whose base path, extension stripped, matches. The site's remark plugin, [`src/lib/remark-code-pairs.mjs`](https://github.com/mcp-rune/mcp-rune-site/blob/master/src/lib/remark-code-pairs.mjs), collapses the two into one snippet with a TS ⇄ JS switch, and persists the reader's choice.

````markdown
```ts file=src/models/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune'
import type { AttributeDefinition } from '@mcp-rune/mcp-rune/core'

export class Book extends BaseModel {
  static override attributes: Record<string, AttributeDefinition> = {
    title: { type: 'string', required: true }
  }
}
```

```js file=src/models/book.js
import { BaseModel } from '@mcp-rune/mcp-rune'

export class Book extends BaseModel {
  static attributes = {
    title: { type: 'string', required: true }
  }
}
```
````

The two fences are siblings in the markdown, separated by at most a blank line, and their `file=` base paths match, since the extensions tell the renderer which pane is which.

Both variants use ESM, as the package's `"type": "module"` does. The difference between them is type annotations only: the same imports, structure and runtime logic, so a reader who flips the switch sees exactly what types add.

## When to pair

Pair a `ts` or `js` fence that holds a concrete, runnable example. A fence of any other language, or an untagged one, is not paired: commands, config, sample output, diagrams and folder trees render as ordinary blocks.

A block of only `interface`, `type` or `declare` is paired too, with a short comment or a JSDoc `@typedef` block in the JS half that says types are TypeScript-only.

Index pages (`index.md`) are not scanned.

## Writing a pair by hand

Match the `file=` base path exactly, and match the runtime behaviour exactly: if the JS variant drifts from the TS one beyond annotations, the switch stops being honest.

The site shows the path in the snippet header, so choose a path that looks like a real source file. The dualize tool derives it from the first identifier in the block, by the suffix table `SUFFIX_DIRS` in [`scripts/dualize.mjs`](./scripts/dualize.mjs), and falls back to `examples/<guide>-<NN>.<ext>` when there is no identifier. Running it after hand-authoring is safe.

## The dualize tool

```bash
npm run docs:dualize             # generate missing siblings, write in place
npm run docs:check               # dry run: report unpaired blocks, exit 1 if any exist
npm run docs:check-placeholders  # report auto-generated JS placeholders
```

All three run [`scripts/dualize.mjs`](./scripts/dualize.mjs), which transpiles TS to JS with the TypeScript compiler, falls back to stripping annotations by pattern for a block the compiler rejects, and leaves a block neither can handle unpaired and reported.

- `--check` is read-only and exits 1 when any unpaired block exists.
- `--report-placeholders` lists every `js` block that still carries the generated `Types are a TypeScript-only artifact` header, the candidates for a hand-authored `@typedef`. It never fails.
- `--guide=<slug>` limits a run to one guide, the file name without `.md`, for example `--guide=quickstart`.
- `--guides-root=<dir>` reads the guides from another folder, as the tests of the tool do.

A paired block is skipped whatever its body, so a hand-edited JS half is never overwritten: keep its `file=` unchanged. To regenerate a sibling, delete its fence and run the tool again.

Nothing in a hook or in CI runs `npm run docs:check`: run it before a pull request that touches a guide.

A purely type-level TS block transpiles to nothing, and the tool wraps it in a comment placeholder. The idiomatic JS equivalent of an interface is a JSDoc `@typedef`, which `tsc --checkJs` also validates:

````markdown
```ts file=src/request-options.ts
interface RequestOptions {
  [key: string]: unknown
}
```

```js file=src/request-options.js
/** @typedef {Object<string, unknown>} RequestOptions */
```
````

| TS                                 | JSDoc                                               |
| ---------------------------------- | --------------------------------------------------- |
| `interface Foo { … }`              | `@typedef {Object} Foo` + one `@property` per field |
| `type Foo = string \| number`      | `@typedef {string \| number} Foo`                   |
| `type Foo = (x: number) => string` | `@typedef {(x: number) => string} Foo`              |
| `field: T` (required)              | `@property {T} field`                               |
| `field?: T` (optional)             | `@property {T} [field]`                             |
| `Record<string, T>`                | `Object<string, T>`                                 |

A CommonJS variant is a deliberate exception: write both halves by hand with a different extension pair such as `book.ts` and `book.cjs`. The renderer recognises only `.ts` and `.js`, so the CommonJS half renders as an ordinary block.

## Every ts fence compiles

Every `ts` fence in a guide compiles as a reader would paste it into a scaffolded project, or says in its meta why it is not compiled.

```bash
npm run docs:fences                                                  # every guide
npm run docs:fences -- --guide=defining-a-model                      # one page, by its slug
npm run docs:fences -- --chapter=06-the-three-layers-up-close        # one chapter, by its folder
```

[`scripts/check-fences.mjs`](./scripts/check-fences.mjs) reads each page as the dualize tool does and makes the page one project: each `ts` fence is a file at its `file=` path, so a fence imports another fence of the same page by that path, as `./models/book.js`. A path repeated on a page is the same file shown again: the last fence stands at the path, and each earlier one is compiled beside it. Every page is compiled in one TypeScript program with the compiler options of a scaffolded project, and `@mcp-rune/mcp-rune` and its subpaths resolve to `src`, so the check needs no build and sees the working tree. The check compiles with this repository's TypeScript, while a scaffolded project pins its own.

A fence imports every name it uses. The check adds no import and no prelude, because the import is part of what a reader needs to copy.

An import resolves as it would in a reader's project, and no further. A relative path resolves to a fence of the same page, and one that leaves the page's project fails. A bare import resolves only for `@mcp-rune/mcp-rune` and its subpaths, Node's built-ins, and the packages `READER_PACKAGES` in the script lists: each is a package the scaffold installs, or one that every page importing it tells the reader to install. A package the scaffold installs and this repository does not, such as `dotenv`, is listed in `SCAFFOLD_PACKAGES` and declared under [`scripts/scaffold/packages/`](./scripts/scaffold/packages/) for what the templates use; only a `check=scaffold` fence may import it. An import of `#src/` fails, since only this repository resolves it. A property on its own, such as `steps: [...]`, fails rather than passing as a labelled statement, and a `ts` fence the parser cannot read (indented in a list, quoted, tagged `tsx`, or with a space before its tag) fails at its line.

Each failure is one line at the markdown line it comes from, with the compiler's code and message:

```text
docs/guides/02-the-model/defining-a-model.md:12 TS2305 Module '"@mcp-rune/mcp-rune"' has no exported member 'BookModel'.

<fences> fences: <own> compiled, <scaffold> compiled with the scaffold, <marked> marked (member <n>, elision <n>, output <n>, shape <n>, scaffold <n>), <failing> failing
```

The last line counts the fences, those compiled on their own with no diagnostic, those marked `check=scaffold` and compiled beside the scaffold, those marked by reason, and those failing. The command exits 1 when any fence fails. Each fence is asked for its syntax and its type errors apart, so a syntax error in one fence hides nothing in another.

### A fence that leans on the scaffold

A fence that leans on a scaffolded project says `check=scaffold` after its `file=`, and is compiled beside that project. The project is modelled by the declaration files under [`scripts/scaffold/`](./scripts/scaffold/), one at each path a template of the advanced preset has (rendered with domain, apps and OAuth enabled), each declaring exactly what its template exports, typed as the template types it; the header of each names the template it mirrors.

- The fence imports what a template exports by the relative path a reader writes from the fence's `file=`, as `MODEL_CLASSES` from `../models/index.js` or `mcpConfig` from `../config.js`. No name is global.
- A module-level local or import of a template file, such as `toolRegistry` or `logger` in `src/config.ts`, is in scope only for a fence whose `file=` is that file. A local of a function, such as `createApiClient` inside `createToolRegistry` in `src/tools/index.ts`, is in scope for no fence.
- A fence at a template path is that file as the reader edits it. The template's imports are in scope, so the fence imports only what the file does not already import, and importing one of those names again fails as a duplicate. A local or an export the fence declares replaces the template's, and the template's other exports stay, so another fence of the page still imports them.
- A fence without the marker that imports a `check=scaffold` fence of its page fails with the message to mark it too, since compiled without the scaffold its sibling's exports would read as `any` and let it pass anything.
- No name exists that the templates do not define. The models `book` and `author` stand for the reader's own.

This fence changes the `mcpConfig` declaration of `src/config.ts`, which already imports `createServerFactory` and `McpServerRequest` and holds `toolRegistry`:

````markdown
```ts file=src/config.ts check=scaffold
export const mcpConfig = {
  name: 'bookshelf',
  createServer: (request: McpServerRequest) =>
    createServerFactory({ name: 'bookshelf', version: '1.0.0', ...request, toolRegistry })
}
```
````

The fence imports every package name its file does not already import, and a wrong option fails as it would in the reader's project. A fence that needs a file or a name no scaffold has, or a local it cannot reach from its `file=`, is marked `check=skip reason=scaffold`.

### Marking a fence that cannot stand alone

A fence is made to compile where that costs an import or a line. Where compiling it would mean restating the scaffold or the code around an excerpt, it carries a marker after its `file=`:

````markdown
```ts file=src/models/book.ts check=skip reason=member
static override attributes = {
  title: { type: 'string', required: true }
}
```
````

The reason is one of five, and a marker with no reason or another one fails the check at the fence's line.

| Reason | The right one when the fence |
| --- | --- |
| `member` | is a class member, a method or an object property shown without the class or object around it |
| `elision` | leaves part of its code out with `// ...`, so what remains is not a whole file |
| `output` | shows what code prints, returns or renders, not code a reader writes |
| `shape` | states a type or a call's shape for reading, such as a signature with no body |
| `scaffold` | needs a file or a name the scaffolded project does not have, a local of a scaffold file it cannot reach from its `file=`, or a name an earlier step of the page defines |

The site's renderer and the dualize tool read only `file=`, so the marker changes nothing a reader sees. The marker lives on the `ts` half of a pair only, and the dualize tool keeps it there and leaves it off the `js` half it writes.

### The ceiling

`__tests__/lint/guide-fences.spec.ts` runs the check over every guide in the unit suite, which the gate runs, and holds `SKIP_CEILING`, the number of fences marked `check=skip`; a fence marked `check=scaffold` is compiled, so it does not count. A change that marks more fences than the ceiling fails, and one that marks fewer fails with the number to lower it to, so the count of fences that are not compiled moves only in a diff.

---

## Verifying tutorials

A guide that holds commands a reader runs is a tutorial, and an executable test in `__tests__/docs/` proves it rather than trusting it. A tutorial is not done until its test is green. A chapter that only explains is exempt.

`npm run docs:verify` runs the suite (`vitest.docs.config.js`). For each covered page it scaffolds a throwaway project in a temporary directory against the pinned CLI, links the working-tree framework on top, so a red build means this branch broke the tutorial and not the last release, then drives the scaffolded server with a real client and asserts the documented tool outputs. A failing test names the page that drifted from the code.

The suite is heavy, with network installs and a real build, so it runs on its own config, apart from the unit run; `global-setup` builds and packs the working tree once. CI runs it as the `docs-verify` job. The same packed tarball backs `__tests__/docs/clean-install.spec.ts`, which is not a tutorial: it installs the package alone in an empty project, without its optional peers, and starts a stdio server, so a plain install keeps working with no database driver and no tracing or error-tracking SDK.

### One pinned toolchain

[`verified-with.json`](./verified-with.json) pins one toolchain for every covered page, so no two tutorials claim different versions.

- `runeCli` is the `@mcp-rune/create` version every page test installs; it lives in another repository, so it is the one value recorded by hand.
- `node` is the verified Node major.
- `protocolRevisions` are the MCP revisions the release serves, newest first, each run by the conformance suite.
- `pages` are the executable tutorials, read by both the stamp script and the test suite.

The `@mcp-rune/mcp-rune` version comes from the root `package.json`, because that working tree is what the suite links.

### The stamp is generated

Each tutorial carries one blockquote line, `Verified against …`, naming its toolchain. `npm run docs:stamp` writes it from `verified-with.json` and `package.json`; never edit it by hand. `npm run docs:stamp:check` fails on any drift, and is a step of the gate.

### Changing or extending a tutorial

- A changed step (command, flag, output) updates that page's assertions in `__tests__/docs/` and re-runs `npm run docs:verify`.
- A new pinned toolchain bumps `verified-with.json` deliberately, re-runs `docs:verify`, then `docs:stamp`.
- A new covered page is added to `pages`, gets its spec in `__tests__/docs/`, and runs `docs:stamp`.
