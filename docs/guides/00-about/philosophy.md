# Philosophy

> _Inscribe small. Cast large._

mcp-rune is opinionated, model-driven, and unapologetically Rails-flavored. This page collects the worldview that shapes every API decision in the framework: the why behind the conventions, the shape of the system, and the principles the codebase is held to.

## Why "mcp-rune"?

A rune is a compact, declarative symbol that produces powerful effects far larger than itself. In mcp-rune, **everything you write is a rune**.

You inscribe declarations:

- a **model** — what your domain looks like
- a **prompt** — how the LLM should reason about it
- an **app** — how humans interact with it
- a **workflow** — how operations chain together

Each inscription fits on one screen. The framework is the runic system: an alphabet of conventions (`BaseModel`, `BasePrompt`, `BaseAppForm`, `DomainRegistry`) and a casting engine that turns those inscriptions into a complete MCP server — tools, validation pipelines, UI, OAuth, observability, documentation.

The model is the foundational rune. Prompts, tools, apps, forms, search, retrieval, and docs all derive their structure from it — the framework's single source of truth. Each other kind of inscription then adds its own dimension: prompts add reasoning, apps add interaction, workflows add orchestration.

## Architecture

mcp-rune is a two-tier system. You author a thin shell of declarations (models, prompts, custom tools, apps, domain knowledge, and a server entry point, `StdioServer` or `HttpServer`); the framework provides the engine that turns those declarations into a working MCP server. [Project structure](../01-getting-started/project-structure.md) shows where each declaration lives.

## Three peer per-model layers

Tools, apps, prompts, and api-extensions reach the rest of the framework through **three peer interfaces**, each one bound (or rebound) per model and per request as needed:

- **`DataLayer`** is per-authenticated-request backend I/O.
- **`ModelLayer`** is per-model-bound, synchronous reads against the model's static config.
- **`AnalysisLayer`** is per-model-bound, per-request analysis projections.

Projection-layer code never imports the underlying helpers directly, and a lint guard makes that a build error, not a guideline. [The three layers](../04-tools/the-three-layers.md) owns the diagram, each interface's surface, and the guard.

## Definition vs consumption

The folder layout reflects a deliberate split: **what a thing IS** (`src/mcp/models/`, the declaration files of `src/mcp/prompts/`) lives apart from **what consumes it** (`model-layer/`, `data-layer/`, `analysis-layer/`, the prompt registry and validator), so helpers that read a model never land beside its declaration. [Definition vs consumption](../02-the-model/definition-vs-consumption.md) walks the rule, and a second table in the lint config, `LAYERS`, orders the whole source tree by layer.

## Design principles

The framework is held to seven invariants. They are the test you can apply to any proposed API change:

- **Model is the single source of truth** — model declarations drive tools, prompts, forms, and docs. Change the model, everything downstream re-derives.
- **Convention over configuration** — sensible defaults, override when needed. The default path should always be the short path.
- **Polymorphic tools** — [nine bundled tools](../04-tools/polymorphic-tools.md#the-bundled-nine) serve all models, keeping LLM context clean. Adding the eleventh model does not add a tenth tool.
- **Declarative auth** — tools declare static booleans (`requiresAuth`, `requiresVectorStorage`, `requiresAnalysisStorage`, `requiresDomainRegistry`, `requiresPromptRegistry`) and the registry wires auth and services from them. You never wire auth imperatively per tool call.
- **API-agnostic** — pluggable `DataLayer`, conventions, and search request shapers for any REST backend. The framework knows nothing about your wire format until you tell it.
- **Layer discipline** — projection-layer code consumes `DataLayer`, `ModelLayer`, `AnalysisLayer` only. Concrete adapters and internal helpers stay behind the interface, and [the lint guard](../04-tools/the-three-layers.md#the-lint-guard) makes this a build error.
- **Pure framework** — zero domain knowledge; your server adds the domain. mcp-rune ships no built-in business concepts.

See [Why mcp-rune?](./why-mcp-rune.md) for how these principles compare against alternative MCP framework choices. Once you're convinced this is the right shape, [the Quickstart](../01-getting-started/quickstart.md) puts a real server in front of you in under ten minutes.
