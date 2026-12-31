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
