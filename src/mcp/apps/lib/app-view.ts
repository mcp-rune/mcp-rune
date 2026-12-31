/**
 * The one place a bundled view's name is written.
 *
 * A view's name is its directory under `src/mcp/apps` (`<name>/ui`), which
 * the build names its bundle after (`dist/<name>.html`), and the last
 * segment of the `ui://` resource it is served as. A factory names its view
 * once, `appView('find-model-app')`, and takes both the bundle's loader and
 * the resource URI from the answer, so a name is never written twice;
 * `AppViewName` is the union that literal is checked against.
 * `__tests__/lint/app-names.spec.ts` holds the union to the directories,
 * which the compiler cannot see. A factory that builds from two views, as
 * the form's does, can still hand one tool the other's bundle:
 * `__tests__/lib/mcp/apps/app-views-served.spec.ts` reads the resource each
 * tool names and holds it to that view's own document.
 *
 * A new view is a directory with `ui/index.html`, which the build
 * discovers, and its name in `APP_VIEW_NAMES`.
 */

import type { AppResourcePolicy } from '#src/mcp/protocol/protocol-definitions.js'

import { bundledViewLoader } from './html-loader.js'

/** The name of every view the framework bundles. */
export const APP_VIEW_NAMES = [
  'edit-model-app',
  'find-model-app',
  'multi-pick-model-app',
  'new-model-app',
  'pick-model-app',
  'show-model-app',
  'view-selection-app',
  'workflow-panel-app'
] as const

export type AppViewName = (typeof APP_VIEW_NAMES)[number]

/** What every bundled view declares to the host: a border, and nothing loaded from elsewhere. */
const BUNDLED_VIEW_POLICY: AppResourcePolicy = { prefersBorder: true }

/** The three fields of an app definition that name the view it serves. */
export interface ServedView {
  resourceUri: string
  getHtml: () => string
  ui: AppResourcePolicy
}

/** A bundled view, as the factory of an app that serves it needs it. */
export interface AppView {
  /** The view's bundle, read from `dist/<name>.html` on first use and kept. */
  getHtml: () => string
  /** The `ui://` resource the view is served as under a deployer's namespace. */
  resourceUri: (namespace: string) => string
  /**
   * The view's resource URI under `namespace`, its loader and its policy,
   * spread into the definition of the app that serves it.
   */
  served: (namespace: string) => ServedView
}

export function appView(name: AppViewName): AppView {
  const getHtml = bundledViewLoader(name)
  const resourceUri = (namespace: string) => `ui://${namespace}/${name}`
  return {
    getHtml,
    resourceUri,
    served: (namespace) => ({
      resourceUri: resourceUri(namespace),
      getHtml,
      ui: BUNDLED_VIEW_POLICY
    })
  }
}
