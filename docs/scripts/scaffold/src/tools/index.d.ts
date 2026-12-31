// The scaffold's `src/tools/index.ts`, modelled for the guide fences marked
// check=scaffold: it mirrors `templates/advanced/src/tools/index.ts.ejs` in
// the mcp-rune-cli repository, rendered with domain, apps and OAuth enabled,
// and declares exactly what that file exports, typed as the template types
// it. Its `createApiClient` is a local of the function `createToolRegistry`,
// not of the module, so no fence has it in scope.

import type { DomainRegistry } from '@mcp-rune/mcp-rune/domain'
import type { PromptRegistry } from '@mcp-rune/mcp-rune/prompts'
import type { ModelsRegistry, ServerContext, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

export interface Profile {
  tools?: string[] | null
  toolsExclude?: string[] | null
}

export interface CreateToolRegistryDeps {
  logger: {
    info(message: string, meta?: Record<string, unknown>): void
    warn(message: string, meta?: Record<string, unknown>): void
    error(message: string, meta?: Record<string, unknown>): void
    debug(message: string, meta?: Record<string, unknown>): void
  }
  models: ModelsRegistry
  promptRegistry: PromptRegistry
  serverContext: ServerContext
  domainRegistry: DomainRegistry | null
  apiUrl: string
  profile: Profile
}

export declare function createToolRegistry(deps: CreateToolRegistryDeps): ToolRegistry

// ── Module-level locals: in scope only for a fence at this path ──

declare const ALL_TOOL_CLASSES: import('@mcp-rune/mcp-rune/tools').ToolClassMap
declare function selectToolClasses(
  profile: import('./index.js').Profile
): import('@mcp-rune/mcp-rune/tools').ToolClassMap
