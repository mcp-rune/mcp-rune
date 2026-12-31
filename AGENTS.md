# AGENTS.md

The rules for working in this repository, each with the guard that holds it. Setup, the gate, releasing, the versioning policy and how a large change is planned ("Large changes") are in [CONTRIBUTING.md](CONTRIBUTING.md); never bypass a hook.

## Layers

Every folder of `src` belongs to one layer, a module imports only from its own layer and the layers below it, and no two modules import each other, directly or through others. `LAYERS` in `eslint.config.js` is the table, and the one place to change it: a new folder directly under `src` or `src/mcp` gets its entry there before anything imports it.

When an import would point upward, move the shared type or function down to the layer both sides may import, rather than add an entry.

Held by the `no-restricted-imports` blocks built from `LAYERS`, which refuse most upward imports at edit time, and by `__tests__/lint/import-direction.spec.ts`, which resolves every import under `src`, static, type-only and dynamic, and fails on an upward import, a cycle, or a folder no layer names.

## Seams

Projection code (`src/mcp/apps`, `src/mcp/tools`, `src/mcp/prompts`, `src/mcp/data-layer/api-extensions`) reaches model config and analysis only through two of three peer interfaces, and apps, tools and prompts reach the backend only through the third, each constructed per request or per model and handed in as a dependency. The api-extensions compose the concrete backend adapters by design, so they reach model config and analysis through the interfaces but not the backend.

- `DataLayer` in `src/mcp/data-layer/data-layer.ts` carries backend I/O.
- `ModelLayer` in `src/mcp/model-layer/model-layer.ts` carries synchronous reads of a model's config.
- `AnalysisLayer` in `src/mcp/analysis-layer/analysis-layer.ts` carries per-model analysis projections.

A method the projection needs that the interface lacks is added to the interface, never reached by importing the helper behind it. Kind descriptors are shared vocabulary, read directly from `src/mcp/models/kinds/`.

Held in part by lint, the rest by review. `ABSTRACTION_SCOPES` in `eslint.config.js` refuses the helper files its patterns name: the model-layer and analysis-layer helpers in apps, tools, prompts and api-extensions, and the concrete data-layer adapters in apps, tools and prompts only. A new helper file is open until its pattern is added. `__tests__/lint/layer-guard.spec.ts` keeps those blocks from going inert. `ABSTRACTION_EXEMPT` lists the two boot-time validators, which run before any interface is constructed, and the tool registry, the composition root that builds the default adapter; a new boot-time validator is added there.

A seam is self-documenting: a deployer-facing option added to one is traceable from the seam file alone, through every hop from the registry config to the instance field, with the file's top-of-file prose updated and the field placed and worded as its sibling options are. Held by review.

A projection over local definitions is a layer with a sibling folder. A storage backend that may have no local config is an adapter, an interface in the module's own `adapters/` folder exported from its entry point. Held by review.

## Modules

`src/mcp/models`, `src/mcp/prompts` and `src/mcp/domain` say what a model, a prompt and a piece of domain knowledge is; code that consumes a model belongs in `model-layer/` or `analysis-layer/`, never beside the declaration. A module that owns value-object classes has a companion `*-definitions.ts` of types only, no runtime code, which is the vocabulary the layers above read. Held by review.

## Protocol seam

Only `src/mcp/protocol/index.ts` imports the MCP SDK and the MCP Apps server helpers, and only `src/mcp/apps/shared/apps-client.ts` imports the Apps client the views use. When code needs something the seam lacks, add a typed function to the seam, written in framework types. A type a public subpath exports is declared in `src/mcp/protocol/protocol-definitions.ts`, never taken from the SDK. Every export of the server seam declares its parameter and return types.

Held by `PROTOCOL_SEAM_GUARD` and, for the server seam only, the `explicit-module-boundary-types` block in `eslint.config.js`, which does not cover `apps-client.ts`, and by `__tests__/lint/protocol-seam.spec.ts` and `__tests__/lint/public-types.spec.ts`. The position is in [the protocol record](docs/adr/protocol.md).

## Public surface

Every subpath of `package.json` `exports` has a stable or experimental tier in `src/stability-tiers.ts`, in the same change that adds it. A new export is stable unless it follows a draft or just-introduced upstream contract, or has no consumer and an open design question; then its JSDoc carries `@experimental` and `src/stability-tiers.ts` lists it with the reason. Held by `__tests__/lint/stability-tiers.spec.ts`; what each tier promises is in [Subpath imports → Stability tiers](docs/guides/11-reference/subpath-imports.md#stability-tiers).

A data tool is named by the action it performs and an app by the intent of the user it serves, with a uniform `_app` suffix; naming a new one follows [`.claude/skills/tool-naming/SKILL.md`](.claude/skills/tool-naming/SKILL.md).

## Downstream projects

mcp-rune is the open-source framework, and the projects built on it stay anonymous here. No source, comment, document, commit message or pull request description names a downstream consumer, private or public; describe the shape of the usage instead. Held by review.

## Examples in comments

An example in a docstring or comment is drawn from the domains of [`mcp-rune/examples`](https://github.com/mcp-rune/examples), `bookshelf` and `tasks`, using the smallest one that exercises the feature. The source API is the truth for syntax, the examples repository only for vocabulary. Held by review.

## Documents

A document states the current position, one subject in one place, with every other place linking to it. History lives in `CHANGELOG.md`, and none of it in a guide or record: no "now", "no longer" or "previously", no version or migration banner. Prose is one line per paragraph or per sentence, never wrapped at a column. Held by review, except the wrapping, which `proseWrap: never` in `.prettierrc` and `npm run format:check` hold.

A guide under `docs/guides/` with commands a reader runs is a tutorial, verified from a clean scaffold; its `Verified against` stamp is generated, never edited by hand. The workflow is in [docs/README.md](docs/README.md#verifying-tutorials), held by `npm run docs:stamp:check` and `npm run docs:verify`.

A non-trivial architecture decision amends the record that owns its theme in `docs/adr/`, listed in [its README](docs/adr/README.md) with the format. A citation names the theme in words, never a number.

## Procedures

- [`.claude/skills/tool-naming/SKILL.md`](.claude/skills/tool-naming/SKILL.md) names a new tool or app.
- [`.claude/skills/rune-roadmap/SKILL.md`](.claude/skills/rune-roadmap/SKILL.md) opens, labels and closes an issue that belongs on the public roadmap.
- [`.claude/skills/browser-walk/SKILL.md`](.claude/skills/browser-walk/SKILL.md) proves a change to a view of an app in the browser suite.
