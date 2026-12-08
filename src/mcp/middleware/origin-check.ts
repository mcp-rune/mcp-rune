/**
 * Origin Check Middleware
 *
 * Refuses, with 403, any request whose `Origin` header is present and not
 * allowed, as the MCP Streamable HTTP transport requires: without it a page
 * on any site can reach a server bound to localhost through DNS rebinding.
 * A request with no `Origin` comes from a non-browser client and is served.
 *
 * Allowed: the `corsOrigins` allow-list and the server's own origin. With no
 * allow-list, development also allows loopback origins (localhost, 127.0.0.1,
 * [::1], any port), so local browser tools work without exposing the server to
 * rebinding pages; production allows only its own.
 */

import type { NextFunction, Request, Response } from 'express'

export interface OriginCheckOptions {
  /** Comma-separated allow-list, shared with the CORS middleware. */
  corsOrigins: string | undefined
  isProduction: boolean
  /** The server's public base URL; its origin is always allowed. */
  baseUrl: string
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

function isLoopbackOrigin(origin: string): boolean {
  try {
    const { protocol, hostname } = new URL(origin)
    return (protocol === 'http:' || protocol === 'https:') && LOOPBACK_HOSTS.has(hostname)
  } catch {
    return false
  }
}

export function parseAllowedOrigins(corsOrigins: string | undefined): string[] | undefined {
  return corsOrigins ? corsOrigins.split(',').map((o) => o.trim()) : undefined
}

export function createOriginCheckMiddleware({
  corsOrigins,
  isProduction,
  baseUrl
}: OriginCheckOptions): (req: Request, res: Response, next: NextFunction) => void {
  const listed = parseAllowedOrigins(corsOrigins)
  const allowsLoopback = !listed && !isProduction
  const allowed = new Set([...(listed ?? []), new URL(baseUrl).origin])

  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.headers.origin
    if (!origin || allowed.has(origin) || (allowsLoopback && isLoopbackOrigin(origin))) {
      next()
      return
    }
    res.status(403).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Forbidden: Origin not allowed' },
      id: null
    })
  }
}
