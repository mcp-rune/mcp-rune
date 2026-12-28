/**
 * Public surface of the `search` ApiExtension.
 *
 * The extension owns the entire search subsystem post-v0.47.0:
 *   - The MCP tools (`search_records`, `get_filters_guide`)
 *   - The `SearchService` engine + `SearchRequestShaper` / `RailsSearchRequestShaper`
 *     used by apps and `analysis-ingest-tool` as a shared module import
 *   - The typed capability readers consumed by every place that needs to
 *     interrogate a model's search config (extension, apps, analysis-ingest,
 *     list-models, validators)
 *   - The `createSearchService` factory all instantiation sites route through
 *
 * Conventional registration key when adding to `ToolRegistry`: `search`.
 *
 * ```ts
 * import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
 * import { searchExtension } from '@mcp-rune/mcp-rune/api-extensions/search'
 *
 * new ToolRegistry({
 *   toolClasses: DATA_TOOL_CLASSES,
 *   models: MODEL_CLASSES,
 *   createApiClient,
 *   apiExtensions: { search: searchExtension() }
 * })
 * ```
 */

export type { ModelWithExtensions } from './capabilities.js'
export {
  getLookupableModelNames,
  getModelFilters,
  getQueryableModelNames,
  getSearchableModelNames,
  getSearchConfig,
  hasLookup,
  hasTextSearch,
  isListableAlone,
  searchConfig
} from './capabilities.js'
export { GetFiltersGuideTool, searchExtension, SearchRecordsTool } from './extension.js'
export { createSearchService } from './factory.js'
export { SearchRequestShaper } from './request-shapers/default.js'
export type { RailsShaperConfig } from './request-shapers/rails.js'
export { RailsSearchRequestShaper } from './request-shapers/rails.js'
export { SearchEnabledDataLayer, withSearchEnabledDataLayer } from './search-enabled-data-layer.js'
export type { SearchGroup, SearchServiceOptions } from './search-service.js'
export { SearchService } from './search-service.js'
export type {
  LookupConfig,
  NormalizedListResponse,
  Pagination,
  PaginationInfo,
  QueryConfig,
  SearchConfig,
  SearchModelClass,
  SearchRequest,
  SearchResult
} from './types.js'
