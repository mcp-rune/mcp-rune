/**
 * DataLayer — the stable seam between mcp-rune's projection layer
 * (tools, prompts, apps, domain) and any concrete API-backed data source.
 *
 * The projection layer is what makes mcp-rune unique: polymorphic CRUD
 * tools, prompt-strategy generation, schema-driven MCP apps, domain
 * workflow registries. None of that needs to know whether records come
 * from axios, fetch, a JSON:API store, an in-memory fixture, or a future
 * library adapter. It only needs the operations declared here.
 *
 * The default adapter is `ModelService` (composing `ApiClient`,
 * `EndpointResolver`, and a `BaseConvention`). Alternative adapters —
 * e.g. an in-memory stub for offline tool tests, or a third-party
 * library wrapper shipped as a separate package — implement this same
 * surface and slot in via the `dataLayer` factory option on
 * `ToolRegistry`. Apps use the same instance: `createServer` hands
 * `ToolRegistry.createDataLayer` to `AppRegistry.registerTools`, which
 * passes the result to app handlers as `context.dataLayer`.
 *
 * Wire-format customization (the common case — keeping the default
 * adapter but talking to a non-JSON:API backend) does not require a
 * custom factory. Set `defaultConvention` on `ToolRegistry`; it is
 * forwarded into `DataLayerFactoryContext` and consumed by
 * `ModelService`. Per-model `api.convention` always wins over this
 * server-wide default.
 *
 * Cancellation needs no configuration either: `ToolRegistry` hands every
 * factory the request's abort signal as `DataLayerFactoryContext.signal`,
 * aborted when the MCP client cancels its call or disconnects. The default
 * adapter passes it to the API client as `RequestOptions.signal` on every
 * read and on no write, so a deployer's API client stops a read by handing
 * that signal to its HTTP library, and a write once sent completes; once a
 * call has written, its later reads are not aborted either. A request that
 * only reads but is not a `GET`, such as a search sent as `POST`, goes
 * through the optional `dispatchRead`, which carries the signal as a read.
 *
 * Design constraints:
 *   - Returns raw API responses; no MCP framing here.
 *   - Throws domain errors; tools/apps catch and format for MCP.
 *   - Has no knowledge of the MCP protocol (no ToolResult, no content arrays).
 *   - The interface is the contract: do not add methods adapters cannot
 *     reasonably implement. Escape hatches live behind `dispatch`.
 */

import type { BaseConvention } from '#src/mcp/data-layer/api-conventions/index.js'
import type { EndpointResolver } from '#src/mcp/data-layer/model-service/endpoint-resolver.js'
import type { NormalizedListResponse } from '#src/mcp/data-layer/types.js'
import type { ModelConfig, ModelsRegistry } from '#src/mcp/models/model-definitions.js'

import type { ApiClient, RequestOptions } from '../../core/api-client.js'

export type {
  BaseConvention,
  EndpointResolver,
  ModelConfig,
  ModelsRegistry,
  NormalizedListResponse,
  RequestOptions
}

/** Pagination parameters. */
export interface PaginationParams {
  page?: number
  perPage?: number
}

/** Extended request options with parent path for nested operations. */
export interface ModelRequestOptions extends RequestOptions {
  /** Parent path for nested resource operations (e.g., 'titles/42/assets'). */
  parentPath?: string
}

/** Logger interface expected by tools and by the data layer they call */
export interface ToolLogger {
  info(message: string, meta?: Record<string, unknown>): void
  warn(message: string, meta?: Record<string, unknown>): void
  error(message: string, meta?: Record<string, unknown>): void
  debug(message: string, meta?: Record<string, unknown>): void
}

/**
 * Metadata for a single filterable attribute on a model's search config.
 * Deployers declare these inside the search extension's config bag; the
 * `DataLayer` consumes them at request time to validate and normalize
 * incoming tool filters.
 */
export interface FilterableAttribute {
  type: string
  enumValues?: string[]
  description?: string
  [key: string]: unknown
}

export interface FilterValidationSuccess {
  valid: true
  filters?: Record<string, unknown>
}

export interface FilterValidationError {
  valid: false
  error: string
  availableFilters: string[]
  suggestion: string
}

export type FilterValidationResult = FilterValidationSuccess | FilterValidationError

export interface LinkInfo {
  conditional?: string
  [key: string]: unknown
}

export interface NestedValidationSuccess {
  valid: true
  linkInfo?: LinkInfo
  type?: 'hasMany' | 'custom' | 'belongsTo'
  suggestion?: string | null
  warning?: string
}

export interface NestedValidationError {
  valid: false
  error: string
  availableLinks: string[]
  suggestion: string
}

export type NestedValidationResult = NestedValidationSuccess | NestedValidationError

/**
 * The projection-facing data-access surface.
 *
 * Every method returns plain `Record<string, unknown>` — adapters are
 * responsible for their own response normalization upstream of this
 * boundary (typically inside a `Convention`). The projection layer
 * treats responses as opaque payloads keyed by API conventions.
 */
export interface DataLayer {
  /**
   * Create a record. Adapters must validate required fields, refusing
   * attributes that lack one with `MissingRequiredFieldsError`, and apply
   * the model's convention before dispatching.
   */
  create(
    model: string,
    attributes: Record<string, unknown>,
    options?: ModelRequestOptions
  ): Promise<Record<string, unknown>>

  /** Fetch a single record by ID. Compound IDs (e.g. `titles/42/assets/7`) are supported. */
  find(model: string, recordId: string, options?: RequestOptions): Promise<Record<string, unknown>>

  /**
   * List records with optional filters and pagination. `parentPath` on
   * `ModelRequestOptions` selects nested-resource collections.
   */
  list(
    model: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<Record<string, unknown>>

  /**
   * List records and return a convention-normalized `{ records, pagination }`
   * envelope. Adapters apply the model's convention internally so callers
   * (notably MCP apps) never need to reach for `defaultConvention` themselves.
   *
   * The seam-level normalization point. Prefer this over `list()` whenever
   * the caller wants flat records and pagination metadata without taking on
   * convention awareness.
   */
  listNormalized(
    model: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<NormalizedListResponse>

  /**
   * Search records by optional text `query` and/or structured `filters`,
   * returning the same normalized envelope as `listNormalized`. The single
   * projection-facing entry point for "find me records" — adapters decide
   * internally whether to delegate to a search endpoint or to list.
   *
   * Apps that previously composed `SearchService` directly use this method
   * so the projection layer never imports a concrete search adapter.
   *
   * Default-adapter behavior: if no search backend is wired, an adapter may
   * ignore `query` and delegate to `listNormalized`. The `NormalizedListResponse`
   * shape is the contract; routing details are an adapter concern.
   */
  searchNormalized(
    model: string,
    query?: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<NormalizedListResponse>

  /**
   * Typeahead lookup for finding a record by name within a single model.
   * The projection-facing entry point for autocomplete pickers — adapters
   * call the model's lookup endpoint, or its text search.
   *
   * Base adapters with no search backend may delegate to `listNormalized`;
   * the `SearchEnabledDataLayer` decorator routes through `SearchService.lookup`.
   */
  lookupNormalized(
    model: string,
    query: string,
    options?: { perPage?: number }
  ): Promise<NormalizedListResponse>

  /**
   * Multi-model typeahead across a configured search group. Used by
   * pickers that span related models (e.g. a "any publication" picker
   * that searches across `book` and `author`). Requires the deployment
   * to declare `searchGroups` on `ToolRegistryConfig`, whose per-request
   * DataLayer (shared with apps) is wrapped in `SearchEnabledDataLayer`;
   * base adapters without that
   * wiring throw a clear error. Group endpoints are namespace-exempt:
   * declare them fully qualified.
   *
   * The `SearchEnabledDataLayer` decorator routes through
   * `SearchService.groupSearch`.
   */
  groupSearchNormalized(
    group: string,
    query: string,
    options?: { perPage?: number; models?: string[] }
  ): Promise<NormalizedListResponse>

  /** Partial update of an existing record. Compound IDs supported. */
  update(
    model: string,
    recordId: string,
    attributes: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>

  /** Delete a record. Compound IDs supported. */
  delete(
    model: string,
    recordId: string,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>

  /**
   * Raw HTTP dispatch for non-CRUD verbs and custom endpoints.
   *
   * Used by the `custom-actions` ApiExtension and by apps that need
   * the underlying transport without going through CRUD semantics.
   * Adapters that do not back onto HTTP may throw for unsupported
   * methods or URLs.
   */
  dispatch(
    method: string,
    url: string,
    payload?: Record<string, unknown>,
    params?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>

  /**
   * Dispatch a request that only reads, whatever its method: a search sent
   * as `POST`. Optional. A request sent through it carries the call's abort
   * signal whatever its method, as `find` and `list` do, and is not counted
   * as a write, so it is for requests that only read; one that writes goes
   * through `dispatch`. Callers fall back to `dispatch` when it is absent.
   */
  dispatchRead?(
    method: string,
    url: string,
    payload?: Record<string, unknown>,
    params?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>

  /**
   * Build a request payload through the model's convention. Public so
   * extensions (e.g. custom-actions) can reuse the same payload-wrapping
   * and association-resolution pipeline as core CRUD before calling
   * `dispatch`.
   */
  buildPayload(
    model: string,
    modelConfig: ModelConfig,
    attrs: Record<string, unknown>
  ): Record<string, unknown>

  /**
   * Validate request filters against the model's filterable attributes:
   * checks every filter key is declared and every enum value matches its
   * `FilterableAttribute.enumValues`. Returns the normalized filter map on
   * success.
   */
  validateFilters(
    model: string,
    filters: Record<string, unknown> | undefined
  ): FilterValidationResult

  /**
   * Split comma-separated enum strings against each filterable attribute's
   * `enumValues`. Non-enum filters pass through untouched.
   */
  normalizeFilters(
    model: string,
    filters: Record<string, unknown> | undefined
  ): Record<string, unknown> | undefined

  /**
   * Validate a nested-resource name against the parent model's declared
   * associations (`belongsTo` / `hasMany` / `custom`).
   */
  validateNestedResource(parentModel: string, childResource: string): NestedValidationResult

  /** Read-only view of the models registry the adapter was constructed with. */
  readonly models: ModelsRegistry

  /**
   * The wire-format default this adapter resolved at construction. Always
   * non-null. Read by data-layer extensions and projection-layer consumers
   * that need a fallback when a model lacks `api.convention`.
   */
  readonly defaultConvention: BaseConvention

  /**
   * Underlying endpoint resolver.
   *
   * Exposed for ApiExtensions (custom-actions) that compose
   * `pathForType()` and `applyNamespace()` to resolve their own URLs.
   * An adapter that does not speak HTTP still provides one, as
   * `InMemoryDataLayer` does, so such an extension runs over any adapter.
   */
  readonly endpointResolver: EndpointResolver
}

/**
 * Factory that produces a `DataLayer` from per-request authenticated
 * context. `ToolRegistry` calls this once per tool or app invocation.
 *
 * The default factory wraps `ModelService`. Integrators that want a
 * different transport (in-memory stub, Zodios, fetch-only, etc.)
 * provide their own.
 */
export interface DataLayerFactoryContext {
  /**
   * The authenticated low-level API client, if the host adapter uses
   * one. The default `ModelService` adapter requires this. Adapters
   * that don't speak HTTP can ignore it.
   */
  apiClient?: ApiClient
  models: ModelsRegistry
  namespace?: string
  /**
   * Server-wide wire-format default passed to the default `ModelService`
   * adapter when a model does not declare `api.convention`. Set via
   * `ToolRegistry`'s `defaultConvention` config option.
   * Falls back to `jsonApiConvention` when omitted. Custom `dataLayer`
   * factories may honor or ignore this (same contract as `namespace`).
   */
  defaultConvention?: BaseConvention
  logger?: ToolLogger
  /**
   * The abort signal of the MCP request this data layer serves, aborted
   * when the client cancels the call or disconnects. `ToolRegistry` sets
   * it from the request for every tool and app call. The default
   * `ModelService` adapter hands it to the API client in the options of
   * every read (`get`, and a search sent as `POST` through `dispatchRead`)
   * and never of a write, so a read stops and a write once sent completes.
   * It reaches a read only while the call has dispatched no write through
   * this data layer: after the first write, the call's later reads are not
   * aborted, so a call that has started writing runs to completion (a read
   * already in flight when the first write is sent can still be aborted). A
   * signal the caller passes in a read's options is kept, combined with
   * this one, so either aborts the read. Custom `dataLayer` factories may
   * honor or ignore this (same contract as `namespace`); one that honors it
   * must keep the same rules.
   */
  signal?: AbortSignal
}

export type DataLayerFactory = (ctx: DataLayerFactoryContext) => DataLayer

export {
  ApiRequestError,
  DataLayerError,
  RecordNotFoundError,
  translateApiError
} from './errors.js'
