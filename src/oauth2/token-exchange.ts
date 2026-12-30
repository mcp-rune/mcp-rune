/**
 * RFC 8693 token exchange for the backend: the token a client presented to
 * this server is exchanged at the authorization server for a token issued
 * for the backend's resource or audience, on behalf of the same principal.
 * The MCP authorization specification forbids passing the client's token on
 * to another service, since its audience is this server (the authorization record).
 *
 * The exchange uses the configuration `OAuthService` discovers, with this
 * server's client authentication. A backend token is cached in memory, per
 * process, by principal and the client token's digest, never a token, until
 * its `expires_in` less a margin.
 */

import * as client from 'openid-client'

import * as logger from '#src/runtime/logger.js'

import { authorizationServerUnavailable } from './authorization-server-unavailable.js'
import { tokenDigest } from './token-identity.js'

export const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange'
export const ACCESS_TOKEN_TYPE = 'urn:ietf:params:oauth:token-type:access_token'

/** How long before its `expires_in` a cached backend token stops being handed out. */
export const BACKEND_TOKEN_EXPIRY_MARGIN_MS = 30_000

/** How long a backend token is cached when the exchange response carries no `expires_in`. */
export const BACKEND_TOKEN_DEFAULT_TTL_MS = 60_000

/** The most backend tokens one process caches; the oldest is dropped first. */
export const BACKEND_TOKEN_CACHE_MAX_ENTRIES = 1000

/**
 * The backend a tool reaches, as token exchange names it: its `resource`
 * (RFC 8707, an absolute URI) or its `audience` (a name the authorization
 * server knows it by), at least one of them, and the `scope` to request.
 * Some authorization servers take only `audience`.
 *
 * `scope` is requested in every exchange, for every caller, whatever the
 * client's token was granted. RFC 8693 leaves the issued scope to the
 * authorization server's policy: it must cap the backend token at what the
 * subject is entitled to, or every caller reaches the backend with `scope`.
 */
export interface BackendTokenTarget {
  resource?: string
  audience?: string
  scope?: string
}

/**
 * Thrown when the authorization server refuses to issue a token for the
 * backend, carrying its OAuth error code (`invalid_target`, `invalid_grant`,
 * `invalid_scope`, `unauthorized_client`, `invalid_request`), or
 * `invalid_response` when it answers with anything but a bearer access
 * token. The client's token was valid for this server; the authorization
 * server would not trade it for the backend.
 */
export class BackendTokenExchangeError extends Error {
  readonly error: string

  constructor(error: string, message?: string) {
    super(message ?? `The authorization server refused a token for the backend: ${error}`)
    this.name = 'BackendTokenExchangeError'
    this.error = error
  }
}

export interface ExchangedToken {
  accessToken: string
  expiresInSeconds?: number
}

const INVALID_RESPONSE_CODES = new Set(['OAUTH_INVALID_RESPONSE', 'OAUTH_UNSUPPORTED_OPERATION'])

function invalidResponse(): BackendTokenExchangeError {
  logger.error('Token exchange answered with something other than a bearer access token', {
    service: 'oauth2'
  })
  return new BackendTokenExchangeError(
    'invalid_response',
    'The authorization server answered the token exchange for the backend with something other than a bearer access token: invalid_response'
  )
}

/** A refusal that concerns the request, not the authorization server's availability or this server's credentials. */
function isRefusal(err: unknown): err is client.ResponseBodyError {
  return (
    err instanceof client.ResponseBodyError &&
    err.status !== 401 &&
    err.status !== 429 &&
    err.status < 500 &&
    err.error !== 'invalid_client'
  )
}

/**
 * Exchange `subjectToken` for an access token for `target`. Throws
 * `BackendTokenExchangeError` when the authorization server refuses, and
 * `AuthorizationServerUnavailableError` on a network failure, a timeout, a
 * `429`, a `5xx` or a refusal of this server's client credentials.
 */
export async function exchangeToken(
  config: client.Configuration,
  target: BackendTokenTarget,
  subjectToken: string
): Promise<ExchangedToken> {
  const parameters: Record<string, string> = {
    subject_token: subjectToken,
    subject_token_type: ACCESS_TOKEN_TYPE,
    requested_token_type: ACCESS_TOKEN_TYPE,
    ...(target.resource !== undefined && { resource: target.resource }),
    ...(target.audience !== undefined && { audience: target.audience }),
    ...(target.scope !== undefined && { scope: target.scope })
  }

  let response: client.TokenEndpointResponse
  try {
    response = await client.genericGrantRequest(config, TOKEN_EXCHANGE_GRANT, parameters)
  } catch (err) {
    if (isRefusal(err)) {
      logger.error(`Token exchange refused with HTTP ${err.status} ${err.error}`, {
        service: 'oauth2',
        status: err.status,
        error: err.error
      })
      throw new BackendTokenExchangeError(err.error)
    }
    if (INVALID_RESPONSE_CODES.has(String((err as { code?: unknown }).code))) {
      throw invalidResponse()
    }
    throw authorizationServerUnavailable('Token exchange', err)
  }

  if (response.issued_token_type !== ACCESS_TOKEN_TYPE || response.token_type !== 'bearer') {
    throw invalidResponse()
  }
  return {
    accessToken: response.access_token,
    ...(response.expires_in !== undefined && { expiresInSeconds: response.expires_in })
  }
}

interface CachedBackendToken {
  token: string
  expiresAt: number
}

/**
 * Backend tokens by principal and client-token digest. Concurrent callers
 * with the same key share one exchange; a failed exchange is not cached.
 */
export class BackendTokenCache {
  private readonly _tokens = new Map<string, CachedBackendToken>()
  private readonly _pending = new Map<string, Promise<string>>()

  async obtain(
    principal: string,
    subjectToken: string,
    exchange: () => Promise<ExchangedToken>
  ): Promise<string> {
    const key = `${principal} ${tokenDigest(subjectToken)}`
    const cached = this._tokens.get(key)
    if (cached && Date.now() < cached.expiresAt) return cached.token

    let pending = this._pending.get(key)
    if (!pending) {
      pending = exchange()
        .then(({ accessToken, expiresInSeconds }) => {
          this._store(key, accessToken, expiresInSeconds)
          return accessToken
        })
        .finally(() => this._pending.delete(key))
      this._pending.set(key, pending)
    }
    return pending
  }

  keys(): IterableIterator<string> {
    return this._tokens.keys()
  }

  private _store(key: string, token: string, expiresInSeconds: number | undefined): void {
    const ttl =
      expiresInSeconds === undefined
        ? BACKEND_TOKEN_DEFAULT_TTL_MS
        : expiresInSeconds * 1000 - BACKEND_TOKEN_EXPIRY_MARGIN_MS
    this._tokens.delete(key)
    if (ttl <= 0) return
    if (this._tokens.size >= BACKEND_TOKEN_CACHE_MAX_ENTRIES) {
      this._tokens.delete(this._tokens.keys().next().value!)
    }
    this._tokens.set(key, { token, expiresAt: Date.now() + ttl })
  }
}
