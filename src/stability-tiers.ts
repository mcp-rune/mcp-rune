/**
 * The stability tier of every subpath of package.json's `exports`, and the
 * experimental symbols inside a stable subpath, each with the subpaths that
 * export it and the reason it is experimental.
 *
 * What each tier promises, and how a symbol moves between tiers, is stated in
 * `docs/guides/11-reference/subpath-imports.md#stability-tiers`.
 * `__tests__/lint/stability-tiers.spec.ts` holds this module to the code and
 * to the `@experimental` tags.
 */

export type StabilityTier = 'stable' | 'experimental'

export interface ExperimentalSymbol {
  subpaths: readonly string[]
  reason: string
}

export const SUBPATH_TIERS: Readonly<Record<string, StabilityTier>> = {
  '.': 'stable',
  './core': 'stable',
  './models': 'stable',
  './server': 'stable',
  './tools': 'stable',
  './prompts': 'stable',
  './apps': 'stable',
  './apps/kind-renderers': 'stable',
  './domain': 'stable',
  './data-layer': 'stable',
  './model-service': 'stable',
  './api-conventions': 'stable',
  './api-extensions': 'stable',
  './api-extensions/custom-actions': 'stable',
  './api-extensions/search': 'stable',
  './oauth2': 'stable',
  './extensions': 'stable',
  './extensions/cimd': 'stable',
  './extensions/center-of-control': 'stable',
  './runtime': 'stable',
  './runtime/integrations/pgvector': 'stable',
  './db': 'stable',
  './db/migrations': 'stable'
}

const ASKING_FOR_INPUT =
  'Follows the input-required results MCP revision 2026-07-28 introduced, which, of the hosts ADR 0021 checked, only Claude Code speaks by default. A 2025-11-25 client over HTTP cannot be asked, and serving it through a sessionful leg is a fork that ADR leaves open. The elicitation field, schema, request and response types they carry are stable: they follow the form and URL elicitation of revision 2025-11-25.'

const REQUEST_STATE_SEALING =
  'The key of the `requestState` option of `HttpServer` and `StdioServer`, which seals the state of the input-required results. The option holds one key: a key ring that rotates without failing the requests in flight is a fork ADR 0021 leaves open.'

const CACHE_HINTS =
  'The `cache` option of `createServer` follows `ttlMs` and `cacheScope`, which MCP revision 2026-07-28 introduced, the revision only Claude Code speaks by default of the hosts ADR 0021 checked.'

const PROTOCOL_ERA =
  'Names the MCP revisions the server serves; a later revision may add a value, which widens what a stable `era` returns.'

const SESSION_KEYED_TOKENS =
  'The token store, its adapter and the `OAuthService` members that read or write it are keyed by an MCP session, a concept the transport no longer has, and epic #408 reworks them. The rest of `OAuthService` (discovery, authorization URLs, refresh, user info, client credentials, revocation, introspection) and its errors stay stable: none of it reads the token store or calls these members.'

export const EXPERIMENTAL_SYMBOLS: Readonly<Record<string, ExperimentalSymbol>> = {
  InputRequiredResult: { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  InputRequest: { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  InputRequests: { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  isInputRequiredResult: { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  ElicitationMode: { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  'BaseTool.requireInput': { subpaths: ['.', './tools'], reason: ASKING_FOR_INPUT },
  'BaseTool.elicit': { subpaths: ['.', './tools'], reason: ASKING_FOR_INPUT },
  'BaseTool.inputResponse': { subpaths: ['.', './tools'], reason: ASKING_FOR_INPUT },
  'BaseTool.requestState': { subpaths: ['.', './tools'], reason: ASKING_FOR_INPUT },
  'BaseTool.canAsk': { subpaths: ['.', './tools'], reason: ASKING_FOR_INPUT },
  'BaseTool.completeArgs': { subpaths: ['.', './tools'], reason: ASKING_FOR_INPUT },
  'ToolHandlerExtra.inputResponses': { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  'ToolHandlerExtra.requestState': { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  'ToolHandlerExtra.elicitationModes': { subpaths: ['./tools'], reason: ASKING_FOR_INPUT },
  RequestStateOptions: { subpaths: ['./server'], reason: REQUEST_STATE_SEALING },
  'HttpServerConfig.requestState': { subpaths: ['./server'], reason: REQUEST_STATE_SEALING },
  'StdioServerConfig.requestState': { subpaths: ['./server'], reason: REQUEST_STATE_SEALING },
  CacheHint: { subpaths: ['./server'], reason: CACHE_HINTS },
  CacheScope: { subpaths: ['./server'], reason: CACHE_HINTS },
  'CreateServerConfig.cache': { subpaths: ['./server'], reason: CACHE_HINTS },
  ProtocolEra: { subpaths: ['./server'], reason: PROTOCOL_ERA },
  'McpServerRequest.era': { subpaths: ['./server'], reason: PROTOCOL_ERA },
  'CreateServerConfig.era': { subpaths: ['./server'], reason: PROTOCOL_ERA },
  storeTokens: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  getTokens: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  getTokensBySession: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  deleteTokens: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  deleteExpiredTokens: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  close: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  PostgresqlAdapter: { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  'OAuthService.startLocalAuthFlow': { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  'OAuthService.getAuthorizationUrlForRemote': {
    subpaths: ['./oauth2'],
    reason: SESSION_KEYED_TOKENS
  },
  'OAuthService.handleRemoteCallback': { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS },
  'OAuthService.getValidAccessToken': { subpaths: ['./oauth2'], reason: SESSION_KEYED_TOKENS }
}
