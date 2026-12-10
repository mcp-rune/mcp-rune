/**
 * The key that seals the request state a tool hands the client when it asks
 * for input, and comes back on the client's retry.
 *
 * `HttpServer` and `StdioServer` take it as their `requestState: { key }`
 * option and give it to the protocol seam, which seals each state with
 * HMAC-SHA256, bound to the principal, the tool and its arguments, for ten
 * minutes (ADR 0021). Every process that may receive a retry must hold the
 * same key, so a deployment of several processes behind one endpoint sets
 * it; without it each process draws a random key of its own, which seals
 * correctly but refuses a retry that reaches another process.
 */

import { randomBytes } from 'node:crypto'

import { REQUEST_STATE_MIN_KEY_BYTES, type RequestStateSealing } from '#src/mcp/protocol/index.js'
import * as logger from '#src/runtime/logger.js'

/** The `requestState` option of `HttpServer` and `StdioServer`. */
export interface RequestStateOptions {
  /**
   * The HMAC-SHA256 key, at least 32 bytes; a string is read as UTF-8, so a
   * base64 text of 32 random bytes (`openssl rand -base64 32`) serves. Every
   * process behind one endpoint holds the same key; replacing it refuses the
   * retries of input requests in flight, for at most ten minutes.
   */
  key: string | Uint8Array
}

/**
 * The sealing an entry uses: the configured key, or, without one, a random
 * key for this process, announced by a warning when `warnWithoutKey` is set.
 * Throws when the configured key is shorter than 32 bytes.
 */
export function requestStateSealing(
  options: RequestStateOptions | undefined,
  { server, warnWithoutKey }: { server: string; warnWithoutKey: boolean }
): RequestStateSealing {
  if (options === undefined) {
    if (warnWithoutKey) {
      logger.warn(
        `${server}: no requestState.key is configured, so the request state tools hand the client ` +
          'is sealed with a random key of this process. A retry that reaches another process is ' +
          'refused: set requestState.key, the same on every process, when more than one serves this endpoint.',
        { service: server }
      )
    }
    return { key: randomBytes(REQUEST_STATE_MIN_KEY_BYTES) }
  }
  const key = typeof options.key === 'string' ? new TextEncoder().encode(options.key) : options.key
  if (key.byteLength < REQUEST_STATE_MIN_KEY_BYTES) {
    throw new Error(
      `${server}: requestState.key must be at least ${REQUEST_STATE_MIN_KEY_BYTES} bytes, got ${key.byteLength}.`
    )
  }
  return { key: Uint8Array.from(key) }
}
