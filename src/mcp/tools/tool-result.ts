import type { CallToolResult } from '#src/mcp/protocol/index.js'

export type { ToolAnnotations } from '#src/mcp/protocol/index.js'
export type { CallToolResult as ToolResult } from '#src/mcp/protocol/index.js'

export function textResult(text: string, meta?: Record<string, unknown>): CallToolResult {
  const result: CallToolResult = { content: [{ type: 'text', text }] }
  if (meta) result._meta = meta
  return result
}

export function textError(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}
