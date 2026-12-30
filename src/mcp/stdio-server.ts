/**
 * StdioServer - Stdio server that hosts MCP endpoints
 *
 * Handles stdio transport concerns while delegating MCP server creation
 * to an injected factory. This decouples stdio transport from MCP server
 * configuration.
 *
 * For local development with tools like Claude Code or OpenCode that spawn
 * child processes.
 *
 * One connection serves revision 2026-07-28 or 2025-11-25, fixed by its
 * opening message: a client that negotiates 2026-07-28 is served on the
 * modern path, and a 2025-11-25 client's `initialize` as before. `start()`
 * builds one server before it serves the connection, so a configuration boot
 * validation refuses rejects `start()` (the protocol record).
 *
 * Authentication:
 *   Per MCP spec, STDIO transport SHOULD NOT use OAuth. Instead, credentials
 *   are retrieved from the environment via `accessToken` config parameter.
 *
 * @see https://modelcontextprotocol.io/specification/draft/basic/authorization
 */

import { type RequestStateSealing, serveStdioConnection } from '#src/mcp/protocol/index.js'
import type { McpServerHandle, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import * as logger from '#src/runtime/logger.js'

import { type RequestStateOptions, requestStateSealing } from './request-state.js'

interface McpConfig {
  name: string
  /** Builds the server that answers the connection. */
  createServer: (options: McpServerRequest) => McpServerHandle
}

interface StdioServerConfig {
  accessToken: string
  mcp: McpConfig
  /**
   * The key sealing the request state a tool hands the client when it asks
   * for input: `{ key }`, at least 32 random bytes (`openssl rand -base64 32`). Omitted, the process draws a
   * random key, which suits stdio: the one process serving the connection
   * receives every retry. See `src/mcp/request-state.ts`.
   *
   * @experimental Carries `RequestStateOptions`, which a minor release may change or remove. Its tier is declared in `src/stability-tiers.ts`.
   */
  requestState?: RequestStateOptions
}

export class StdioServer {
  private accessToken: string
  private mcp: McpConfig
  private sealing: RequestStateSealing

  constructor({ accessToken, mcp, requestState }: StdioServerConfig) {
    if (!accessToken) {
      throw new Error(
        'StdioServer requires accessToken from environment. ' +
          'Per MCP spec, STDIO transport should use environment credentials, not OAuth. ' +
          'Set the access token in your MCP client configuration.'
      )
    }

    this.accessToken = accessToken
    this.mcp = mcp
    this.sealing = requestStateSealing(requestState, { server: mcp.name, warnWithoutKey: false })
  }

  /** Get access token from environment */
  async getAccessToken(): Promise<string> {
    return this.accessToken
  }

  /**
   * Start the server. Rejects, before reading stdin, when the configuration
   * is refused.
   */
  async start(): Promise<void> {
    logger.info(`${this.mcp.name} (stdio) starting`, { service: this.mcp.name })

    const request = {
      transport: 'stdio',
      sessionId: undefined as never,
      getAccessToken: this.getAccessToken.bind(this)
    }
    await this.mcp.createServer({ ...request, era: 'modern', client: {} }).close()

    serveStdioConnection(
      ({ era, client }) => this.mcp.createServer({ ...request, era, client }),
      this.sealing
    )

    logger.info(`${this.mcp.name} (stdio) running`, { service: this.mcp.name })
  }
}
