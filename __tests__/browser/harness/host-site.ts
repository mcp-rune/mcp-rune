/**
 * The test host's site: every response the browser gets, from one function,
 * so the Playwright harness serves it through `page.route` and the manual
 * entry point (`serve.ts`) serves it from a listener, and the two never differ.
 *
 * Two origins, as an MCP Apps host keeps them:
 *
 * - the host origin serves the host page (`host-page.ts`, bundled in memory),
 *   forwards `/mcp` to the framework's real HTTP server with the bearer token
 *   added, and takes the views the page asks it to serve (`POST /views`);
 * - the sandbox origin serves each view with a `Content-Security-Policy`
 *   header built from the `_meta.ui` the view's resource declares, as the
 *   MCP Apps specification (2026-01-26) tells a host to.
 *
 * Any other origin is answered only from `assets`, the files a fixture view
 * loads; a request nothing answers gets a 404 and is recorded in `unserved`.
 */

import path from 'node:path'

import type { McpUiResourceMeta } from '@modelcontextprotocol/ext-apps/app-bridge'
import { build } from 'vite'

const HOST_PAGE_ENTRY = path.join(import.meta.dirname, 'host-page.ts')

/** One request, as either server sees it. */
export interface SiteRequest {
  method: string
  url: string
  headers: Record<string, string>
  body?: Buffer | null
}

export interface SiteResponse {
  status: number
  headers: Record<string, string>
  body: string | Buffer
}

/** A file a fixture view loads from another origin, keyed by its full URL. */
export interface Asset {
  contentType: string
  body: string | Buffer
}

export interface HostSiteOptions {
  /** The framework server's `/mcp` endpoint. */
  mcpUrl: string
  /** Sent as the bearer token on every request forwarded to `mcpUrl`. */
  token: string
  hostOrigin: string
  sandboxOrigin: string
  assets?: Record<string, Asset>
}

/** A view the host page asked the site to serve, with the policy it was served under. */
export interface ServedView {
  /** The `ui://` resource it was read from. */
  uri: string
  url: string
  /** The document served. */
  html: string
  ui: McpUiResourceMeta
  csp: string
}

export interface HostSite {
  handle(request: SiteRequest): Promise<SiteResponse>
  views: ServedView[]
  /** The URLs requested that nothing serves. */
  unserved: string[]
  /** The host page's address: `?tool=<name>&args=<json>` opens an app, `?list` lists them. */
  hostUrl: string
}

/** Every origin a policy directive names, joined for a header; none is an empty string. */
function sources(origins: string[] | undefined): string {
  return (origins ?? []).map((origin) => ` ${origin}`).join('')
}

/**
 * The `Content-Security-Policy` a host serves a view under, as the MCP Apps
 * specification (2026-01-26) states it: its restrictive default when the
 * view declares no `csp`, and otherwise its example construction, widened
 * only by the origins the view names. The view is one inline document, so
 * inline script and style are allowed.
 */
export function viewPolicy(ui: McpUiResourceMeta = {}): string {
  const csp = ui.csp
  if (!csp) {
    return [
      "default-src 'none'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "media-src 'self' data:",
      "connect-src 'none'"
    ].join('; ')
  }
  const resources = sources(csp.resourceDomains)
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline'${resources}`,
    `style-src 'self' 'unsafe-inline'${resources}`,
    `connect-src 'self'${sources(csp.connectDomains)}`,
    `img-src 'self' data:${resources}`,
    `font-src 'self'${resources}`,
    `media-src 'self' data:${resources}`,
    csp.frameDomains?.length ? `frame-src${sources(csp.frameDomains)}` : "frame-src 'none'",
    "object-src 'none'",
    csp.baseUriDomains?.length ? `base-uri${sources(csp.baseUriDomains)}` : "base-uri 'self'"
  ].join('; ')
}

let hostScript: Promise<string> | undefined

/** The host page's script: `host-page.ts` and the SDK and Apps packages it imports, as one IIFE. */
function hostPageScript(): Promise<string> {
  hostScript ??= (async () => {
    const result = await build({
      configFile: false,
      logLevel: 'silent',
      define: { 'process.env.NODE_ENV': JSON.stringify('production') },
      build: {
        write: false,
        minify: false,
        lib: { entry: HOST_PAGE_ENTRY, formats: ['iife'], name: 'McpTestHost' }
      }
    })
    const outputs = Array.isArray(result) ? result : [result]
    for (const output of outputs) {
      if ('output' in output) {
        const chunk = output.output.find((item) => item.type === 'chunk')
        if (chunk && 'code' in chunk) return chunk.code
      }
    }
    throw new Error('The host page did not bundle')
  })()
  return hostScript
}

async function hostPage(): Promise<string> {
  // A closing script tag inside the bundle would end the inline script early.
  const script = (await hostPageScript()).replaceAll('</script', '<\\/script')
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>MCP Apps test host</title>
    <style>
      body { margin: 0; font-family: system-ui, sans-serif; }
      main iframe { display: block; width: 100%; border: 0; }
    </style>
  </head>
  <body>
    <main id="host"></main>
    <script>${script}</script>
  </body>
</html>
`
}

const FORWARDED_REQUEST_HEADERS = new Set([
  'accept',
  'content-type',
  'last-event-id',
  'mcp-method',
  'mcp-name',
  'mcp-protocol-version',
  'mcp-session-id'
])
const DROPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'content-encoding',
  'content-length',
  'keep-alive',
  'transfer-encoding'
])

async function forward(request: SiteRequest, mcpUrl: string, token: string): Promise<SiteResponse> {
  // The standalone stream a client opens with GET would hold the response
  // open; the protocol lets a server decline it, and this host's views need
  // nothing the server sends unasked.
  if (request.method === 'GET') return { status: 405, headers: {}, body: '' }
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }
  for (const [name, value] of Object.entries(request.headers)) {
    if (FORWARDED_REQUEST_HEADERS.has(name.toLowerCase())) headers[name.toLowerCase()] = value
  }
  const reply = await fetch(mcpUrl, {
    method: request.method,
    headers,
    ...(request.body && request.body.length > 0 && { body: request.body })
  })
  const replyHeaders: Record<string, string> = {}
  reply.headers.forEach((value, name) => {
    if (!DROPPED_RESPONSE_HEADERS.has(name)) replyHeaders[name] = value
  })
  return {
    status: reply.status,
    headers: replyHeaders,
    body: Buffer.from(await reply.arrayBuffer())
  }
}

export function createHostSite({
  mcpUrl,
  token,
  hostOrigin,
  sandboxOrigin,
  assets = {}
}: HostSiteOptions): HostSite {
  const views: ServedView[] = []
  const served = new Map<string, { html: string; csp: string }>()
  const unserved: string[] = []

  async function handle(request: SiteRequest): Promise<SiteResponse> {
    const url = new URL(request.url)
    const asset = assets[`${url.origin}${url.pathname}`]
    if (asset) {
      return {
        status: 200,
        headers: { 'content-type': asset.contentType, 'access-control-allow-origin': '*' },
        body: asset.body
      }
    }
    if (url.origin === hostOrigin) {
      if (url.pathname === '/' && request.method === 'GET') {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: await hostPage() }
      }
      if (url.pathname === '/mcp') return forward(request, mcpUrl, token)
      if (url.pathname === '/views' && request.method === 'POST') {
        const { uri, html, ui } = JSON.parse(String(request.body)) as {
          uri: string
          html: string
          ui: McpUiResourceMeta
        }
        const viewUrl = `${sandboxOrigin}/views/${served.size + 1}`
        const csp = viewPolicy(ui)
        served.set(new URL(viewUrl).pathname, { html, csp })
        views.push({ uri, url: viewUrl, html, ui, csp })
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ url: viewUrl })
        }
      }
      if (url.pathname === '/favicon.ico') return { status: 204, headers: {}, body: '' }
    }
    if (url.origin === sandboxOrigin) {
      const view = served.get(url.pathname)
      if (view) {
        return {
          status: 200,
          headers: { 'content-type': 'text/html', 'content-security-policy': view.csp },
          body: view.html
        }
      }
    }
    unserved.push(request.url)
    return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'Not served' }
  }

  return { handle, views, unserved, hostUrl: `${hostOrigin}/` }
}
