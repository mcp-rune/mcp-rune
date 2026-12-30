/**
 * Authorization server discovery through the HTTP transport
 *
 * The server is an OAuth resource server, not an authorization server: its
 * Protected Resource Metadata names the upstream issuer in
 * `authorization_servers`, and every authorization server metadata document a
 * client reaches while discovering it carries an `issuer` equal to the
 * identifier the client built the well-known URL from (RFC 8414 §3.3). Without
 * this, the server named its own origin and served the upstream's metadata
 * there, so a client that validates the issuer had to reject it.
 *
 * Dynamic Client Registration is deprecated in the MCP authorization
 * specification; the registration proxy still forwards a request and logs
 * the deprecation.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import * as client from 'openid-client'

import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { OAuthService } from '#src/oauth2/service.js'

import {
  type AuthorizationServerStub,
  type AuthorizationServerStubOptions,
  startAuthorizationServerStub
} from '../../__fixtures__/authorization-server-stub.js'

interface Served {
  baseUrl: string
  authServer: AuthorizationServerStub
}

let served: Served | null = null
let mcpListener: http.Server | null = null

interface ServeOptions extends AuthorizationServerStubOptions {
  /** `oauth.authServerUrl`, built from the stub's URL; the URL itself by default. */
  authServerUrl?: (url: string) => string
}

async function serve({
  authServerUrl = (url) => url,
  ...stub
}: ServeOptions = {}): Promise<Served> {
  mcpListener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(mcpListener.address() as AddressInfo).port}`
  const authServer = await startAuthorizationServerStub(`${baseUrl}/mcp`, stub)

  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    oauth: new OAuthService({
      authServerUrl: authServerUrl(authServer.url),
      clientId: 'bookshelf-server',
      clientSecret: 'secret',
      redirectUri: `${baseUrl}/oauth/callback`,
      scopes: 'books:read',
      backend: { audience: 'bookshelf-api' }
    }),
    mcp: {
      name: 'bookshelf',
      createServer: ({ sessionId, transport, getAccessToken }) =>
        createServer({ name: 'bookshelf', version: '1.0.0', sessionId, transport, getAccessToken })
    }
  })
  mcpListener.on('request', httpServer.app)

  served = { baseUrl, authServer }
  return served
}

async function closeServed(): Promise<void> {
  mcpListener?.closeAllConnections()
  await new Promise<void>((resolve) =>
    mcpListener ? mcpListener.close(() => resolve()) : resolve()
  )
  await served?.authServer.close()
  mcpListener = null
  served = null
}

afterEach(async () => {
  vi.restoreAllMocks()
  await closeServed()
})

/** Follow the 401 challenge on `/mcp` to the Protected Resource Metadata, as a client does. */
async function discoverProtectedResource(
  baseUrl: string
): Promise<{ authorization_servers: string[] }> {
  const challenge = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  })
  const resourceMetadata = /resource_metadata="([^"]+)"/.exec(
    challenge.headers.get('www-authenticate') ?? ''
  )![1]!
  return (await fetch(resourceMetadata)).json()
}

/**
 * The well-known URLs the MCP authorization specification has a client try
 * for an issuer: RFC 8414 path insertion, then OpenID Connect Discovery with
 * path insertion and with path appending.
 */
function metadataUrlsFor(issuer: string): string[] {
  const { origin, pathname } = new URL(issuer)
  const path = pathname === '/' ? '' : pathname
  return [
    `${origin}/.well-known/oauth-authorization-server${path}`,
    `${origin}/.well-known/openid-configuration${path}`,
    ...(path ? [`${origin}${path}/.well-known/openid-configuration`] : [])
  ]
}

describe('authorization server discovery on the HTTP transport', () => {
  it('the issuer in served authorization server metadata equals the URL it was discovered from', async () => {
    const { baseUrl } = await serve()
    const { authorization_servers } = await discoverProtectedResource(baseUrl)
    // A client predating Protected Resource Metadata takes the MCP server's
    // origin for the issuer, so the documents served there are judged too.
    const issuers = [...new Set([...authorization_servers, new URL(baseUrl).origin])]

    const discovered: { issuer: string; url: string; served: string }[] = []
    for (const issuer of issuers) {
      for (const url of metadataUrlsFor(issuer)) {
        const reply = await fetch(url)
        if (reply.ok) discovered.push({ issuer, url, served: (await reply.json()).issuer })
      }
    }

    expect(discovered.length).toBeGreaterThan(0)
    expect(discovered.map(({ url, served }) => ({ url, issuer: served }))).toEqual(
      discovered.map(({ url, issuer }) => ({ url, issuer }))
    )
  })

  it('authorization_servers names an issuer whose metadata a client can fetch and verify', async () => {
    const { baseUrl, authServer } = await serve()
    const { authorization_servers } = await discoverProtectedResource(baseUrl)

    const config = await client.discovery(
      new URL(authorization_servers[0]!),
      'bookshelf-client',
      undefined,
      client.None(),
      { execute: [client.allowInsecureRequests] }
    )
    const metadata = config.serverMetadata()

    expect(authorization_servers).toEqual([authServer.url])
    expect(metadata.issuer).toBe(authorization_servers[0])
    expect(metadata.authorization_endpoint).toBe(`${authServer.url}/authorize`)
    expect(metadata.token_endpoint).toBe(`${authServer.url}/token`)
    expect(metadata.code_challenge_methods_supported).toContain('S256')
  })

  it('authorization_servers names the issuer the authorization server declares, not authServerUrl as configured', async () => {
    const withSlash = await serve({ issuer: (url) => `${url}/` })
    const declaredWithSlash = await discoverProtectedResource(withSlash.baseUrl)
    expect(declaredWithSlash.authorization_servers).toEqual([`${withSlash.authServer.url}/`])

    await closeServed()
    const withoutSlash = await serve({ authServerUrl: (url) => `${url}/` })
    const declaredWithoutSlash = await discoverProtectedResource(withoutSlash.baseUrl)
    expect(declaredWithoutSlash.authorization_servers).toEqual([withoutSlash.authServer.url])
  })

  it('Protected Resource Metadata answers 503 naming no authorization server while the issuer cannot be discovered', async () => {
    const { baseUrl, authServer } = await serve()
    await authServer.close()

    const reply = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

    expect(reply.status).toBe(503)
    expect(reply.headers.get('retry-after')).toEqual(expect.any(String))
    expect(await reply.json()).not.toHaveProperty('authorization_servers')
  })

  it('an issuer once discovered is still advertised while the authorization server is down', async () => {
    const { baseUrl, authServer } = await serve()
    await discoverProtectedResource(baseUrl)
    await authServer.close()

    const { authorization_servers } = await discoverProtectedResource(baseUrl)

    expect(authorization_servers).toEqual([authServer.issuer])
  })

  it('a registration request through the proxy succeeds and is logged as deprecated', async () => {
    const { baseUrl } = await serve()
    const logged: string[] = []
    // The logger writes to the console's stderr stream, which the test runner
    // substitutes for process.stderr.
    const stderr = (console as unknown as { _stderr: NodeJS.WritableStream })._stderr
    vi.spyOn(stderr, 'write').mockImplementation((chunk: unknown) => {
      logged.push(String(chunk))
      return true
    })

    const reply = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: 'bookshelf-client',
        redirect_uris: ['http://127.0.0.1:3000/callback'],
        token_endpoint_auth_method: 'none'
      })
    })
    const registered = await reply.json()

    expect(reply.status).toBe(201)
    expect(registered).toMatchObject({ client_name: 'bookshelf-client' })
    expect(registered.client_id).toEqual(expect.any(String))
    expect(logged.filter((line) => /WARN/i.test(line) && /deprecated/i.test(line))).toHaveLength(1)
  })

  it('a server whose authorization server publishes only RFC 8414 metadata serves its protected-resource metadata', async () => {
    const { baseUrl, authServer } = await serve({
      metadataDocuments: ['oauth-authorization-server']
    })

    const reply = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

    expect(reply.status).toBe(200)
    expect(await reply.json()).toMatchObject({
      resource: `${baseUrl}/mcp`,
      authorization_servers: [authServer.issuer]
    })
  })

  it.each(['redirect', 'html', 'not-metadata', 'no-content'] as const)(
    'an authorization server whose OpenID Connect URL answers with no usable document (%s) is discovered from its RFC 8414 metadata',
    async (openidConfiguration) => {
      const { baseUrl, authServer } = await serve({ openidConfiguration })

      const reply = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

      expect(reply.status).toBe(200)
      expect((await reply.json()).authorization_servers).toEqual([authServer.issuer])
      expect(authServer.metadataRequests.map(({ path }) => path)).toContain(
        '/.well-known/oauth-authorization-server'
      )
    }
  )

  it('an authorization server whose OpenID Connect URL answers a server error is not asked for RFC 8414 metadata', async () => {
    const { baseUrl, authServer } = await serve({ openidConfiguration: 'server-error' })

    const reply = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

    expect(reply.status).toBe(503)
    expect(authServer.metadataRequests).toEqual([
      { path: '/.well-known/openid-configuration', status: 500 }
    ])
  })

  it('an OpenID Connect document whose body is cut off by the network is not replaced by RFC 8414 metadata', async () => {
    const { baseUrl, authServer } = await serve({ openidConfiguration: 'connection-reset' })

    const reply = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

    expect(reply.status).toBe(503)
    expect(authServer.metadataRequests.map(({ path }) => path)).toEqual([
      '/.well-known/openid-configuration'
    ])
  })

  it('an OpenID Connect document naming another issuer fails discovery and is not replaced by RFC 8414 metadata', async () => {
    const { baseUrl, authServer } = await serve({ openidConfiguration: 'other-issuer' })

    const reply = await fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

    expect(reply.status).toBe(503)
    expect(authServer.metadataRequests).toEqual([
      { path: '/.well-known/openid-configuration', status: 200 }
    ])
  })

  it('an authorization server that publishes both forms is discovered from the OpenID Connect document', async () => {
    const { baseUrl, authServer } = await serve()

    const { authorization_servers } = await discoverProtectedResource(baseUrl)

    expect(authorization_servers).toEqual([authServer.issuer])
    expect(authServer.metadataRequests).toEqual([
      { path: '/.well-known/openid-configuration', status: 200 }
    ])
  })

  it('an advertised endpoint that is not an absolute URL is treated as not advertised, never forwarded to', async () => {
    const { baseUrl, authServer } = await serve({
      metadataFields: {
        authorization_endpoint: 'javascript:alert(1)',
        token_endpoint: '/token',
        registration_endpoint: 'register'
      }
    })
    authServer.registerClient('nightly-sync', 'sync-secret', 'books:read')

    const authorize = await fetch(`${baseUrl}/oauth/authorize?response_type=code`, {
      redirect: 'manual'
    })
    const token = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials' }).toString()
    })
    const register = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'bookshelf-client' })
    })

    expect([authorize.status, token.status, register.status]).toEqual([404, 404, 404])
    expect(authorize.headers.get('location')).toBeNull()
    expect(authServer.tokensIssued).toBe(0)
  })

  it('the authorize, token and register routes forward to the endpoints the authorization server advertises', async () => {
    const { baseUrl, authServer } = await serve()
    authServer.registerClient('nightly-sync', 'sync-secret', 'books:read')

    const authorize = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=bookshelf-client` +
        `&redirect_uri=${encodeURIComponent('http://127.0.0.1:1/callback')}`,
      { redirect: 'manual' }
    )
    const token = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: 'nightly-sync',
        client_secret: 'sync-secret'
      }).toString()
    })
    const register = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'bookshelf-client', redirect_uris: [] })
    })

    expect(authorize.status).toBe(302)
    const location = new URL(authorize.headers.get('location')!)
    expect(`${location.origin}${location.pathname}`).toBe(`${authServer.url}/authorize`)
    expect(location.searchParams.get('resource')).toBe(`${baseUrl}/mcp`)
    expect(token.status).toBe(200)
    expect(await token.json()).toMatchObject({ access_token: expect.any(String) })
    expect(register.status).toBe(201)
    expect(authServer.tokensIssued).toBe(1)
  })
})
