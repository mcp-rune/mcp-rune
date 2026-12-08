import type { ToolResult } from '#src/mcp/protocol/protocol-definitions.js'

export type {
  AudioContent,
  BlobResourceContents,
  ContentAnnotations,
  EmbeddedResource,
  Icon,
  ImageContent,
  LoggingLevel,
  LoggingMessageNotification,
  ProgressNotification,
  ResourceLink,
  TextContent,
  TextResourceContents,
  ToolAnnotations,
  ToolContent,
  ToolNotification,
  ToolResult
} from '#src/mcp/protocol/protocol-definitions.js'

export function textResult(text: string, meta?: Record<string, unknown>): ToolResult {
  const result: ToolResult = { content: [{ type: 'text', text }] }
  if (meta) result._meta = meta
  return result
}

export function textError(text: string): ToolResult {
  return { content: [{ type: 'text', text }], isError: true }
}
