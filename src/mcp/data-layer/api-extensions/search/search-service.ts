/**
 * SearchService -- Normalized search interface for MCP apps and tools.
 *
 * Backed by a `DataLayer` so search composes with any adapter the
 * projection layer is wired to. The service issues raw HTTP via
 * `DataLayer.dispatch` and never reaches for a concrete `ApiClient`.
 *
 *   MCP App/Tool -> SearchService -> DataLayer.dispatch -> API
 *
 * Two entry points for one model, and `groupSearch()` for several:
 * - search()  — structured query with filters (POST or group-based)
 * - lookup()  — typeahead/autocomplete for finding records by name
 *
 * Both reach only what the model declares. A model that declares no endpoint
 * for text is refused, since a guessed query parameter is ignored by a
 * lenient backend, which answers every record, and refused by a strict one.
 *
 * For both direct and group search endpoints, the request body is built by a
 * SearchRequestShaper. The adapter can be set at three levels (highest priority first):
 * 1. Per-model: `search.query.adapter`
 * 2. Per-group: `searchGroup.adapter`
 * 3. Server-wide: `defaultShaper` in the SearchService constructor
 *
 * The base SearchRequestShaper spreads filters flat into the body. For Rails-style
 * nesting (e.g., `{ filters: { ... } }`), use RailsSearchRequestShaper.
 *
 * CRUD operations remain on the typed `DataLayer.find/list/create/update`
 * surface; SearchService only handles the search-specific dispatch paths.
 */

import type { BaseConvention } from '#src/mcp/data-layer/api-conventions/base-convention.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { DataLayerError } from '#src/mcp/data-layer/errors.js'

import { getSearchConfig, hasTextSearch } from './capabilities.js'
import { SearchRequestShaper } from './request-shapers/default.js'
import type { PaginationInfo, SearchConfig, SearchModelClass, SearchResult } from './types.js'

/**
 * One multi-model search group: the routing half (`endpoint`, `modelsParam`,
 * `shaper`, `queryParam`, `expand`) drives `SearchService.groupSearch`; the
 * presentation half (`label`, `description`, `typeField`, `models`) drives
 * pickers that expose the group. One declaration serves both — registries
 * forward the same object to the data layer and to the picker apps.
 *
 * Group endpoints are namespace-exempt: declare them fully qualified
 * (including any API prefix), since a group spans models and has no single
 * model to resolve a namespace from.
 */
export interface SearchGroup {
  endpoint: string
  modelsParam: string
  shaper?: SearchRequestShaper
  queryParam?: string
  expand?: string[]
  /** Display name pickers show for this group (falls back to the group key). */
  label?: string
  description?: string
  /** Response field carrying each hit's type discriminator (pickers default to `type`). */
  typeField?: string
  /** Member model names — used by pickers for descriptions and type mapping. */
  models?: string[]
  [key: string]: unknown
}

/**
 * The registry-level search knobs. Declared once on `ToolRegistryConfig`
 * and threaded — typed end-to-end — into
 * `createSearchService`; nothing reads them out of an untyped context bag.
 */
export interface SearchServiceOptions {
  searchGroups?: Record<string, SearchGroup>
  defaultShaper?: SearchRequestShaper
}

export class SearchService {
  private _dataLayer: DataLayer
  private _searchGroups: Record<string, SearchGroup>
  private _defaultShaper: SearchRequestShaper

  constructor(
    dataLayer: DataLayer,
    {
      searchGroups = {},
      defaultShaper = new SearchRequestShaper()
    }: {
      searchGroups?: Record<string, SearchGroup>
      defaultShaper?: SearchRequestShaper
    } = {}
  ) {
    this._dataLayer = dataLayer
    this._searchGroups = searchGroups
    this._defaultShaper = defaultShaper
  }

  /**
   * Structured search for a single model.
   *
   * @param ModelClass - A model class (or plain object) conforming to SearchModelClass.
   *   Must provide `endpoint` and optionally `search` config to control routing.
   * @param query - Text query string passed to the search endpoint.
   * @param options - Pagination and filter options.
   *
   * Resolution order:
   * 1. model.search.query.endpoint -> direct endpoint (POST or GET)
   * 2. model.search.query.group -> group search filtered to this model type
   *    Uses query.modelName if set, otherwise falls back to singularName.
   *    modelName can be a string or array (e.g., ['episode', 'feature']).
   * 3. Neither -> refused
   *
   * @example Path 1 — Direct endpoint (POST with flat filters)
   * static search = {
   *   query: {
   *     endpoint: 'activities/search',
   *     method: 'POST',
   *     queryParam: 'q'
   *   },
   *   filters: { theme_id: { type: 'relation' }, duration_minutes: { type: 'integer_range' } },
   *   lookup: { fields: ['title', 'description'] }
   * }
   * // → POST /activities/search { q: "Haskell", theme_id: 1, page: 1, per_page: 20 }
   *
   * @example Path 2 — Group search (delegates to shared catalogue endpoint)
   * static search = {
   *   query: { group: 'catalogue', modelName: ['episode', 'feature'] },
   *   lookup: { fields: ['external_id', 'external_id_type'] }
   * }
   * // → POST /catalogue/search { q: "drama", models: ['episode', 'feature'], page: 1, per_page: 20 }
   */
  async search(
    ModelClass: SearchModelClass,
    query: string,
    {
      page = 1,
      perPage = 20,
      filters
    }: { page?: number; perPage?: number; filters?: Record<string, unknown> } = {}
  ): Promise<SearchResult> {
    const queryConfig = getSearchConfig(ModelClass)?.query

    // Direct search endpoint
    if (queryConfig?.endpoint) {
      return this._directSearch(ModelClass, query, { page, perPage, filters })
    }

    // Group search filtered to this model type
    if (queryConfig?.group) {
      const groupName = queryConfig.group
      const modelName = queryConfig.modelName ?? ModelClass.singularName
      const models = Array.isArray(modelName) ? modelName : [modelName!]
      const result = await this.groupSearch(groupName, query, {
        page,
        perPage,
        models,
        filters
      })
      return result
    }

    const name = ModelClass.singularName ?? ModelClass.api.endpoint
    throw new DataLayerError(
      `"${name}" declares no text search. Use its filters instead of a text query.`,
      { model: name }
    )
  }

  /**
   * Typeahead/autocomplete lookup for finding records by name.
   *
   * Resolution chain:
   * 1. search.lookup.endpoint -> dedicated lookup endpoint (GET)
   * 2. search.query exists -> delegate to search() with text query
   * 3. Neither -> refused
   *
   * @example Path 1 — Dedicated lookup endpoint
   * static search = {
   *   query: { group: 'catalogue' },
   *   lookup: { endpoint: 'brands/autocomplete', fields: ['external_id', 'external_id_type'] }
   * }
   * // → GET /brands/autocomplete?external_id=BBC&per_page=10
   *
   * @example Path 2 — Falls through to search()
   * static search = {
   *   query: { endpoint: 'activities/search', method: 'POST', queryParam: 'q' },
   *   lookup: { fields: ['title', 'description'] }
   * }
   * // → POST /activities/search { q: "Haskell", page: 1, per_page: 10 }
   */
  async lookup(
    ModelClass: SearchModelClass,
    query: string,
    { perPage = 10 }: { perPage?: number } = {}
  ): Promise<SearchResult> {
    const lookupConfig = getSearchConfig(ModelClass)?.lookup

    // 1. Dedicated lookup endpoint
    if (lookupConfig?.endpoint) {
      const paramName = lookupConfig.queryParam || lookupConfig.fields?.[0] || 'q'
      const params: Record<string, unknown> = { per_page: perPage }
      if (query) params[paramName] = query
      const data = await this._dataLayer.dispatch('GET', lookupConfig.endpoint, undefined, params)
      return this._normalizeResponse(data, { page: 1, perPage })
    }

    // 2. Delegate to structured search
    return this.search(ModelClass, query, { perPage })
  }

  /** Multi-model search across a named group. */
  async groupSearch(
    groupName: string,
    query: string,
    {
      page = 1,
      perPage = 20,
      models,
      filters
    }: {
      page?: number
      perPage?: number
      models?: string[]
      filters?: Record<string, unknown>
    } = {}
  ): Promise<SearchResult> {
    const group = this._searchGroups[groupName]
    if (!group) {
      throw new Error(
        `Unknown search group: "${groupName}". Available: ${Object.keys(this._searchGroups).join(', ') || 'none'}`
      )
    }

    const adapter = group.shaper || this._defaultShaper
    const body = adapter.buildBody(query, filters, { page, perPage }, {
      query: group
    } as SearchConfig)

    // Model scoping is separate from filters -- stays at top level
    if (models && models.length > 0) {
      body[group.modelsParam] = models
    }

    const response = await this._dataLayer.dispatch('POST', group.endpoint, body)
    return this._normalizeResponse(response, { page, perPage })
  }

  /** Get the search capability of a model. */
  static getSearchCapability(ModelClass: SearchModelClass): 'direct' | 'group' | 'list-only' {
    const queryConfig = getSearchConfig(ModelClass)?.query
    if (!queryConfig) return 'list-only'
    if (queryConfig.endpoint) return 'direct'
    if (queryConfig.group) return 'group'
    return 'list-only'
  }

  /** Get the lookup capability of a model. */
  static getLookupCapability(ModelClass: SearchModelClass): 'dedicated' | 'search' | 'none' {
    if (getSearchConfig(ModelClass)?.lookup?.endpoint) return 'dedicated'
    return hasTextSearch(ModelClass) ? 'search' : 'none'
  }

  /** Get the search group name for a model, if any. */
  static getSearchGroup(ModelClass: SearchModelClass): string | null {
    return getSearchConfig(ModelClass)?.query?.group || null
  }

  // ============================================================================
  // Private methods
  // ============================================================================

  /** Execute a direct search against a model's own search endpoint. */
  private async _directSearch(
    ModelClass: SearchModelClass,
    query: string,
    {
      page,
      perPage,
      filters
    }: { page: number; perPage: number; filters?: Record<string, unknown> } = {
      page: 1,
      perPage: 20
    }
  ): Promise<SearchResult> {
    const searchCfg = getSearchConfig(ModelClass)
    const queryConfig = searchCfg?.query
    const method = (queryConfig!.method || 'POST').toUpperCase()
    // Only delegate normalization to an *explicitly* declared convention. A
    // model with no convention keeps the best-effort format guessing, which
    // handles more envelope shapes (HAL, model-keyed) than a bare default.
    const convention = ModelClass.api?.convention

    if (method === 'POST') {
      const adapter = (queryConfig!.shaper as SearchRequestShaper) || this._defaultShaper
      const { body, queryParams } = adapter.buildRequest(
        query,
        filters,
        { page, perPage },
        searchCfg as SearchConfig
      )

      const endpoint = queryParams
        ? `${queryConfig!.endpoint}?${queryParams}`
        : queryConfig!.endpoint!
      const response = await this._dataLayer.dispatch('POST', endpoint, body)
      return this._normalizeResponse(response, { page, perPage }, convention)
    }

    // GET request. Forward the caller's filters, and only bind the query param
    // when the model declares one (an absent `queryParam` used to produce a
    // literal "undefined" query key).
    const params: Record<string, unknown> = {
      ...filters,
      page,
      per_page: perPage
    }
    if (queryConfig!.queryParam) {
      params[queryConfig!.queryParam] = query
    }

    const data = await this._dataLayer.dispatch('GET', queryConfig!.endpoint!, undefined, params)
    return this._normalizeResponse(data, { page, perPage }, convention)
  }

  /**
   * Normalize an API response into `{ records, pagination }`. When the model
   * declares a `convention`, delegate to its `normalizeListResponse` so the
   * envelope shape lives at the convention seam; otherwise fall back to the
   * best-effort format guessing below.
   */
  private _normalizeResponse(
    response: Record<string, unknown>,
    { page, perPage }: { page: number; perPage: number },
    convention?: BaseConvention
  ): SearchResult {
    if (convention) {
      const normalized = convention.normalizeListResponse(response, { page, perPage })
      return { records: normalized.records, pagination: normalized.pagination }
    }
    const records = this._extractRecords(response)
    const pagination = this._extractPagination(response, records, { page, perPage })
    return { records, pagination }
  }

  /** Extract records array from various API response formats. */
  private _extractRecords(response: Record<string, unknown>): Record<string, unknown>[] {
    if (Array.isArray(response)) return response
    if (response.records) return response.records as Record<string, unknown>[]
    if (response.data) return response.data as Record<string, unknown>[]

    // HAL format: _embedded.{key} where key is the first array value
    if (response._embedded) {
      const embedded = response._embedded as Record<string, unknown>
      const embeddedKey = Object.keys(embedded).find((k) => Array.isArray(embedded[k]))
      if (embeddedKey) return embedded[embeddedKey] as Record<string, unknown>[]
    }

    // Model-keyed top-level array (e.g., response.schedulings)
    const arrayKey = Object.keys(response).find((k) => Array.isArray(response[k]) && k !== '_links')
    if (arrayKey) return response[arrayKey] as Record<string, unknown>[]

    return []
  }

  /** Extract pagination from various API response formats. */
  private _extractPagination(
    response: Record<string, unknown>,
    records: Record<string, unknown>[],
    { page, perPage }: { page: number; perPage: number }
  ): PaginationInfo {
    if (response.pagination) return response.pagination as PaginationInfo
    if (response.meta) return response.meta as PaginationInfo

    return {
      page: (response.page as number) || page,
      per_page: (response.per_page as number) || perPage,
      total: (response.total_count ??
        response.total_entries ??
        response.total ??
        records.length) as number,
      total_pages: response.total_pages as number | undefined
    }
  }
}
