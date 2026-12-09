/**
 * Request ID Middleware
 *
 * Enables distributed tracing across services by ensuring every request
 * has a unique identifier that propagates through the entire request chain.
 *
 * - Uses incoming X-Request-ID header if present (from upstream services)
 * - Generates UUID v4 if not present
 * - Sets X-Request-ID response header for downstream correlation
 * - Binds the ID into AsyncLocalStorage so any downstream code (tool handlers,
 *   API clients, OAuth flows) can read it via `getRequestId()` without
 *   threading it through every signature, and the logger format pipeline
 *   auto-injects it into every log entry for the request's lifetime.
 * - Binds the principal the authentication step resolved, so the app stores
 *   partition by it whatever a `createServer` callback forwards.
 */

import { randomUUID } from 'node:crypto'

import type { NextFunction, Request, Response } from 'express'

import { requestContext } from '#src/runtime/request-context.js'

/** Express middleware that attaches a request ID to each request */
export function createRequestIdMiddleware(): (
  req: Request,
  res: Response,
  next: NextFunction
) => void {
  return (req: Request, res: Response, next: NextFunction): void => {
    const requestId = req.get('X-Request-ID') || randomUUID()
    ;(req as Request & { requestId: string }).requestId = requestId
    res.set('X-Request-ID', requestId)

    const { principal } = req as Request & { principal?: string }
    requestContext.run(
      {
        requestId,
        upstream: { totalMs: 0, calls: 0 },
        ...(principal !== undefined && { principal })
      },
      next
    )
  }
}

export default createRequestIdMiddleware
