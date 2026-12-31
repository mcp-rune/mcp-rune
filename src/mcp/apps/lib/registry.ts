/**
 * Generic MCP Apps Registry
 *
 * Manages MCP App registrations -- each app provides a UI resource
 * and optional tool metadata for the MCP Apps extension protocol.
 *
 * Registers through the protocol seam (`src/mcp/protocol/index.ts`), whose
 * app helpers manage capabilities and normalize the `_meta.ui` metadata.
 *
 * Data access comes from the server, not from this registry's options. Apps
 * that declare `needsAuth: true` receive `context.dataLayer`, built per call
 * by the `createDataLayer` option of `registerTools`. `createServer` passes
 * `ToolRegistry.createDataLayer` there, so apps read and write through the
 * same `DataLayer` the tools use: the `ToolRegistry`'s `createApiClient`,
 * `dataLayer` factory, `namespace`, `defaultConvention`, `apiExtensions`,
 * `searchGroups` and `defaultShaper` configure both. To back the apps with
 * a different adapter, configure it on the `ToolRegistry`.
 *
 * The registry holds the selection store, built once with it and handed to
 * every app tool as `context.selectionStore`, beside the caller's
 * `context.principal`. Over HTTP the principal is the one the request
 * authenticated as, read from the request scope, so no `createServer`
 * callback can drop it; elsewhere it is the `principal` passed to
 * `registerTools`.
 * Selections therefore outlive the server build that stored them. A deployer
 * running several nodes passes a `SelectionStore` over shared storage as the
 * `selectionStore` option; see `selection-store.ts` for the rules it keeps.
 *
 * Whether the host renders views reaches the registry as the `rendersViews`
 * option of `registerTools`, which `createServer` passes from its `client`
 * (the apps record). A host known not to render them is listed no tool a
 * model cannot see, nor an app whose definition sets
 * `listedWithoutViews: false`; a call to one is still served, since on
 * 2026-07-28 a host declares its capabilities per request and one that
 * renders views may leave the Apps extension off the calls its view makes.
 * Every handler's context carries `rendersViews`, so an app words its result
 * for what the user saw.
 *
 * An app whose result a view renders declares the shape of that data as its
 * `outputSchema` and returns it in `structuredContent`, with a summary for
 * the model first in `content`. The registry declares the schema to a host
 * that renders views or may, and to a host known not to it lists the tool
 * without one and turns each result into text: the JSON of the structured
 * content first, then the summary, since that host shows no view and the
 * model presents the records itself.
 *
 * Given the scopes a caller's token grants (`grantedScopes`, which
 * `createServer` passes when `HttpServer` filters lists by scope), only the
 * apps whose `requiredScopes` they satisfy have their tool registered, and
 * only the views one of those apps serves are registered as resources.
 *
 * What a view loads, and how the host frames it, is the app's `ui` policy,
 * served on the `resources/read` content item.
 *
 * What the registry serves from an app, its tool registration, its input
 * schema, its view registration and its view's HTML, is derived the first
 * time a request needs it and kept for the life of the registry, not derived
 * per server build. An app's `getHtml` is therefore called once per registry
 * for each registration of the app (once more after the app is registered
 * again), and its first answer is served to every caller: a view that varies per
 * request carries what varies in its tool result, and one per tenant is
 * served by an `AppRegistry` per tenant (see `getHtml`).
 *
 * To change an app, register it again with `registerApp`, under the same tool
 * name, even an app changed in place: that drops the tool and view
 * registrations derived from every app, and the HTML kept for the view the
 * app serves now or served before, not the other apps' views; every server
 * built afterwards lists the app as it then is, validates a
 * call's arguments against its input shape as it then is, and serves its
 * view as `getHtml` then answers. The start-up checks `createServer` runs on
 * a set of registries (apps sharing a view with different `ui` policies,
 * search groups the `ToolRegistry` does not route) ran once, on its first
 * build, and are not run again. A server built before the re-registration
 * keeps serving what it was built with: its tool registrations, and the view
 * of the app it was built with. It re-derives on each read only the view of
 * an app registered again after it was built, calling that app's `getHtml`
 * on each read, and never keeps it for a later server nor reads what a later
 * server kept; every other view it reads from what is kept. An app changed
 * in place and not registered again keeps the input shape it was registered
 * with and every registration already derived from it, while a facet set
 * derived for the first time after the change, such as a caller with other
 * scopes, reads its current description and title.
 */

import { createAnalysisLayerFactory } from '#src/mcp/analysis-layer/analysis-layer.js'
import { errorMeta } from '#src/mcp/apps/lib/helpers.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import {
  createModelLayerFactory,
  type ModelLayerFactory
} from '#src/mcp/model-layer/model-layer.js'
import type { KindDescriptor, KindRenderHint } from '#src/mcp/models/kinds/index.js'
import { registerKind } from '#src/mcp/models/kinds/index.js'
import type { ModelsRegistry } from '#src/mcp/models/model-definitions.js'
import {
  APP_RESOURCE_MIME_TYPE,
  type AppResourceContents,
  type AppResourceRegistration,
  type AppToolCallExtra,
  type AppToolRegistration,
  assertServerHandle,
  DEFAULT_CACHE_TTL_MS,
  registerAppResource,
  registerAppTool
} from '#src/mcp/protocol/index.js'
import type {
  AppResourcePolicy,
  JsonSchema,
  McpServerHandle
} from '#src/mcp/protocol/protocol-definitions.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { grantsAll } from '#src/oauth2/scopes.js'
import * as logger from '#src/runtime/logger.js'
import { getPrincipal } from '#src/runtime/request-context.js'

import type { AppToolContext, FormSubmitMode } from './app-shared-entities.js'
import { BoundedMemo } from './bounded-memo.js'
import { InMemorySelectionStore, type SelectionStore } from './selection-store.js'
import { refuseToolRegistryOptions } from './tool-registry-options.js'

/**
 * How many distinct sets of request facets an app registry keeps the tool
 * registrations, and apart from them the view registrations, of: a facet set
 * is whether the host renders views, the scopes the caller is granted and,
 * for views, the lifetime they are served with. Callers
 * share a handful of scope sets in practice; past the bound, the set used
 * least recently is derived again when next needed.
 */
export const APP_PLANS_PER_REGISTRY = 64

/** One app tool as a caller with given facets is served it. */
interface ToolPlanEntry {
  app: AppDefinition
  registration: AppToolRegistration
}

/** One view as a caller with given facets is served it. */
interface ResourcePlanEntry {
  app: AppDefinition
  resourceUri: string
  registration: AppResourceRegistration
  read: () => AppResourceContents
}

/** What a derived registration depends on, as the key it is kept by. */
interface PlanFacets {
  rendersViews?: boolean | undefined
  grantedScopes?: readonly string[] | undefined
  ttlMs?: number
}

/**
 * The key a plan is kept by: every facet it depends on, the granted scopes
 * as a sorted set, so callers granted the same scopes share it and no others.
 * A view's cache scope is not a facet of its own: it is `private` exactly
 * when scopes are granted, which the key holds as a list where it holds
 * `null` otherwise, so two requests served under different cache scopes
 * never share a key. A cache scope set any other way would join the key.
 */
function planKey({ rendersViews, grantedScopes, ttlMs }: PlanFacets): string {
  return JSON.stringify([
    rendersViews ?? null,
    grantedScopes ? [...new Set(grantedScopes)].sort() : null,
    ttlMs ?? null
  ])
}

export type { FormSubmitMode } from './app-shared-entities.js'

/**
 * Who a tool is for: the model, a view (the app's own iframe), or both. A
 * tool the model cannot see is listed only to a host that renders views,
 * and a call to it is served to any request.
 */
export type AppVisibility = 'model' | 'app'

export interface AppDefinition {
  /**
   * The `ui://` resource the app's view is served as, e.g.
   * `ui://bookshelf/booking-calendar`. Any other URI is refused when the app
   * is registered, since a host renders a view only from a `ui://` resource.
   */
  resourceUri?: string
  toolName?: string
  needsAuth?: boolean
  /**
   * OAuth scopes a token must hold to call this app's tool, e.g. `['books:read']`.
   * Enforced by `HttpServer` when its `scopes` option is given this app's
   * registry (see `src/mcp/scope-enforcement.ts`). The bundled apps take
   * theirs from the `requiredScopes` option of `createDefaultAppRegistry`.
   * Default: none.
   */
  requiredScopes?: readonly string[]
  /** Who the tool is for; default `['model', 'app']`. */
  visibility?: AppVisibility[]
  /**
   * `false` for an app that exists only to collect input in a view, such as
   * a picker or a form: it is not listed to a host known not to render
   * views, where a data tool reaches the same outcome. Default: listed.
   */
  listedWithoutViews?: boolean
  /**
   * Names of the search groups this app's tool searches through
   * `dataLayer.groupSearchNormalized`. `createServer` throws unless the
   * `ToolRegistry`'s `searchGroups` routes each one.
   */
  searchGroups?: readonly string[]
  name: string
  /** The app tool's title in `tools/list`. Default: `name`. */
  title?: string
  description: string
  toolDescription?: string
  /**
   * The tool description listed to a host known not to render views, for an
   * app whose `toolDescription` describes its view: what the tool does and
   * answers there, with no view to speak of. Default: `toolDescription`.
   */
  toolDescriptionWithoutViews?: string
  toolInputSchema?: Record<string, unknown>
  /**
   * The data the app's view renders, as a JSON Schema whose root is an
   * object. Declared, every complete result carries that data in
   * `structuredContent`, validating against this schema, and a summary for
   * the model first in `content`; an error result sets `isError`, since the
   * SDK refuses a complete result without valid structured content. A host
   * known not to render views is listed the tool without the schema and gets
   * each result as text: the structured content's JSON, then the summary.
   * Default: none, and the result is passed on as the app returns it.
   */
  outputSchema?: JsonSchema
  /**
   * Tool annotations forwarded to registerAppTool. An app that changes
   * nothing advertises `readOnlyHint: true`, so a host may offer it in a
   * lower-risk permission tier; one that stores, selects, collects or
   * changes anything sets `readOnlyHint: false`, and `destructiveHint: false`
   * only when it merely adds. A hint left out is listed with the value MCP
   * gives it by default, `readOnlyHint: false` and `destructiveHint: true`,
   * so a host never approves an unhinted app as a read.
   */
  annotations?: {
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
    [key: string]: unknown
  }
  /**
   * The tool's handler: `args` as `toolInputSchema` validated them, and the
   * call's `AppToolContext`.
   */
  handleToolCall?(args: Record<string, unknown>, context: AppToolContext): Promise<ToolResult>
  /**
   * The app's view, served as its `ui://` resource. It is called once per
   * registry for each registration of the app, on the first `resources/read`
   * of the view, and what it returns is served to every later caller, with
   * the theme and kind renderers injected, until the app is registered again,
   * after which it is called once more; a server built before that
   * re-registration calls the earlier app's `getHtml` on each of its reads of
   * the view. A `getHtml` that answers
   * differently per request, per tenant or after a development rebuild has
   * its first answer served to everyone. What varies per request belongs in
   * the tool result the view reads; a view per tenant needs an `AppRegistry`
   * per tenant, handed to `createServer` by the factory serving that tenant;
   * a rebuilt view is served after a restart, or after `registerApp` with
   * the app. It must be the same for every caller in any case:
   * `resources/read` marks it `public`, so a shared cache may hand it to any
   * caller, unless views are filtered by the caller's scopes.
   */
  getHtml?: () => string
  /**
   * What the view declares to the host: the origins it loads from (`csp`),
   * the permissions it asks for, whether it wants a border, and a dedicated
   * origin (`domain`, in the format each host documents). Served on the
   * `resources/read` content item as `_meta.ui`. A host blocks every origin
   * the policy does not name, so it must cover everything the view loads.
   * Apps sharing a `resourceUri` share its view and its policy: one of them
   * may declare it, or each the same one; `createServer` refuses at
   * start-up apps sharing a view that declare different policies.
   */
  ui?: AppResourcePolicy
}

/**
 * Per-deployment theming applied to every app's bundled HTML at serve time.
 * Both fields are optional and additive: `cssVariables` writes a `:root { … }`
 * block, `css` is appended verbatim. Variable names should match the tokens
 * defined in `src/mcp/apps/shared/base.css` (e.g. `--acc`, `--acc-tint`,
 * `--ink`, `--surface`, `--line-2`, `--radius-md`).
 */
export interface ThemeOverrides {
  cssVariables?: Record<string, string>
  css?: string
}

/**
 * Deployer-facing kind extension — one entry per custom or overridden kind,
 * keyed by `"kind"` or `"kind:format"` (the same convention as `getKind`).
 *
 * Everything kind-definitional (parse, serialize, describe, validate, label,
 * htmlInputType, promptType, …) is registered with `src/mcp/models/kinds/` at
 * `AppRegistry` construction time and runs server-side. Only `render` flows
 * into the iframe via a `<script>` tag — the runtime in
 * `kind-renderers.runtime.ts` compiles the hint into a DOM renderer through
 * a closed allowlist of operations (template, Intl locale, badge variant),
 * so the channel stays CSP-safe.
 *
 * This is the single extension path. There is no parallel iframe-only
 * descriptor; if you want to influence form behavior, put it in the
 * descriptor half.
 */
export interface KindExtension extends Partial<KindDescriptor> {
  render?: KindRenderHint
}

interface RegistryOptions {
  /**
   * Models registry backing `context.modelLayer` and `context.analysisLayer`.
   * Data access does not read it: `context.dataLayer` carries the models the
   * `ToolRegistry` was built with.
   */
  models?: ModelsRegistry
  /**
   * SVG data URI for the h1::before header icon. Kept as a top-level option
   * because it is the common case; equivalent to setting
   * `themeOverrides.cssVariables['--header-icon']` to `url("…")`.
   */
  headerIcon?: string
  /** Per-deployment CSS variable + raw-CSS overrides applied to every app. */
  themeOverrides?: ThemeOverrides
  /**
   * Deployer-defined kinds, keyed by `"kind"` or `"kind:format"`. Each entry
   * is a `Partial<KindDescriptor>` (parse, validate, label, …) plus an
   * optional `render` hint for the iframe. AppRegistry registers the
   * descriptor half with `src/mcp/models/kinds/` at construction time and
   * serializes `render` into a CSP-safe `<script>` block consumed by
   * `kind-renderers.runtime.ts`.
   *
   * Boot validation runs after construction (`createDefaultAppRegistry`
   * validates its declarations itself; `createServer` validates the tool
   * registry's), so deployer-defined kinds are registered by the time
   * model attribute types are checked.
   */
  kinds?: Record<string, KindExtension>
  /**
   * Where the selection tools keep selections, for the life of the process.
   * Defaults to an `InMemorySelectionStore`; pass one over shared storage
   * when several nodes serve the same clients.
   */
  selectionStore?: SelectionStore
}

interface RegisterToolsOptions {
  /**
   * Builds the authenticated `DataLayer` for one app call, handed to apps
   * that declare `needsAuth: true` as `context.dataLayer`. `createServer`
   * passes `(signal) => toolRegistry.createDataLayer(getAccessToken, { signal })`.
   * `signal` is the call's abort signal, aborted when the client cancels
   * the call or disconnects, so the data layer stops a read. When omitted,
   * those apps run without `context.dataLayer`.
   */
  createDataLayer?: (signal?: AbortSignal) => Promise<DataLayer>
  /**
   * The caller the stores partition by, handed to apps as
   * `context.principal` when the request scope names none: the principal an
   * HTTP request authenticated as always wins. Absent in token mode and over
   * stdio, where one caller is served.
   */
  principal?: string
  /**
   * Extra context values to merge into every app tool handler's context
   * object. Populated by `ToolFlowExtension.provideContext(...)` and threaded
   * through the server factory.
   */
  extraContext?: Record<string, unknown>
  /**
   * Whether the host renders views, handed to every app as
   * `context.rendersViews`. `false` leaves out of `tools/list` every tool
   * whose visibility lacks `model` and every app with
   * `listedWithoutViews: false`, and still serves a call to them; absent,
   * the host's support is unknown and every tool is listed. `createServer`
   * passes `client.rendersViews`.
   */
  rendersViews?: boolean
  /**
   * The scopes the caller's token grants, expanded by their implications:
   * only the apps whose `requiredScopes` they satisfy are registered. Absent,
   * every app is. `createServer` passes its `grantedScopes`.
   */
  grantedScopes?: readonly string[]
}

interface RegisterResourcesOptions {
  /** Milliseconds a 2026-07-28 client may reuse a view; five minutes by default. */
  ttlMs?: number
  /**
   * The scopes the caller's token grants, expanded by their implications:
   * only the views of apps whose `requiredScopes` they satisfy are
   * registered, and a read of one is `private`, since whether a caller may
   * read it depends on its token. Absent, every view is registered and read
   * `public`.
   */
  grantedScopes?: readonly string[]
}

/** Registry of MCP Apps for any server. Provides tool and resource registration to the server factory. */
export class AppRegistry {
  private _apps = new Map<string, AppDefinition>()
  private _models: ModelsRegistry
  private _modelLayer: ModelLayerFactory
  private _headerIcon?: string
  private _themeOverrides?: ThemeOverrides
  private _kindRenderHints: Record<string, KindRenderHint> = {}
  private _formSubmitMode: FormSubmitMode = 'direct'
  private _selectionStore: SelectionStore
  /** Tool registrations, by the facets of the requests they serve. */
  private _toolPlans = new BoundedMemo<string, ToolPlanEntry[]>(APP_PLANS_PER_REGISTRY)
  /** Resource registrations, by the facets of the requests they serve. */
  private _resourcePlans = new BoundedMemo<string, ResourcePlanEntry[]>(APP_PLANS_PER_REGISTRY)
  /** Each view as served, by its resource URI, for the servers of its current generation. */
  private _views = new Map<string, string>()
  /**
   * Each view's generation, by its resource URI: how many times an app
   * serving it, before or after, was registered after construction. A plan
   * records each view's generation as it was derived, and only a plan holding
   * the current one reads or fills `_views` for that view, so a server built
   * before an app was registered again neither serves the view kept for the
   * new app nor puts its own back, and the views of the other apps stay kept.
   */
  private _viewGenerations = new Map<string, number>()
  /**
   * Each app's input shape as it was when the app was registered, by tool
   * name: a copy, so the protocol seam, which keeps a schema by its shape
   * object, builds a new one for an app registered again, even when its
   * `toolInputSchema` was changed in place.
   */
  private _inputShapes = new Map<string, Record<string, unknown>>()

  constructor(apps: AppDefinition[] = [], options: RegistryOptions = {}) {
    refuseToolRegistryOptions('AppRegistry', options)
    const { models, headerIcon, themeOverrides, kinds, selectionStore } = options
    this._models = models ?? {}
    this._selectionStore = selectionStore ?? new InMemorySelectionStore()
    this._headerIcon = headerIcon
    this._themeOverrides = themeOverrides

    if (kinds) {
      for (const [extKey, extension] of Object.entries(kinds)) {
        const { render, ...descriptor } = extension
        const sep = extKey.indexOf(':')
        const kind = sep === -1 ? extKey : extKey.slice(0, sep)
        const format = sep === -1 ? undefined : extKey.slice(sep + 1)
        if (Object.keys(descriptor).length > 0) {
          registerKind(kind, descriptor, format ? { format } : {})
        }
        if (render) {
          this._kindRenderHints[extKey] = render
        }
      }
    }

    // Per-model-bound ModelLayer factory. Stateless w.r.t. auth and shared
    // across every app invocation — the AnalysisLayer counterpart is built
    // per-request below because it carries the request-scoped DataLayer.
    this._modelLayer = createModelLayerFactory(this._models)

    for (const app of apps) {
      refuseResourceUri(app)
      if (app.toolName) this.keep(app as AppDefinition & { toolName: string })
    }
  }

  get size(): number {
    return this._apps.size
  }

  /**
   * The registered app tool names, or, given `grantedScopes`, those of the
   * apps they satisfy. Used by the workflow renderer to generate dynamic tool
   * exclusion warnings.
   */
  getToolNames(grantedScopes?: readonly string[]): string[] {
    return [...this._apps.entries()]
      .filter(([, app]) => granted(app, grantedScopes))
      .map(([toolName]) => toolName)
  }

  /**
   * Register an additional app at runtime (e.g. from a `ToolFlowExtension`),
   * or an app again under its tool name, to replace it or to take a change
   * made to it in place. The tool and view registrations derived from the
   * apps, and the HTML kept for the view this app serves, are dropped, so
   * every server built afterwards lists each app, validates a call's
   * arguments and serves its view as the app now is; `createServer`'s
   * start-up checks are not run again, and a server built before keeps what
   * it was built with (the file-level doc says what each serves).
   * Returns the registry to allow chaining.
   *
   * Apps must declare a `toolName` to be registerable; resource-only apps
   * (no tool surface) are not supported via this entry point.
   */
  registerApp(app: AppDefinition): this {
    if (!app.toolName) {
      throw new Error('AppRegistry.registerApp: AppDefinition.toolName is required')
    }
    refuseResourceUri(app)
    if (this._apps.has(app.toolName)) {
      // Deliberate wrapping (getApp + re-register) is supported, but a silent
      // clobber usually means two contributors picked the same tool name.
      logger.warn(
        `AppRegistry.registerApp: overwriting already-registered app "${app.toolName}". ` +
          `If this is a deliberate wrap via getApp(), ignore; otherwise two apps share a tool name.`,
        { service: 'mcp-app', app: app.toolName }
      )
    }
    const replaced = this._apps.get(app.toolName)
    this.keep(app as AppDefinition & { toolName: string })
    // What was derived from the earlier apps no longer holds, and of the views
    // only those the app serves now or served before.
    this._toolPlans.clear()
    this._resourcePlans.clear()
    for (const uri of new Set([replaced?.resourceUri, app.resourceUri])) {
      if (uri === undefined) continue
      this._views.delete(uri)
      this._viewGenerations.set(uri, this.viewGeneration(uri) + 1)
    }
    return this
  }

  /** Keep `app` under its tool name, with a copy of its input shape as it is now. */
  private keep(app: AppDefinition & { toolName: string }): void {
    this._apps.set(app.toolName, app)
    if (app.toolInputSchema) this._inputShapes.set(app.toolName, { ...app.toolInputSchema })
    else this._inputShapes.delete(app.toolName)
  }

  /** The search groups each app searches, keyed by its tool name. */
  getSearchGroups(): Record<string, readonly string[]> {
    const groups: Record<string, readonly string[]> = {}
    for (const [toolName, app] of this._apps) {
      if (app.searchGroups?.length) groups[toolName] = app.searchGroups
    }
    return groups
  }

  /**
   * Each pair of apps that share a view but declare different `ui`
   * policies, the first app to declare one paired with each that differs
   * from it. Empty when every view has one policy.
   */
  getViewPolicyConflicts(): Array<{ resourceUri: string; toolNames: [string, string] }> {
    const declared = new Map<string, { toolName: string; policy: string }>()
    const conflicts: Array<{ resourceUri: string; toolNames: [string, string] }> = []
    for (const [toolName, app] of this._apps) {
      if (!app.resourceUri || !app.ui) continue
      const policy = canonicalJson(app.ui)
      const first = declared.get(app.resourceUri)
      if (!first) declared.set(app.resourceUri, { toolName, policy })
      else if (first.policy !== policy) {
        conflicts.push({ resourceUri: app.resourceUri, toolNames: [first.toolName, toolName] })
      }
    }
    return conflicts
  }

  /** Look up a registered app by tool name. */
  getApp(toolName: string): AppDefinition | undefined {
    return this._apps.get(toolName)
  }

  /**
   * Current form submit mode threaded into `new_model_app` /
   * `edit_model_app` responses. Defaults to `'direct'`; flip to
   * `'collect'` via a `ToolFlowExtension` (e.g. `centerOfControlExtension`).
   */
  getFormSubmitMode(): FormSubmitMode {
    return this._formSubmitMode
  }

  setFormSubmitMode(mode: FormSubmitMode): void {
    this._formSubmitMode = mode
  }

  /**
   * Register app tools on a server through the protocol seam.
   * Each app with a toolName gets registered with normalized UI metadata.
   *
   * Apps with `needsAuth: true` receive `{ dataLayer, analysisLayer }` in
   * their handleToolCall context, from `createDataLayer`.
   *
   * What each tool is registered with is derived once per distinct view
   * support and granted scopes, and reused by every later server built for
   * the same ones (`APP_PLANS_PER_REGISTRY`).
   */
  registerTools(mcpServer: McpServerHandle, options: RegisterToolsOptions = {}): void {
    refuseToolRegistryOptions('AppRegistry.registerTools', options)
    assertServerHandle(mcpServer, 'AppRegistry.registerTools')
    const { createDataLayer, principal, extraContext, rendersViews, grantedScopes } = options
    const plan = this._toolPlans.get(planKey({ rendersViews, grantedScopes }), () =>
      this.toolPlan(rendersViews, grantedScopes)
    )
    for (const { app, registration } of plan) {
      registerAppTool(
        mcpServer,
        app.toolName!,
        registration,
        async (args: Record<string, unknown>, extra?: AppToolCallExtra) => {
          logger.info('App tool called', { service: 'mcp-app', app: app.toolName })

          try {
            const context: AppToolContext = {
              ...(extraContext ?? {}),
              formSubmitMode: this._formSubmitMode,
              selectionStore: this._selectionStore,
              principal: getPrincipal() ?? principal,
              rendersViews,
              modelLayer: this._modelLayer
            }

            if (app.needsAuth && createDataLayer) {
              const dataLayer = await createDataLayer(extra?.signal)
              context.dataLayer = dataLayer
              context.analysisLayer = createAnalysisLayerFactory(this._models, dataLayer)
            }

            const result = await app.handleToolCall!(args, context)
            return app.outputSchema && rendersViews === false ? asText(result) : result
          } catch (err) {
            // A call the client cancelled, or dropped, is not an error of the app.
            if (extra?.signal?.aborted) {
              logger.info('App tool call cancelled', { service: 'mcp-app', app: app.toolName })
              return {
                content: [
                  { type: 'text' as const, text: `${app.toolName} was cancelled by the client` }
                ],
                isError: true
              }
            }
            logger.error('App tool error', {
              service: 'mcp-app',
              app: app.toolName,
              ...errorMeta(err)
            })
            const reason = err instanceof Error ? err.message : String(err)
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `Error: ${app.toolName} failed -- ${reason}`
                }
              ],
              isError: true
            }
          }
        }
      )
    }
  }

  /**
   * Register app resources on a server through the protocol seam.
   * This auto-manages the resources capability on the underlying server.
   * A view is the app's static bundle, the same for every caller, so a
   * 2026-07-28 `resources/read` of it is `public`, fresh for `ttlMs`, unless
   * the views are filtered by `grantedScopes`.
   *
   * Which views are registered, and under which cache scope, is derived once
   * per distinct granted scopes and lifetime, the cache scope following from
   * whether scopes are granted; a view's HTML,
   * with the deployment's theme and kind renderers injected, is derived on
   * its first read and served as it is from then on.
   */
  registerResources(
    mcpServer: McpServerHandle,
    { ttlMs = DEFAULT_CACHE_TTL_MS, grantedScopes }: RegisterResourcesOptions = {}
  ): void {
    assertServerHandle(mcpServer, 'AppRegistry.registerResources')
    const cacheScope = grantedScopes ? 'private' : 'public'
    const plan = this._resourcePlans.get(planKey({ grantedScopes, ttlMs }), () =>
      this.resourcePlan(grantedScopes, { ttlMs, scope: cacheScope })
    )
    for (const { app, resourceUri, registration, read } of plan) {
      registerAppResource(mcpServer, app.name, resourceUri, registration, read)
    }
  }

  /** What each app tool a caller with these facets is served is registered with. */
  private toolPlan(
    rendersViews: boolean | undefined,
    grantedScopes: readonly string[] | undefined
  ): ToolPlanEntry[] {
    const plan: ToolPlanEntry[] = []
    for (const app of this._apps.values()) {
      if (!app.toolName || !app.handleToolCall) continue
      if (!granted(app, grantedScopes)) continue

      const visibility = app.visibility || ['model', 'app']
      // Only the list is filtered: a view's call is served whatever the request declares.
      const listed =
        rendersViews !== false || (visibility.includes('model') && listedWithoutViews(app))

      plan.push({
        app,
        registration: {
          title: app.title ?? app.name,
          description:
            rendersViews === false
              ? (app.toolDescriptionWithoutViews ?? app.toolDescription)
              : app.toolDescription,
          inputSchema: this._inputShapes.get(app.toolName),
          ...(app.outputSchema && rendersViews !== false && { outputSchema: app.outputSchema }),
          annotations: declaredHints(app.annotations),
          ui: app.resourceUri ? { resourceUri: app.resourceUri, visibility } : { visibility },
          ...(!listed && { listed: false })
        }
      })
    }
    return plan
  }

  /** Which views a caller with these scopes is served, and how. */
  private resourcePlan(
    grantedScopes: readonly string[] | undefined,
    cache: AppResourceRegistration['cache']
  ): ResourcePlanEntry[] {
    const plan: ResourcePlanEntry[] = []
    const registered = new Set<string>()
    for (const app of this._apps.values()) {
      if (!app.resourceUri || registered.has(app.resourceUri)) continue
      if (!granted(app, grantedScopes)) continue
      const resourceUri = app.resourceUri
      registered.add(resourceUri)
      const generation = this.viewGeneration(resourceUri)
      const ui = this.declaredPolicy(resourceUri)
      plan.push({
        app,
        resourceUri,
        registration: { description: app.description, cache },
        read: () => ({
          contents: [
            {
              uri: resourceUri,
              mimeType: APP_RESOURCE_MIME_TYPE,
              text: this.viewHtml(app, resourceUri, generation),
              ...(ui && { _meta: { ui } })
            }
          ]
        })
      })
    }
    return plan
  }

  /**
   * The view at `resourceUri` as it is served: the app's HTML with the
   * deployment's overrides injected, derived on the first read and kept. It
   * depends only on the app's bundle and the registry's theme and kinds,
   * which are the same for every caller. A read by a server built in an
   * earlier `generation` of this view, before an app serving it was
   * registered again, derives the view of the app that server was built with
   * on each read and keeps nothing; the other views it serves stay kept.
   */
  private viewHtml(app: AppDefinition, resourceUri: string, generation: number): string {
    const current = generation === this.viewGeneration(resourceUri)
    const kept = current ? this._views.get(resourceUri) : undefined
    if (kept !== undefined) return kept
    try {
      const html = this.injectIntoHead(app.getHtml!())
      if (current) this._views.set(resourceUri, html)
      return html
    } catch (err) {
      logger.error('Failed to load app HTML', {
        service: 'mcp-app',
        app: app.name,
        resourceUri,
        ...errorMeta(err)
      })
      throw err
    }
  }

  /** The generation of the view at `resourceUri`: 0 until an app serving it is registered again. */
  private viewGeneration(resourceUri: string): number {
    return this._viewGenerations.get(resourceUri) ?? 0
  }

  /** The policy the view at `resourceUri` declares: that of the first app serving it that sets `ui`. */
  private declaredPolicy(resourceUri: string): AppResourcePolicy | undefined {
    for (const app of this._apps.values()) {
      if (app.resourceUri === resourceUri && app.ui) return app.ui
    }
    return undefined
  }

  /**
   * Inject per-deployment overrides into an app's bundled HTML just before
   * serving it as a resource. Collects `--header-icon` + `themeOverrides`
   * variables + raw CSS into one `<style>` block, and kind render hints into
   * one `<script>` block, both placed before `</head>`. Returns the input
   * unchanged when nothing needs injecting.
   *
   * Order matters: the `<script>` block precedes the `<style>` block so the
   * renderer registry is populated before the bundled app code runs. Both
   * sit before `</head>` so the host iframe parses them before body content.
   *
   * Public so tests can exercise it without going through `registerResources`.
   */
  injectIntoHead(html: string): string {
    const styleBlock = this._buildStyleBlock()
    const scriptBlock = this._buildKindRenderersBlock()
    if (!styleBlock && !scriptBlock) return html

    return html.replace('</head>', `${scriptBlock}${styleBlock}</head>`)
  }

  private _buildStyleBlock(): string {
    const cssVariables: Record<string, string> = {
      ...(this._themeOverrides?.cssVariables ?? {})
    }
    if (this._headerIcon) {
      cssVariables['--header-icon'] = `url("${this._headerIcon}")`
    }
    const rawCss = this._themeOverrides?.css ?? ''
    if (Object.keys(cssVariables).length === 0 && !rawCss) return ''

    const rootDecls = Object.entries(cssVariables)
      .map(([name, value]) => `${name}:${value};`)
      .join('')
    const rootBlock = rootDecls ? `:root{${rootDecls}}` : ''
    return `<style>${rootBlock}${rawCss}</style>`
  }

  private _buildKindRenderersBlock(): string {
    if (Object.keys(this._kindRenderHints).length === 0) return ''
    const json = escapeJsonForScript(JSON.stringify(this._kindRenderHints))
    return `<script>window.__MCP_RUNE_KIND_RENDERERS__=${json};</script>`
  }
}

/** JSON in which every object's keys are sorted, so equal policies compare equal. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/**
 * A result for a host that renders no views: the structured content a view
 * would have rendered, as JSON text first, then the result's own text. The
 * `summary` the structured content repeats from that text is left out.
 */
function asText(result: ToolResult): ToolResult {
  const { structuredContent, ...rest } = result
  if (result.isError || structuredContent === undefined) return result
  // The summary the structured content repeats is in `content` already.
  const first = result.content[0]
  const { summary, ...data } = structuredContent as Record<string, unknown>
  const payload = first?.type === 'text' && summary === first.text ? data : structuredContent
  return {
    ...rest,
    content: [{ type: 'text', text: JSON.stringify(payload) }, ...result.content]
  }
}

/**
 * Throws for an app whose `resourceUri` is not a `ui://` URI: a host loads a
 * view only from a `ui://` resource, so the app would register and then
 * never render, with nothing said at start-up.
 */
function refuseResourceUri(app: AppDefinition): void {
  if (app.resourceUri === undefined || /^ui:\/\//.test(app.resourceUri)) return
  throw new Error(
    `AppRegistry: app "${app.toolName ?? app.name}" names the resource ${JSON.stringify(app.resourceUri)}; ` +
      'a view is served from a ui:// resource, such as ui://bookshelf/booking-calendar.'
  )
}

/**
 * An app's hints with the two MCP defaults written out where it leaves them
 * out: not read-only, and, when it writes, destructive.
 */
function declaredHints(
  annotations: AppDefinition['annotations'] = {}
): NonNullable<AppDefinition['annotations']> {
  const readOnlyHint = annotations.readOnlyHint ?? false
  return {
    ...annotations,
    readOnlyHint,
    ...(!readOnlyHint && { destructiveHint: annotations.destructiveHint ?? true })
  }
}

function granted(app: AppDefinition, grantedScopes: readonly string[] | undefined): boolean {
  return !grantedScopes || grantsAll(grantedScopes, app.requiredScopes ?? [])
}

function listedWithoutViews(app: AppDefinition): boolean {
  return app.listedWithoutViews !== false
}

/** Make a JSON literal safe to embed inside a `<script>` block. */
function escapeJsonForScript(json: string): string {
  return json.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
}
