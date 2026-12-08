# 0005. Keep the runtime observability facades; rename the folder that mislabels them

- Status: Accepted
- Date: 2026-07-03
- Related: #348, #406, #425, #332, [ADR-0015](0015-sharp-is-a-dev-override-not-a-dependency.md), [ADR-0018](0018-local-cross-encoder-reranking.md)

## Context

`src/runtime/vendor/{langfuse,sentry,pgvector}` (the folder this decision renames to `integrations/`) are not vendored code. The langfuse and sentry modules are thin facades over live npm dependencies (`@langfuse/otel`, `@sentry/node`); pgvector is first-party SQL adapter code. Each facade carries a "change this import to switch vendors" comment (`src/runtime/tracing.ts`, `src/runtime/error-tracking.ts`) with exactly one implementation behind it — which reads as an abstraction justified by symmetry alone, and the folder name actively implies copied third-party source that would carry version-drift risk. The review also found the vitest coverage exclude for the sentry module pointing at a path that no longer exists (`src/services/vendor/sentry/index.ts`), stale rot the misleading layout helped hide.

## Decision

**Keep the facades. Rename the folder.**

The facades earn their keep on three concrete grounds, which is what distinguishes them from symmetry-only indirection:

1. **Sanitizer injection** — the shared redaction in `src/runtime/sanitizers.ts` is wired through the facade (e.g. Sentry's `beforeSend`); collapsing the facade scatters redaction into call sites.
2. **Graceful disable** — when no key/DSN is configured, the facade turns the subsystem into a no-op instead of a crash; that behavior needs one owner.
3. **API stability** — OpenTelemetry and Langfuse ship 0.x/major churn; the facade keeps the framework-internal surface (`traceToolCall`, `flushTracing`, …) stable underneath it.

The folder is renamed `src/runtime/vendor/` → `src/runtime/integrations/`, so the name says what the code is: integration adapters over external services, plus the first-party pgvector adapter. The "switch vendors by changing this import" comments are rewritten to describe the facade's actual jobs (the three above) instead of a hypothetical second vendor.

## Options considered

**Collapse the indirection — rejected.** Loses the sanitizer seam and the disabled-mode behavior, which are real consumers of the facade; the abstraction is not symmetry-only once those are counted.

**Keep the `vendor/` name and document it — rejected.** A comment cannot outshout a folder name; every future reader pattern-matches `vendor/` to copied source and re-derives the same confusion this ADR exists to end.

**Genuinely support a second backend per facade before keeping the seam — rejected.** That is inert scaffolding: building a second tracing backend nobody asked for, to justify a seam that already has three real jobs.

**Rename to `integrations/` (chosen).** Mechanical, honest, and the cheapest end to the recurring misreading.

## Consequences

- One mechanical PR, promoted to the epic checklist: move the folder, update internal imports, fix the stale coverage exclude (correcting its path in the same change), and sweep doc references.
- No public-API impact: the modules are internal; the `runtime` subpath's exported surface is unchanged.

## The integration packages are optional peers

Amended for #425 (epic #406).

### Context

The facades turned an unconfigured integration into a no-op at run time, but the packages behind them were `dependencies` and were imported statically, so every consumer installed `@sentry/node`, `@langfuse/otel`, `@langfuse/tracing` and `@opentelemetry/sdk-node`, and importing the server, tools, runtime or OAuth entry point loaded all four, configured or not. `pg` was a `dependency` too, although the framework only names its `Pool` type: the deployer constructs the pool and injects it (`setPool`, `PostgresqlAdapter`, the pgvector adapter).

### Decision

- **`@sentry/node`, `@langfuse/otel`, `@langfuse/tracing`, `@opentelemetry/sdk-node` and `pg` are optional peer dependencies** (`peerDependencies` plus `peerDependenciesMeta.optional`), and development dependencies of the framework itself. npm does not install an optional peer, so a plain install carries none of them. A consumer installs what it configures: `npm install @sentry/node` for error tracking; `npm install @langfuse/otel @langfuse/tracing "@opentelemetry/sdk-node@<0.300"` for tracing; `npm install pg` for a database. The peer ranges are `@langfuse/otel` and `@langfuse/tracing` `^6.0.0`, `@opentelemetry/sdk-node` `>=0.220.0 <0.300.0`, `@sentry/node` `^10.0.0 || ^11.0.0` and `pg` `^8.0.0`. The `@opentelemetry/sdk-node` floor is the first line without the propagator advisory; its ceiling, and the pin in the install line, exist because 0.300 and later need `@opentelemetry/api` 1.10, which the OpenTelemetry 2.x packages `@langfuse/otel` peers on refuse, so an unpinned install of the three fails with `ERESOLVE`. Langfuse 5 cannot be a peer at all: its open `<1.0.0` peer on the OTLP exporter resolves to a line that needs that same `@opentelemetry/api` 1.10, so a top-level install of it fails to resolve whatever `@opentelemetry/sdk-node` is chosen; the framework moved to Langfuse 6, whose `LangfuseSpanProcessor`, `startActiveObservation` and `propagateAttributes` it uses unchanged. Accepting Langfuse 5 in the peer range would also break the upgrade from an install where these were dependencies: npm keeps the left-over 5.x packages as satisfying the peer and then fails to resolve their peers.
- **The packages are imported only once configuration asks for them.** `initErrorTracking` imports `@sentry/node` when given a DSN, and `initTracing` imports the three tracing packages when given both Langfuse keys. Both return a promise. Every other facade function reads the loaded module and does nothing while it is absent, so no module an entry point reaches imports one of these packages for its value.
- **Configured but not installed is a start-up error naming the packages.** `initErrorTracking` and `initTracing` reject with `OptionalPackageMissingError`, whose message names the package and the `npm install` line, instead of the `ERR_MODULE_NOT_FOUND` stack of the failed import. A failure to resolve some other module from inside an installed package is rethrown as it was.
- **The framework never imports `pg` for its value**, so there is nothing in it to check: a consumer who configures a database constructs the pool with its own `import pg from 'pg'`, and without the package that import fails with Node's own error naming `pg`.
- **`@huggingface/transformers` stays an optional dependency.** It is imported lazily already; the embedding pipeline loads the `fp32` file of `sentence-transformers/all-MiniLM-L6-v2`, the precision every stored embedding was computed at and the only one `dtype` can select there, since that repository's quantised ONNX files carry names `dtype` does not resolve; the model's precision is part of what stored vectors depend on, so loading a quantised file by name would make new vectors incomparable with the stored ones, and the reranker loads the `q8` (`model_quantized.onnx`) file of `Xenova/ms-marco-MiniLM-L-6-v2`, as ADR 0018 intends. The `quantized` option both passed was removed in Transformers.js v3 and ignored since.

### Options considered

- **Keep them as dependencies and only import lazily — rejected.** Lazy imports alone keep the run-time cost off, but every consumer still downloads and audits packages it never configures.
- **`optionalDependencies` — rejected.** npm installs optional dependencies by default; "optional" there means an install failure is tolerated, not that the package is skipped (the same reason ADR 0015 gives for `sharp`).
- **Load the packages synchronously with `createRequire` to keep `initTracing` and `initErrorTracking` synchronous — rejected.** It works for the packages on Node 24, but it bypasses the module graph that test mocking and bundlers follow, and a synchronous throw buys nothing a deployer's `await` at start-up does not.

### Consequences

- BREAKING: a consumer that traces or tracks errors must add the packages above to its own dependencies, and must `await` `initTracing` and `initErrorTracking`; a call left un-awaited that hits a missing package surfaces as an unhandled rejection naming it.
- BREAKING: a consumer that builds a `pg.Pool` and relied on the framework's copy of `pg` must add `pg` to its own dependencies.
- `TracingOptions` declares `publicKey` and `secretKey`, and `ErrorTrackingOptions` declares `dsn`, `environment` and `hostname`, the options that turn each integration on; they were accepted at run time but missing from the public types.
- The public tracing and error-tracking declarations name no type from these packages. The database declarations (`db`, `PostgresqlAdapter`, the pgvector adapter) name `pg`'s `Pool`, which a consumer passing one has installed; type-checking them needs `@types/pg` or `skipLibCheck`, as before.
- A unit guard imports every subpath `package.json` `exports` publishes, read from the file so a new subpath is covered without being listed, and fails when any module one reaches imports an optional peer for its value; a subpath that needs one for its value is a named exception with the packages it may load, none does today, and the guard fails when a named exception is no longer published; and the executable-docs suite (`npm run docs:verify`) installs the packed package without the optional peers, starts a stdio server, and checks the start-up error and the installed path.
- Revisit the `@opentelemetry/sdk-node` ceiling and the pinned install line when the OpenTelemetry packages `@langfuse/otel` peers on accept `@opentelemetry/api` 1.10: an unpinned install of the three then resolves.
