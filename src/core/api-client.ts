/**
 * Universal CRUD API client interface used across mcp-rune.
 *
 * This is the contract every API client implementation honors —
 * `ModelService` dispatches against it, every tool that requires auth
 * receives one, every MCP App calls it for direct GETs, and the
 * `LoggingApiClient` wrapper implements it. It lives in `core` because
 * it is framework-wide infrastructure that predates and outlives any
 * single feature.
 *
 * Historical note: these interfaces previously lived under
 * `src/mcp/search/types.ts` because `SearchService` was the first
 * non-CRUD consumer to abstract over them. That location was always
 * misleading — `ApiClient` has nothing intrinsically to do with search.
 * Moved to `core` in v0.46.0 as part of the search-extension cleanup.
 */

/**
 * The rejection shape `ApiClient` implementations throw for HTTP failures.
 * `ModelService` translates this at the adapter boundary into the typed
 * DataLayer taxonomy (`RecordNotFoundError`, `ApiRequestError` in
 * `src/mcp/data-layer/errors.ts`); rejections without a `response` (network
 * failures, timeouts) pass through untranslated. Implementations that reject
 * with a different shape forfeit typed errors — projection code then sees
 * the raw rejection.
 */
export interface ApiClientHttpError extends Error {
  response?: { status?: number; data?: unknown }
}

/** Options passed through to the API client's methods, as the deployer's client reads them. */
export interface RequestOptions {
  /**
   * Aborted when the MCP client that caused the request cancels its call
   * or disconnects. The default `ModelService` adapter sets it on reads
   * only (`get`), never on a write, so a write once sent completes. Hand it
   * to the HTTP library (`fetch(url, { signal })`, axios's `signal` option)
   * to stop the backend call.
   */
  signal?: AbortSignal
  [key: string]: unknown
}

/** Full CRUD API client interface used across tools, apps, and search. */
export interface ApiClient {
  baseUrl?: string
  get(
    url: string,
    params?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  post(
    url: string,
    data?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  put(
    url: string,
    data?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  patch(
    url: string,
    data?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  delete(url: string, options?: RequestOptions): Promise<Record<string, unknown>>
}

/** Minimal read-only subset used by SearchService and read-only consumers. */
export type SearchApiClient = Pick<ApiClient, 'get' | 'post'>
