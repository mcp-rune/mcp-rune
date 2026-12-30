/**
 * The key that seals the request state a tool hands the client when it asks
 * for input, and comes back on the client's retry.
 *
 * `HttpServer` and `StdioServer` take it as their `requestState: { key }`
 * option and give it to the protocol seam, which seals each state with
 * HMAC-SHA256, bound to the principal, the tool and its arguments, for ten
 * minutes (the protocol record). Every process that may receive a retry must hold the
 * same key, so a deployment of several processes behind one endpoint sets
 * it; without it each process draws a random key of its own, which seals
 * correctly but refuses a retry that reaches another process.
 */

import { randomBytes } from 'node:crypto'

import { REQUEST_STATE_MIN_KEY_BYTES, type RequestStateSealing } from '#src/mcp/protocol/index.js'
import * as logger from '#src/runtime/logger.js'

/**
 * The `requestState` option of `HttpServer` and `StdioServer`.
 *
 * @experimental Holds one key, and a key ring that rotates without failing the requests in flight is an open design question. Its tier is declared in `src/stability-tiers.ts`.
 */
export interface RequestStateOptions {
  /**
   * The HMAC-SHA256 key: random bytes, at least 32 of them, such as the
   * base64 text `openssl rand -base64 32` prints, which is read as UTF-8. A
   * passphrase or a word repeated to length is not a key: whoever guesses it
   * can forge any state. Only the length, and a key of one repeated byte, are
   * refused; whether the bytes are random cannot be told from them. Every
   * process behind one endpoint holds the same key; replacing it refuses the
   * retries of input requests in flight, for at most ten minutes.
   */
  key: string | Uint8Array
}

/**
 * The sealing an entry uses: the configured key, or, without one, a random
 * key for this process, announced by a warning when `warnWithoutKey` is set.
 * Throws when the configured key is shorter than 32 bytes, or is one byte
 * repeated, which 32 random bytes are with odds of one in 2^248.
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
          'refused: when more than one serves this endpoint, set requestState.key on every process ' +
          'to the same 32 random bytes, such as the output of `openssl rand -base64 32`.',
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
  if (key.every((byte) => byte === key[0])) {
    throw new Error(
      `${server}: requestState.key is one byte repeated; use random bytes, such as the output of \`openssl rand -base64 32\`.`
    )
  }
  return { key: Uint8Array.from(key) }
}
