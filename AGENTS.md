# AGENTS.md

## Layer discipline

mcp-rune's projection layer — everything under `src/mcp/apps/`, `src/mcp/tools/`, `src/mcp/prompts/`, and `src/mcp/data-layer/api-extensions/` — reaches model machinery, analysis machinery, and the backend exclusively through three peer interfaces. **Never bypass these interfaces by importing internal helpers directly.** If a method you need doesn't exist on the relevant interface, **extend the interface** rather than reaching past it.

### `DataLayer` — backend I/O

Constructed per authenticated request. Apps get it as `context.dataLayer`; tools get it as `this.dataLayer` (from `ToolDependencies.dataLayer`). The interface lives at `src/mcp/data-layer/data-layer.ts`.

Never import `ApiClient`, `ModelService`, `searchClient`, `SearchService`, `EndpointResolver`, or any concrete adapter from a projection-layer file. Use `dataLayer.find`, `dataLayer.list`, `dataLayer.searchNormalized`, `dataLayer.dispatch`, etc.

### `ModelLayer` — per-model-bound model-config reads

Synchronous, stateless, cached per model class. Bound to a single model at construction. Apps get it as `context.modelLayer(name)`; tools as `this.modelLayer?.(name)`. The interface lives at `src/mcp/model-layer/model-layer.ts`.

Surface: `resolveDerivedFields(records)`.

Never import `resolveDerivedFields`, `collectValidFieldNames`, `derivePromptSchema`, `deriveFieldDefinitions`, `validateRequired`, `validateEnum`, or `validateUrl` from `src/mcp/model-layer/*` in a projection-layer file.

Kind descriptors are NOT behind this layer: kinds are shared vocabulary (the [models record](docs/adr/models.md)) — projection code reads them directly via `getKind` / `kindOptsFrom` / `resolveInputType` from `src/mcp/models/kinds/`.

### `AnalysisLayer` — per-model-bound, per-request analysis projections

Carries the authenticated `DataLayer` for I/O-bearing methods. Apps get it as `context.analysisLayer(name)`; tools as `this.analysisLayer?.(name)`. The interface lives at `src/mcp/analysis-layer/analysis-layer.ts`.

Surface today: `extractEdges(record, options?)`, `buildEmbeddingText(record, options?)`, `walkHops(rootRecords, options)`. Designed to host `summarize` and `buildStratifier` in follow-up releases.

Never import `extractEdgesFromRecord`, `buildEmbeddingText`, `expandHops`, or anything from `graph-stratifiers.ts` / `multi-hop-fetch.ts` in a projection-layer file.

### Enforcement

The rules above are enforced by a `no-restricted-imports` block in `eslint.config.js`, scoped to `src/mcp/apps/**`, `src/mcp/tools/**`, `src/mcp/prompts/**`, and `src/mcp/data-layer/api-extensions/**`. Boot-time validators (`src/mcp/apps/lib/app-form-validator.ts` and `src/mcp/prompts/prompt-validator.ts`) are exempt because they run before any factory is constructed; any new boot-time validator that needs a helper directly should be added to the exemption list rather than left to break the build. The exemption is from this abstraction guard only: a boot-time validator still imports downward in the layer order below.

### Layers vs adapters

A **layer** implies a projection/computation over _local_ definitions — e.g., `ModelLayer` derives a schema from model classes; `AnalysisLayer` builds embedding text from record fields. A layer presupposes local config to process.

**When the storage backend may have no local config at all** (items come purely from a database), use the **adapter** pattern instead: name the interface `*Adapter`, nest it in the relevant module's own `adapters/` folder, and export it from the module's public entry point. Do not create a sibling `*-layer/` folder.

Example: domain knowledge uses `DomainAdapter` (`src/mcp/domain/adapters/`) rather than a `domain-layer/` folder, because a remote adapter (PGVector, Qdrant) has nothing local to project.

### Definitions files — one per module

Each module that owns value-object classes ships a companion `*-definitions.ts` file with **pure TypeScript interfaces and types only** — no runtime code. The pattern:

| Module             | Definitions file        | Layer / adapter            |
| ------------------ | ----------------------- | -------------------------- |
| `src/mcp/models/`  | `model-definitions.ts`  | `src/mcp/model-layer/`     |
| `src/mcp/prompts/` | `prompt-definitions.ts` | —                          |
| `src/mcp/domain/`  | `domain-definitions.ts` | `src/mcp/domain/adapters/` |

The definitions file is the shared vocabulary. Runtime classes import types from it; projection-layer code (tools, apps) imports only the types it needs via the module's public entry point.

### Folder layout that supports the rule

The layers sit at the same depth under `src/mcp/`, separated from the **declarative** side:

- `src/mcp/data-layer/` — backend I/O seam
- `src/mcp/model-layer/` — generic, per-model-bound model-config consumers
- `src/mcp/analysis-layer/` — analysis-domain consumers
- `src/mcp/models/` — **what a model IS**: `base-model.ts`, `model-definitions.ts`, and the `kinds/` registry. _Never_ dump helpers that consume a model into this folder; they belong in `model-layer/` or `analysis-layer/`.
- `src/mcp/prompts/` — both **what a prompt IS** (`base-prompt.ts`, `prompt-definitions.ts`, …) and the prompt-runtime consumers (`prompt-registry.ts`, …). One folder because the runtime side is not per-model-bound the way `model-layer/` is.
- `src/mcp/domain/` — **what domain knowledge IS**: `DomainConcept`, `BusinessRule`, `WorkflowDefinition`, `domain-definitions.ts`. Also contains `adapters/` (`DomainAdapter` interface + `InMemoryDomainAdapter`) and `registry.ts` (`DomainRegistry`, which wraps a `DomainAdapter`).

When introducing a new seam, first ask: does this involve projecting _local_ definitions (→ layer + sibling folder), or providing a swappable storage backend (→ adapter + `adapters/` subfolder inside the existing module)?

### Layer order

Every folder of `src` belongs to one layer, and a module imports only from its own layer and the layers below it, never from one above; no two modules import each other, directly or through others, type-only imports included. Bottom first:

1. **foundation** — `src/core`, `src/mcp/protocol`.
2. **runtime** — `src/runtime`, `src/db`, `src/oauth2`, `src/oauth2-ref`.
3. **vocabulary** — what things are: `src/mcp/models`, `src/mcp/domain`, `src/mcp/schema`, `src/mcp/data-layer/api-conventions`, and the definitions files the layers above read (the DataLayer's list envelope, the search config a model declares and its readers, `prompt-definitions.ts`, and `src/mcp/apps/app-payloads.ts`, what each app result carries, which the app tools and their views both read).
4. **layers** — the three peer seams: `src/mcp/data-layer`, `src/mcp/model-layer`, `src/mcp/analysis-layer`.
5. **projection** — `src/mcp/prompts`, `src/mcp/tools`, `src/mcp/apps`, `src/mcp/data-layer/api-extensions`, and the boot gate `validateRegistries`, which runs the app, prompt and model validators.
6. **server** — the files directly in `src/mcp` (servers, server factory, scope enforcement), `src/mcp/middleware`, `src/mcp/extensions`, `src/extensions`.
7. **entry** — the public subpath files directly in `src`.

`LAYERS` in `eslint.config.js` is the table this list states, and the one place to change it: a new folder directly under `src` or `src/mcp` gets an entry there before anything imports it, and a file that belongs to another layer than its folder is an entry of its own with its reason. When an import would point upward, move the shared type or function down to the layer both sides may import, rather than add an entry. The `no-restricted-imports` blocks built from the table give an answer at edit time for most upward imports, not all: they refuse every `#src/` specifier that names a file in a higher layer, a relative specifier that names the higher folder or file by its folder, and, in a file the table places apart from its folder and in the files directly in `src/mcp`, every relative specifier that reaches a higher file. They do not see a relative import elsewhere that reaches a higher file without naming its folder (such as a public subpath file in `src` reached through `../`, or a file of the enclosing folder reached from a vocabulary folder inside it), a dynamic import, or a cycle. `__tests__/lint/import-direction.spec.ts` is what holds the rule: it resolves every import under `src`, static, type-only and dynamic, and fails on an upward import, a cycle, a folder no layer names, or an entry whose path is gone.

## The protocol seam

Only `src/mcp/protocol/index.ts` imports the MCP SDK and the MCP Apps server helpers, and only `src/mcp/apps/shared/apps-client.ts` imports the Apps client the view bundles use; every other file in `src` imports one of them (the [protocol record](docs/adr/protocol.md)). When code needs something from the SDK the Node seam does not offer, add a typed function to `src/mcp/protocol/index.ts`, written in framework types, rather than importing the package; the Node seam never re-exports from the SDK, and a value it passes on, such as a constant, is its own export with a declared type. The browser-side seam is the one place that re-exports, and only the Apps client names the views use. A type a public subpath exports is declared in `src/mcp/protocol/protocol-definitions.ts`, never taken from the SDK, and every type declared there is exported by name from a public subpath; a type only the seam's own functions take is declared in the seam. Every export of the seam declares its parameter and return types, so the compiler never writes an SDK shape it inferred into a declaration. The `no-restricted-imports` rule in `eslint.config.js` and the tests in `__tests__/lint/protocol-seam.spec.ts` and `__tests__/lint/public-types.spec.ts` enforce this. How the transports serve the protocol's revisions, and where state that outlives a request lives, is the [protocol record](docs/adr/protocol.md).

## Views are proven in a browser

A change to a view is walked in a real browser before it is pushed, with the procedure in the local skills under `.claude/skills/`. The browser suite has one configuration and one harness, never a second of either. `npm run test:browser`, a step of `npm run verify` and so of the `pre-push` hook, holds it, and CI runs it when CI runs.

## Seams must be self-documenting

When you add a deployer-facing capability to a public seam (a new `DataLayerFactoryContext` option, a `ToolRegistry`/`AppRegistry` config field, an analogous knob on a future layer), the customization path must be visible _from the seam file itself_, end-to-end. A field added only to an internal config interface, or only to an adapter constructor, is not "exposed" — a reader walking `src/mcp/data-layer/data-layer.ts` (or the equivalent seam file) must be able to see how a deployer would set it without chasing references into private files.

Concrete rules:

- **Trace the path end-to-end before declaring the seam complete.** Every hop must be readable at its file: `Registry config → FactoryContext → Adapter constructor → instance field`.
- **Mirror an existing precedent.** When extending a seam, match the store-and-forward pattern, JSDoc tone, and field placement of a sibling option (e.g. `namespace` was the template for `defaultConvention`) so a reader pattern-matches one to the other.
- **Update the file-level doc.** Seam files carry prose at the top describing the customization story; a new knob means a new sentence there, not just a JSDoc on the field.
- **A "how would someone use this?" question is a real gap, not a documentation request.** If you can't answer it by pointing at the seam file alone, add the missing entry point — don't paper over with an external doc.

## Stability tiers

Every subpath of `package.json` `exports` has a tier, stable or experimental, in `src/stability-tiers.ts`; what each tier promises is stated in `docs/guides/11-reference/subpath-imports.md#stability-tiers`. A new subpath gets its tier in the same change. A new export is stable unless it follows a draft or just-introduced upstream contract, or has no consumer and an open design question; then its JSDoc carries `@experimental` and `src/stability-tiers.ts` lists it with the subpaths that export it and the reason. `__tests__/lint/stability-tiers.spec.ts` holds that module to the code.

## App tool naming

Naming rules for new MCP tools and apps (the `<ui-verb>_model_app` / action-verb dichotomy) live in the local `tool-naming` skill at `.claude/skills/tool-naming/SKILL.md`. Invoke it explicitly with `/tool-naming` when you're about to name a NEW tool or app. It is opt-in — it does not auto-fire on every tool-touching edit, only when you ask for naming guidance.

Data tools take the action-verb shape (`create_model`, `update_model`, `delete_model`, `find_records`, `list_models`); app tools take the UI-intent shape (`new_model_app`, `edit_model_app`, `show_model_app`, `list_model_app`). See the skill for the full ruleset, worked examples, and rationale.

## Never name downstream implementors

mcp-rune is the open-source framework; the projects that consume it are deployers/implementors and stay anonymous in this repo. **Do not mention any specific downstream consumer (private or public) by name in source, comments, docs, plans, commit messages, or PR descriptions.** When you need to illustrate a usage pattern, describe the _shape_ of the consumer ("a deployer that exports `MODEL_CLASSES`", "a prompt whose parent is fixed at construction") — never the identity. This applies even when you learned the pattern by reading a specific consumer's code.

## Examples in comments use the examples-repo domain

When a docstring, JSDoc, or inline comment needs an illustrative `Prompt` / `Model` / `App` example, draw it from the domains in `@mcp-rune/mcp-rune-examples` (locally `~/Code/mcp-rune-examples`) whenever the API surface permits. Today that means **bookshelf** (`Book`, `Author`, `Genre`) and **tasks** (`Project`, `Task`, `Tag`). Reusing these domains keeps framework docs anchored to runnable code a reader can open, and avoids inventing one-off names that don't exist anywhere else in the ecosystem.

Pick the smallest example domain that exercises the feature being documented — e.g. a single-field `TagPrompt` for trivial cases, `BookPrompt` when you need a natural enum-gated conditional (`status: 'completed'` → rating/notes). Only invent a fictional model when no examples-repo domain can express the feature without distortion, and note why in the comment.

The mcp-rune source API is the source of truth for the example's _syntax_ (e.g. `static formStrategy`, `static fieldDefinitions`); the examples repo is the source of truth only for the _domain vocabulary_. If the two diverge, the framework wins — don't propagate stale examples-repo syntax into framework comments.

## Tutorial docs are verified from a clean scaffold

Any guide under `docs/guides/` with commands a reader runs is a **tutorial**: it is not "done" until its executable test in `__tests__/docs/` is green (`npm run docs:verify`), and its `> Verified against …` stamp is **generated** by `npm run docs:stamp` — never hand-edited. One manifest (`docs/verified-with.json`) pins the toolchain for every page, so no two tutorials drift to different versions; `npm run docs:stamp:check` gates it in CI.

The full workflow — the harness, the manifest fields, changing a step, bumping the toolchain, and extending coverage to a new chapter — lives in **docs/README.md → "Verifying tutorials"**. Read it before you add or edit a tutorial.

## Before releasing

Run the full gate locally before you tag or `/ship`. Changes reach master through PRs by convention: GitHub does not protect the branch, and CI runs neither on a PR nor on a push to master (it runs weekly, on demand, and before a publish), so nothing but the local gate stands between a change and master. The `pre-push` hook runs `npm run verify` on each push: every CI gate but the executable-docs suite, the browser suite included. CI, when it runs, runs the browser suite too; day to day the pre-push hook is what runs it. Never bypass the hook. The hooks are the tracked files in `.githooks`: one `npm ci` in a clone points git at them for all its worktrees, and a worktree without its own `npm ci` has its push refused, not let through. A problem the tag-time CI run catches costs a whole follow-up PR. Two steps catch what has bitten releases before:

- **`git status` must be clean.** Every reformat or fix has to be committed; an uncommitted file silently misses the release and lands master red. Stage with `git add -A`, not a narrow pathspec (a quoted `**/*.md` once skipped three root files and merged them unformatted).
- **`npm run verify:release` must pass.** It chains every CI gate in one shot: `npm run verify` — `audit` (`npm audit --audit-level=high --registry=https://registry.npmjs.org`), `format:check`, `lint`, `build:check`, `docs:stamp:check`, `build:full`, `test:browser` (the browser suite, every view in the installed Chrome), `test:coverage` (the suite, failing below the coverage thresholds in `vitest.config.js`), `test:conformance` (the official MCP conformance suite for each protocol revision the framework serves, against that revision's baseline), and the executable-docs suite (`docs:verify`) — so failures surface before tagging, not after. It is heavy (the docs suite scaffolds projects and installs over the network); budget a few minutes. When the `audit` step fails on a high/critical advisory, run `npm audit fix`, re-run `verify:release`, and commit the updated `package-lock.json` _before_ tagging — never fold `npm audit fix` into the tag step itself, or you ship a lockfile change that was never part of the verified build.

Only when both are green do you tag and push. The one thing `verify:release` cannot check is the npm `publish` step: CI publishes through npm Trusted Publishing (OIDC), with no token, and it fails with `E404` when the package on npmjs.com names no trusted publisher matching this repository and workflow. That is an account setting, not a code fix.

## Versioning

Strict SemVer from 1.0.0, no notice period: a stable-tier break ships in a major release, an experimental-tier break may ship in a minor release and is named in the changelog under `### BREAKING`. Before 1.0.0 is tagged, every release may break. The full policy, including what counts as breaking, is in CONTRIBUTING.md under "Versioning policy"; the tiers are declared in `src/stability-tiers.ts`. Check a change's tier before choosing the release type.

## Decision records

Non-trivial architecture and AI/LLM decisions are recorded in `docs/adr/`, in seven themed records (analysis, data access, models, protocol, authorization, apps, packaging) listed in its README with the format they follow. **A decision amends the record that owns its theme; never open a record per decision.** A record states the current position only, with what was rejected and what is left open and reopens it, and carries no dates or log; each amendment adds a dated line to the theme's `decision-log` issue. "Evaluated and deliberately deferred, with the constraints a future implementation must honor" is a first-class outcome, as valuable as shipped code. A citation names the theme in words ("the protocol record"), never a number. PR descriptions summarize the decision; the record is what a future maintainer reads to answer _"why is it built this way?"_.

## Epic workflow for complex changes

For very complex changes, open a single GitHub **epic issue** before any code lands, planned with the `sdlc` plugin's `/sdlc:plan` (installed once per machine from the agent-sdlc marketplace). The epic body enumerates every concrete sub-change in detail — file paths, axes, ordering, BREAKING flags, downstream-fork checks — and stays open as the source of truth for the whole effort.

Then ship the sub-changes one at a time: open a focused sub-issue per axis (or per natural bundle of axes that touches the same files), open a PR that closes that sub-issue, `/ship` to merge + tag, repeat until every axis on the epic is covered. Close the epic with a summary table (axis → issue → PR → tag) when the last sub-PR lands.

By default only the epic is filed: its body states each axis well enough to become a sub-issue without the conversation that found it — the problem, its files, the proposed change, a BREAKING flag and its labels — and a sub-issue is opened when its axis is decided. Filing every sub-issue up front is for when the user asks for it, and then in the order the epic lists them, one at a time, so the numbers match.

Every issue carries the scoped label of each area it touches, from the repository's current label list, never a new one invented for it; `breaking` when it changes a public export; `epic` on the parent only. The `area:*` and `status:*` labels are the Roadmap's, applied only through the roadmap workflow below.

Each sub-PR stays small enough to review and version-bumpable on its own; the epic carries the connecting tissue without bloating individual PR descriptions, and is where scope shifts get recorded mid-flight rather than buried in commit messages.

## Roadmap

Workflow for the public Roadmap (milestones, `area:*` / `status:*` / `shipped-in:*` labels, theme convergence) lives in the local `rune-roadmap` skill at `.claude/skills/rune-roadmap/SKILL.md`. Invoke it explicitly with `/rune-roadmap` when you're about to open, label, close, or milestone-manage a Roadmap-relevant issue. It is intentionally opt-in (not auto-loaded), since almost any issue could plausibly be Roadmap-relevant and auto-firing would defeat the extraction. It is a different skill from the `sdlc` plugin's `/sdlc:roadmap`, which reports where the project's epics stand.
