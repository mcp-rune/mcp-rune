/**
 * A client discovering where to authorize, from the 401 to a tool call
 *
 * Every MCP endpoint challenges an unauthenticated request with the URL of
 * its own Protected Resource Metadata, and the document there names as
 * `resource` the URL the client connected to (RFC 9728 §3.3): at the root,
 * and under a path prefix for both `${baseUrl}/mcp` and the base path itself.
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

import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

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

  it('under a path prefix the advertised resource is the URL the client connected to', async () => {
    // A prefix that itself ends in `/mcp` names its base path `…/mcp` too.
    for (const pathPrefix of ['/bookshelf', '/mcp']) {
      server = await serveOAuthHttpServer({ pathPrefix })
      const endpoints = [`${server.baseUrl}/mcp`, server.baseUrl]

      const advertised = []
      for (const endpoint of endpoints) {
        const challenge = await postRpc(endpoint, 'initialize', initializeParams)
        const resourceMetadata = /resource_metadata="([^"]+)"/.exec(
          challenge.headers.get('www-authenticate') ?? ''
        )![1]!
        const reply = await fetch(resourceMetadata)
        advertised.push({
          endpoint,
          status: reply.status,
          resource: reply.ok ? (await reply.json()).resource : undefined
        })
      }

      expect(advertised).toEqual(
        endpoints.map((endpoint) => ({ endpoint, status: 200, resource: endpoint }))
      )
      await server.close()
      server = null
    }
  })

  it.each([
    { pathPrefix: '', endpoint: '/mcp' },
    { pathPrefix: '/bookshelf', endpoint: '/mcp' },
    { pathPrefix: '/bookshelf', endpoint: '' }
  ])(
    'a client discovers an authorization server that publishes only RFC 8414 metadata, obtains a token and calls a tool (path prefix $pathPrefix, endpoint $endpoint)',
    async ({ pathPrefix, endpoint }) => {
      server = await serveOAuthHttpServer({
        pathPrefix,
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
