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
 * validation refuses rejects `start()` (ADR 0021).
 *
 * Authentication:
 *   Per MCP spec, STDIO transport SHOULD NOT use OAuth. Instead, credentials
 *   are retrieved from the environment via `accessToken` config parameter.
 *
 * @see https://modelcontextprotocol.io/specification/draft/basic/authorization
 */

import { serveStdioConnection } from '#src/mcp/protocol/index.js'
import type { McpServerHandle, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import * as logger from '#src/runtime/logger.js'

interface McpConfig {
  name: string
  /** Builds the server that answers the connection. */
  createServer: (options: McpServerRequest) => McpServerHandle
}

interface StdioServerConfig {
  accessToken: string
  mcp: McpConfig
}

export class StdioServer {
  private accessToken: string
  private mcp: McpConfig

  constructor({ accessToken, mcp }: StdioServerConfig) {
    if (!accessToken) {
      throw new Error(
        'StdioServer requires accessToken from environment. ' +
          'Per MCP spec, STDIO transport should use environment credentials, not OAuth. ' +
          'Set the access token in your MCP client configuration.'
      )
    }

    this.accessToken = accessToken
    this.mcp = mcp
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

    serveStdioConnection(({ era, client }) => this.mcp.createServer({ ...request, era, client }))

    logger.info(`${this.mcp.name} (stdio) running`, { service: this.mcp.name })
  }
}
