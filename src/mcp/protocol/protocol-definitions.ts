/**
 * The protocol vocabulary the framework owns.
 *
 * Declared here, in the framework's own terms, and importing nothing. The
 * protocol seam (`./index.ts`) maps each type onto the MCP SDK's, and the
 * compiler checks that mapping there, so an SDK change that breaks it fails
 * the build in the seam.
 */

/** The fields of a `prompts/list` entry the framework fills. */
export interface PromptListing {
  name: string
  description?: string
  [key: string]: unknown
}

/** What `prompts/get` returns for one prompt. */
export interface PromptContent {
  description?: string
  messages: unknown[]
}

/** The parameters of a `completion/complete` request. */
export interface CompletionRequest {
  ref?: { type?: string; name?: string; uri?: string }
  argument?: { name?: string; value?: string }
}

export type CompletionResult = {
  completion: { values: string[]; total?: number; hasMore?: boolean }
}

/** What a client said about itself when it initialized a session. */
export interface ConnectedClient {
  name?: string
  version?: string
  capabilities?: {
    sampling?: object
    roots?: { listChanged?: boolean }
    experimental?: Record<string, object>
  }
}
