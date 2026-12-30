# Packaging

**Status:** Accepted · **Decision log:** #500

## Context

`@mcp-rune/mcp-rune` is installed by deployers who configure only some of what it can do: tracing, error tracking, a database, local embeddings. This record states what the package publishes, what an install pulls in, and how the integrations behind it are wrapped.

## Decisions

### The public surface is the named subpaths of `exports`, each with a stability tier.

No wildcard re-opens the compiled internals: a deployer imports a curated, layer-respecting subpath, and a new need gets a named entry, tiered in `src/stability-tiers.ts`.

### Tracing and error tracking sit behind facades in `src/runtime/integrations/`.

The facades over `@langfuse/otel` and `@sentry/node`, beside the first-party pgvector adapter, inject the shared redaction of `src/runtime/sanitizers.ts`, turn an unconfigured integration into a no-op, and keep `traceToolCall`, `flushTracing` and the rest stable across their packages' major versions.

### The integration packages and `pg` are optional peers, imported only when configuration asks for them.

`@sentry/node` (`^10 || ^11`), `@langfuse/otel` and `@langfuse/tracing` (`^6`), `@opentelemetry/sdk-node` (`>=0.220.0 <0.300.0`) and `pg` (`^8`) are optional peer dependencies, so a plain install carries none. `initErrorTracking` imports Sentry when given a DSN and `initTracing` the tracing packages when given both Langfuse keys, each returning a promise that rejects with `OptionalPackageMissingError`, naming the package and its install line, when it is absent; every other facade function does nothing while its module is absent. The framework never imports `pg` for its value: a deployer constructs the pool and injects it. The `@opentelemetry/sdk-node` floor, 0.220, is the first line whose Jaeger propagator carries no denial-of-service advisory, and its ceiling exists because 0.300 and later need `@opentelemetry/api` 1.10, which the OpenTelemetry packages `@langfuse/otel` peers on refuse. A unit guard imports every published subpath and fails when one reaches an optional peer for its value, and the executable-docs suite installs the packed package without the peers and starts a server.

### `@huggingface/transformers` is an optional dependency, loaded lazily, and `sharp` is an override.

Embeddings load the `fp32` file of `sentence-transformers/all-MiniLM-L6-v2`, the precision every stored vector was computed at, and the reranker the `q8` file of `Xenova/ms-marco-MiniLM-L-6-v2`. `sharp`, which only the transformers image pipelines need, is overridden to the unpublished no-op in `vendor/sharp-noop` for the framework's own install; a consumer who installs transformers manages `sharp` itself, since an override binds only the root install.

## Rejected

- Collapsing the facades, or keeping them under `vendor/`: they hold redaction and graceful disable, and the name implied copied source.
- The integrations as dependencies imported lazily, or as `optionalDependencies`: every consumer would still download them, since npm installs optional dependencies by default.
- Loading them synchronously with `createRequire`: it bypasses the module graph test mocks and bundlers follow.
- `sharp` as a dependency or optional dependency, or shipping its stub: it declares a package the framework does not use, and a stub overrides nothing in a consumer's tree.
- Langfuse 5 in the peer range: its open `<1.0.0` peer on the OTLP exporter resolves to a line needing `@opentelemetry/api` 1.10, so no choice of `@opentelemetry/sdk-node` installs beside it, and an upgrade that kept left-over 5.x packages would fail to resolve their peers.
- A `./lib/*` escape hatch: a public bypass of every layer.

## Left open

- The `@opentelemetry/sdk-node` ceiling and its pinned install line: reopen when the OpenTelemetry packages `@langfuse/otel` peers on accept `@opentelemetry/api` 1.10.

## References

`package.json`, `src/stability-tiers.ts`, `src/runtime/integrations/`, `src/runtime/tracing.ts`, `src/runtime/error-tracking.ts`, `vendor/sharp-noop/`; `__tests__/lib/runtime/optional-dependencies.spec.ts`, `__tests__/lint/stability-tiers.spec.ts`, `__tests__/docs/clean-install.spec.ts`.
