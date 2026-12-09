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
 * or a `completion/complete` of a prompt those of the named prompt. Every
 * other method the server answers is deliberately unguarded, each in a set
 * named for the reason (`CLASSIFIED_METHODS` lists them all). A request whose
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

import type { ScopeRegistries } from './tools/base-tool.js'
import type { ToolRegistry } from './tools/tool-registry.js'

export interface ScopeEnforcement extends ScopeRegistries {
  /** Tools whose `static requiredScopesFor` guard `tools/call`. */
  toolRegistry?: Pick<ToolRegistry, 'getRequiredScopes'>
  /** Each broader scope mapped to the narrower scopes it satisfies; followed transitively. */
  implications?: ScopeImplications
}

interface JsonRpcMessage {
  method?: unknown
  params?: { name?: unknown; arguments?: unknown; ref?: { type?: unknown; name?: unknown } }
}

export function requiredScopesForRequest(enforcement: ScopeEnforcement, body: unknown): string[] {
  const messages = (Array.isArray(body) ? body : [body]) as Array<JsonRpcMessage | null>
  return resourceScopes(messages.flatMap((message) => requiredScopesFor(enforcement, message)))
}

type GuardedMethod = (enforcement: ScopeEnforcement, message: JsonRpcMessage) => readonly string[]

const GUARDED_METHODS: ReadonlyMap<string, GuardedMethod> = new Map<string, GuardedMethod>([
  [
    'tools/call',
    ({ toolRegistry, promptRegistry, appRegistry }, message) => {
      const name = message.params?.name
      if (typeof name !== 'string') return []
      return [
        ...(toolRegistry?.getRequiredScopes(name, callArguments(message), {
          promptRegistry,
          appRegistry
        }) ?? []),
        ...(appRegistry?.getApp(name)?.requiredScopes ?? [])
      ]
    }
  ],
  [
    'prompts/get',
    ({ promptRegistry }, message) => {
      const name = message.params?.name
      return typeof name === 'string' ? promptScopes(promptRegistry, name) : []
    }
  ],
  [
    'completion/complete',
    ({ promptRegistry }, message) => {
      const ref = message.params?.ref
      return ref?.type === 'ref/prompt' && typeof ref.name === 'string'
        ? promptScopes(promptRegistry, ref.name)
        : []
    }
  ]
])

/**
 * The 2025-11-25 handshake and liveness check, and the log level a 2025-11-25
 * client sets for its own requests, carry no operation's content.
 */
const HANDSHAKE_METHODS = ['initialize', 'ping', 'logging/setLevel']

/**
 * Catalogues list names and descriptions, and `server/discover` the server's
 * capabilities and revisions; listing an operation is not using it.
 */
const CATALOGUE_METHODS = [
  'server/discover',
  'tools/list',
  'prompts/list',
  'resources/list',
  'resources/templates/list'
]

/**
 * A `subscriptions/listen` stream carries only list-change notifications,
 * and the framework publishes none.
 */
const SUBSCRIPTION_METHODS = ['subscriptions/listen']

/**
 * An app's UI resource is its static bundle, the same for every token; the
 * records it shows arrive through its tool's `tools/call`, which is guarded.
 */
const APP_UI_METHODS = ['resources/read']

/**
 * Every request method the server answers under either revision is
 * classified: guarded above, or unguarded for the reason its set names. A
 * retry of `tools/call` that carries the client's answers is judged like the
 * first call, by the tool it names. `requiredScopesForRequest` answers no
 * scopes for any other method, which the SDK refuses as not found.
 */
export const CLASSIFIED_METHODS: ReadonlySet<string> = new Set([
  ...GUARDED_METHODS.keys(),
  ...HANDSHAKE_METHODS,
  ...CATALOGUE_METHODS,
  ...SUBSCRIPTION_METHODS,
  ...APP_UI_METHODS
])

function requiredScopesFor(
  enforcement: ScopeEnforcement,
  message: JsonRpcMessage | null
): readonly string[] {
  const method = message?.method
  if (!message || typeof method !== 'string') return []
  return GUARDED_METHODS.get(method)?.(enforcement, message) ?? []
}

function promptScopes(
  promptRegistry: ScopeEnforcement['promptRegistry'],
  name: string
): readonly string[] {
  return promptRegistry?.getPromptClass(name)?.requiredScopes ?? []
}

function callArguments(message: JsonRpcMessage): Record<string, unknown> {
  const args = message?.params?.arguments
  return typeof args === 'object' && args !== null ? (args as Record<string, unknown>) : {}
}
