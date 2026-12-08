/**
 * Scope enforcement — which scopes an MCP request needs.
 *
 * Each operation declares the scopes it requires, next to its definition:
 *
 * - a tool: `static requiredScopes = ['tasks:write']` on its `BaseTool` subclass;
 * - a prompt: `static requiredScopes = ['books:read']` on its `BasePrompt` subclass;
 * - an app: `requiredScopes: ['books:read']` on its `AppDefinition`.
 *
 * A deployer turns enforcement on by handing the registries that hold those
 * definitions to `HttpServer` (OAuth mode), with the implications its
 * authorization server's scopes follow:
 *
 *   new HttpServer({
 *     oauth,
 *     mcp,
 *     scopes: {
 *       toolRegistry,
 *       promptRegistry,
 *       appRegistry,
 *       implications: { 'tasks:write': ['tasks:read'] }
 *     }
 *   })
 *
 * The server then reads the JSON-RPC body of each request on `/mcp`: a
 * `tools/call` needs the scopes of the named tool or app, a `prompts/get`
 * those of the named prompt, and every other method none. A request whose
 * token lacks them is refused with `403 insufficient_scope`; an operation
 * that declares no scope is callable by any valid token. See ADR 0019.
 */

import type { ScopeImplications } from '#src/oauth2/scopes.js'
import { resourceScopes } from '#src/oauth2/scopes.js'

import type { AppRegistry } from './apps/lib/registry.js'
import type { PromptRegistry } from './prompts/prompt-registry.js'
import type { ToolRegistry } from './tools/tool-registry.js'

export interface ScopeEnforcement {
  /** Tools whose `static requiredScopes` guard `tools/call`. */
  toolRegistry?: Pick<ToolRegistry, 'getRequiredScopes'>
  /** Prompts whose `static requiredScopes` guard `prompts/get`. */
  promptRegistry?: Pick<PromptRegistry, 'getPromptClass'>
  /** Apps whose `requiredScopes` guard a `tools/call` of their tool. */
  appRegistry?: Pick<AppRegistry, 'getApp'>
  /** Each broader scope mapped to the narrower scopes it satisfies; followed transitively. */
  implications?: ScopeImplications
}

interface JsonRpcMessage {
  method?: unknown
  params?: { name?: unknown }
}

export function requiredScopesForRequest(enforcement: ScopeEnforcement, body: unknown): string[] {
  const messages = (Array.isArray(body) ? body : [body]) as Array<JsonRpcMessage | null>
  return resourceScopes(messages.flatMap((message) => requiredScopesFor(enforcement, message)))
}

function requiredScopesFor(
  { toolRegistry, promptRegistry, appRegistry }: ScopeEnforcement,
  message: JsonRpcMessage | null
): readonly string[] {
  const name = message?.params?.name
  if (typeof name !== 'string') return []

  switch (message?.method) {
    case 'tools/call':
      return [
        ...(toolRegistry?.getRequiredScopes(name) ?? []),
        ...(appRegistry?.getApp(name)?.requiredScopes ?? [])
      ]
    case 'prompts/get':
      return promptRegistry?.getPromptClass(name)?.requiredScopes ?? []
    default:
      return []
  }
}
