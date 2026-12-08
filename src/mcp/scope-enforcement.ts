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
 *
 * A prompt's scopes guard its content on every route that hands it out. A
 * tool whose call reads another operation's content states what that call
 * requires by overriding `static requiredScopesFor(args, registries)` on its
 * `BaseTool` subclass, which this module asks with the call's arguments and
 * the registries above: `get_prompt_guide` adds the scopes of the prompt
 * `guide_name` names, and `validate_form` and `get_form_summary` those of the
 * prompt bound to `model`.
 */

import type { ScopeImplications } from '#src/oauth2/scopes.js'
import { resourceScopes } from '#src/oauth2/scopes.js'

import type { AppRegistry } from './apps/lib/registry.js'
import type { PromptRegistry } from './prompts/prompt-registry.js'
import type { ToolRegistry } from './tools/tool-registry.js'

export interface ScopeEnforcement {
  /** Tools whose `static requiredScopesFor` guard `tools/call`. */
  toolRegistry?: Pick<ToolRegistry, 'getRequiredScopes'>
  /** Prompts whose `static requiredScopes` guard `prompts/get` and every tool that reads them. */
  promptRegistry?: Pick<PromptRegistry, 'getPromptClass' | 'getPromptClassByModel'>
  /** Apps whose `requiredScopes` guard a `tools/call` of their tool. */
  appRegistry?: Pick<AppRegistry, 'getApp'>
  /** Each broader scope mapped to the narrower scopes it satisfies; followed transitively. */
  implications?: ScopeImplications
}

/** The registries a tool's `static requiredScopesFor` reads to resolve what a call reaches. */
export type ScopeRegistries = Pick<ScopeEnforcement, 'promptRegistry' | 'appRegistry'>

interface JsonRpcMessage {
  method?: unknown
  params?: { name?: unknown; arguments?: unknown }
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
        ...(toolRegistry?.getRequiredScopes(name, callArguments(message), {
          promptRegistry,
          appRegistry
        }) ?? []),
        ...(appRegistry?.getApp(name)?.requiredScopes ?? [])
      ]
    case 'prompts/get':
      return promptRegistry?.getPromptClass(name)?.requiredScopes ?? []
    default:
      return []
  }
}

function callArguments(message: JsonRpcMessage | null): Record<string, unknown> {
  const args = message?.params?.arguments
  return typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {}
}
