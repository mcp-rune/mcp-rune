import { URL } from 'node:url'

import * as client from 'openid-client'

import { captureException, ErrorCategory } from '#src/runtime/error-tracking.js'
import * as logger from '#src/runtime/logger.js'

import {
  authorizationServerUnavailable,
  AuthorizationServerUnavailableError,
  DISCOVERY_RETRY_AFTER_MS
} from './authorization-server-unavailable.js'
import { BackendTokenCache, type BackendTokenTarget, exchangeToken } from './token-exchange.js'
import { tokenDigest } from './token-identity.js'

export {
  AuthorizationServerUnavailableError,
  DISCOVERY_RETRY_AFTER_MS,
  INTROSPECTION_RETRY_AFTER_MAX_MS
} from './authorization-server-unavailable.js'
export type { BackendTokenTarget } from './token-exchange.js'

/** How long a caller waits for discovery of the authorization server before it counts as failed. */
export const DISCOVERY_TIMEOUT_MS = 5_000

/** How long an introspection result is cached, at most. */
export const INTROSPECTION_CACHE_TTL_MS = 60_000

/**
 * How long one discovery request runs before the discovery library cancels
 * it. An answer within it is kept even when its callers stopped waiting.
 */
const DISCOVERY_REQUEST_TIMEOUT_S = DISCOVERY_RETRY_AFTER_MS / 1000

interface IntrospectionCacheEntry {
  result: client.IntrospectionResponse
  timestamp: number
}

interface OAuthServiceOptions {
  authServerUrl: string
  clientId: string
  clientSecret: string
  redirectUri: string
  scopes?: string
  resourceUri?: string
  isProduction?: boolean
  /**
   * The backend tools reach, which `backendToken` exchanges a client's token
   * for (RFC 8693): its `resource` or its `audience`, and the `scope` to
   * request. The authorization server must allow this client the
   * token-exchange grant, and must cap the issued token's scope at what the
   * subject is entitled to, since `scope` is requested for every caller.
   */
  backend?: BackendTokenTarget
}

/**
 * Validate a resource URI per RFC 8707 Section 2:
 * - MUST be an absolute URI (RFC 3986 Section 4.3)
 * - MUST NOT include a fragment component
 * - SHOULD NOT include a query component
 */
function validateResourceUri(uri: string): void {
  let parsed: URL
  try {
    parsed = new URL(uri)
  } catch {
    throw new Error(`RFC 8707: resourceUri must be an absolute URI. Got: ${uri}`)
  }

  if (parsed.hash) {
    throw new Error(`RFC 8707: resourceUri MUST NOT include a fragment component. Got: ${uri}`)
  }

  if (parsed.search) {
    throw new Error(`RFC 8707: resourceUri SHOULD NOT include a query component. Got: ${uri}`)
  }
}

/**
 * Thrown when token audience does not match the configured resource URI (RFC 8707).
 *
 * This indicates a token issued for a different resource server is being presented
 * to this MCP server — either a misconfiguration or a token misuse attempt.
 */
export class AudienceMismatchError extends Error {
  readonly expectedAudience: string
  readonly actualAudience: string | undefined

  constructor(expected: string, actual: string | undefined) {
    const detail = actual
      ? `expected "${expected}", got "${actual}"`
      : `expected "${expected}", but token has no aud claim`
    super(`RFC 8707 audience mismatch: ${detail}`)
    this.name = 'AudienceMismatchError'
    this.expectedAudience = expected
    this.actualAudience = actual
  }
}

/**
 * Thrown when an introspection result names an issuer other than the one
 * discovered at `authServerUrl`, which Protected Resource Metadata advertises.
 * An introspection result that carries no `iss` is not a mismatch: RFC 7662
 * makes it optional, and the result came from the discovered issuer's own
 * introspection endpoint (the authorization record).
 */
export class IssuerMismatchError extends Error {
  readonly expectedIssuer: string
  readonly actualIssuer: string

  constructor(expected: string, actual: string) {
    super(`Token issuer mismatch: expected "${expected}", got "${actual}"`)
    this.name = 'IssuerMismatchError'
    this.expectedIssuer = expected
    this.actualIssuer = actual
  }
}

/**
 * The discovery library's codes for a failure that is not an absent
 * document: a timeout, and a document naming another issuer, which is a
 * metadata document whose `issuer` does not match and must fail discovery
 * rather than be replaced by another URL's.
 */
const NOT_ABSENT_CODES = new Set(['OAUTH_TIMEOUT', 'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED'])

/**
 * Whether a discovery failed because the authorization server answered
 * without a metadata document: any answer the discovery library refuses
 * (another status such as a 4xx, a redirect, which it does not follow, or
 * 204; a body that is not JSON; JSON with no `issuer`), except a server
 * error. A server error, a timeout or a network failure, a body cut off
 * mid-way included, means the server is unavailable, and a document naming
 * another issuer is a mismatch; neither is retried at another URL.
 */
function isAbsentDocument(err: unknown): boolean {
  if (!(err instanceof Error) || err.name !== 'ClientError') return false
  const code = String((err as { code?: unknown }).code)
  if (NOT_ABSENT_CODES.has(code)) return false
  if (code === 'OAUTH_PARSE_ERROR') return isMalformedBody(err)
  return !(err.cause instanceof Response && err.cause.status >= 500)
}

/**
 * Whether a body that failed to parse arrived whole but was not JSON
 * (`SyntaxError`), rather than failing to arrive: a connection reset
 * mid-body is a network failure, not an absent document.
 */
function isMalformedBody(err: Error): boolean {
  let cause: unknown = err.cause
  while (cause instanceof Error) {
    if (cause instanceof SyntaxError) return true
    cause = cause.cause
  }
  return false
}

function hasExpired({ exp }: client.IntrospectionResponse): boolean {
  return typeof exp === 'number' && exp * 1000 <= Date.now()
}

function backendTargetOf(backend: BackendTokenTarget): BackendTokenTarget {
  if (backend.resource === undefined && backend.audience === undefined) {
    throw new Error('The backend option names neither a resource nor an audience')
  }
  if (backend.resource !== undefined) validateResourceUri(backend.resource)
  return { ...backend }
}

/**
 * A resource URI in the form two spellings of the same resource share
 * (RFC 3986 §6.2.2–6.2.3): scheme and host lower-cased, a default port
 * dropped, and no trailing slash on the path.
 * A value that is not an absolute URI is returned as it is.
 */
function normalizedResource(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return value
  }
  return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`
}

/**
 * Refuse a backend whose `resource` or `audience` identifies this server: its
 * own resource however it is spelled, or the client ID its tokens' audience
 * names. A token for that target is the client's token by another name.
 */
function refuseOwnResource(
  backend: BackendTokenTarget | null,
  resourceUri: string | null,
  clientId: string
): void {
  const ownResource = resourceUri === null ? null : normalizedResource(resourceUri)
  for (const field of ['resource', 'audience'] as const) {
    const value = backend?.[field]
    if (value === undefined) continue
    if (value === clientId || normalizedResource(value) === ownResource) {
      throw new Error(
        `The backend's ${field} (${value}) identifies this server: a token for it is the client's token by another name`
      )
    }
  }
}

/**
 * OAuth2 Service - Handles OAuth2/OpenID Connect flows for an MCP server
 *
 * Each MCP server should create its own instance with its specific
 * OAuth2 client credentials.
 *
 * Implements:
 * - OAuth 2.1 (draft-ietf-oauth-v2-1-13)
 * - RFC7636: Proof Key for Code Exchange (PKCE)
 * - RFC8707: Resource Indicators for OAuth 2.0
 * - RFC9728: OAuth 2.0 Protected Resource Metadata
 */
export class OAuthService {
  authServerUrl: string
  clientId: string
  clientSecret: string
  redirectUri: string
  scopes: string
  resourceUri: string | null
  /** The backend `backendToken` obtains tokens for; `null` without the `backend` option. */
  backend: BackendTokenTarget | null
  config: client.Configuration | null

  private _discovery: Promise<client.Configuration> | null = null
  private _discoveryRetryAt: number | null = null
  private _isInsecure: boolean
  private _introspectionCache: Map<string, IntrospectionCacheEntry>
  private _introspectionCacheTTL: number
  private _introspectionCacheMaxSize: number
  private _backendTokens = new BackendTokenCache()
  /** The other resources a token's audience may name, normalised; see `acceptResourceUri`. */
  private _otherResourceUris = new Set<string>()

  constructor(options: OAuthServiceOptions) {
    this.authServerUrl = options.authServerUrl
    this.clientId = options.clientId
    this.clientSecret = options.clientSecret
    this.redirectUri = options.redirectUri
    this.scopes = options.scopes || 'read write'
    // RFC8707: Resource Indicators - canonical URI of the MCP server
    // Used to bind tokens to this specific resource server
    this.resourceUri = options.resourceUri || null
    if (this.resourceUri) {
      validateResourceUri(this.resourceUri)
    }
    this.backend = options.backend ? backendTargetOf(options.backend) : null
    refuseOwnResource(this.backend, this.resourceUri, this.clientId)
    this.config = null

    // Security: HTTP is only allowed for local development
    // In production, HTTPS is required for the authorization server
    // to prevent token interception via MITM attacks
    const isHttpUrl = this.authServerUrl.startsWith('http://')
    const isProduction = options.isProduction ?? false

    if (isHttpUrl && isProduction) {
      throw new Error(
        `Security Error: HTTPS is required for authorization server in production. ` +
          `Got: ${this.authServerUrl}. Pass an https:// authServerUrl.`
      )
    }

    this._isInsecure = isHttpUrl

    // Token introspection cache: token digest -> { result, timestamp }
    this._introspectionCache = new Map()
    this._introspectionCacheTTL = INTROSPECTION_CACHE_TTL_MS
    this._introspectionCacheMaxSize = 100
  }

  /**
   * Set resourceUri to `uri` only when the constructor caller didn't supply
   * one. Idempotent. Used by HttpServer to inject the canonical
   * `${baseUrl}/mcp` after construction so a single value flows into:
   *   - the RFC 8707 `resource` param the OAuth proxy injects on
   *     `/oauth/authorize` and `/oauth/token`,
   *   - the RFC 9728 PRM `resource` field,
   *   - the audience check in `introspectToken` (which silently no-ops when
   *     `this.resourceUri` is null — the bug this method exists to prevent).
   */
  applyDefaultResourceUri(uri: string): void {
    if (this.resourceUri) return
    validateResourceUri(uri)
    refuseOwnResource(this.backend, uri, this.clientId)
    this.resourceUri = uri
  }

  /**
   * Accept, besides `resourceUri`, a token whose audience names `uri`: another
   * URL this server answers on as a resource of its own. `HttpServer` calls it
   * for the base path under a path prefix when `basePathResource` declares it one. Validated as
   * `resourceUri` is, and refused when the backend option names it.
   */
  acceptResourceUri(uri: string): void {
    validateResourceUri(uri)
    refuseOwnResource(this.backend, uri, this.clientId)
    this._otherResourceUris.add(normalizedResource(uri))
  }

  /** Whether `aud` names this server: `resourceUri`, or a URL `acceptResourceUri` added. */
  private _namesThisResource(aud: string): boolean {
    const audience = normalizedResource(aud)
    return (
      (this.resourceUri !== null && audience === normalizedResource(this.resourceUri)) ||
      this._otherResourceUris.has(audience)
    )
  }

  /**
   * Get execute options for openid-client functions
   * Allows HTTP requests when identity URL is not HTTPS (local development)
   */
  private _getExecuteOptions(): (typeof client.allowInsecureRequests)[] | undefined {
    return this._isInsecure ? [client.allowInsecureRequests] : undefined
  }

  /**
   * Get or create the OpenID Connect client configuration
   * Uses discovery to automatically fetch server metadata
   *
   * Concurrent callers share one discovery. A discovery that fails, or that
   * a caller waits for longer than `DISCOVERY_TIMEOUT_MS`, is remembered for
   * `DISCOVERY_RETRY_AFTER_MS`, during which every caller gets an
   * `AuthorizationServerUnavailableError` without reaching the authorization
   * server. A discovery that answers after its callers stopped waiting is
   * kept for the next caller.
   */
  async getConfig(): Promise<client.Configuration> {
    if (this.config) {
      return this.config
    }
    if (this._discoveryRetryAt !== null && Date.now() < this._discoveryRetryAt) {
      throw new AuthorizationServerUnavailableError(this._discoveryRetryAt - Date.now())
    }
    this._discovery ??= this._discover().finally(() => {
      this._discovery = null
    })
    return this._awaitDiscovery(this._discovery)
  }

  private async _awaitDiscovery(
    discovery: Promise<client.Configuration>
  ): Promise<client.Configuration> {
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        this._discoveryRetryAt = Date.now() + DISCOVERY_RETRY_AFTER_MS
        reject(
          new AuthorizationServerUnavailableError(
            DISCOVERY_RETRY_AFTER_MS,
            new Error(`discovery did not answer within ${DISCOVERY_TIMEOUT_MS} ms`)
          )
        )
      }, DISCOVERY_TIMEOUT_MS)
    })
    try {
      return await Promise.race([discovery, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  private async _discover(): Promise<client.Configuration> {
    logger.info('Discovering authorization server metadata', {
      service: 'oauth2',
      issuer: this.authServerUrl,
      allowInsecure: this._isInsecure
    })

    try {
      this.config = await this._discoverWith('oidc').catch(async (err: unknown) => {
        if (!isAbsentDocument(err)) throw err
        logger.info('No OpenID Connect configuration; reading RFC 8414 metadata', {
          service: 'oauth2',
          issuer: this.authServerUrl
        })
        return this._discoverWith('oauth2')
      })
      this._discoveryRetryAt = null

      logger.info('Authorization server metadata discovered', {
        service: 'oauth2',
        issuer: this.authServerUrl
      })

      return this.config
    } catch (err) {
      this._discoveryRetryAt = Date.now() + DISCOVERY_RETRY_AFTER_MS
      logger.error('Failed to discover authorization server metadata', {
        service: 'oauth2',
        error: (err as Error).message
      })
      throw new AuthorizationServerUnavailableError(DISCOVERY_RETRY_AFTER_MS, err)
    }
  }

  /**
   * Read the authorization server's metadata from the OpenID Connect
   * document (`oidc`) or the RFC 8414 one (`oauth2`) at `authServerUrl`.
   */
  private _discoverWith(algorithm: 'oidc' | 'oauth2'): Promise<client.Configuration> {
    return client.discovery(
      new URL(this.authServerUrl),
      this.clientId,
      this.clientSecret,
      undefined, // Use default client authentication method
      { execute: this._getExecuteOptions(), timeout: DISCOVERY_REQUEST_TIMEOUT_S, algorithm }
    )
  }

  /**
   * Build authorization URL for OAuth2 flow with PKCE
   *
   * Includes RFC8707 Resource Indicators when resourceUri is configured.
   * The resource parameter binds the authorization request to a specific
   * resource server, enabling audience-restricted tokens.
   */
  buildAuthorizationUrl(config: client.Configuration, codeChallenge: string, state: string): URL {
    const parameters: Record<string, string> = {
      redirect_uri: this.redirectUri,
      scope: this.scopes,
      // RFC7636: PKCE parameters
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      state
    }

    // RFC8707: Resource Indicators for OAuth 2.0
    // Include resource parameter to bind token to this MCP server
    if (this.resourceUri) {
      parameters.resource = this.resourceUri
    }

    return client.buildAuthorizationUrl(config, parameters)
  }

  /** Revoke a token */
  async revokeToken(token: string): Promise<void> {
    logger.info('Revoking token', { service: 'oauth2' })

    const config = await this.getConfig()
    await client.tokenRevocation(config, token)

    // Clear introspection cache so a revoked token is not accepted
    // during the remaining cache TTL window
    this._introspectionCache.delete(tokenDigest(token))

    logger.info('Token revoked', { service: 'oauth2' })
  }

  /**
   * Introspect a token to check if it's valid
   * RFC7662: OAuth 2.0 Token Introspection
   *
   * Note: The OAuth client must be confidential to introspect tokens.
   * Public clients cannot use introspection per RFC 7662.
   *
   * A result whose `aud` does not name `resourceUri` (RFC 8707), compared
   * after normalisation (scheme and host case, default port, trailing
   * slash), or whose
   * `iss` is not the issuer discovered at `authServerUrl`, is inactive. A
   * result without `iss` is judged by its audience alone (the authorization record).
   *
   * Only an introspection response decides the token. Anything else, a
   * network failure, a timeout or any non-success status, throws
   * `AuthorizationServerUnavailableError` with the upstream's `Retry-After`,
   * at most `INTROSPECTION_RETRY_AFTER_MAX_MS`, or else
   * `DISCOVERY_RETRY_AFTER_MS`; the failure is neither cached nor
   * remembered, so the next request introspects again.
   *
   * Performance: Results are cached for `INTROSPECTION_CACHE_TTL_MS`, and
   * no longer than the token's `exp`, to avoid repeated HTTP calls. Most MCP
   * clients send multiple requests per second with the same token. A token
   * revoked at the authorization server stays accepted until its entry
   * lapses. The cache is keyed on the token's digest, never the token.
   */
  async introspectToken(token: string): Promise<client.IntrospectionResponse> {
    const cached = this._introspectionCache.get(tokenDigest(token))
    if (
      cached &&
      Date.now() - cached.timestamp < this._introspectionCacheTTL &&
      !hasExpired(cached.result)
    ) {
      logger.debug('Token introspection cache hit', {
        service: 'oauth2',
        age: Date.now() - cached.timestamp,
        cacheSize: this._introspectionCache.size
      })
      return cached.result
    }

    const config = await this.getConfig()

    try {
      const result = await client.tokenIntrospection(config, token)

      logger.debug('Token introspection result', {
        service: 'oauth2',
        active: result.active
      })

      // RFC 8707: Validate audience if resourceUri is configured
      if (result.active && this.resourceUri) {
        const aud = (result as Record<string, unknown>).aud as string | string[] | undefined
        const audList = Array.isArray(aud) ? aud : aud ? [aud] : []

        // Compared in the form two spellings of one resource share, so an
        // audience differing only in the case of its scheme or host, a default
        // port or a trailing slash is this resource (RFC 3986 §6.2.2–6.2.3).
        if (!audList.some((value) => this._namesThisResource(value))) {
          const actualAud = Array.isArray(aud) ? aud.join(', ') : aud
          const error = new AudienceMismatchError(this.resourceUri, actualAud)

          logger.error(error.message, {
            service: 'oauth2',
            expectedAudience: this.resourceUri,
            actualAudience: aud ?? 'absent',
            sub: (result as Record<string, unknown>).sub
          })

          captureException(error, {
            tags: { 'error.category': ErrorCategory.AUTH },
            extra: {
              expectedAudience: this.resourceUri,
              actualAudience: aud ?? 'absent',
              tokenSub: (result as Record<string, unknown>).sub
            },
            level: 'error'
          })

          // Cache as inactive so repeated requests don't re-trigger AS call + error tracking
          const inactiveResult = { active: false } as client.IntrospectionResponse
          this._cacheIntrospection(token, inactiveResult)
          return inactiveResult
        }
      }

      const iss = (result as Record<string, unknown>).iss
      const expectedIssuer = iss === undefined ? undefined : config.serverMetadata().issuer
      if (result.active && expectedIssuer !== undefined && iss !== expectedIssuer) {
        const error = new IssuerMismatchError(expectedIssuer, String(iss))
        logger.error(error.message, {
          service: 'oauth2',
          expectedIssuer,
          actualIssuer: iss,
          sub: (result as Record<string, unknown>).sub
        })
        captureException(error, {
          tags: { 'error.category': ErrorCategory.AUTH },
          extra: { expectedIssuer, actualIssuer: iss },
          level: 'error'
        })
        const inactiveResult = { active: false } as client.IntrospectionResponse
        this._cacheIntrospection(token, inactiveResult)
        return inactiveResult
      }

      this._cacheIntrospection(token, result)

      return result
    } catch (err) {
      throw authorizationServerUnavailable('Token introspection', err)
    }
  }

  /**
   * A token for the backend, obtained for `principal` by exchanging the
   * token it presented to this server (RFC 8693) at the discovered
   * authorization server, for the `backend` option's resource or audience.
   *
   * A backend token is cached in memory, keyed by the principal and the
   * client token's digest, never a token, until its `expires_in` less
   * `BACKEND_TOKEN_EXPIRY_MARGIN_MS`, or for `BACKEND_TOKEN_DEFAULT_TTL_MS`
   * when the response has none; at most `BACKEND_TOKEN_CACHE_MAX_ENTRIES`
   * are kept. Concurrent callers with one key share one exchange. A refusal
   * throws `BackendTokenExchangeError` with the OAuth error code; an
   * authorization server that cannot answer throws
   * `AuthorizationServerUnavailableError`. Neither is cached.
   */
  async backendToken(subjectToken: string, principal: string): Promise<string> {
    const backend = this.backend
    if (!backend) {
      throw new Error('OAuthService has no backend option to obtain a backend token for')
    }
    return this._backendTokens.obtain(principal, subjectToken, async () =>
      exchangeToken(await this.getConfig(), backend, subjectToken)
    )
  }

  /** Cache token introspection result */
  private _cacheIntrospection(token: string, result: client.IntrospectionResponse): void {
    // Evict oldest entry if cache is full
    if (this._introspectionCache.size >= this._introspectionCacheMaxSize) {
      const oldestKey = this._introspectionCache.keys().next().value!
      this._introspectionCache.delete(oldestKey)
    }

    this._introspectionCache.set(tokenDigest(token), {
      result,
      timestamp: Date.now()
    })
  }

  /** Clear introspection cache (useful for testing) */
  clearIntrospectionCache(): void {
    this._introspectionCache.clear()
  }
}

export default OAuthService
