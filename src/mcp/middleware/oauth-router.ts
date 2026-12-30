/**
 * OAuth Router
 *
 * Express router for the OAuth routes of an MCP server acting as an OAuth 2.0
 * resource server. Its Protected Resource Metadata names, in
 * `authorization_servers`, the issuer the upstream authorization server
 * declares when discovered at `oauth.authServerUrl`; clients fetch its
 * metadata from it directly, and this router serves no authorization server
 * metadata of its own. See `docs/guides/07-auth-and-transport/oauth2-discovery.md` and
 * the authorization record.
 *
 * Routes:
 * - GET  /.well-known/oauth-protected-resource      - RFC 9728 metadata (origin-only form)
 * - GET  /.well-known/oauth-protected-resource/mcp  - RFC 9728 path-inserted form (canonical)
 * - GET  /oauth/callback                            - OAuth callback landing page
 * - GET  /oauth/authorize                           - Redirect to the authorization server (RFC 6749), binding `resource` (RFC 8707)
 * - POST /oauth/token                               - Proxy token requests (RFC 6749), binding `resource` (RFC 8707)
 * - POST /oauth/register                            - Proxy Dynamic Client Registration (RFC 7591), deprecated
 *
 * Under a path prefix the two metadata routes are not registered; instead
 * `createProtectedResourceMetadataRouter`, mounted at the origin root, serves
 * the metadata of each resource the server accepts there: `oauth.resourceUri`,
 * and `${baseUrl}` when `HttpServer`'s `basePathResource` declares the base
 * path one. Each document names its own URL as `resource`, and each
 * endpoint's challenge points at one of them (RFC 9728 §3.3).
 *
 * No metadata advertises `/oauth/authorize`, `/oauth/token` or `/oauth/register`:
 * they serve clients configured with them by hand. Each forwards to the
 * endpoint the discovered authorization server's metadata advertises
 * (`authorization_endpoint`, `token_endpoint`, `registration_endpoint`),
 * answers 404 when it advertises none it may be sent to (an absolute
 * `https:` URL, or `http:` where a plain-HTTP authorization server is
 * allowed), and 503 while it cannot be discovered. A Client ID Metadata
 * Document for a client hosted on this server's origin is the opt-in `cimd`
 * extension (`src/extensions/cimd.ts`).
 *
 * No route issues a token, or adds this server's own client credentials to a
 * request it forwards: a client without a user obtains its token at the
 * authorization server with its own credentials (the authorization record).
 */

import { URLSearchParams } from 'node:url'

import type { AxiosError } from 'axios'
import type { NextFunction, Request, Response } from 'express'
import { Router } from 'express'

import { oauthAxios as axios } from '#src/oauth2/oauth-axios.js'
import { parseScope, resourceScopes } from '#src/oauth2/scopes.js'
import { AuthorizationServerUnavailableError, type OAuthService } from '#src/oauth2/service.js'
import * as logger from '#src/runtime/logger.js'

/** Escape HTML special characters to prevent XSS attacks */
function escapeHtml(str: string): string {
  if (!str) return ''
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}

/**
 * Extract the Bearer token from the Authorization header. The scheme is
 * matched without regard to case (RFC 9110 §11.1), so `bearer` is `Bearer`.
 */
export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers['authorization']
  if (!authHeader || !/^bearer /i.test(authHeader)) {
    return null
  }
  return authHeader.slice('Bearer '.length)
}

/**
 * Build RFC 9728 compliant protected resource metadata URL
 *
 * Per RFC 9728 section 3.1, the well-known path is inserted between the host and
 * the resource path. This enables multiple resources per host.
 *
 * Example:
 *   Resource: https://example.com/my-mcp-server/mcp
 *   Metadata: https://example.com/.well-known/oauth-protected-resource/my-mcp-server/mcp
 */
export function buildResourceMetadataUrl(resourceUrl: string): string {
  const url = new URL(resourceUrl)
  const origin = url.origin
  const path = url.pathname
  // Insert well-known path between origin and resource path
  return `${origin}/.well-known/oauth-protected-resource${path}`
}

function scopeParam(scopes: readonly string[]): string {
  return scopes.length > 0 ? `, scope="${scopes.join(' ')}"` : ''
}

/**
 * Send HTTP 401 Unauthorized response with WWW-Authenticate header
 *
 * Per RFC 9728 and the MCP authorization spec, the WWW-Authenticate header
 * carries `resource_metadata`, pointing to the protected resource metadata
 * endpoint, and `scope` (RFC 6750 §3), the scopes to request for the operation.
 * `resource` is the URL the client connected to, so the metadata the header
 * points at names it as its `resource` (RFC 9728 §3.3).
 * A request that presented a token the authorization server does not vouch
 * for is answered with `error="invalid_token"` (RFC 6750 §3.1); one that
 * presented none carries no error code (RFC 6750 §3).
 */
export function sendUnauthorized(
  res: Response,
  resource: string,
  scopes: readonly string[] = [],
  { invalidToken = false }: { invalidToken?: boolean } = {}
): void {
  res.setHeader(
    'WWW-Authenticate',
    `Bearer ${invalidToken ? 'error="invalid_token", ' : ''}` +
      `resource_metadata="${buildResourceMetadataUrl(resource)}"${scopeParam(scopes)}`
  )
  res.status(401).json(
    invalidToken
      ? {
          error: 'invalid_token',
          error_description:
            'The access token is not active. See WWW-Authenticate header for authorization server details.'
        }
      : {
          error: 'unauthorized',
          error_description:
            'Authentication required. See WWW-Authenticate header for authorization server details.'
        }
  )
}

/**
 * Error middleware answering an `AuthorizationServerUnavailableError` from
 * any route with HTTP 503 `temporarily_unavailable` and `Retry-After` set to
 * the wait the error carries. It is the one place that
 * answers the error: a route that needs the authorization server lets it
 * propagate here.
 */
export function authorizationServerUnavailableHandler(
  err: unknown,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!(err instanceof AuthorizationServerUnavailableError)) {
    next(err)
    return
  }
  logger.warn('Authorization server unavailable', {
    method: req.method,
    path: req.path,
    error: err.message
  })
  res.setHeader('Retry-After', String(err.retryAfterSeconds))
  res.status(503).json({
    error: 'temporarily_unavailable',
    error_description: 'The authorization server is unavailable.'
  })
}

/**
 * Send HTTP 403 Forbidden for a valid token that lacks the operation's scopes
 * (RFC 6750 §3.1 `insufficient_scope`). `scopes` is every scope the
 * challenge names, every one the operation requires among them, so a client
 * can request them all in one step-up authorization. `resource` is the URL
 * the client connected to, as for `sendUnauthorized`.
 */
export function sendInsufficientScope(
  res: Response,
  resource: string,
  scopes: readonly string[]
): void {
  res.setHeader(
    'WWW-Authenticate',
    `Bearer error="insufficient_scope"${scopeParam(scopes)}, ` +
      `resource_metadata="${buildResourceMetadataUrl(resource)}"`
  )
  res.status(403).json({
    error: 'insufficient_scope',
    error_description: `This operation requires the scopes: ${scopes.join(' ')}.`
  })
}

interface ProtectedResourceMetadataConfig {
  oauth: OAuthService
  mcpName: string
  /**
   * The URLs of the resources whose metadata to serve, each at its RFC 9728
   * §3.1 well-known path (the suffix inserted between the origin and the
   * URL's path), naming that URL as its `resource`.
   */
  resources: readonly string[]
}

/**
 * Create a router, to mount at the origin root, serving the RFC 9728
 * Protected Resource Metadata of each URL in `resources` at its well-known
 * path, naming that URL as its `resource` (RFC 9728 §3.3). `HttpServer`
 * mounts it under a path prefix, for the endpoints it answers there: a
 * reverse proxy that forwards those paths gets the documents, and one that
 * serves them itself must name the same resources.
 */
export function createProtectedResourceMetadataRouter({
  oauth,
  mcpName,
  resources
}: ProtectedResourceMetadataConfig): Router {
  const router = Router()
  servePrmDocuments(
    router,
    oauth,
    mcpName,
    resources.map((resource) => ({
      path: new URL(buildResourceMetadataUrl(resource)).pathname,
      resource
    }))
  )
  return router
}

/**
 * Serve a Protected Resource Metadata document at each path, naming its
 * resource.
 *
 * RFC 9728 §2: `scopes_supported` is the list of scope values used in
 * authorization requests to access THIS resource. A client that has no
 * `scope` from a challenge requests this list, so it holds the minimal set
 * basic use needs — `oauth.scopes`, never `offline_access` — and an operation
 * needing more is reached by step-up after a 403. Leaving the field absent
 * makes clients fall back to the AS-wide catalog, which may hold scopes that
 * do not apply to this resource and produce spurious `invalid_scope` errors.
 * See the authorization record.
 *
 * RFC 8414 §3.3: a client compares the metadata's `issuer` with the
 * identifier it was given character for character, so only the issuer as the
 * authorization server declares it may be named. Until discovery succeeds
 * there is no such issuer, and the route answers 503 rather than guess one.
 */
function servePrmDocuments(
  router: Router,
  oauth: OAuthService,
  mcpName: string,
  documents: ReadonlyArray<{ path: string; resource: string }>
): void {
  const scopesSupported = resourceScopes(parseScope(oauth.scopes))
  for (const { path, resource } of documents) {
    router.get(path, (_req: Request, res: Response, next: NextFunction) => {
      logger.info('Protected resource metadata requested', { service: mcpName })
      oauth
        .getConfig()
        .then((config) => {
          res.json({
            resource,
            authorization_servers: [config.serverMetadata().issuer],
            scopes_supported: scopesSupported
          })
        })
        .catch(next)
    })
  }
}

interface OAuthRouterConfig {
  oauth: OAuthService
  mcpName: string
  /**
   * Whether this router should serve the RFC 9728 Protected Resource Metadata
   * endpoints itself. Set to `false` when the framework is mounted under a
   * non-root path prefix: `.well-known` URIs are origin-scoped, so a router
   * mounted under the prefix cannot serve them; `HttpServer` mounts
   * `createProtectedResourceMetadataRouter` at the root instead. The
   * `WWW-Authenticate` header still points at the correct origin-rooted URL
   * via `buildResourceMetadataUrl()` regardless of this flag.
   */
  serveProtectedResourceMetadata?: boolean
  /**
   * Whether the proxies may forward to an `http:` endpoint the authorization
   * server advertises; otherwise only `https:` ones. `HttpServer` sets it
   * outside production, or with `allowPlainHttpAuthorizationServer`. Off by
   * default.
   */
  allowPlainHttpEndpoints?: boolean
}

/**
 * Create OAuth router with all OAuth-related routes.
 *
 * The canonical resource URI used for RFC 8707 injection (authorize/token),
 * RFC 9728 PRM, and introspection audience validation comes from
 * `oauth.resourceUri`. HttpServer guarantees this is populated by calling
 * `oauth.applyDefaultResourceUri(\`${baseUrl}/mcp\`)` in its constructor;
 * callers wiring this router directly must set it themselves.
 */
export function createOAuthRouter({
  oauth,
  mcpName,
  serveProtectedResourceMetadata = true,
  allowPlainHttpEndpoints = false
}: OAuthRouterConfig): Router {
  if (!oauth.resourceUri) {
    throw new Error(
      'createOAuthRouter requires oauth.resourceUri to be set. ' +
        'Use HttpServer (which injects `${baseUrl}/mcp` automatically), or ' +
        'pass resourceUri when constructing OAuthService.'
    )
  }

  const router = Router()

  const canonicalResourceUri = oauth.resourceUri

  /** Wrap async route handlers to catch errors and forward to error middleware */
  const asyncHandler =
    (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction): void => {
      Promise.resolve(fn(req, res, next)).catch(next)
    }

  /**
   * RFC 9728: OAuth 2.0 Protected Resource Metadata
   *
   * We register BOTH forms with the same document:
   *   1. `/.well-known/oauth-protected-resource`      - origin-only (legacy / MCP Inspector fallback)
   *   2. `/.well-known/oauth-protected-resource/mcp`  - RFC 9728 section 3.1 canonical
   *
   * When `serveProtectedResourceMetadata` is false (path-prefixed deploys),
   * this router, mounted under the prefix, registers neither: `HttpServer`
   * serves the origin-rooted documents of its endpoints with
   * `createProtectedResourceMetadataRouter`, mounted at the root. See
   * `docs/guides/07-auth-and-transport/oauth2-discovery.md`.
   */
  if (serveProtectedResourceMetadata) {
    servePrmDocuments(router, oauth, mcpName, [
      { path: '/.well-known/oauth-protected-resource', resource: canonicalResourceUri },
      { path: '/.well-known/oauth-protected-resource/mcp', resource: canonicalResourceUri }
    ])
  }

  /** OAuth2 callback - landing page after authorization server authentication */
  router.get(
    '/oauth/callback',
    asyncHandler(async (req: Request, res: Response) => {
      const { error, error_description } = req.query as Record<string, string | undefined>

      if (error) {
        logger.error('OAuth2 callback error', {
          service: mcpName,
          error,
          error_description
        })
        // Escape user-controlled input to prevent XSS attacks
        const safeMessage = escapeHtml(error_description || error)
        res.status(400).send(`
        <html><body>
          <h1>Authentication Failed</h1>
          <p>${safeMessage}</p>
        </body></html>
      `)
        return
      }

      logger.info('OAuth2 callback successful', {
        service: mcpName
      })

      res.send(`
      <html><body>
        <h1>Authentication Successful</h1>
        <p>You can close this window and return to your application.</p>
      </body></html>
    `)
    })
  )

  /**
   * The endpoint the discovered authorization server's metadata advertises
   * under `field`, or `undefined` when it advertises none it may be sent to:
   * only an absolute `https:` URL, or an `http:` one with
   * `allowPlainHttpEndpoints`. Anything else (a relative URL, another scheme)
   * is not forwarded to, nor redirected to. No origin check: an
   * authorization server may serve its endpoints on other hosts. Discovery
   * that fails throws `AuthorizationServerUnavailableError`, which the error
   * middleware answers with 503.
   */
  const allowedProtocols = allowPlainHttpEndpoints ? ['https:', 'http:'] : ['https:']
  const advertisedEndpoint = async (
    field: 'authorization_endpoint' | 'token_endpoint' | 'registration_endpoint'
  ): Promise<string | undefined> => {
    const endpoint = (await oauth.getConfig()).serverMetadata()[field]
    if (typeof endpoint !== 'string' || !URL.canParse(endpoint)) return undefined
    return allowedProtocols.includes(new URL(endpoint).protocol) ? endpoint : undefined
  }

  /** Answer a route whose endpoint the authorization server does not advertise. */
  const sendNotAdvertised = (res: Response, field: string): void => {
    res.status(404).json({
      error: 'invalid_request',
      error_description: `The authorization server advertises no ${field}.`
    })
  }

  /** OAuth2 Authorization Endpoint - Redirect to the authorization server's advertised one */
  router.get(
    '/oauth/authorize',
    asyncHandler(async (req: Request, res: Response) => {
      // OAuth 2.1 §4.1.1: Only response_type=code is permitted (implicit grant removed)
      const responseType = req.query.response_type as string | undefined
      if (responseType && responseType !== 'code') {
        res.status(400).json({
          error: 'unsupported_response_type',
          error_description: 'Only response_type=code is supported (OAuth 2.1)'
        })
        return
      }

      const authorizationEndpoint = await advertisedEndpoint('authorization_endpoint')
      if (!authorizationEndpoint) {
        sendNotAdvertised(res, 'authorization_endpoint')
        return
      }
      const targetUrl = new URL(authorizationEndpoint)

      // Forward all query parameters to the authorization server
      Object.entries(req.query).forEach(([key, value]) => {
        targetUrl.searchParams.set(key, value as string)
      })

      // RFC 8707 §2: bind the resulting authorization grant — and the access
      // token issued from it — to this resource server. The client hitting
      // THIS proxy is by definition trying to access THIS resource, so we
      // overwrite any client-supplied `resource` rather than appending.
      // Without this, AS-issued tokens carry no `aud` claim and fail the
      // audience check at introspection.
      targetUrl.searchParams.set('resource', canonicalResourceUri)

      logger.info('Redirecting OAuth authorize to authorization server', {
        service: mcpName,
        clientId: req.query.client_id,
        resource: canonicalResourceUri
      })

      res.redirect(targetUrl.toString())
    })
  )

  /** OAuth2 Token Endpoint - Proxy to authorization server */
  router.post(
    '/oauth/token',
    asyncHandler(async (req: Request, res: Response) => {
      // RFC 8707 §2.2: Set `resource` on every token request. For
      // authorization_code grants the binding already lives on the auth
      // code, so this is a no-op; for refresh_token grants it ensures the
      // newly-issued access token is audience-bound to this resource (the
      // refresh-token's resource set may be a superset of what we want
      // here). Overwrite rather than append — same reasoning as /authorize.
      const tokenBody = { ...(req.body as Record<string, unknown>), resource: canonicalResourceUri }
      const tokenEndpoint = await advertisedEndpoint('token_endpoint')
      if (!tokenEndpoint) {
        sendNotAdvertised(res, 'token_endpoint')
        return
      }

      try {
        const response = await axios.post(tokenEndpoint, tokenBody, {
          headers: {
            'Content-Type': req.headers['content-type'] || 'application/x-www-form-urlencoded',
            ...(req.headers.authorization && {
              Authorization: req.headers.authorization
            })
          },
          transformRequest: [
            (data: unknown) => {
              if (typeof data === 'object' && data !== null && !Buffer.isBuffer(data)) {
                return new URLSearchParams(data as Record<string, string>).toString()
              }
              return data
            }
          ]
        })

        res.json(response.data)
      } catch (err) {
        const axiosErr = err as AxiosError
        const status = axiosErr.response?.status || 500
        const data = axiosErr.response?.data || { error: 'server_error' }

        logger.error('OAuth token request failed', {
          service: mcpName,
          error: axiosErr.message,
          status
        })

        res.status(status).json(data)
      }
    })
  )

  /**
   * OAuth2 Dynamic Client Registration (DCR) - Proxy to authorization server
   * RFC 7591: OAuth 2.0 Dynamic Client Registration Protocol
   *
   * Deprecated by MCP authorization specification revision 2026-07-28 in
   * favour of Client ID Metadata Documents and pre-registration. See the authorization record
   * for the condition that reopens removing this route.
   */
  router.post(
    '/oauth/register',
    asyncHandler(async (req: Request, res: Response) => {
      logger.warn(
        'Dynamic Client Registration through /oauth/register is deprecated: ' +
          'register the client with the authorization server, or use a Client ID Metadata Document',
        { service: mcpName, clientName: (req.body as Record<string, unknown>)?.client_name }
      )
      const registrationEndpoint = await advertisedEndpoint('registration_endpoint')
      if (!registrationEndpoint) {
        sendNotAdvertised(res, 'registration_endpoint')
        return
      }
      try {
        const response = await axios.post(registrationEndpoint, req.body, {
          headers: {
            'Content-Type': 'application/json',
            ...(req.headers.authorization && {
              Authorization: req.headers.authorization
            })
          }
        })

        res.status(response.status).json(response.data)
      } catch (err) {
        const axiosErr = err as AxiosError
        const status = axiosErr.response?.status || 500
        const data = axiosErr.response?.data || { error: 'server_error' }

        logger.error('OAuth client registration failed', {
          service: mcpName,
          error: axiosErr.message,
          status
        })

        res.status(status).json(data)
      }
    })
  )

  return router
}

export default createOAuthRouter
