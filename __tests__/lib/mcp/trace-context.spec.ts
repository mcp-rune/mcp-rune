/**
 * Trace context a client sends in a request's `_meta` links the server's
 * span to the client's trace
 *
 * A client that traces its own work puts a W3C `traceparent` in the
 * `_meta` of its `tools/call`. The span the server opens for the tool is
 * started with that context as its parent, so the tracing backend shows the
 * tool's work inside the client's trace. Checked on both revisions over
 * HTTP, with a stand-in for the tracing API that records how each span is
 * started.
 *
 * A client does not decide whether the server records its call: a
 * `traceparent` whose sampled flag is off still parents a span that is
 * marked sampled, so the server's sampler records it as it would without the
 * header. A `traceparent` that is not well formed (W3C Trace Context:
 * lowercase hex, ids not all zero) is ignored and the span starts a trace of
 * its own.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { HttpServer } from '#src/mcp/http-server.js'
import { setTracingApi } from '#src/runtime/integrations/langfuse/mcp-integration.js'

import { createBookshelfServer, SERVER_NAME } from '../../__fixtures__/bookshelf-server.js'
import { postModernRpc, postRpc, rpcMessages } from '../../__fixtures__/oauth-http-server.js'

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'
const SPAN_ID = '00f067aa0ba902b7'
const TRACEPARENT = `00-${TRACE_ID}-${SPAN_ID}-01`

interface StartedSpan {
  name: string
  options: Record<string, unknown> | undefined
}

let listener: http.Server
let mcpUrl: string
const started: StartedSpan[] = []

beforeAll(async () => {
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const server = new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
  })
  listener.on('request', server.app)
  mcpUrl = `${baseUrl}/mcp`
})

afterAll(async () => {
  listener.closeAllConnections()
  await new Promise<void>((resolve) => listener.close(() => resolve()))
})

beforeEach(() => {
  setTracingApi({
    propagateAttributes: ((_attributes: unknown, run: () => unknown) => run()) as never,
    startActiveObservation: ((
      name: string,
      run: (span: unknown) => unknown,
      options?: Record<string, unknown>
    ) => {
      started.push({ name, options })
      return run({ update: () => undefined })
    }) as never
  })
})

afterEach(() => {
  setTracingApi(null)
  started.length = 0
})

const revisions: Array<[string, typeof postRpc]> = [
  ['2026-07-28', postModernRpc],
  ['2025-11-25', postRpc]
]

describe.each(revisions)('a tool call at %s', (_revision, post) => {
  it("trace context sent in a request's metadata becomes the parent of the server's span", async () => {
    const reply = await post(mcpUrl, 'tools/call', {
      name: 'find_book',
      arguments: { title: 'Dune' },
      _meta: { traceparent: TRACEPARENT }
    })
    const [message] = await rpcMessages(reply)
    expect(message).toHaveProperty('result')

    const span = started.find((entry) => entry.name === 'mcp.tool.find_book')
    expect(span?.options).toMatchObject({
      parentSpanContext: { traceId: TRACE_ID, spanId: SPAN_ID, traceFlags: 1 }
    })
  })

  it('a call without trace context opens a span with no parent', async () => {
    const reply = await post(mcpUrl, 'tools/call', {
      name: 'find_book',
      arguments: { title: 'Dune' }
    })
    await rpcMessages(reply)

    const span = started.find((entry) => entry.name === 'mcp.tool.find_book')
    expect(span).toBeDefined()
    expect(span?.options).not.toHaveProperty('parentSpanContext')
  })

  it("a client's unsampled flag does not stop the server recording the call", async () => {
    const reply = await post(mcpUrl, 'tools/call', {
      name: 'find_book',
      arguments: { title: 'Dune' },
      _meta: { traceparent: `00-${TRACE_ID}-${SPAN_ID}-00` }
    })
    await rpcMessages(reply)

    const span = started.find((entry) => entry.name === 'mcp.tool.find_book')
    expect(span?.options).toMatchObject({
      parentSpanContext: { traceId: TRACE_ID, spanId: SPAN_ID, traceFlags: 1 }
    })
  })

  it.each([
    ['flags that are not hex', `00-${TRACE_ID}-${SPAN_ID}-zz`],
    ['a trace id that is not hex', `00-${'g'.repeat(32)}-${SPAN_ID}-01`],
    ['a parent id that is not hex', `00-${TRACE_ID}-${'x'.repeat(16)}-01`],
    ['an all-zero trace id', `00-${'0'.repeat(32)}-${SPAN_ID}-01`],
    ['an all-zero parent id', `00-${TRACE_ID}-${'0'.repeat(16)}-01`]
  ])(
    'a traceparent with %s is ignored and the span starts a new trace',
    async (_case, traceparent) => {
      const reply = await post(mcpUrl, 'tools/call', {
        name: 'find_book',
        arguments: { title: 'Dune' },
        _meta: { traceparent }
      })
      await rpcMessages(reply)

      const span = started.find((entry) => entry.name === 'mcp.tool.find_book')
      expect(span).toBeDefined()
      expect(span?.options).not.toHaveProperty('parentSpanContext')
    }
  )
})
