/**
 * The MCP SDK's own client, connected over the wire, for the protocol
 * handshake tests. The only file those tests import the SDK through, so the
 * SDK's packages and module paths can move without touching the tests.
 *
 * Every message the server sends back is recorded, so a test can read what
 * the handshake negotiated without relying on a client getter.
 */

import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const SOURCE_LOADER = path.join(import.meta.dirname, 'source-loader.mjs')

export interface Connection {
  client: Client
  /** The `result` of the server's reply to `initialize`. */
  initializeResult(): Record<string, unknown>
  /** The session id the server issued; Streamable HTTP only. */
  sessionId?: string
  /** Asks the server to end the session; Streamable HTTP only. */
  terminateSession?: () => Promise<void>
  /**
   * Ends the child's stdin, as a host does when it disconnects, and resolves
   * whether the child exited on its own within `withinMs`, before any signal
   * is sent; stdio only. `close` still signals a child that did not.
   */
  endInput?: (withinMs: number) => Promise<boolean>
  close(): Promise<void>
}

type MessageHandler = ((message: unknown, extra?: unknown) => void) | undefined

/** Records every message `transport` hands to the `onmessage` handler the client installs. */
function recordReplies(transport: object): unknown[] {
  const replies: unknown[] = []
  let handler: MessageHandler
  Object.defineProperty(transport, 'onmessage', {
    configurable: true,
    get: () => handler,
    set: (next: MessageHandler) => {
      handler = next && ((message, extra) => (replies.push(message), next(message, extra)))
    }
  })
  return replies
}

function initializeResultIn(replies: unknown[]): Record<string, unknown> {
  const reply = replies.find(
    (message): message is { result: Record<string, unknown> } =>
      typeof message === 'object' &&
      message !== null &&
      'result' in message &&
      typeof (message as { result: unknown }).result === 'object' &&
      'protocolVersion' in ((message as { result: object }).result ?? {})
  )
  if (!reply) throw new Error('The server never answered initialize')
  return reply.result
}

function newClient(): Client {
  return new Client({ name: 'bookshelf-client', version: '1.0.0' })
}

/** Connects to `mcpUrl`, sending `headers`, such as a bearer token, on every request. */
export async function connectOverHttp(
  mcpUrl: string,
  { headers }: { headers?: Record<string, string> } = {}
): Promise<Connection> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers }
  })
  const replies = recordReplies(transport)
  const client = newClient()
  await client.connect(transport)
  return {
    client,
    initializeResult: () => initializeResultIn(replies),
    sessionId: transport.sessionId,
    terminateSession: () => transport.terminateSession(),
    close: () => client.close()
  }
}

/** Spawns `script` from the framework's sources and connects over its stdin and stdout. */
export async function connectOverStdio(script: string): Promise<Connection> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', SOURCE_LOADER, script],
    env: { ...(process.env as Record<string, string>), LOG_LEVEL: 'error' },
    stderr: 'inherit'
  })
  const replies = recordReplies(transport)
  const client = newClient()
  await client.connect(transport)
  const child = (transport as unknown as { _process: ChildProcess })._process
  return {
    client,
    initializeResult: () => initializeResultIn(replies),
    endInput: async (withinMs) => {
      const exited = once(child, 'exit').then(() => true)
      child.stdin!.end()
      return (
        child.exitCode !== null ||
        (await Promise.race([exited, delay(withinMs, false, { ref: false })]))
      )
    },
    close: () => client.close()
  }
}
