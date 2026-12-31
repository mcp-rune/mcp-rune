/**
 * Workflow Panel MCP App
 *
 * Presents a deployer-supplied set of workflows as grouped, clickable cards.
 * One click launches the workflow via a deployer-provided server tool
 * (typically `suggest_workflow`).
 *
 * The framework owns the panel chrome and the data-tool plumbing; the
 * launcher tool is wired by the deployer. Categories are derived
 * client-side from each workflow's `tags`.
 *
 * Access is the `requiredScopes` option: `createWorkflowPanelApp({ workflows,
 * namespace, requiredScopes: ['workflows:read'] })` makes `workflow_panel_app`
 * and `workflow_panel_app_data` require those OAuth scopes, enforced by
 * `HttpServer` when its `scopes: { appRegistry }` names the registry holding them.
 */

import { withSummary } from '#src/mcp/apps/lib/format-summary.js'
import type { JsonSchema, ToolResult } from '#src/mcp/tools/tool-result.js'

import { createHtmlLoader } from '../lib/html-loader.js'
import type { AppDefinition } from '../lib/registry.js'

const getHtml = createHtmlLoader('workflow-panel-app')

/** The workflows the panel renders as cards. */
const WORKFLOW_PANEL_OUTPUT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    workflows: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          draftRequired: { type: 'boolean' }
        },
        required: ['name', 'title']
      }
    }
  },
  required: ['workflows']
}

export interface WorkflowPanelEntry {
  /** Stable identifier passed back to `suggest_workflow` on click. */
  name: string
  /** Human-readable card title. */
  title: string
  /** Card body text — truncated client-side at ~120 chars. */
  description: string
  /** Tag list — drives both the visible chips and the category bucket. */
  tags: string[]
  /** When true, render the amber "draft" badge on the card. */
  draftRequired?: boolean
}

export interface WorkflowPanelOptions {
  workflows: WorkflowPanelEntry[]
  namespace: string
  /**
   * OAuth scopes a token must hold to call the panel and its data tool, as
   * `createDefaultAppRegistry`'s `requiredScopes` does for the bundled apps;
   * enforced by `HttpServer` when its `scopes` option names the registry
   * holding them. Default: none.
   */
  requiredScopes?: readonly string[]
}

/**
 * Create the workflow panel app. Returns a `[panelApp, dataApp]` pair: the
 * panel is LLM-visible (so the model can suggest it), and its result carries
 * the workflows the view renders in `structuredContent`; the data tool is
 * `visibility: ['app']` and serves the same list, for a copy of the earlier
 * view a host has cached, which calls it at connect time. It stays for one
 * release. A host known not to render views is listed neither, since
 * `suggest_workflow` launches the same workflows.
 */
export function createWorkflowPanelApp({
  workflows,
  namespace,
  requiredScopes
}: WorkflowPanelOptions): AppDefinition[] {
  const resourceUri = `ui://${namespace}/workflow-panel-app`

  const panelApp: AppDefinition = {
    resourceUri,
    toolName: 'workflow_panel_app',
    name: 'Workflow Panel',
    description: 'Interactive launcher showing available workflows as categorized cards',
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
    listedWithoutViews: false,
    ui: { prefersBorder: true },

    toolDescription:
      `Show an interactive panel with all available workflows. ` +
      `Each workflow renders as a card grouped by category (derived from tags). ` +
      `Clicking a card launches it via suggest_workflow. ` +
      `Use this when the user wants to browse or launch workflows.`,

    toolInputSchema: {},
    outputSchema: withSummary(WORKFLOW_PANEL_OUTPUT_SCHEMA),

    handleToolCall(_args, context): Promise<ToolResult> {
      const count = `${workflows.length} workflow${workflows.length === 1 ? '' : 's'}`
      const text =
        context.rendersViews === true
          ? `Workflow panel displayed with ${count}. ` +
            `Do not repeat or list the workflows — the user can see them in the panel. ` +
            `Clicking a card launches it via suggest_workflow.`
          : `Workflow panel opened with ${count}; it may not have been shown, since this host did not say whether it renders views. ` +
            `If the user did not see it, offer these workflows, each launched via suggest_workflow: ` +
            `${workflows.map((w) => `${w.title} (${w.name})`).join('; ') || 'none'}.`
      return Promise.resolve({
        content: [{ type: 'text', text }],
        structuredContent: { workflows, summary: text }
      })
    },

    getHtml
  }

  const dataApp: AppDefinition = {
    toolName: 'workflow_panel_app_data',
    name: 'Workflow Panel Data',
    description: 'Returns workflow data for the panel UI',
    toolDescription:
      'Internal: returns workflow data for a copy of the panel view a host cached before the panel result carried it.',
    visibility: ['app'],
    annotations: { readOnlyHint: true, idempotentHint: true },
    toolInputSchema: {},

    handleToolCall(): Promise<ToolResult> {
      return Promise.resolve({
        content: [{ type: 'text', text: JSON.stringify({ workflows }) }]
      })
    }
  }

  if (!requiredScopes?.length) return [panelApp, dataApp]
  return [panelApp, dataApp].map((app) => ({ ...app, requiredScopes: [...requiredScopes] }))
}
