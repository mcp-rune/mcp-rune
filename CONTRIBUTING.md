# Contributing to mcp-rune

mcp-rune is extracted from production MCP servers and welcomes contributions that extend the framework.

## Setup

The Node and npm versions are the `engines` of [`package.json`](package.json).

```bash
git clone https://github.com/mcp-rune/mcp-rune.git
cd mcp-rune
npm ci
npm run build:full
```

`npm ci` points git at the hooks in `.githooks`: `pre-commit` formats and lints the staged files, `post-merge` rebuilds `dist/` and the view bundles when a merge changed the source or the lockfile, and `pre-push` runs the gate. Never bypass a hook. Run `npm ci` in each worktree before pushing from it, because the gate must run on that worktree's own dependencies, and without them it fails or resolves another checkout's.

The scripts are the `scripts` of [`package.json`](package.json); `npm run build:check` is the fast type check and `npm run test:watch` re-runs the tests on a change.

## The gate

`npm run verify` is the gate every change passes before it is pushed, and the `pre-push` hook runs it. `npm run verify:release` adds the executable-docs suite and runs before every tag. Both are chains of other scripts in `package.json`, which is where their steps are read.

Changes reach `master` through pull requests by convention: GitHub does not protect `master`, and CI runs neither on a pull request nor on a push to master: it runs weekly, on demand and before a publish, so the local gate is what stands between a change and `master`.

## Code style

[`.prettierrc`](.prettierrc), [`eslint.config.js`](eslint.config.js) and [`tsconfig.json`](tsconfig.json) hold formatting, import style and type checking.

Names are `camelCase` for functions and variables, `SCREAMING_SNAKE_CASE` for constants, and `snake_case` for API attributes.

## Testing

Tests use [Vitest](https://vitest.dev/) with the globals enabled, and live in `__tests__/` mirroring `src/`.

The coverage thresholds in `vitest.config.js` are the project's one stated bar, set below what the suite measures: raise them when coverage grows, and never lower them to make a change pass.

The app views have two suites. `__tests__/lib/mcp/apps/views/` runs each built bundle in happy-dom against a real server and keeps what a view shows and stores. `npm run test:browser` runs the Playwright specs in `__tests__/browser/` in the Chrome already installed, never a downloaded one (`MCP_RUNE_BROWSER` names another channel or executable), and proves what only a browser can: the bundle running as a module in a sandboxed frame on its own origin, the declared policy enforced, layout and size, keyboard journeys, accessibility, the host theme and teardown. `npm run test:browser:serve` serves the same host on a port to open any app by hand.

Two kinds of test exercise the protocol on the wire rather than through mocks.

- `__tests__/lib/mcp/protocol-handshake.spec.ts` drives a server built from the framework's registries with the MCP SDK's own client, in each revision the framework serves, over Streamable HTTP and over stdio. It reaches the SDK only through `__tests__/__fixtures__/protocol-client.ts`.
- `npm run test:conformance` runs the official [`@modelcontextprotocol/conformance`](https://github.com/modelcontextprotocol/conformance) server scenarios each served revision requires, against `__tests__/conformance/server.ts`. `__tests__/conformance/baseline-<revision>.yml` lists the scenarios of that revision expected to fail, each with its reason. A scenario failing outside its revision's lists fails the run, and so does a listed scenario that passes: remove its entry in the change that fixes it.

To try a framework change in a scaffolded server, point a scaffold at the checkout:

```bash
npx @mcp-rune/create new my-app --template bookshelf --mcp-rune-local /path/to/mcp-rune
```

Runnable example servers live in [`mcp-rune/examples`](https://github.com/mcp-rune/examples).

## Versioning policy

The package follows [Semantic Versioning](https://semver.org/) from 1.0.0, with no notice period: a breaking change ships in the next major release, and no earlier release has to deprecate what it replaces. What a tier promises is stated once, in [Subpath imports → Stability tiers](docs/guides/11-reference/subpath-imports.md#stability-tiers); [`src/stability-tiers.ts`](src/stability-tiers.ts) declares the tier of every subpath and experimental symbol.

- **Stable.** A breaking change ships only in a major release. A deprecation, when one is given, is a courtesy: the symbol is marked `@deprecated` and the changelog names it. Nothing requires one, and a major release may remove what was never deprecated.
- **Experimental.** May break in any minor release, never in a patch. The changelog names each such break under its own `### BREAKING` heading, with what to do.
- **Internal.** Changes in any release without a note.

A change is **breaking** when it removes or renames an export, narrows the input an export accepts, widens or changes the type or shape of what it returns, changes a default behaviour, or raises the Node engine floor. A change is **not breaking** when it adds an export, an optional input or a field to an output, when it fixes a bug by restoring documented behaviour, or when it touches something internal.

Until 1.0.0 is tagged, every release may break the stable tier, and the changelog names each break. The policy takes effect at the 1.0.0 release.

A pull request that changes a public export says which tier it is in and, when it breaks, which release type it needs; it carries the `breaking` label and a changelog entry under `### BREAKING`.

## Pull requests

1. Fork the repo and create a branch from `master`.
2. Add tests for any new functionality.
3. Pass the gate.
4. Keep the pull request focused: one feature or fix.

A change to a document follows the rules in [`AGENTS.md`](AGENTS.md#documents).

## Large changes

A change too large for one pull request is planned in one epic issue that lists every sub-change with its files, its order and whether it breaks. By default only the epic is filed, with each axis stated well enough to become a sub-issue without the conversation that found it: the problem, its files, the proposed change, a `breaking` flag and its labels. A sub-issue is opened when its axis is decided, and every sub-issue is filed up front only when asked, one at a time in the epic's order so the numbers match. Each sub-change gets its own issue and pull request, small enough to review and to version on its own, and the epic records scope shifts and closes with a table of each sub-change, its issue and its pull request. An issue carries the scoped label of each area it touches from the repository's current label list, `breaking` when it changes a public export, and `epic` on the parent only. The `area:*` and `status:*` labels belong to the public roadmap, workflow in [`.claude/skills/rune-roadmap/SKILL.md`](.claude/skills/rune-roadmap/SKILL.md).

## Releasing

Before a tag, `git status` is clean, with every reformat or fix committed (stage with `git add -A`), and `npm run verify:release` passes. A lockfile change that fixes an audit failure is committed and verified before the tag, never made in the tag step. CI publishes a `v*` tag through npm Trusted Publishing with no token, and fails when the package on npmjs.com names no trusted publisher for this repository and workflow: that is an account setting, not a code fix.

## Architecture

Which folder of `src` belongs to which layer, and what a layer may import, is the `LAYERS` table in [`eslint.config.js`](eslint.config.js), explained in [`AGENTS.md`](AGENTS.md). Why the framework is built around models is in the [philosophy guide](docs/guides/00-about/philosophy.md).

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
