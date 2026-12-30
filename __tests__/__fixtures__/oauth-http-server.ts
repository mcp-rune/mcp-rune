/**
 * A real `HttpServer` in OAuth mode on an HTTP listener, backed by the
 * in-process authorization server stub, for integration tests of what the
 * transport does with a token. Its tools obtain their backend token by token
 * exchange for `BACKEND_RESOURCE`, which the stub accepts as a target, as it
 * does `BACKEND_AUDIENCE`, unless the test supplies another way.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import type { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type { ToolFlowExtensionMap } from '#src/mcp/extensions/tool-flow.js'
import type { HttpExtensionMap } from '#src/mcp/extensions/types.js'
import { HttpServer } from '#src/mcp/http-server.js'
import type { CacheHint, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import type { RequestStateOptions } from '#src/mcp/request-state.js'
import type { ScopeEnforcement } from '#src/mcp/scope-enforcement.js'
import { createServer } from '#src/mcp/server-factory.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { type BackendTokenTarget, OAuthService } from '#src/oauth2/service.js'

import {
  type AuthorizationServerStub,
  type AuthorizationServerStubOptions,
  startAuthorizationServerStub,
  TOKEN_EXCHANGE_GRANT
} from './authorization-server-stub.js'

export const BACKEND_RESOURCE = 'https://api.bookshelf.example/'
export const BACKEND_AUDIENCE = 'bookshelf-api'
export const MCP_CLIENT_ID = 'bookshelf-server'
export const MCP_CLIENT_SECRET = 'secret'

export interface ServedOAuthHttpServer {
  /** The server's public base URL, path prefix included. */
  baseUrl: string
  /** The origin the listener answers on. */
  origin: string
  pathPrefix: string
  httpServer: HttpServer
  authServer: AuthorizationServerStub
  close(): Promise<void>
}

export async function serveOAuthHttpServer({
  pathPrefix = '',
  extensions,
  toolRegistry = () => new ToolRegistry({ models: {}, toolClasses: {} }),
  appRegistry,
  toolFlowExtensions,
  cache,
  scopes,
  requestState,
  served,
  backend = { resource: BACKEND_RESOURCE },
  backendToken,
  authorizationServer = {},
  resourceUri,
  basePathResource
}: {
  pathPrefix?: string
  extensions?: HttpExtensionMap
  /** The tools every request is served, given the authorization server behind it; none by default. */
  toolRegistry?: (authServer: AuthorizationServerStub) => ToolRegistry
  /** The apps every request is served; none by default. */
  appRegistry?: AppRegistry
  toolFlowExtensions?: ToolFlowExtensionMap
  /** The cache hints every request's server is built with; the framework's defaults when absent. */
  cache?: CacheHint
  /** Scope enforcement over the tools served, given them; none by default. */
  scopes?: (tools: ToolRegistry) => ScopeEnforcement
  /** The key sealing request state; a per-process key by default. */
  requestState?: RequestStateOptions
  /** Told of every server built for a request, with what the transport passed it. */
  served?: (request: McpServerRequest) => void
  /** The target tools' backend tokens are exchanged for; `BACKEND_RESOURCE` by default, `null` for none. */
  backend?: BackendTokenTarget | null
  /** The deployer's own way to obtain a backend token, in place of token exchange. */
  backendToken?: (request: { token: string; principal: string }) => Promise<string>
  /** How the authorization server stub is started; its backends are always the two above. */
  authorizationServer?: Omit<AuthorizationServerStubOptions, 'backends'>
  /** `oauth`'s explicit `resourceUri`, built from the base URL; `${baseUrl}/mcp` by default. */
  resourceUri?: (baseUrl: string) => string
  /** `HttpServer`'s `basePathResource` option. */
  basePathResource?: boolean
} = {}): Promise<ServedOAuthHttpServer> {
  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const origin = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const baseUrl = `${origin}${pathPrefix}`
  const authServer = await startAuthorizationServerStub(`${baseUrl}/mcp`, {
    ...authorizationServer,
    backends: [BACKEND_RESOURCE, BACKEND_AUDIENCE]
  })
  authServer.registerClient(MCP_CLIENT_ID, MCP_CLIENT_SECRET, 'books:read books:write', [
    TOKEN_EXCHANGE_GRANT
  ])
  const tools = toolRegistry(authServer)

  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    pathPrefix,
    oauth: new OAuthService({
      authServerUrl: authServer.url,
      clientId: MCP_CLIENT_ID,
      clientSecret: MCP_CLIENT_SECRET,
      redirectUri: `${baseUrl}/oauth/callback`,
      scopes: 'books:read',
      ...(resourceUri && { resourceUri: resourceUri(baseUrl) }),
      ...(backend && !backendToken && { backend })
    }),
    ...(basePathResource !== undefined && { basePathResource }),
    ...(backendToken && { backendToken }),
    mcp: {
      name: 'bookshelf',
      createServer: (options) => {
        served?.(options)
        return createServer({
          name: 'bookshelf',
          version: '1.0.0',
          ...options,
          toolRegistry: tools,
          appRegistry,
          toolFlowExtensions,
          ...(cache && { cache })
        })
      }
    },
    extensions,
    ...(scopes && { scopes: scopes(tools) }),
    ...(requestState && { requestState })
  })
  listener.on('request', httpServer.app)

  return {
    baseUrl,
    origin,
    pathPrefix,
    httpServer,
    authServer,
    close: async () => {
      listener.closeAllConnections()
      await new Promise<void>((resolve) => listener.close(() => resolve()))
      await authServer.close()
    }
  }
}

export function postRpc(
  url: string,
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...headers
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })
}

export const MODERN_REVISION = '2026-07-28'

/**
 * POST one revision 2026-07-28 request: the per-request envelope in `_meta`,
 * and the `MCP-Protocol-Version`, `Mcp-Method` and, for a named operation,
 * `Mcp-Name` headers that must agree with it (the tool's or prompt's name, or
 * the resource's URI). `headers` are sent over them.
 */
export function postModernRpc(
  url: string,
  method: string,
  params: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<Response> {
  const named = params.name ?? params.uri
  const name = typeof named === 'string' ? named : undefined
  return postRpc(
    url,
    method,
    {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': MODERN_REVISION,
        'io.modelcontextprotocol/clientInfo': { name: 'curl', version: '8.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
        ...(params._meta as Record<string, unknown> | undefined)
      }
    },
    {
      'mcp-protocol-version': MODERN_REVISION,
      'mcp-method': method,
      ...(name !== undefined && { 'mcp-name': name }),
      ...headers
    }
  )
}

/** The JSON-RPC messages of a reply, whether it came as a JSON body or an SSE stream. */
export async function rpcMessages(reply: Response): Promise<Array<Record<string, unknown>>> {
  const text = await reply.text()
  if (!reply.headers.get('content-type')?.includes('text/event-stream')) {
    return [JSON.parse(text)].flat()
  }
  return text
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice('data:'.length)))
}

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` }
}
