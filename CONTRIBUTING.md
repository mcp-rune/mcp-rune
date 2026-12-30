# Contributing to mcp-rune

Thanks for your interest in contributing! mcp-rune is extracted from production MCP servers and welcomes contributions that extend the framework.

## Prerequisites

- Node.js >= 24.0.0
- npm >= 11.6.0

## Setup

```bash
git clone https://github.com/mcp-rune/mcp-rune.git
cd mcp-rune
npm install
npm run build:all-apps
npm test
```

## Development

```bash
npm run build:check   # Type-check without emitting (fast feedback)
npm run build         # Compile TypeScript → dist/ (JS + .d.ts)
npm run build:all-apps # Build the app view bundles the view tests load
npm test              # Run all tests
npm run test:watch    # Watch mode
npm run test:coverage # Tests with coverage; fails below the thresholds in vitest.config.js
npm run test:conformance # The official MCP conformance suite against a started server
npm run test:browser  # Every app view in the installed Chrome (after build:full)
npm run lint          # ESLint
npm run format        # Prettier
npm run verify        # Every CI gate but the executable docs, and the browser suite CI does not run; the pre-push hook runs it
```

## Code Style

- TypeScript with `.js` extensions in imports (NodeNext module resolution)
- `import type` for type-only imports (`verbatimModuleSyntax: true`)
- `camelCase` for functions/variables, `SCREAMING_SNAKE_CASE` for constants
- `snake_case` for API attributes (Rails conventions)
- 2 spaces, single quotes, no semicolons, 100 char width
- See `.prettierrc` and `eslint.config.js` for full config
- Unused variables must start with `_`

## Testing

Tests use [Vitest](https://vitest.dev/) with `describe`/`it`/`expect` and `vi.mock`/`vi.hoisted` for mocking. Tests live in `__tests__/` mirroring the `src/` structure. Tests are TypeScript (`.spec.ts`) with vitest globals enabled — no need to import `describe`/`it`/`expect`/`vi` explicitly.

Coverage thresholds are enforced by `npm run test:coverage`, in CI and in `npm run verify:release`. The thresholds in `vitest.config.js` are the project's one stated bar, set below what the suite measures: raise them when coverage grows, and never lower them to make a change pass.

The app views have two suites. `__tests__/lib/mcp/apps/views/` runs each built bundle in happy-dom against a real server and keeps what a view shows and stores. `npm run test:browser` runs Playwright specs (`__tests__/browser/*.browser.spec.ts`) in the Chrome already installed, never a downloaded browser (`MCP_RUNE_BROWSER` names another channel or executable), and proves what only a browser can: the bundle running as a module in a sandboxed frame on its own origin, the declared policy enforced, layout and size, keyboard journeys, WCAG 2.2 AA with axe, the host theme and teardown. `npm run test:browser:serve` serves the same test host on a port to open any app by hand.

Two kinds of test exercise the protocol on the wire rather than through mocks:

- `__tests__/lib/mcp/protocol-handshake.spec.ts` drives a server built from the framework's registries with the MCP SDK's own client, pinned to revision 2026-07-28 and in its default 2025-11-25 mode, over Streamable HTTP and over stdio (a child process spoken to over its pipes). It reaches the SDK only through `__tests__/__fixtures__/protocol-client.ts`.
- `npm run test:conformance` starts `__tests__/conformance/server.ts` and runs the official [`@modelcontextprotocol/conformance`](https://github.com/modelcontextprotocol/conformance) server scenarios each protocol revision the framework serves requires, 2025-11-25 and 2026-07-28. `__tests__/conformance/baseline-<revision>.yml` lists the scenarios of that revision expected to fail, each with its reason: a scenario, or one of its checks as `<scenario>:<check-id>`, and under `not_scored` the scenarios the requirement set runs without scoring. A scenario failing outside its revision's lists fails the run, and so does a listed scenario that now passes: remove its entry in the change that fixes it.

## Versioning policy

The package follows [Semantic Versioning](https://semver.org/) from 1.0.0, with no notice period: a breaking change ships in the next major release, and no earlier release has to deprecate what it replaces. What a tier promises is stated once, in [Subpath imports → Stability tiers](docs/guides/11-reference/subpath-imports.md#stability-tiers); [`src/stability-tiers.ts`](src/stability-tiers.ts) declares the tier of every subpath and experimental symbol.

- **Stable.** A breaking change ships only in a major release. A deprecation, when one is given, is a courtesy: the symbol is marked `@deprecated` and the changelog names it. Nothing requires one, and a major release may remove what was never deprecated.
- **Experimental.** May break in any minor release, never in a patch. The changelog names each such break under its own `### BREAKING` heading, with what to do.
- **Internal.** Changes in any release without a note.

A change is **breaking** when it removes or renames an export, narrows the input an export accepts, widens or changes the type or shape of what it returns, changes a default behaviour, or raises the Node engine floor. A change is **not breaking** when it adds an export, an optional input or a field to an output, when it fixes a bug by restoring documented behaviour, or when it touches something internal.

Until 1.0.0 is tagged, the practice before the policy continues: every release may break the stable tier, and the changelog names each break. The policy takes effect at the 1.0.0 release.

A pull request that changes a public export says which tier it is in and, when it breaks, which release type it needs; it carries the `breaking` label and a changelog entry under `### BREAKING`.

## Pull Requests

1. Fork the repo and create a branch from `main`
2. Add tests for any new functionality
3. Ensure `npm run build:check`, `npm run test:coverage`, `npm run test:conformance` and `npm run lint` pass
4. Keep PRs focused — one feature or fix per PR

## Contribution Areas

These are areas where contributions are particularly welcome:

### Search Adapters

New adapters that transform mcp-rune's generic filter format into specific API shapes:

- Elasticsearch / OpenSearch
- Algolia
- Typesense
- PostgreSQL full-text search (pg_trgm, tsvector)

### Database Adapters

Memory storage adapters for:

- SQLite (local dev, single-user)
- MySQL
- Turso / LibSQL

### API Conventions

Payload shape conventions beyond HAL and JSON:API:

- GraphQL
- gRPC / Protobuf

### Examples

Working example servers demonstrating different use cases.

## Architecture

The `src/` directory is organized into modules:

| Module        | Description                                                      |
| ------------- | ---------------------------------------------------------------- |
| `core/`       | Config loader, helpers, validators, BaseModel                    |
| `db/`         | PostgreSQL client                                                |
| `mcp/`        | Server factory, transports, tools, prompts, apps, search, domain |
| `oauth2/`     | OAuth 2.1 resource-server service                                |
| `oauth2-ref/` | Educational reference implementation                             |
| `services/`   | Logger, tracing, error tracking, embeddings, memory              |

Key principles:

- **src/ never reads env vars** — configuration is injected
- **src/ has no domain knowledge** — your server adds the domain
- **Category-driven auth** — tools declare category, framework infers auth
- **Model is source of truth** — `attributesConfig` drives everything

## License

By contributing, you agree that your contributions will be licensed under the MIT License.
