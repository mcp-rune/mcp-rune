/**
 * View Selection MCP App — Client-side
 *
 * Renders one of four views based on payload.view:
 *   - 'summary' (no selectionId): list every live selection.
 *   - 'empty'   (the selection is gone): say so.
 *   - 'ids'     (ids-mode): table with per-row × that calls remove_from_selection.
 *   - 'filter'  (filter-mode): filter chips + "Materialize as IDs" button.
 *
 * Selection-management actions (remove, clear, materialize) call the
 * shared selection tools registered alongside this app, which are visible
 * to views, then re-invoke view_selection_app to refresh.
 */

import '../../shared/kind-renderers.runtime.js'

import type {
  FilterDefinition,
  FilterValues,
  ListSchema,
  SelectionSummaryPayload,
  ViewSelectionPayload
} from '#src/mcp/apps/app-payloads.js'

import {
  announce,
  clearStatus,
  connectApp,
  drawContent,
  initApp,
  readToolResult,
  showLoadError,
  showStatus
} from '../../shared/app-init.js'
import { createApp } from '../../shared/apps-client.js'
import { renderFilterChips } from '../../shared/filter-chips.js'
import { byId, humanize, required, shownSummary } from '../../shared/helpers.js'
import { buildRecordTable } from '../../shared/record-table.js'
import { createRequestSequence } from '../../shared/request-sequence.js'

let currentSelectionId: string | null = null
let currentModel: string | null = null
let currentSchema: ListSchema | null = null
let currentRecords: Record<string, unknown>[] = []
let currentFilters: FilterValues = {}
let filterDefinitions: Record<string, FilterDefinition> = {}
let currentView: ViewSelectionPayload['view'] | null = null
let currentTotal = 0

const app = createApp({ name: 'View Selection', version: '1.0.0' })

app.addEventListener('toolresult', (result) => {
  const { data, error } = readToolResult<ViewSelectionPayload>(result, statusBar)
  if (!data) {
    showLoadError(statusBar, error, {
      title: byId('view-title'),
      container: byId('table-container')
    })
    return
  }
  drawContent(statusBar, () => render(data))
})

initApp(app)
await connectApp(app)

function render(data: ViewSelectionPayload): void {
  currentView = data.view
  currentSelectionId = data.selectionId || null
  currentModel = data.model || null
  currentSchema = data.schema || null
  filterDefinitions = data.filterDefinitions || {}

  const titleEl = byId('view-title')
  const clearBtn = byId('btn-clear')
  const materializeBtn = byId('btn-materialize')
  const chipsEl = byId('filter-chips')
  const metaEl = byId('selection-meta')

  // Reset shared controls per render — only the active view re-enables them.
  clearBtn.style.display = 'none'
  materializeBtn.style.display = 'none'
  chipsEl.style.display = 'none'
  metaEl.style.display = 'none'

  if (currentView === 'summary') {
    titleEl.textContent = 'Current selections'
    renderSummary(data.selections || [])
    return
  }

  if (currentView === 'empty') {
    titleEl.textContent = 'Selection'
    byId('table-container').innerHTML =
      '<div class="mr-empty">This selection has expired or was cleared. Use find_model_app to start a selection.</div>'
    return
  }

  if (currentView === 'filter') {
    currentFilters = data.filters || {}
    currentTotal = data.total || 0
    titleEl.textContent = `${humanize(required(currentModel, 'model'))} selection (filter-mode)`
    clearBtn.style.display = ''
    materializeBtn.style.display = ''
    chipsEl.style.display = 'flex'
    chipsEl.innerHTML = ''
    if (data.query) {
      const chip = document.createElement('span')
      chip.className = 'mr-badge acc'
      const key = document.createElement('span')
      key.className = 'pk'
      key.textContent = 'Search'
      const value = document.createElement('span')
      value.className = 'v'
      value.textContent = data.query
      chip.append(key, ' ', value)
      chipsEl.appendChild(chip)
    }
    renderFilterChips(chipsEl, currentFilters, filterDefinitions, { append: true })
    if (!chipsEl.hasChildNodes()) chipsEl.style.display = 'none'
    metaEl.style.display = 'block'
    metaEl.textContent = `${currentTotal} record(s) match. Materialize to prune individual rows.`
    byId('table-container').innerHTML = ''
    return
  }

  if (currentView === 'ids') {
    currentRecords = data.records || []
    currentTotal = data.total || currentRecords.length
    titleEl.textContent = `${humanize(required(currentModel, 'model'))} selection`
    clearBtn.style.display = ''
    metaEl.style.display = 'block'
    metaEl.textContent =
      currentRecords.length < currentTotal
        ? `Showing the first ${currentRecords.length} of ${currentTotal} selected records.`
        : `${currentTotal} record(s) selected.`
    renderTable(currentSchema, currentRecords, data.errors || {})
  }
}

function renderSummary(selections: SelectionSummaryPayload[]): void {
  const container = byId('table-container')
  container.innerHTML = ''

  if (selections.length === 0) {
    container.innerHTML = '<div class="mr-empty">No active selections.</div>'
    return
  }

  const card = document.createElement('div')
  card.className = 'mr-summary-card'

  const heading = document.createElement('h2')
  heading.textContent = `${selections.length} active selection(s)`
  card.appendChild(heading)

  const ul = document.createElement('ul')
  ul.className = 'mr-summary-list'
  for (const s of selections) {
    const li = document.createElement('li')
    const modelSpan = document.createElement('span')
    modelSpan.className = 'model'
    modelSpan.textContent = humanize(s.model)
    const metaSpan = document.createElement('span')
    metaSpan.className = 'meta'
    metaSpan.textContent = `${s.mode} · ${s.total} record(s)`
    const openBtn = document.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'mr-btn ghost'
    openBtn.textContent = 'Open'
    openBtn.addEventListener('click', () => {
      refresh({ selectionId: s.selectionId })
    })

    li.appendChild(modelSpan)
    li.appendChild(metaSpan)
    li.appendChild(openBtn)
    ul.appendChild(li)
  }
  card.appendChild(ul)
  container.appendChild(card)
}

function renderTable(
  schema: ListSchema | null,
  records: Record<string, unknown>[],
  errors: Record<string, string>
): void {
  const container = byId('table-container')

  if (!schema || records.length === 0) {
    container.innerHTML = '<div class="mr-empty">No records.</div>'
    return
  }

  const table = buildRecordTable(schema, records, {
    action: { className: 'remove', label: 'Remove' },
    row: (record, tr) => {
      const id = String(record.id)

      const label = rowLabel(record, schema, id)
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'btn-remove'
      // Named "Remove <record>", whose visible part is "Remove".
      const recordName = document.createElement('span')
      recordName.className = 'mr-visually-hidden'
      recordName.textContent = ` ${label}`
      btn.append('Remove', recordName)
      btn.title = 'Remove from selection'
      btn.addEventListener('click', async (e) => {
        e.stopPropagation()
        const at = [...tr.parentElement!.children].indexOf(tr)
        tr.classList.add('removing')
        const removed = await callShared('remove_from_selection', {
          selectionId: currentSelectionId,
          ids: [id]
        })
        if (!removed) {
          tr.classList.remove('removing')
          return
        }
        const drawn = await refresh(removed.selection ? { selectionId: currentSelectionId } : {})
        if (drawn) focusNeighbour(at)
      })

      return {
        error: errors[id] && `${id} could not be read: ${errors[id]}`,
        action: btn
      }
    }
  })

  container.innerHTML = ''
  container.appendChild(table)
}

/** The name a row's Remove control gives its record: the first column's value, or its id. */
function rowLabel(record: Record<string, unknown>, schema: ListSchema, id: string): string {
  const first = schema.columns[0] && record[schema.columns[0].name]
  if (typeof first === 'string' && first.trim()) return first
  if (typeof first === 'number') return String(first)
  return `record ${id}`
}

/**
 * After the row at `at` was removed and the view redrawn, focus the Remove
 * control of the row that took its place, or of the row before it when it
 * was the last; with no row left, the heading, which says what is shown.
 */
function focusNeighbour(at: number): void {
  const removes = [...document.querySelectorAll<HTMLButtonElement>('tbody .btn-remove')]
  const neighbour = removes[Math.min(at, removes.length - 1)]
  if (neighbour) {
    neighbour.focus()
    return
  }
  const title = byId('view-title')
  title.tabIndex = -1
  title.focus()
}

/**
 * Call a tool the server registers beside this app; answers its data, or
 * null once the failure is shown. A call `isLatest` says a later one has
 * replaced shows nothing.
 */
async function callShared<T extends object = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown>,
  isLatest: () => boolean = () => true
): Promise<T | null> {
  try {
    const result = await app.callServerTool({ name, arguments: args })
    if (!isLatest()) return null
    const { data, error } = readToolResult<T>(result, statusBar)
    if (error !== undefined) {
      showStatus(statusBar, error, 'error')
      return null
    }
    return data
  } catch (err) {
    if (isLatest()) showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
    return null
  }
}

/** The refreshes this view asks for: only the one asked for last is drawn. */
const refreshes = createRequestSequence()

/**
 * Show the selection `args` names, or the list of selections. Only the
 * refresh asked for last is drawn, so one that answers late never replaces
 * a later one; a failed refresh leaves what is showing and says why.
 * Answers whether it drew what it fetched.
 */
async function refresh(args: { selectionId?: string | null }): Promise<boolean> {
  const isLatest = refreshes.start()
  clearStatus(statusBar)
  const container = byId('table-container')
  container.setAttribute('aria-busy', 'true')
  const data = await callShared<ViewSelectionPayload>('view_selection_app', args, isLatest)
  if (!isLatest()) return false
  container.removeAttribute('aria-busy')
  if (!data) return false
  drawContent(statusBar, () => render(data))
  announce(shownNow(data))
  return true
}

function shownNow(data: ViewSelectionPayload): string {
  if (data.view === 'summary') return `${(data.selections || []).length} active selection(s)`
  if (data.view === 'filter') return `${data.total || 0} record(s) match the selection's filters`
  if (data.view === 'ids') {
    const shown = (data.records || []).length
    return shownSummary({ shown, total: data.total || shown, model: required(data.model, 'model') })
  }
  return 'This selection has expired or was cleared'
}

const statusBar = byId('status-bar')

byId('btn-clear').addEventListener('click', async () => {
  if (!currentSelectionId) return
  if (await callShared('clear_selection', { selectionId: currentSelectionId })) {
    await refresh({})
  }
})

byId('btn-materialize').addEventListener('click', async () => {
  if (!currentSelectionId) return
  showStatus(statusBar, 'Materializing…', 'info')
  if (await callShared('materialize_selection', { selectionId: currentSelectionId })) {
    await refresh({ selectionId: currentSelectionId })
  }
})
