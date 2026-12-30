/**
 * MCP Authentication Middleware
 *
 * Gates the MCP endpoint in two steps, with the rate limiter between them so
 * that it keys on who is asking (see `rate-limit.ts`):
 *
 * - `createMcpAuthenticationMiddleware` resolves who is asking and never
 *   answers. In OAuth mode it introspects the Bearer token and, when the
 *   token is active, attaches the result and its principal (`principalOf`
 *   in `src/oauth2/token-identity.ts`) to the request. While the
 *   authorization server cannot be discovered or cannot answer the
 *   introspection, it keeps the `AuthorizationServerUnavailableError` for
 *   the next step. In token mode
 *   there is nobody to resolve.
 * - `createMcpAuthMiddleware` answers what authentication found.
 *   - **OAuth mode**: a request without an active token is refused with a
 *     401 carrying `WWW-Authenticate` (via `sendUnauthorized` from
 *     oauth-router), with `error="invalid_token"` when it presented one.
 *     With `scopes` set, it also judges the token's scopes against those
 *     the requested operation declares and refuses a shortfall with
 *     `403 insufficient_scope`, whose challenge names the operation's
 *     scopes and, for a 2025-11-25 client, the scopes its token already
 *     holds; the 401 challenge names the operation's scopes, or the basic
 *     set when it declares none. With
 *     `scopes.filterLists`, it attaches the scopes the token grants, and an
 *     operation they would not list needs none here, so an unauthenticated
 *     request is challenged with the basic set whatever it names. A kept
 *     `AuthorizationServerUnavailableError` propagates to
 *     `authorizationServerUnavailableHandler`.
 *   - **Token mode**: attaches the static token that was configured at
 *     startup.
 *
 * In *either* mode, an `access_token` URI query parameter is rejected with
 * a 400. OAuth 2.1 §5.1.2 prohibits this transport because it leaks tokens
 * into logs and the browser history.
 *
 * On success the resolved token is attached to `req.requestAccessToken` so
 * the downstream MCP handler does not have to re-derive it, and the
 * principal to `req.principal`, which the app stores partition state by.
 */

import type { NextFunction, Request, RequestHandler, Response } from 'express'
import type { IntrospectionResponse } from 'openid-client'

import { httpRequestEra } from '#src/mcp/protocol/index.js'
import type { ScopeEnforcement } from '#src/mcp/scope-enforcement.js'
import { requiredScopesForRequest } from '#src/mcp/scope-enforcement.js'
import {
  expandImpliedScopes,
  missingScopes,
  parseScope,
  resourceScopes
} from '#src/oauth2/scopes.js'
import { AuthorizationServerUnavailableError, type OAuthService } from '#src/oauth2/service.js'
import { principalOf } from '#src/oauth2/token-identity.js'
import * as logger from '#src/runtime/logger.js'

import { extractBearerToken, sendInsufficientScope, sendUnauthorized } from './oauth-router.js'

export interface McpAuthOptions {
  oauth: OAuthService | null
  /** Static token used when oauth is null (token mode). */
  accessToken: string | null
  /** Public base URL, path prefix included: the endpoints' URLs are built from it for the WWW-Authenticate header. */
  baseUrl: string
  /**
   * The path prefix the endpoints are mounted under; empty by default. Under
   * one, a request to the prefix itself is the base-path endpoint.
   */
  pathPrefix?: string
  /**
   * The resource each endpoint's challenge names, whose Protected Resource
   * Metadata the server serves: `mcp` for `${pathPrefix}/mcp`, `basePath` for
   * the prefix itself. `${baseUrl}/mcp` for both by default.
   */
  challengeResources?: { mcp: string; basePath: string }
  serviceName: string
  /** Scope enforcement (OAuth mode only); see `src/mcp/scope-enforcement.ts`. */
  scopes?: ScopeEnforcement
}

/** Request augmented by these middlewares. */
export interface AuthenticatedMcpRequest extends Request {
  requestId?: string
  requestAccessToken?: string | null
  /** The principal an active token names; absent in token mode and when unauthenticated. */
  principal?: string
  introspection?: IntrospectionResponse
  authenticationError?: AuthorizationServerUnavailableError
  /** The scopes the token grants, expanded by the implications, when lists are filtered by them. */
  grantedScopes?: string[]
}

/**
 * The scopes a 403 `insufficient_scope` challenge names. A 2026-07-28 client
 * unites the challenge with the scopes it already holds itself, so it is
 * given the operation's scopes alone. A 2025-11-25 client is not asked to,
 * and re-authorizing with the operation's scopes alone would lose what its
 * token grants, so it is given those too (the revision's recommended
 * approach), never `offline_access`.
 */
function stepUpScopes(
  req: Request,
  requiredScopes: readonly string[],
  introspection: IntrospectionResponse
): string[] {
  if (httpRequestEra(req, req.body) === 'modern') return [...requiredScopes]
  return resourceScopes([...requiredScopes, ...parseScope(introspection.scope)])
}

export function createMcpAuthenticationMiddleware({
  oauth
}: Pick<McpAuthOptions, 'oauth'>): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction): Promise<void> => {
    const bearerToken = oauth ? extractBearerToken(req) : null
    if (!oauth || !bearerToken) {
      next()
      return
    }

    const authReq = req as AuthenticatedMcpRequest
    try {
      const introspection = await oauth.introspectToken(bearerToken)
      if (introspection.active) {
        authReq.introspection = introspection
        authReq.principal = principalOf(introspection, bearerToken)
      }
    } catch (err) {
      if (!(err instanceof AuthorizationServerUnavailableError)) throw err
      authReq.authenticationError = err
    }
    next()
  }
}

export function createMcpAuthMiddleware({
  oauth,
  accessToken,
  baseUrl,
  pathPrefix = '',
  challengeResources = { mcp: `${baseUrl}/mcp`, basePath: `${baseUrl}/mcp` },
  serviceName,
  scopes = {}
}: McpAuthOptions): RequestHandler {
  const basicScopes = resourceScopes(parseScope(oauth?.scopes))
  /** The resource the endpoint a request reached is challenged as. */
  const resourceOf = (req: Request): string =>
    pathPrefix !== '' && req.path.replace(/\/$/, '') === pathPrefix
      ? challengeResources.basePath
      : challengeResources.mcp

  return (req: Request, res: Response, next: NextFunction): void => {
    if (req.query.access_token) {
      res.status(400).json({
        error: 'invalid_request',
        error_description:
          'Bearer tokens in URI query parameters are not allowed (OAuth 2.1 §5.1.2)'
      })
      return
    }

    const authReq = req as AuthenticatedMcpRequest

    if (!oauth) {
      authReq.requestAccessToken = accessToken
      next()
      return
    }

    if (authReq.authenticationError) {
      next(authReq.authenticationError)
      return
    }

    if (scopes.filterLists) {
      authReq.grantedScopes = [
        ...expandImpliedScopes(parseScope(authReq.introspection?.scope), scopes.implications)
      ]
    }
    const requiredScopes = requiredScopesForRequest(scopes, req.body, authReq.grantedScopes)
    const challengeScopes = requiredScopes.length > 0 ? requiredScopes : basicScopes
    const bearerToken = extractBearerToken(req)
    if (!bearerToken) {
      logger.info('No Bearer token in request', {
        service: serviceName,
        method: req.method,
        requestId: authReq.requestId
      })
      sendUnauthorized(res, resourceOf(req), challengeScopes)
      return
    }

    const introspection = authReq.introspection
    if (!introspection) {
      logger.info('Token introspection failed - token inactive', {
        service: serviceName,
        method: req.method,
        requestId: authReq.requestId
      })
      sendUnauthorized(res, resourceOf(req), challengeScopes, { invalidToken: true })
      return
    }

    const missing = missingScopes(
      parseScope(introspection.scope),
      requiredScopes,
      scopes.implications
    )
    if (missing.length > 0) {
      logger.info('Token lacks the scopes the operation requires', {
        service: serviceName,
        method: req.method,
        requestId: authReq.requestId,
        missingScopes: missing
      })
      sendInsufficientScope(res, resourceOf(req), stepUpScopes(req, requiredScopes, introspection))
      return
    }

    authReq.requestAccessToken = bearerToken
    next()
  }
}
