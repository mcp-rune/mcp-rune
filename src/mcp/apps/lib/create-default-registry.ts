/**
 * One-call assembly of every MCP App the framework ships.
 *
 * Each factory (pick-model-app, find-model-app, new-model-app,
 * edit-model-app, multi-pick-model-app, show-model-app) was previously
 * instantiated by hand at integration time. `createDefaultAppRegistry`
 * collapses that boilerplate into a single call while keeping every
 * `AppRegistry` option (theme, kinds, …) addressable. Use `exclude` to
 * opt individual apps out.
 *
 * Data access needs no option here: `createServer` gives the apps the
 * `DataLayer` configured on its `ToolRegistry` (see `registry.ts`).
 *
 * Access is the `requiredScopes` option: the OAuth scopes a token must hold
 * to call each bundled app, keyed by app name, the way a data tool declares
 * `static requiredScopes` on its class. Each app's tool, and every helper
 * tool it registers (its select tool and the shared selection tools), gets
 * them as its `AppDefinition.requiredScopes`; a helper several apps share
 * needs the scopes of each. `HttpServer` enforces them when its `scopes`
 * option names this registry (`scopes: { appRegistry }`, see
 * `src/mcp/scope-enforcement.ts`):
 *
 *   const appRegistry = createDefaultAppRegistry({
 *     modelClasses: MODEL_CLASSES,
 *     namespace: 'bookshelf',
 *     requiredScopes: {
 *       'find-model-app': ['books:read'],
 *       'new-model-app': ['books:write'],
 *       'edit-model-app': ['books:write']
 *     }
 *   })
 *   new HttpServer({ oauth, mcp, scopes: { toolRegistry, appRegistry } })
 *
 * Without the option no bundled app or helper tool requires a scope. A key
 * that names no bundled app throws, listing the valid names.
 *
 * Because a shared helper needs the scopes of each app that registers it,
 * scoping one selection app also gates the selection helpers the other
 * three use.
 *
 * Two routes carry these scopes to tools this registry does not build:
 * `centerOfControlExtension` (`src/extensions/center-of-control.ts`) gives
 * its `collect_form_data` and `get_form_data` every scope 'new-model-app'
 * and 'edit-model-app' require here, and `createWorkflowPanelApp` takes its
 * own `requiredScopes` for `workflow_panel_app` and its data tool.
 */

import type { AppFormClassLike } from '#src/mcp/apps/lib/app-form-validator.js'
import type { SearchGroup } from '#src/mcp/data-layer/api-extensions/search/index.js'
import type { PromptClassLike } from '#src/mcp/prompts/prompt-definitions.js'
import { formatReport } from '#src/mcp/schema/format-report.js'
import { SchemaValidationError } from '#src/mcp/schema/schema-validation-error.js'
import type { ModelClassLike } from '#src/mcp/schema/types.js'
import { validateRegistries } from '#src/mcp/schema/validate-registries.js'
import * as logger from '#src/runtime/logger.js'

import { createFindModelApp } from '../find-model-app/index.js'
import { createMultiPickModelApp } from '../multi-pick-model-app/index.js'
import { createPickModelApp } from '../pick-model-app/index.js'
import { createShowModelApp } from '../show-model-app/index.js'
import { createViewSelectionApp } from '../view-selection-app/index.js'
import type { AppFormClass } from './app-form-entities.js'
import type { AppModelClass } from './app-shared-entities.js'
import type { AppViewName } from './app-view.js'
import { createModelFormApp } from './create-model-form-app.js'
import type { AppDefinition, KindExtension, ThemeOverrides } from './registry.js'
import { AppRegistry } from './registry.js'
import type { SelectionStore } from './selection-store.js'
import { synthesizeDefaultFormClass } from './synthesize-form-class.js'
import { refuseToolRegistryOptions } from './tool-registry-options.js'

/** The name of each bundled app, as `exclude` and `requiredScopes` take it. */
export const DEFAULT_APP_NAMES = [
  'pick-model-app',
  'find-model-app',
  'multi-pick-model-app',
  'show-model-app',
  'view-selection-app',
  'new-model-app',
  'edit-model-app'
] as const satisfies readonly AppViewName[]

export type DefaultAppName = (typeof DEFAULT_APP_NAMES)[number]

export interface DefaultAppRegistryOptions {
  modelClasses: Record<string, AppModelClass>
  /**
   * Per-model form classes. Each entry satisfies the {@link AppFormClass}
   * shape (`BaseAppForm` subclasses and structurally-compatible literals
   * both work). When a model is absent from this dictionary the registry
   * synthesizes a default form class from `ModelClass.attributes` —
   * every attribute whose definition does not set `prompt_visible: false`
   * becomes a field, in declaration order.
   */
  formClasses?: Record<string, AppFormClass>
  /** Per-model PromptClass for form defaults; optional. */
  promptClasses?: Record<string, unknown>
  namespace: string

  /** Apps to skip. Useful for trimming the surface when a deployment doesn't need an app. */
  exclude?: DefaultAppName[]

  /**
   * OAuth scopes a token must hold to call each bundled app, keyed by app
   * name, e.g. `{ 'find-model-app': ['books:read'] }`. The app's tool and
   * every helper tool it registers require them (a helper several apps share
   * requires the scopes of each), enforced by `HttpServer` when its `scopes`
   * option is given this registry. An app absent here requires none.
   * Because a shared helper takes the union, scoping one app also gates the
   * selection helpers the other three selection apps use. A key that names
   * no bundled app is refused, naming the valid ones. Default: none.
   */
  requiredScopes?: Partial<Record<DefaultAppName, readonly string[]>>

  /**
   * The presentation half of each search group (`label`, `description`,
   * `typeField`, `models`), read by the picker. Searches route through the
   * `ToolRegistry`'s `searchGroups`: pass the same object to both.
   * `createServer` throws when a group here is not routed there.
   */
  searchGroups?: Record<string, SearchGroup>

  /** Forwarded to `AppRegistry`. */
  headerIcon?: string
  themeOverrides?: ThemeOverrides
  kinds?: Record<string, KindExtension>
  /** Forwarded to `AppRegistry`: where selections live; an `InMemorySelectionStore` by default. */
  selectionStore?: SelectionStore

  /**
   * Boot-validation policy. `'throw'` (default) runs `validateRegistries`
   * over the models, the resolved form classes (explicit + synthesized),
   * and any prompt classes, raising `SchemaValidationError` on error-level
   * issues; `'warn'` logs the report and continues; `'off'` skips.
   * Runs after `AppRegistry` construction so deployer kinds are registered
   * by the time model attribute types are checked.
   */
  validate?: 'throw' | 'warn' | 'off'
}

/**
 * Wire up every framework-shipped MCP App with one call. Returns an
 * `AppRegistry` ready to be passed to `createServer({ appRegistry })`.
 *
 * @example
 *   const appRegistry = createDefaultAppRegistry({
 *     modelClasses: MODEL_CLASSES,
 *     namespace: 'bookshelf',
 *     themeOverrides: { cssVariables: { '--acc': '#0a84ff', '--acc-2': '#0a84ff' } }
 *   })
 */
export function createDefaultAppRegistry(opts: DefaultAppRegistryOptions): AppRegistry {
  refuseToolRegistryOptions('createDefaultAppRegistry', opts, ['searchGroups'])
  const {
    modelClasses,
    formClasses,
    promptClasses,
    namespace,
    exclude = [],
    requiredScopes = {},
    searchGroups,
    headerIcon,
    themeOverrides,
    kinds,
    selectionStore,
    validate = 'throw'
  } = opts

  const unknownApps = Object.keys(requiredScopes).filter(
    (name) => !DEFAULT_APP_NAMES.includes(name as DefaultAppName)
  )
  if (unknownApps.length > 0) {
    throw new Error(
      `createDefaultAppRegistry: requiredScopes names ${unknownApps.map((n) => `"${n}"`).join(', ')}, ` +
        `which is no bundled app. The bundled apps are ${DEFAULT_APP_NAMES.join(', ')}.`
    )
  }

  const excludedSet = new Set<DefaultAppName>(exclude)
  const apps: AppDefinition[] = []
  // Every scope each tool needs, across the apps that register it.
  const scopesByTool = new Map<string, Set<string>>()

  function add(name: DefaultAppName, produced: unknown) {
    if (excludedSet.has(name)) return
    const entries = (Array.isArray(produced) ? produced : [produced]).filter(
      Boolean
    ) as AppDefinition[]
    for (const entry of entries) {
      apps.push(entry)
      if (!entry.toolName) continue
      const scopes = scopesByTool.get(entry.toolName) ?? new Set<string>()
      for (const scope of requiredScopes[name] ?? []) scopes.add(scope)
      scopesByTool.set(entry.toolName, scopes)
    }
  }

  // Build the effective per-model form-class dictionary. Deployer-supplied
  // entries pass through verbatim; missing entries fall back to a
  // synthesized default (every prompt-visible attribute, in order).
  // Models that would synthesize to an empty fields list are skipped so
  // the form apps simply don't list them as eligible.
  const formClassesForApps: Record<string, AppFormClass> = {}
  for (const [name, ModelClass] of Object.entries(modelClasses)) {
    const explicit = formClasses?.[name]
    if (explicit) {
      formClassesForApps[name] = explicit
      continue
    }
    const synthesized = synthesizeDefaultFormClass(ModelClass)
    if (synthesized.fields.length > 0) {
      formClassesForApps[name] = synthesized
    }
  }

  add('pick-model-app', createPickModelApp({ modelClasses, namespace, searchGroups }))
  add('find-model-app', createFindModelApp({ modelClasses, namespace }))
  add('multi-pick-model-app', createMultiPickModelApp({ modelClasses, namespace }))
  add(
    'show-model-app',
    createShowModelApp({
      modelClasses,
      ...(promptClasses && { promptClasses }),
      namespace
    })
  )
  add('view-selection-app', createViewSelectionApp({ modelClasses, namespace }))
  add(
    'new-model-app',
    createModelFormApp({
      mode: 'create',
      modelClasses,
      formClasses: formClassesForApps,
      ...(promptClasses && { promptClasses: promptClasses as never }),
      namespace
    })
  )
  add(
    'edit-model-app',
    createModelFormApp({
      mode: 'update',
      modelClasses,
      formClasses: formClassesForApps,
      ...(promptClasses && { promptClasses: promptClasses as never }),
      namespace
    })
  )

  const scopedApps = apps.map((app) => {
    const scopes = app.toolName ? scopesByTool.get(app.toolName) : undefined
    return scopes?.size ? { ...app, requiredScopes: [...scopes] } : app
  })

  const registry = new AppRegistry(scopedApps, {
    models: modelClasses,
    ...(headerIcon !== undefined && { headerIcon }),
    ...(themeOverrides && { themeOverrides }),
    ...(kinds && { kinds }),
    ...(selectionStore && { selectionStore })
  })

  if (validate !== 'off') {
    const report = validateRegistries({
      models: modelClasses as unknown as Record<string, ModelClassLike>,
      forms: formClassesForApps as unknown as Record<string, AppFormClassLike>,
      ...(promptClasses ? { prompts: promptClasses as Record<string, PromptClassLike> } : {})
    })
    if (report.errors.length > 0) {
      if (validate === 'warn') {
        logger.warn(formatReport(report))
      } else {
        throw new SchemaValidationError(report)
      }
    } else if (report.warnings.length > 0) {
      logger.warn(formatReport(report))
    }
  }

  return registry
}
