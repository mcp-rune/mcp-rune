/**
 * The MCP SDK's own client, connected over the wire, for the protocol
 * handshake tests. The only file those tests import the SDK through, so the
 * SDK's packages and module paths can move without touching the tests. By
 * default the client runs in its default mode, which opens with the
 * `initialize` handshake of revision 2025-11-25; given a `revision`, it is
 * pinned to it, as a client negotiating revision 2026-07-28 is, and never
 * falls back.
 *
 * Every message the server sends back is recorded, so a test can read what
 * the handshake negotiated without relying on a client getter.
 */

import type { ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const SOURCE_LOADER = path.join(import.meta.dirname, 'source-loader.mjs')

/** One progress notification the server sent during a tool call. */
export interface ToolProgress {
  progress: number
  total?: number
  message?: string
}

export interface Connection {
  client: Client
  /** Calls a tool asking for progress, and resolves its result with the progress received before it. */
  callToolReportingProgress(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ content: unknown; progress: ToolProgress[] }>
  /** Every notification the server sent with `method`. */
  notificationsReceived(method: string): unknown[]
  /** The `result` of the server's reply to `initialize`. */
  initializeResult(): Record<string, unknown>
  /** Every result the server sent back, in order. */
  resultsReceived(): Array<Record<string, unknown>>
  /** The revision the client and the server agreed on. */
  negotiatedRevision(): string | undefined
  /** The session id the server issued, if any; Streamable HTTP only. */
  sessionId?: string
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

function notificationsIn(replies: unknown[], method: string): unknown[] {
  return replies.filter(
    (message) =>
      typeof message === 'object' &&
      message !== null &&
      !('id' in message) &&
      (message as { method?: unknown }).method === method
  )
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

function resultsIn(replies: unknown[]): Array<Record<string, unknown>> {
  return replies.flatMap((message) =>
    typeof message === 'object' && message !== null && 'result' in message
      ? [(message as { result: Record<string, unknown> }).result]
      : []
  )
}

function progressReporter(client: Client): Connection['callToolReportingProgress'] {
  return async (name, args) => {
    const progress: ToolProgress[] = []
    const result = await client.callTool(
      { name, arguments: args },
      {
        onprogress: ({ progress: done, total, message }) =>
          progress.push({ progress: done, total, message })
      }
    )
    return { content: result.content, progress: [...progress] }
  }
}

/** What the user answers a form the server asks the client to show. */
export type ElicitationAnswer = (params: {
  message: string
}) =>
  | { action: 'accept'; content: Record<string, string | number | boolean | string[]> }
  | { action: 'decline' | 'cancel' }

export interface ConnectOptions {
  /** Pins the client to this revision; omitted, the client opens with `initialize`. */
  revision?: string
  /** The name the client gives itself. */
  clientName?: string
  /** Declares the `elicitation` capability and answers each form with it. */
  elicitation?: ElicitationAnswer
  /** Declares the MCP Apps extension, as a host that renders views does. */
  rendersViews?: boolean
}

const APPS_EXTENSION = {
  'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] }
}

function newClient({
  revision,
  clientName = 'bookshelf-client',
  elicitation,
  rendersViews
}: ConnectOptions): Client {
  const client = new Client(
    { name: clientName, version: '1.0.0' },
    {
      ...(revision && { versionNegotiation: { mode: { pin: revision } } }),
      capabilities: {
        ...(elicitation && { elicitation: { form: {} } }),
        ...(rendersViews && { extensions: APPS_EXTENSION })
      }
    }
  )
  if (elicitation) {
    client.setRequestHandler('elicitation/create', async (request) =>
      elicitation(request.params as { message: string })
    )
  }
  return client
}

/** Connects to `mcpUrl`, sending `headers`, such as a bearer token, on every request. */
export async function connectOverHttp(
  mcpUrl: string,
  { headers, ...options }: ConnectOptions & { headers?: Record<string, string> } = {}
): Promise<Connection> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: { headers }
  })
  const replies = recordReplies(transport)
  const client = newClient(options)
  await client.connect(transport)
  return {
    client,
    callToolReportingProgress: progressReporter(client),
    notificationsReceived: (method) => notificationsIn(replies, method),
    initializeResult: () => initializeResultIn(replies),
    resultsReceived: () => resultsIn(replies),
    negotiatedRevision: () => client.getNegotiatedProtocolVersion(),
    sessionId: transport.sessionId,
    close: () => client.close()
  }
}

/** Spawns `script` from the framework's TypeScript sources and connects over its stdin and stdout. */
export async function connectOverStdio(
  script: string,
  options: ConnectOptions = {}
): Promise<Connection> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    // Transformed rather than stripped, so a server built from any framework
    // source, parameter properties included, runs as the in-process tests do.
    args: [
      '--experimental-transform-types',
      '--no-warnings=ExperimentalWarning',
      '--import',
      SOURCE_LOADER,
      script
    ],
    env: { ...(process.env as Record<string, string>), LOG_LEVEL: 'error' },
    stderr: 'inherit'
  })
  const replies = recordReplies(transport)
  const client = newClient(options)
  await client.connect(transport)
  const child = (transport as unknown as { _process: ChildProcess })._process
  return {
    client,
    callToolReportingProgress: progressReporter(client),
    notificationsReceived: (method) => notificationsIn(replies, method),
    initializeResult: () => initializeResultIn(replies),
    resultsReceived: () => resultsIn(replies),
    negotiatedRevision: () => client.getNegotiatedProtocolVersion(),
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
