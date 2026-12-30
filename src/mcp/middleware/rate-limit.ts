/**
 * Rate-Limit Middleware
 *
 * One limiter for every route `HttpServer` serves, mounted after
 * authentication (`createMcpAuthenticationMiddleware`) so it keys on who is
 * asking:
 *
 * - a request the authentication step resolved to a principal counts against
 *   that principal, `PRINCIPAL_LIMIT` per `RATE_LIMIT_WINDOW_MS`, whatever its
 *   address, token or client, so callers behind one NAT do not starve each
 *   other. Every client of one user shares the count, so the limit sits well
 *   above what interactive use across several clients reaches (the authorization record);
 * - every other request counts against its address, `ADDRESS_LIMIT` per
 *   window: the metadata and OAuth routes, `/cache-stats`, extensions, and a
 *   request to `/mcp` without an active token. A caller cannot escape the
 *   address limit by sending a different invalid token each time.
 *
 * The limiter bounds answers, not the authorization server's load: every
 * request carrying an unknown token costs one introspection upstream,
 * before and after the address limit is reached, since authentication runs
 * first (the authorization record).
 *
 * The paths in `unlimitedPaths` are outside the limiter: `HttpServer` names
 * its health route, so an orchestrator's probe never shares a count with
 * the clients behind its address.
 *
 * The address limit is shared by everything one address sends
 * unauthenticated, every client behind one NAT included. Behind a reverse
 * proxy, the address is the proxy's unless the deployer sets Express's
 * `trust proxy` on `HttpServer.app`.
 *
 * The error body is shaped as a JSON-RPC error so MCP clients can surface
 * it through their normal error path instead of choking on an unexpected
 * payload.
 */

import type { Request } from 'express'
import type { RateLimitRequestHandler } from 'express-rate-limit'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'

import type { AuthenticatedMcpRequest } from './mcp-auth.js'

export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000

/** Requests one authenticated principal may make per window. */
export const PRINCIPAL_LIMIT = 1000

/** Requests one address may make per window without an authenticated principal. */
export const ADDRESS_LIMIT = 1000

export interface RateLimitOptions {
  /** Request paths, path prefix included, that are never counted or limited. */
  unlimitedPaths?: readonly string[]
}

export function createRateLimitMiddleware({
  unlimitedPaths = []
}: RateLimitOptions = {}): RateLimitRequestHandler {
  const unlimited = new Set(unlimitedPaths)
  return rateLimit({
    windowMs: RATE_LIMIT_WINDOW_MS,
    skip: (req: Request) => unlimited.has(req.path),
    limit: (req: Request) =>
      (req as AuthenticatedMcpRequest).principal ? PRINCIPAL_LIMIT : ADDRESS_LIMIT,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Too many requests, please try again later' },
      id: null
    },
    keyGenerator: (req: Request) => {
      const principal = (req as AuthenticatedMcpRequest).principal
      return principal ? `principal:${principal}` : `address:${ipKeyGenerator(req.ip!)}`
    }
  })
}
