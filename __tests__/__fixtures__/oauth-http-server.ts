/**
 * A real `HttpServer` in OAuth mode on an HTTP listener, backed by the
 * in-process authorization server stub, for integration tests of what the
 * transport does with a token.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import type { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type { ToolFlowExtensionMap } from '#src/mcp/extensions/tool-flow.js'
import type { HttpExtensionMap } from '#src/mcp/extensions/types.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { OAuthService } from '#src/oauth2/service.js'

import {
  type AuthorizationServerStub,
  startAuthorizationServerStub
} from './authorization-server-stub.js'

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
  toolFlowExtensions
}: {
  pathPrefix?: string
  extensions?: HttpExtensionMap
  /** The tools every session serves, given the authorization server behind it; none by default. */
  toolRegistry?: (authServer: AuthorizationServerStub) => ToolRegistry
  /** The apps every session serves; none by default. */
  appRegistry?: AppRegistry
  toolFlowExtensions?: ToolFlowExtensionMap
} = {}): Promise<ServedOAuthHttpServer> {
  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const origin = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const baseUrl = `${origin}${pathPrefix}`
  const authServer = await startAuthorizationServerStub(`${baseUrl}/mcp`)
  const tools = toolRegistry(authServer)

  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    pathPrefix,
    oauth: new OAuthService({
      authServerUrl: authServer.url,
      clientId: 'bookshelf-server',
      clientSecret: 'secret',
      redirectUri: `${baseUrl}/oauth/callback`,
      scopes: 'books:read'
    }),
    mcp: {
      name: 'bookshelf',
      createServer: ({ sessionId, transport, getAccessToken }) =>
        createServer({
          name: 'bookshelf',
          version: '1.0.0',
          sessionId,
          transport,
          getAccessToken,
          toolRegistry: tools,
          appRegistry,
          toolFlowExtensions
        })
    },
    extensions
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

export function bearer(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` }
}
