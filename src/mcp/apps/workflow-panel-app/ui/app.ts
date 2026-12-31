/**
 * Workflow Panel — client-side.
 *
 * Renders grouped workflow cards from the workflows its tool result carries.
 * A result without them, from a server older than the result that carries
 * them, is answered by calling `workflow_panel_app_data`, as this view did
 * before, which shows the data tool's error if that call fails too. Clicking a card calls the deployer's `suggest_workflow` server
 * tool, then nudges the host conversation to execute the workflow.
 */

import type { WorkflowCardPayload, WorkflowPanelPayload } from '#src/mcp/apps/app-payloads.js'

import {
  clearStatus,
  connectApp,
  drawContent,
  initApp,
  readToolResult,
  showLoadError,
  showStatus
} from '../../shared/app-init.js'
import { createApp } from '../../shared/apps-client.js'
import { byId, escapeHtml } from '../../shared/helpers.js'
import { isPlainIdentifier } from '../../shared/plain-identifier.js'

// ─── Category configuration ─────────────────────────────────────────────────
// Workflows are bucketed by the first matching category. Ordering here is the
// display order; anything that matches nothing lands in "Other".
const CATEGORIES = [
  { name: 'Daily tracking', matchTags: ['activity'] },
  { name: 'Analysis & review', matchTags: ['analysis', 'agenda'] },
  { name: 'Setup & organization', matchTags: ['onboarding', 'configuration'] },
  { name: 'Library management', matchTags: ['housekeeping'] }
]

// ─── MCP App connection ─────────────────────────────────────────────────────

const app = createApp({ name: 'Workflow Panel', version: '1.0.0' })

const statusBar = byId('status-bar')
const panel = byId('wf-panel')
const countEl = byId('wf-count')

app.addEventListener('toolinput', () => {})
app.addEventListener('toolresult', (result) => {
  const { data, error, failed } = readToolResult<WorkflowPanelPayload>(result, statusBar)
  const workflows = data?.workflows
  if (Array.isArray(workflows)) drawContent(statusBar, () => renderWorkflows(workflows))
  // A failed call is shown; only a result from a server too old to carry the workflows asks for them.
  else if (failed) showLoadError(statusBar, error, { container: panel })
  else void loadFromDataTool()
})

initApp(app)
await connectApp(app)

// ─── Data fetch ─────────────────────────────────────────────────────────────

/** Read the workflows from the data tool, for a result that does not carry them. */
async function loadFromDataTool(): Promise<void> {
  try {
    const response = await app.callServerTool({
      name: 'workflow_panel_app_data',
      arguments: {}
    })
    const { data, error } = readToolResult<WorkflowPanelPayload>(response, statusBar)
    if (!data?.workflows) {
      showLoadError(statusBar, error || 'The panel received no workflows', { container: panel })
    } else {
      const { workflows } = data
      drawContent(statusBar, () => renderWorkflows(workflows))
    }
  } catch (err) {
    showLoadError(statusBar, 'Failed to load workflows: ' + (err as Error).message, {
      container: panel
    })
  }
}

// ─── Rendering ──────────────────────────────────────────────────────────────

interface WorkflowGroup {
  name: string
  workflows: WorkflowCardPayload[]
}

function categorizeWorkflows(workflows: WorkflowCardPayload[]): WorkflowGroup[] {
  const groups = new Map<string, WorkflowCardPayload[]>()
  const uncategorized: WorkflowCardPayload[] = []

  for (const workflow of workflows) {
    let matched = false
    for (const category of CATEGORIES) {
      if (category.matchTags.some((tag) => workflow.tags?.includes(tag))) {
        if (!groups.has(category.name)) groups.set(category.name, [])
        groups.get(category.name)!.push(workflow)
        matched = true
        break
      }
    }
    if (!matched) uncategorized.push(workflow)
  }

  const ordered: WorkflowGroup[] = []
  for (const category of CATEGORIES) {
    const grouped = groups.get(category.name)
    if (grouped) ordered.push({ name: category.name, workflows: grouped })
  }
  if (uncategorized.length > 0) {
    ordered.push({ name: 'Other', workflows: uncategorized })
  }
  return ordered
}

function truncate(text: string | undefined, maxLength = 160): string {
  if (!text) return ''
  if (text.length <= maxLength) return text
  return text.slice(0, maxLength).trimEnd() + '…'
}

function renderWorkflows(workflows: WorkflowCardPayload[]): void {
  let describedCards = 0
  panel.innerHTML = ''
  countEl.innerHTML = `<span class="dash">—</span>${workflows.length} workflow${workflows.length === 1 ? '' : 's'}`

  if (workflows.length === 0) {
    panel.innerHTML = '<div class="mr-empty">No workflows available</div>'
    return
  }

  const groups = categorizeWorkflows(workflows)

  for (const group of groups) {
    const section = document.createElement('div')
    section.className = 'mr-wf-group'

    const head = document.createElement('div')
    head.className = 'mr-wf-grouphead'
    head.innerHTML =
      `<span class="lbl">${escapeHtml(group.name)}</span>` +
      `<span class="line"></span>` +
      `<span class="ct">${group.workflows.length}</span>`
    section.appendChild(head)

    for (const workflow of group.workflows) {
      // The card is a region a click anywhere in launches; its control is the
      // button of its top line, named by what that line shows. A workflow
      // whose name is not a plain identifier is listed, with no control: its
      // launch would name it in what the panel sends as the user.
      const launchable = isPlainIdentifier(workflow.name)
      const card = document.createElement('div')
      card.className = launchable ? 'mr-wf-card launches' : 'mr-wf-card'
      const top = document.createElement(launchable ? 'button' : 'div')
      top.className = 'mr-wf-top'
      if (launchable) {
        ;(top as HTMLButtonElement).type = 'button'
        card.addEventListener('click', () => launchWorkflow(workflow.name, workflow.title))
        top.addEventListener('click', (e) => {
          e.stopPropagation()
          void launchWorkflow(workflow.name, workflow.title)
        })
      }

      const name = document.createElement('span')
      name.className = 'mr-wf-name'
      name.textContent = workflow.title
      top.appendChild(name)

      if (workflow.draftRequired) {
        const badge = document.createElement('span')
        badge.className = 'mr-badge wip'
        badge.title = 'Requires draft preview before applying changes'
        badge.textContent = 'draft'
        top.appendChild(badge)
      }

      if (launchable) {
        const launch = document.createElement('span')
        launch.className = 'mr-wf-launch'
        launch.textContent = 'run workflow →'
        top.appendChild(launch)
      }

      card.appendChild(top)

      const desc = document.createElement('span')
      desc.className = 'mr-wf-desc'
      desc.id = `wf-desc-${++describedCards}`
      top.setAttribute('aria-describedby', desc.id)
      desc.textContent = truncate(workflow.description)
      card.appendChild(desc)

      if (workflow.tags?.length) {
        const tags = document.createElement('span')
        tags.className = 'mr-wf-tags'
        for (const tag of workflow.tags) {
          const t = document.createElement('span')
          t.className = 'mr-wf-tag'
          t.textContent = tag
          tags.appendChild(t)
        }
        card.appendChild(tags)
      }

      section.appendChild(card)
    }

    panel.appendChild(section)
  }
}

// ─── Launch ─────────────────────────────────────────────────────────────────

/**
 * Launch a workflow: what the panel sends as the user names the workflow by
 * its identifier, as JSON, and only when it is a plain identifier; its title
 * is shown to the person, in the status bar and on its control, and never
 * sent.
 */
async function launchWorkflow(name: string, title: string): Promise<void> {
  if (!isPlainIdentifier(name)) return
  const id = JSON.stringify(name)
  clearStatus(statusBar)
  showStatus(statusBar, 'Launching ' + title + '…', 'info')

  try {
    const caps = app.getHostCapabilities()

    if (caps?.serverTools && caps?.updateModelContext) {
      const toolResult = await app.callServerTool({
        name: 'suggest_workflow',
        arguments: { workflow: name }
      })

      if (toolResult.isError) {
        showStatus(statusBar, 'Failed to load workflow instructions', 'error')
        return
      }

      await app.updateModelContext({ content: toolResult.content })

      const result = await app.sendMessage({
        role: 'user',
        content: [{ type: 'text', text: `Execute the workflow ${id}` }]
      })

      if (result.isError) {
        showStatus(statusBar, 'Failed to launch: host rejected the message', 'error')
      } else {
        showStatus(statusBar, 'Launched: ' + title, 'success')
      }
    } else {
      const result = await app.sendMessage({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Launch the workflow ${id} using the suggest_workflow tool with workflow: ${id}`
          }
        ]
      })
      if (result.isError) {
        showStatus(statusBar, 'Failed to launch: host rejected the message', 'error')
      } else {
        showStatus(statusBar, 'Launched: ' + title, 'success')
      }
    }
  } catch (err) {
    showStatus(statusBar, 'Failed to launch: ' + (err as Error).message, 'error')
  }
}
