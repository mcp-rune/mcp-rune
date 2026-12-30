/**
 * A client discovering where to authorize, from the 401 to a tool call
 *
 * Every MCP endpoint challenges an unauthenticated request with the URL of
 * Protected Resource Metadata the server serves, naming a resource whose
 * tokens it accepts. `${baseUrl}/mcp` is named as the URL the client
 * connected to (RFC 9728 §3.3), at the root and under a path prefix. Under a
 * prefix the base path is a resource of its own only when `basePathResource`
 * declares it one; otherwise its challenge points at the one resource the
 * server accepts, and a token bound to the bare prefix URL, which may well be
 * a sibling API's, is refused.
 * A client then reaches the authorization server through that metadata, even
 * one that publishes only RFC 8414 metadata, obtains a token bound to that
 * resource and calls a tool.
 *
 * These tests run a real `HttpServer`, an in-process authorization server
 * stub on HTTP listeners, and the MCP SDK client.
 */

import {
  Client,
  type OAuthClientProvider,
  type OAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError
} from '@modelcontextprotocol/client'

import { HttpServer } from '#src/mcp/http-server.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { OAuthService } from '#src/oauth2/service.js'

import {
  postRpc,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

class ListBooksTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'list_books'
  }
  override get baseDescription(): string {
    return 'Lists the books on the shelf'
  }
  override get inputSchema(): Record<string, never> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult('Dune')
  }
}

const tools = (): ToolRegistry =>
  new ToolRegistry({ models: {}, toolClasses: { list_books: ListBooksTool } })

/** A pre-registered public client whose user approves at once. */
class PreRegisteredClient implements OAuthClientProvider {
  private _tokens: OAuthTokens | undefined
  private _codeVerifier = ''
  authorizationCode: string | null = null

  get redirectUrl(): string {
    return 'http://127.0.0.1:1/callback'
  }
  get clientMetadata() {
    return {
      client_name: 'bookshelf-client',
      redirect_uris: [this.redirectUrl],
      token_endpoint_auth_method: 'none'
    }
  }
  clientInformation() {
    return { client_id: 'bookshelf-client' }
  }
  tokens(): OAuthTokens | undefined {
    return this._tokens
  }
  saveTokens(tokens: OAuthTokens): void {
    this._tokens = tokens
  }
  saveCodeVerifier(codeVerifier: string): void {
    this._codeVerifier = codeVerifier
  }
  codeVerifier(): string {
    return this._codeVerifier
  }
  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    let location = authorizationUrl.toString()
    while (!location.startsWith(this.redirectUrl)) {
      const reply = await fetch(location, { redirect: 'manual' })
      location = reply.headers.get('location')!
    }
    this.authorizationCode = new URL(location).searchParams.get('code')
  }
}

const initializeParams = {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
}

describe('authorization discovery from the 401', () => {
  let server: ServedOAuthHttpServer | null = null

  afterEach(async () => {
    await server?.close()
    server = null
  })

  /** Follow the 401 an unauthenticated request to `endpoint` gets, to the metadata it points at. */
  async function followChallenge(
    endpoint: string
  ): Promise<{ status: number; resource: string | undefined }> {
    const challenge = await postRpc(endpoint, 'initialize', initializeParams)
    const resourceMetadata = /resource_metadata="([^"]+)"/.exec(
      challenge.headers.get('www-authenticate') ?? ''
    )![1]!
    const reply = await fetch(resourceMetadata)
    return { status: reply.status, resource: reply.ok ? (await reply.json()).resource : undefined }
  }

  it('under a path prefix the advertised resource is the URL the client connected to', async () => {
    // A prefix that itself ends in `/mcp` names its base path `…/mcp` too.
    for (const pathPrefix of ['/bookshelf', '/mcp']) {
      for (const basePathResource of [false, true]) {
        server = await serveOAuthHttpServer({ pathPrefix, basePathResource })
        // The base path is a resource of its own only when declared one.
        const endpoints = [`${server.baseUrl}/mcp`, ...(basePathResource ? [server.baseUrl] : [])]

        const advertised = []
        for (const endpoint of endpoints) {
          advertised.push({ endpoint, ...(await followChallenge(endpoint)) })
        }

        expect(advertised).toEqual(
          endpoints.map((endpoint) => ({ endpoint, status: 200, resource: endpoint }))
        )
        await server.close()
        server = null
      }
    }
  })

  it("by default the base path's challenge points at the metadata of the one resource the server accepts", async () => {
    server = await serveOAuthHttpServer({ pathPrefix: '/bookshelf' })

    expect(await followChallenge(server.baseUrl)).toEqual({
      status: 200,
      resource: `${server.baseUrl}/mcp`
    })
    expect(
      (await fetch(`${server.origin}/.well-known/oauth-protected-resource/bookshelf`)).status
    ).toBe(404)
  })

  it('a token bound to the base path is refused unless the base path is declared a resource', async () => {
    const statuses = []
    for (const basePathResource of [false, true]) {
      server = await serveOAuthHttpServer({ pathPrefix: '/bookshelf', basePathResource })
      const token = server.authServer.issueToken('books:read', { aud: server.baseUrl })
      const reply = await postRpc(`${server.baseUrl}/mcp`, 'initialize', initializeParams, {
        authorization: `Bearer ${token}`
      })
      statuses.push({ basePathResource, status: reply.status })
      await server.close()
      server = null
    }

    expect(statuses).toEqual([
      { basePathResource: false, status: 401 },
      { basePathResource: true, status: 200 }
    ])
  })

  it('with an explicit resourceUri under a path prefix the challenge points at the document naming it', async () => {
    server = await serveOAuthHttpServer({
      pathPrefix: '/bookshelf',
      resourceUri: (baseUrl) => `${baseUrl}/v2/mcp`
    })

    expect(await followChallenge(`${server.baseUrl}/mcp`)).toEqual({
      status: 200,
      resource: `${server.baseUrl}/v2/mcp`
    })
    expect(await followChallenge(server.baseUrl)).toEqual({
      status: 200,
      resource: `${server.baseUrl}/v2/mcp`
    })
  })

  it('a deployment whose backend resource is the prefix URL starts as before', () => {
    const construct = (backendResource: string, basePathResource?: boolean): HttpServer =>
      new HttpServer({
        port: 0,
        baseUrl: 'https://example.com/api',
        pathPrefix: '/api',
        ...(basePathResource !== undefined && { basePathResource }),
        oauth: new OAuthService({
          authServerUrl: 'https://auth.example.com',
          clientId: 'bookshelf-server',
          clientSecret: 'secret',
          redirectUri: 'https://example.com/api/oauth/callback',
          backend: { resource: backendResource }
        }),
        mcp: { name: 'bookshelf', createServer: vi.fn() }
      })

    for (const backendResource of [
      'https://example.com/api',
      'https://example.com/api/',
      'https://EXAMPLE.com/api'
    ]) {
      expect(() => construct(backendResource)).not.toThrow()
    }
    // Declaring the base path a resource makes that backend this server.
    expect(() => construct('https://example.com/api', true)).toThrow(
      /basePathResource.*backend|backend.*basePathResource/
    )
  })

  it.each([
    { pathPrefix: '', endpoint: '/mcp', basePathResource: false },
    { pathPrefix: '/bookshelf', endpoint: '/mcp', basePathResource: false },
    { pathPrefix: '/bookshelf', endpoint: '', basePathResource: true }
  ])(
    'a client discovers an authorization server that publishes only RFC 8414 metadata, obtains a token and calls a tool (path prefix $pathPrefix, endpoint $endpoint)',
    async ({ pathPrefix, endpoint, basePathResource }) => {
      server = await serveOAuthHttpServer({
        pathPrefix,
        basePathResource,
        toolRegistry: tools,
        authorizationServer: { metadataDocuments: ['oauth-authorization-server'] }
      })
      const url = new URL(`${server.baseUrl}${endpoint}`)
      const provider = new PreRegisteredClient()

      await expect(
        new Client({ name: 'bookshelf-client', version: '1.0.0' }).connect(
          new StreamableHTTPClientTransport(url, { authProvider: provider })
        )
      ).rejects.toThrow(UnauthorizedError)
      const transport = new StreamableHTTPClientTransport(url, { authProvider: provider })
      await transport.finishAuth(provider.authorizationCode!)
      const client = new Client({ name: 'bookshelf-client', version: '1.0.0' })
      await client.connect(transport)
      const result = await client.callTool({ name: 'list_books', arguments: {} })

      expect(result.content).toEqual([{ type: 'text', text: 'Dune' }])
      // The OpenID Connect URL was asked and found nothing; the RFC 8414 document answered.
      const answered = (document: string) =>
        server!.authServer.metadataRequests
          .filter(({ path }) => path === `/.well-known/${document}`)
          .map(({ status }) => status)
      expect(answered('openid-configuration')).toContain(404)
      expect(answered('openid-configuration')).not.toContain(200)
      expect(answered('oauth-authorization-server')).toContain(200)
      await client.close()
    }
  )
})
