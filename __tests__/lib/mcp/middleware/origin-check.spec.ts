/**
 * Origin validation on the HTTP transport
 *
 * The MCP Streamable HTTP transport requires a server to validate the
 * `Origin` header of every request, and to answer 403 when it is present and
 * not allowed: without it, a page on any site can reach a server bound to
 * localhost through DNS rebinding. The allow-list is the one CORS uses
 * (`corsOrigins`), plus the server's own origin; a request with no `Origin`
 * (a non-browser client) is always served.
 *
 * These tests send real HTTP requests to an `HttpServer`, so they prove the
 * check runs before every router, not only that the middleware works alone.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

vi.mock('#src/runtime/logger.js', () => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  canPrintBanner: vi.fn(() => false),
  printBanner: vi.fn()
}))

import { HttpServer } from '../../../../src/mcp/http-server.js'

interface Reply {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

const mcp = { name: 'test-mcp', createServer: vi.fn() }

let listener: http.Server | null = null

async function serve(options: {
  corsOrigins?: string
  isProduction?: boolean
  baseUrl?: string
}): Promise<number> {
  const server = new HttpServer({ port: 0, accessToken: 'secret', mcp, ...options } as never)
  listener = await new Promise<http.Server>((resolve) => {
    const s = server.app.listen(0, '127.0.0.1', () => resolve(s))
  })
  return (listener.address() as AddressInfo).port
}

function get(port: number, path: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, headers }, (res) => {
      let body = ''
      res.on('data', (chunk) => (body += chunk))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }))
    })
    req.on('error', reject)
    req.end()
  })
}

afterEach(async () => {
  await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
  listener = null
})

describe('lib/mcp/middleware/origin-check', () => {
  it('a request whose Origin is not allowed is refused with 403', async () => {
    const port = await serve({ corsOrigins: 'https://app.example.com' })

    const reply = await get(port, '/health', { Origin: 'https://evil.example' })

    expect(reply.status).toBe(403)
    expect(JSON.parse(reply.body)).toEqual({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Forbidden: Origin not allowed' },
      id: null
    })
  })

  it('a request with no Origin header is served', async () => {
    const port = await serve({ corsOrigins: 'https://app.example.com', isProduction: true })

    const reply = await get(port, '/health')

    expect(reply.status).toBe(200)
  })

  it('an allowed Origin is served and echoed in the CORS headers', async () => {
    const port = await serve({ corsOrigins: 'https://a.example.com, https://app.example.com' })

    const reply = await get(port, '/health', { Origin: 'https://app.example.com' })

    expect(reply.status).toBe(200)
    expect(reply.headers['access-control-allow-origin']).toBe('https://app.example.com')
  })

  it('the server’s own origin is allowed without being listed', async () => {
    const port = await serve({
      corsOrigins: 'https://app.example.com',
      baseUrl: 'https://mcp.example.com/tenant'
    })

    const reply = await get(port, '/health', { Origin: 'https://mcp.example.com' })

    expect(reply.status).toBe(200)
  })

  it('refuses the MCP endpoint before authentication runs', async () => {
    const port = await serve({ corsOrigins: 'https://app.example.com' })

    const reply = await get(port, '/mcp', { Origin: 'https://evil.example' })

    expect(reply.status).toBe(403)
  })

  it('in development with no allow-list, a foreign Origin is refused', async () => {
    const port = await serve({ isProduction: false })

    const reply = await get(port, '/health', { Origin: 'https://evil.example' })

    expect(reply.status).toBe(403)
  })

  it.each(['http://localhost:6274', 'http://127.0.0.1:5173', 'http://[::1]:8080'])(
    'in development with no allow-list, the loopback Origin %s is served',
    async (origin) => {
      const port = await serve({ isProduction: false })

      const reply = await get(port, '/health', { Origin: origin })

      expect(reply.status).toBe(200)
    }
  )

  it('in production with no allow-list, a loopback Origin is refused', async () => {
    const port = await serve({ isProduction: true, baseUrl: 'https://mcp.example.com' })

    const reply = await get(port, '/health', { Origin: 'http://localhost:6274' })

    expect(reply.status).toBe(403)
  })

  it('in production with no allow-list, a foreign Origin is refused', async () => {
    const port = await serve({ isProduction: true })

    const reply = await get(port, '/health', { Origin: 'https://anything.example' })

    expect(reply.status).toBe(403)
  })
})
