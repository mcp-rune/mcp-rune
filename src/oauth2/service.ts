import { URL } from 'node:url'

import * as client from 'openid-client'

import { captureException, ErrorCategory } from '#src/runtime/error-tracking.js'
import * as logger from '#src/runtime/logger.js'

import { tokenDigest } from './token-identity.js'

/** How long a caller waits for discovery of the authorization server before it counts as failed. */
export const DISCOVERY_TIMEOUT_MS = 5_000

/** How long a failed discovery is remembered before a caller triggers the next one. */
export const DISCOVERY_RETRY_AFTER_MS = 30_000

/** The longest upstream `Retry-After` a refused introspection passes on. */
export const INTROSPECTION_RETRY_AFTER_MAX_MS = 300_000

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
 * introspection endpoint (ADR 0019).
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
 * Thrown while the authorization server cannot be discovered, or cannot
 * answer an introspection, carrying how long a caller should wait before
 * retrying.
 */
export class AuthorizationServerUnavailableError extends Error {
  readonly retryAfterSeconds: number

  constructor(retryAfterMs: number, cause?: unknown) {
    const detail = cause instanceof Error ? `: ${cause.message}` : ''
    super(`The authorization server is unavailable${detail}`, { cause })
    this.name = 'AuthorizationServerUnavailableError'
    this.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
  }
}

function hasExpired({ exp }: client.IntrospectionResponse): boolean {
  return typeof exp === 'number' && exp * 1000 <= Date.now()
}

function responseOf(err: unknown): Response | undefined {
  const { response, cause } = err as { response?: unknown; cause?: unknown }
  if (response instanceof Response) return response
  return cause instanceof Response ? cause : undefined
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim() ?? ''
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return ms > 0 ? Math.min(ms, INTROSPECTION_RETRY_AFTER_MAX_MS) : undefined
}

function introspectionUnavailable(err: unknown): AuthorizationServerUnavailableError {
  const response = responseOf(err)
  if (response && !response.ok) {
    const code = (err as { error?: unknown }).error
    const credentials =
      response.status === 401 || code === 'invalid_client'
        ? `: the authorization server refused this server's client credentials`
        : ''
    logger.error(
      `Token introspection refused with HTTP ${response.status}${code ? ` ${String(code)}` : ''}${credentials}`,
      { service: 'oauth2', status: response.status, error: code }
    )
  }
  const wait = response && retryAfterMs(response)
  return new AuthorizationServerUnavailableError(wait ?? DISCOVERY_RETRY_AFTER_MS, err)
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
  config: client.Configuration | null

  private _discovery: Promise<client.Configuration> | null = null
  private _discoveryRetryAt: number | null = null
  private _isInsecure: boolean
  private _introspectionCache: Map<string, IntrospectionCacheEntry>
  private _introspectionCacheTTL: number
  private _introspectionCacheMaxSize: number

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
    this.config = null

    // Security: HTTP is only allowed for local development
    // In production, HTTPS is required for the authorization server
    // to prevent token interception via MITM attacks
    const isHttpUrl = this.authServerUrl.startsWith('http://')
    const isProduction = options.isProduction ?? false

    if (isHttpUrl && isProduction) {
      throw new Error(
        `Security Error: HTTPS is required for authorization server in production. ` +
          `Got: ${this.authServerUrl}. Set AUTH_SERVER_URL to an https:// URL.`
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
    this.resourceUri = uri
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
    logger.info('Discovering OpenID Connect configuration', {
      service: 'oauth2',
      issuer: this.authServerUrl,
      allowInsecure: this._isInsecure
    })

    try {
      this.config = await client.discovery(
        new URL(this.authServerUrl),
        this.clientId,
        this.clientSecret,
        undefined, // Use default client authentication method
        { execute: this._getExecuteOptions(), timeout: DISCOVERY_REQUEST_TIMEOUT_S }
      )
      this._discoveryRetryAt = null

      logger.info('OpenID Connect configuration discovered', {
        service: 'oauth2',
        issuer: this.authServerUrl
      })

      return this.config
    } catch (err) {
      this._discoveryRetryAt = Date.now() + DISCOVERY_RETRY_AFTER_MS
      logger.error('Failed to discover OpenID Connect configuration', {
        service: 'oauth2',
        error: (err as Error).message
      })
      throw new AuthorizationServerUnavailableError(DISCOVERY_RETRY_AFTER_MS, err)
    }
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
   * A result whose `aud` does not name `resourceUri` (RFC 8707), or whose
   * `iss` is not the issuer discovered at `authServerUrl`, is inactive. A
   * result without `iss` is judged by its audience alone (ADR 0019).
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

        if (!audList.includes(this.resourceUri)) {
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
      throw introspectionUnavailable(err)
    }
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
