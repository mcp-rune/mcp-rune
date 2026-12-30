/**
 * The one way a call to the authorization server fails without a verdict:
 * the server cannot be reached or will not answer this client now. Discovery,
 * introspection and token exchange all throw it, carrying how long a caller
 * should wait before retrying (the authorization record).
 */

import * as logger from '#src/runtime/logger.js'

/** How long a failed discovery is remembered before a caller triggers the next one. */
export const DISCOVERY_RETRY_AFTER_MS = 30_000

/** The longest upstream `Retry-After` a refused introspection or token exchange passes on. */
export const INTROSPECTION_RETRY_AFTER_MAX_MS = 300_000

/**
 * Thrown while the authorization server cannot be discovered, or cannot
 * answer an introspection or a token exchange, carrying how long a caller
 * should wait before retrying.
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

/** The HTTP response an `openid-client` error carries, when it got one. */
export function responseOf(err: unknown): Response | undefined {
  const { response, cause } = err as { response?: unknown; cause?: unknown }
  if (response instanceof Response) return response
  return cause instanceof Response ? cause : undefined
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim() ?? ''
  const ms = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now()
  return ms > 0 ? Math.min(ms, INTROSPECTION_RETRY_AFTER_MAX_MS) : undefined
}

/**
 * The `AuthorizationServerUnavailableError` for a failed `operation`, logging
 * the status and OAuth error code of a refusal, and whether it concerned this
 * server's client credentials. Never logs a token.
 */
export function authorizationServerUnavailable(
  operation: string,
  err: unknown
): AuthorizationServerUnavailableError {
  const response = responseOf(err)
  if (response && !response.ok) {
    const code = (err as { error?: unknown }).error
    const credentials =
      response.status === 401 || code === 'invalid_client'
        ? `: the authorization server refused this server's client credentials`
        : ''
    logger.error(
      `${operation} refused with HTTP ${response.status}${code ? ` ${String(code)}` : ''}${credentials}`,
      { service: 'oauth2', status: response.status, error: code }
    )
  }
  const wait = response && retryAfterMs(response)
  return new AuthorizationServerUnavailableError(wait ?? DISCOVERY_RETRY_AFTER_MS, err)
}
