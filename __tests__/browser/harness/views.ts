/**
 * Every bundled view, opened on the bookshelf apps the way a host opens it
 * when the model calls its tool, and the heading it shows once it rendered
 * the result. The specs that run over every view take them from here, and
 * check the list against the bundles the build makes, so a new view cannot
 * be left out.
 */

import type { BookshelfAppsOptions } from '../../__fixtures__/bookshelf-apps.js'

export interface OpenedView {
  /** The bundle the view builds to, under `src/mcp/apps/dist`. */
  bundle: string
  tool: string
  args: Record<string, unknown>
  /** The heading the view shows once it rendered its tool's result. */
  heading: string
}

export const EVERY_VIEW: OpenedView[] = [
  {
    bundle: 'new-model-app',
    tool: 'new_model_app',
    args: { model: 'book', mode: 'form' },
    heading: 'Create Books'
  },
  {
    bundle: 'edit-model-app',
    tool: 'edit_model_app',
    args: { model: 'book', record_id: '1' },
    heading: 'Edit Book'
  },
  { bundle: 'find-model-app', tool: 'find_model_app', args: { model: 'book' }, heading: 'Books' },
  {
    bundle: 'show-model-app',
    tool: 'show_model_app',
    args: { model: 'book', ids: ['1'] },
    heading: 'Book Detail'
  },
  {
    bundle: 'pick-model-app',
    tool: 'pick_model_app',
    args: { model: 'book', query: 'dune' },
    heading: 'Search Books'
  },
  {
    bundle: 'multi-pick-model-app',
    tool: 'multi_pick_model_app',
    args: { model: 'book' },
    heading: 'Select Books'
  },
  {
    bundle: 'view-selection-app',
    tool: 'view_selection_app',
    args: {},
    heading: 'Current selections'
  },
  {
    bundle: 'workflow-panel-app',
    tool: 'workflow_panel_app',
    args: {},
    heading: 'Workflow Panel'
  }
]

/** The workflow the panel offers, and the domain knowledge `suggest_workflow` reads it from. */
export const READING_REVIEW = {
  name: 'reading_review',
  title: 'Reading review',
  description: 'Review the books read this month',
  tags: ['analysis']
}

/** A server every view in `EVERY_VIEW` opens on: the default apps and the workflow panel. */
export const EVERY_VIEW_APPS: BookshelfAppsOptions = {
  workflowPanel: true,
  workflows: [READING_REVIEW],
  domain: {
    workflows: [
      {
        ...READING_REVIEW,
        models: ['book'],
        steps: [{ order: 1, title: 'List the books finished this month' }]
      }
    ]
  }
}
