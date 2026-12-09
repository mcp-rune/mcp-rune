/**
 * Shared `SearchService` factory.
 *
 * The registry composition root (`ToolRegistry`, whose `DataLayer` tools
 * and apps share) constructs one `SearchService` per authenticated request
 * and hides it
 * behind `SearchEnabledDataLayer` — projection code only ever sees the
 * `*Normalized` methods on the `DataLayer` seam. Keeping the construction
 * in one place means future changes to the `SearchService` constructor
 * signature ripple through one edit.
 */

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'

import type { SearchServiceOptions } from './search-service.js'
import { SearchService } from './search-service.js'

/** Construct a `SearchService` bound to the given `DataLayer`. */
export function createSearchService(
  dataLayer: DataLayer,
  options: SearchServiceOptions = {}
): SearchService {
  return new SearchService(dataLayer, {
    searchGroups: options.searchGroups ?? {},
    defaultShaper: options.defaultShaper
  } as ConstructorParameters<typeof SearchService>[1])
}
