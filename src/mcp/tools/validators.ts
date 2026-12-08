/**
 * Boot-time tool-input-schema validator. Request-time validators
 * (filters, nested resources) live on `DataLayer`.
 */

import { serializeToolInputSchema } from '#src/mcp/protocol/index.js'

/**
 * Validate a tool's `inputSchema` field by running it through the SDK's
 * exact `tools/list` serialization pipeline. Catches schemas that would
 * crash the all-or-nothing `tools/list` response at registration time
 * rather than at first client request.
 */
export function validateToolInputSchema(toolName: string, inputSchema: unknown): void {
  try {
    serializeToolInputSchema(inputSchema)
  } catch (err) {
    throw new Error(`Tool "${toolName}" has an invalid inputSchema: ${(err as Error).message}`, {
      cause: err
    })
  }
}
