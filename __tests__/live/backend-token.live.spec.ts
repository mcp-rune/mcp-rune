/**
 * Backend tokens against a real authorization server
 *
 * The end-to-end half of `__tests__/lib/mcp/backend-tokens.spec.ts`, run
 * against a live authorization server instead of the in-process stub: a tool
 * call reaches a backend that accepts only its own audience, with a token
 * exchanged for it (RFC 8693), and that backend refuses the token the client
 * presented. It proves the exchange request is one a real server accepts.
 *
 * Skipped unless `LIVE_AUTH_SERVER_URL` is set. The setup it expects, a
 * realm with an MCP server client allowed token exchange, a backend client
 * and a user who signs in with the password grant, is the owed live check of
 * issue #452. Environment:
 *
 * - `LIVE_AUTH_SERVER_URL`: the issuer, which serves OpenID Connect Discovery
 * - `LIVE_MCP_CLIENT_ID`, `LIVE_MCP_CLIENT_SECRET`: the MCP server's confidential client
 * - `LIVE_BACKEND_AUDIENCE`: the audience the exchange requests
 * - `LIVE_BACKEND_CLIENT_ID`, `LIVE_BACKEND_CLIENT_SECRET`: the backend's client, which introspects
 * - `LIVE_USER_CLIENT_ID`, `LIVE_USERNAME`, `LIVE_PASSWORD`: a public client and a user for the password grant
 * - `LIVE_MCP_PORT`: the port the MCP server listens on; its resource is `http://localhost:<port>/mcp`
 */

import type http from 'node:http'

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { type ApiClientFactory, ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { OAuthService } from '#src/oauth2/service.js'
import { configureLogging } from '#src/runtime/logger.js'

import { type BackendStub, digestOf, startBackendStub } from '../__fixtures__/backend-stub.js'
import { bearer, postModernRpc, rpcMessages } from '../__fixtures__/oauth-http-server.js'

const env = process.env

configureLogging({ level: 'error' })

class WhoAmITool extends BaseTool {
  override get name(): string {
    return 'who_am_i'
  }
  override get baseDescription(): string {
    return 'Name the reader the backend sees'
  }
  override get inputSchema(): Record<string, never> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult(JSON.stringify(await this.requireDataLayer().find('reader', 'me')))
  }
}

interface OpenIdConfiguration {
  token_endpoint: string
  introspection_endpoint: string
}

describe.skipIf(!env.LIVE_AUTH_SERVER_URL)(
  'backend tokens against a live authorization server',
  () => {
    const port = Number(env.LIVE_MCP_PORT ?? 4100)
    let metadata: OpenIdConfiguration
    let backend: BackendStub
    let listener: http.Server

    beforeAll(async () => {
      const issuer = env.LIVE_AUTH_SERVER_URL!
      metadata = (await (
        await fetch(`${issuer}/.well-known/openid-configuration`)
      ).json()) as OpenIdConfiguration
      backend = await startBackendStub({
        introspectionEndpoint: metadata.introspection_endpoint,
        audience: env.LIVE_BACKEND_AUDIENCE!,
        clientId: env.LIVE_BACKEND_CLIENT_ID!,
        clientSecret: env.LIVE_BACKEND_CLIENT_SECRET!
      })
      const tools = new ToolRegistry({
        models: {},
        toolClasses: { who_am_i: WhoAmITool },
        createApiClient: ((token: string) => ({ token })) as unknown as ApiClientFactory,
        dataLayer: ({ apiClient }) =>
          ({
            find: async () => {
              const { token } = apiClient as unknown as { token: string }
              const reply = await fetch(`${backend.url}/whoami`, { headers: bearer(token) })
              if (!reply.ok) throw new Error(`The backend answered ${reply.status}`)
              return reply.json()
            }
          }) as unknown as DataLayer
      })
      const baseUrl = `http://localhost:${port}`
      const httpServer = new HttpServer({
        port,
        baseUrl,
        oauth: new OAuthService({
          authServerUrl: issuer,
          clientId: env.LIVE_MCP_CLIENT_ID!,
          clientSecret: env.LIVE_MCP_CLIENT_SECRET!,
          redirectUri: `${baseUrl}/oauth/callback`,
          backend: { audience: env.LIVE_BACKEND_AUDIENCE! }
        }),
        mcp: {
          name: 'bookshelf',
          createServer: (options) =>
            createServer({ name: 'bookshelf', version: '1.0.0', ...options, toolRegistry: tools })
        }
      })
      listener = httpServer.app.listen(port)
      await new Promise((resolve) => listener.once('listening', resolve))
    })

    afterAll(async () => {
      listener?.closeAllConnections()
      await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
      await backend?.close()
    })

    async function userToken(): Promise<string> {
      const reply = await fetch(metadata.token_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'password',
          client_id: env.LIVE_USER_CLIENT_ID!,
          username: env.LIVE_USERNAME!,
          password: env.LIVE_PASSWORD!
        }).toString()
      })
      return ((await reply.json()) as { access_token: string }).access_token
    }

    it('a tool call reaches a backend that accepts only its own audience', async () => {
      const clientToken = await userToken()

      const [message] = await rpcMessages(
        await postModernRpc(
          `http://localhost:${port}/mcp`,
          'tools/call',
          { name: 'who_am_i', arguments: {} },
          bearer(clientToken)
        )
      )
      const result = message!.result as { content: Array<{ text: string }>; isError?: boolean }

      expect(result.isError).toBeUndefined()
      expect(backend.requests).toHaveLength(1)
      expect(backend.requests[0]).toMatchObject({ status: 200, sub: expect.any(String) })
      expect(backend.requests[0]!.tokenDigest).not.toBe(digestOf(clientToken))
    })

    it('the backend refuses the token the client presented', async () => {
      const reply = await fetch(`${backend.url}/whoami`, { headers: bearer(await userToken()) })

      expect(reply.status).toBe(401)
    })
  }
)
