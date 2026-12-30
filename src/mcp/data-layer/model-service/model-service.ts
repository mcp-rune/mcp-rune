/**
 * ModelService — Service layer for model CRUD operations.
 *
 * Composes EndpointResolver + Convention + ApiClient to provide a clean
 * interface for data operations. Tools delegate here instead of directly
 * resolving endpoints and building payloads.
 *
 * Design constraints (to prevent over-abstraction):
 * - Returns raw API responses — no MCP formatting
 * - Throws domain errors — tools catch and format for MCP
 * - Has no knowledge of MCP protocol (no ToolResult, no content arrays)
 * - Does NOT absorb vector storage, usage rules, or schema derivation
 */

import type { ApiClient, RequestOptions } from '#src/core/api-client.js'
import type {
  DataLayer,
  FilterValidationResult,
  ModelRequestOptions,
  NestedValidationResult,
  PaginationParams,
  ToolLogger
} from '#src/mcp/data-layer/data-layer.js'
import {
  checkFiltersAgainstAttributes,
  checkLinkAgainstAssociations,
  normalizeFiltersAgainstAttributes,
  resolveFilterableAttributes
} from '#src/mcp/data-layer/request-validators.js'
import type { NormalizedListResponse } from '#src/mcp/data-layer/types.js'
import type { AssociationConfig } from '#src/mcp/models/model-definitions.js'

import type { ModelConfig, ModelsRegistry } from '../../models/model-definitions.js'
import type { BaseConvention } from '../api-conventions/base-convention.js'
import { defaultConvention, jsonApiConvention } from '../api-conventions/index.js'
import { MissingRequiredFieldsError, translateApiError } from '../errors.js'
import type { CrudAction, EndpointResolverConfig } from './endpoint-resolver.js'
import { EndpointResolver, MissingParentError } from './endpoint-resolver.js'

// ============================================================================
// Types
// ============================================================================

/** Dependencies injected into ModelService. */
export interface ModelServiceConfig {
  apiClient: ApiClient
  models: ModelsRegistry
  /** Server-wide namespace for endpoint resolution. */
  namespace?: string
  /**
   * Server-wide wire-format default applied to models that don't declare
   * `api.convention`. Falls back to `jsonApiConvention` when omitted.
   */
  defaultConvention?: BaseConvention
  /** Custom endpoint resolver (optional — uses default if omitted). */
  endpointResolver?: EndpointResolver
  logger?: ToolLogger
  /**
   * The request's abort signal, aborted when the MCP client cancels its
   * call or disconnects. Handed to the API client in the options of every
   * read (`get`), never of a write: a write once sent completes.
   */
  signal?: AbortSignal
}

// ============================================================================
// Errors
// ============================================================================

/** Thrown when attempting a write operation on a read-only model. */
export class ModelReadOnlyError extends Error {
  constructor(model: string, description?: string) {
    const desc = description ? `${description} ` : ''
    super(
      `The '${model}' model is read-only and cannot be modified. ` +
        `${desc}Use find_records to look up existing records.`
    )
    this.name = 'ModelReadOnlyError'
  }
}

export { MissingRequiredFieldsError }

/** Thrown when a model name is not found in the registry. */
export class UnknownModelError extends Error {
  readonly availableModels: string[]

  constructor(model: string, availableModels: string[]) {
    super(`Unknown model: ${model}. Available models: ${availableModels.join(', ')}`)
    this.name = 'UnknownModelError'
    this.availableModels = availableModels
  }
}

// ============================================================================
// ModelService
// ============================================================================

export class ModelService implements DataLayer {
  private _apiClient: ApiClient
  private _models: ModelsRegistry
  private _resolver: EndpointResolver
  private _logger?: ToolLogger
  private _signal?: AbortSignal
  /** Whether this call has dispatched a write; from then on no read takes the request's signal. */
  private _wrote = false
  readonly defaultConvention: BaseConvention

  constructor(config: ModelServiceConfig) {
    this._apiClient = config.apiClient
    this._models = config.models
    this._logger = config.logger
    this._signal = config.signal
    this.defaultConvention = config.defaultConvention ?? jsonApiConvention
    this._resolver =
      config.endpointResolver ??
      new EndpointResolver(
        config.namespace ? ({ namespace: config.namespace } as EndpointResolverConfig) : undefined
      )
  }

  // --- Public API ---

  /** Create a record. Validates required fields, resolves endpoint, builds convention payload. */
  async create(
    model: string,
    attributes: Record<string, unknown>,
    options?: ModelRequestOptions
  ): Promise<Record<string, unknown>> {
    const modelConfig = this._validateWritable(model)

    // Validate required fields
    const requiredFields = modelConfig.required ?? []
    const missingFields = requiredFields.filter((field: string) => attributes[field] === undefined)
    if (missingFields.length > 0) {
      throw new MissingRequiredFieldsError(missingFields, { model })
    }

    let endpoint: string
    try {
      endpoint = this._resolver.resolveCollection(
        { model, modelConfig, attributes, parentPath: options?.parentPath },
        'create' as CrudAction
      )
    } catch (error) {
      throw error instanceof MissingParentError ? this._enrichMissingParentError(error) : error
    }
    const payload = this.buildPayload(model, modelConfig, attributes)

    this._log('info', 'Creating model', { model })
    this._wrote = true
    const data = await this._call(
      () =>
        options !== undefined
          ? this._apiClient.post(endpoint, payload, options)
          : this._apiClient.post(endpoint, payload),
      { model, modelConfig }
    )
    this._log('info', 'Model created successfully', {
      model,
      id: (data as Record<string, unknown>).id
    })

    return data
  }

  /** Find a record by ID. Supports compound IDs for nested resources. */
  async find(
    model: string,
    recordId: string,
    options?: RequestOptions
  ): Promise<Record<string, unknown>> {
    const modelConfig = this._validateModel(model)
    const endpoint = this._resolver.resolveRecord(
      { model, modelConfig, recordId },
      'find' as CrudAction
    )

    this._log('info', 'Finding model', { model, recordId })
    const readOptions = this._readOptions(options)
    return this._call(
      () =>
        readOptions !== undefined
          ? this._apiClient.get(endpoint, {}, readOptions)
          : this._apiClient.get(endpoint, {}),
      { model, recordId, modelConfig }
    )
  }

  /** List records with optional filters and pagination. Supports parentPath for nested resources. */
  async list(
    model: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<Record<string, unknown>> {
    const modelConfig = this._validateModel(model)
    let endpoint: string
    try {
      endpoint = this._resolver.resolveCollection(
        { model, modelConfig, parentPath: options?.parentPath },
        'list' as CrudAction
      )
    } catch (error) {
      throw error instanceof MissingParentError ? this._enrichMissingParentError(error) : error
    }

    const queryParams = this._getConvention(modelConfig).serializeListParams({
      page: pagination?.page,
      perPage: pagination?.perPage,
      filters
    })

    this._log('info', 'Listing models', { model })
    const readOptions = this._readOptions(options)
    // Trim trailing `undefined` so third-party API clients see the same call
    // shape they'd get from a direct caller. Same treatment v0.49.1 applied
    // to `dispatch`; surfaced after v0.50 routed apps through `list()` via
    // `listNormalized`.
    return this._call(
      () =>
        readOptions !== undefined
          ? this._apiClient.get(endpoint, queryParams, readOptions)
          : this._apiClient.get(endpoint, queryParams),
      { model, modelConfig }
    )
  }

  /**
   * List records and return a convention-normalized `{ records, pagination }`
   * envelope. Composes `list()` with the model's `BaseConvention` so callers
   * (notably MCP apps) never need to import `defaultConvention` themselves.
   */
  async listNormalized(
    model: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<NormalizedListResponse> {
    const modelConfig = this._validateModel(model)
    const data = await this.list(model, filters, pagination, options)
    const convention = this._getConvention(modelConfig)
    return convention.normalizeListResponse(data, {
      page: pagination?.page ?? 1,
      perPage: pagination?.perPage ?? 20
    })
  }

  /**
   * Plain `ModelService` cannot resolve a model's search-endpoint routing
   * on its own — text search lives in the `search` ApiExtension. This
   * default falls back to `listNormalized`, ignoring `query`. Integrators
   * that want text search wrap this adapter in `SearchEnabledDataLayer`
   * (see `src/api-extensions/search`).
   */
  async searchNormalized(
    model: string,
    _query?: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<NormalizedListResponse> {
    return this.listNormalized(model, filters, pagination, options)
  }

  /**
   * Plain `ModelService` has no notion of lookup endpoints. Falls back to
   * `listNormalized` so the projection layer can still ask for typeahead
   * results without crashing — the result is a plain page rather than a
   * query-filtered set. Integrators that want real typeahead wrap this
   * adapter in `SearchEnabledDataLayer`.
   */
  async lookupNormalized(
    model: string,
    _query: string,
    options?: { perPage?: number }
  ): Promise<NormalizedListResponse> {
    return this.listNormalized(model, undefined, { page: 1, perPage: options?.perPage ?? 10 })
  }

  /**
   * Group search requires the search ApiExtension to be wired (it owns
   * the `searchGroups` config). Plain `ModelService` throws a clear
   * error so callers know they need `SearchEnabledDataLayer` for this
   * capability.
   */
  async groupSearchNormalized(
    _group: string,
    _query: string,
    _options?: { perPage?: number; models?: string[] }
  ): Promise<NormalizedListResponse> {
    throw new Error(
      'Group search requires the search ApiExtension. Wrap this adapter in SearchEnabledDataLayer ' +
        '(see src/api-extensions/search/search-enabled-data-layer.ts).'
    )
  }

  /** Update a record (partial attributes). Supports compound IDs. */
  async update(
    model: string,
    recordId: string,
    attributes: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>> {
    const modelConfig = this._validateWritable(model)
    const endpoint = this._resolver.resolveRecord(
      { model, modelConfig, recordId },
      'update' as CrudAction
    )
    const payload = this.buildPayload(model, modelConfig, attributes)

    this._log('info', 'Updating model', {
      model,
      recordId
    })
    this._wrote = true
    const data = await this._call(
      () =>
        options !== undefined
          ? this._apiClient.patch(endpoint, payload, options)
          : this._apiClient.patch(endpoint, payload),
      { model, recordId, modelConfig }
    )
    this._log('info', 'Model updated successfully', { model, recordId })

    return data
  }

  /** Validate request filters against the model's filterable attributes. */
  validateFilters(
    model: string,
    filters: Record<string, unknown> | undefined
  ): FilterValidationResult {
    return checkFiltersAgainstAttributes(model, filters, this._models)
  }

  /** Normalize comma-separated enum strings per the model's filterable attributes. */
  normalizeFilters(
    model: string,
    filters: Record<string, unknown> | undefined
  ): Record<string, unknown> | undefined {
    return normalizeFiltersAgainstAttributes(
      filters,
      resolveFilterableAttributes(model, this._models)
    )
  }

  /** Validate a nested-resource link against the parent model's associations. */
  validateNestedResource(parentModel: string, childResource: string): NestedValidationResult {
    return checkLinkAgainstAssociations(parentModel, childResource, this._models)
  }

  /** Delete a record. Supports compound IDs. */
  async delete(
    model: string,
    recordId: string,
    options?: RequestOptions
  ): Promise<Record<string, unknown>> {
    const modelConfig = this._validateWritable(model)
    const endpoint = this._resolver.resolveRecord(
      { model, modelConfig, recordId },
      'delete' as CrudAction
    )

    this._log('info', 'Deleting model', {
      model,
      recordId
    })
    this._wrote = true
    return this._call(
      () =>
        options !== undefined
          ? this._apiClient.delete(endpoint, options)
          : this._apiClient.delete(endpoint),
      { model, recordId, modelConfig }
    )
  }

  /**
   * Run an ApiClient call and translate transport failures into the seam's
   * typed error taxonomy, parsing error bodies with the failing model's
   * convention (the service default applies when no model does).
   */
  private async _call<T>(
    fn: () => Promise<T>,
    ctx: { model?: string; recordId?: string; modelConfig?: ModelConfig }
  ): Promise<T> {
    try {
      return await fn()
    } catch (err) {
      throw translateApiError(err, {
        convention: ctx.modelConfig?.api?.convention ?? this.defaultConvention,
        model: ctx.model,
        recordId: ctx.recordId
      })
    }
  }

  // --- Accessors ---

  /** Access the underlying endpoint resolver (for advanced use cases). */
  get endpointResolver(): EndpointResolver {
    return this._resolver
  }

  /** Access the underlying API client. */
  get apiClient(): ApiClient {
    return this._apiClient
  }

  /**
   * Read-only view of the models registry the service was constructed with.
   * Part of the `ApiExtension` mixin contract.
   */
  get models(): ModelsRegistry {
    return this._models
  }

  // --- Extension contract (stable; ApiExtension mixins compose these) ---

  /**
   * Dispatch an HTTP request to the appropriate ApiClient method.
   *
   * Public so ApiExtension mixins can reuse it for non-CRUD verbs without
   * touching the underlying ApiClient directly. A `GET` is a read, and takes
   * the request's abort signal as `find` does; any other method is a write.
   */
  async dispatch(
    method: string,
    url: string,
    payload?: Record<string, unknown>,
    params?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>> {
    if (method === 'GET')
      return this._send(method, url, payload, params, this._readOptions(options))
    this._wrote = true
    return this._send(method, url, payload, params, options)
  }

  /**
   * Dispatch a request that only reads, whatever its method: a search sent
   * as `POST`. It takes the request's abort signal as `find` does, and
   * counts as no write.
   */
  async dispatchRead(
    method: string,
    url: string,
    payload?: Record<string, unknown>,
    params?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>> {
    return this._send(method, url, payload, params, this._readOptions(options))
  }

  private _send(
    method: string,
    url: string,
    payload: Record<string, unknown> | undefined,
    params: Record<string, unknown> | undefined,
    options: RequestOptions | undefined
  ): Promise<Record<string, unknown>> {
    // Omit trailing `undefined` args when the caller passed nothing; the
    // underlying ApiClient sees the same call shape it would receive from a
    // direct caller, which keeps third-party clients (and their tests) free
    // of spurious `undefined` trailing args.
    const run = (): Promise<Record<string, unknown>> => {
      switch (method) {
        case 'GET':
          if (options !== undefined) return this._apiClient.get(url, params, options)
          if (params !== undefined) return this._apiClient.get(url, params)
          return this._apiClient.get(url)
        case 'POST':
          if (options !== undefined) return this._apiClient.post(url, payload, options)
          if (payload !== undefined) return this._apiClient.post(url, payload)
          return this._apiClient.post(url)
        case 'PUT':
          if (options !== undefined) return this._apiClient.put(url, payload, options)
          if (payload !== undefined) return this._apiClient.put(url, payload)
          return this._apiClient.put(url)
        case 'PATCH':
          if (options !== undefined) return this._apiClient.patch(url, payload, options)
          if (payload !== undefined) return this._apiClient.patch(url, payload)
          return this._apiClient.patch(url)
        case 'DELETE':
          if (options !== undefined) return this._apiClient.delete(url, options)
          return this._apiClient.delete(url)
        default:
          throw new Error(`Unsupported HTTP method: ${method}`)
      }
    }
    return this._call(run, {})
  }

  /**
   * Build a request payload through the model's convention.
   *
   * Public so ApiExtension mixins can reuse the convention pipeline
   * (association resolution + body wrapping) instead of bypassing it.
   */
  buildPayload(
    model: string,
    modelConfig: ModelConfig,
    attrs: Record<string, unknown>
  ): Record<string, unknown> {
    const convention = this._getConvention(modelConfig)

    let finalAttrs = attrs
    const associations = modelConfig.associations as AssociationConfig | undefined
    if (associations?.belongsTo) {
      finalAttrs = convention.resolveAssociationValues(
        attrs,
        associations.belongsTo,
        this._apiClient.baseUrl
      )
    }

    return convention.buildRequestPayload(model, finalAttrs)
  }

  // --- Internal helpers ---

  /** Validate model exists and return its config. */
  private _validateModel(model: string): ModelConfig {
    const config = this._models[model]
    if (!config) {
      throw new UnknownModelError(model, Object.keys(this._models))
    }
    return config
  }

  /** Validate model exists and is writable. */
  private _validateWritable(model: string): ModelConfig {
    const config = this._validateModel(model)
    if (config.api?.readOnly) {
      throw new ModelReadOnlyError(model, config.description)
    }
    return config
  }

  /** Get the convention for a model. */
  private _getConvention(modelConfig: ModelConfig): BaseConvention {
    return modelConfig.api?.convention ?? this.defaultConvention
  }

  /**
   * Enrich a MissingParentError with concrete parent endpoint paths from the registry.
   * Replaces generic `'{parent_endpoint}/{id}/assets'` with `'titles/{id}/assets'`.
   */
  private _enrichMissingParentError(error: MissingParentError): MissingParentError {
    const parentEndpoints = error.parentModels
      .map((name) => this._models[name]?.api?.endpoint)
      .filter((ep): ep is string => !!ep)

    if (parentEndpoints.length === 0) return error

    const examples = parentEndpoints.map((ep) => `'${ep}/{id}/${error.childEndpoint}'`).join(' or ')

    const enriched = new Error(
      `'${error.model}' is nested-only — provide parent_path ` +
        `(e.g., ${examples}). ` +
        `Valid parents: ${error.parentModels.join(', ')}.`
    ) as MissingParentError
    enriched.name = 'MissingParentError'
    return enriched
  }

  /**
   * The options of a read: `options` with the request's abort signal, so a
   * client that cancels or disconnects stops it, combined with a signal the
   * caller passed so that either aborts it. Once this call has dispatched a
   * write the request's signal is left out, so a call that has started
   * writing runs to completion. Left as given without one, so the API
   * client sees the call shape a direct caller would send.
   */
  private _readOptions<T extends RequestOptions>(options: T | undefined): T | undefined {
    if (this._signal === undefined || this._wrote) return options
    const own = options?.signal
    const signal = own ? AbortSignal.any([own, this._signal]) : this._signal
    return { ...options, signal } as T
  }

  /** Log with optional logger. */
  private _log(
    level: 'info' | 'warn' | 'error' | 'debug',
    message: string,
    meta?: Record<string, unknown>
  ): void {
    if (this._logger) {
      this._logger[level](message, { service: 'mcp-data', ...meta })
    }
  }
}

/**
 * Normalize a raw list response with an explicit convention. Used by callers
 * that dispatch to a custom endpoint (e.g. nested-association lookups) and so
 * cannot resolve the convention from a model name. Keeps `defaultConvention`
 * out of consumer code; pass `undefined` to fall back to the framework default.
 */
export function normalizeListWithConvention(
  rawData: Record<string, unknown>,
  convention: BaseConvention | undefined,
  pagination: { page?: number; perPage?: number } = {}
): NormalizedListResponse {
  const conv = convention ?? defaultConvention
  return conv.normalizeListResponse(rawData, {
    page: pagination.page ?? 1,
    perPage: pagination.perPage ?? 20
  })
}
