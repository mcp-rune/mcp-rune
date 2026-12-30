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
  initApp,
  readToolResult,
  showLoadError,
  showStatus
} from '../../shared/app-init.js'
import { createApp } from '../../shared/apps-client.js'
import { renderFilterChips } from '../../shared/filter-chips.js'
import { byId, humanize, shownSummary } from '../../shared/helpers.js'
import { renderCellValue } from '../../shared/kind-renderers.js'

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
  render(data)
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
    titleEl.textContent = `${humanize(currentModel!)} selection (filter-mode)`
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
    titleEl.textContent = `${humanize(currentModel!)} selection`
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

  const table = document.createElement('table')
  table.className = 'mr-table'

  const thead = document.createElement('thead')
  const headerRow = document.createElement('tr')
  for (const col of schema.columns) {
    const th = document.createElement('th')
    th.textContent = col.label
    headerRow.appendChild(th)
  }
  const actionTh = document.createElement('th')
  actionTh.className = 'remove'
  const actionThLabel = document.createElement('span')
  actionThLabel.className = 'mr-visually-hidden'
  actionThLabel.textContent = 'Remove'
  actionTh.appendChild(actionThLabel)
  headerRow.appendChild(actionTh)
  thead.appendChild(headerRow)
  table.appendChild(thead)

  const tbody = document.createElement('tbody')
  for (const record of records) {
    const tr = document.createElement('tr')
    const id = String(record.id)
    tr.dataset.id = id

    if (errors[id]) {
      const td = document.createElement('td')
      td.colSpan = schema.columns.length
      td.textContent = `${id} could not be read: ${errors[id]}`
      tr.appendChild(td)
    } else {
      for (const col of schema.columns) {
        const td = document.createElement('td')
        td.appendChild(renderCellValue(record[col.name], col))
        tr.appendChild(td)
      }
    }

    const removeTd = document.createElement('td')
    removeTd.className = 'remove'
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'btn-remove'
    btn.textContent = '×'
    btn.title = 'Remove from selection'
    btn.setAttribute('aria-label', 'Remove from selection')
    btn.addEventListener('click', async (e) => {
      e.stopPropagation()
      tr.classList.add('removing')
      const removed = await callShared('remove_from_selection', {
        selectionId: currentSelectionId,
        ids: [id]
      })
      if (removed) await refresh(removed.selection ? { selectionId: currentSelectionId } : {})
      else tr.classList.remove('removing')
    })
    removeTd.appendChild(btn)
    tr.appendChild(removeTd)

    tbody.appendChild(tr)
  }
  table.appendChild(tbody)

  container.innerHTML = ''
  container.appendChild(table)
}

/** Call a tool the server registers beside this app; answers its data, or null once the failure is shown. */
async function callShared<T extends object = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown>
): Promise<T | null> {
  try {
    const result = await app.callServerTool({ name, arguments: args })
    const { data, error } = readToolResult<T>(result, statusBar)
    if (error !== undefined) {
      showStatus(statusBar, error, 'error')
      return null
    }
    return data
  } catch (err) {
    showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
    return null
  }
}

async function refresh(args: { selectionId?: string | null }): Promise<void> {
  clearStatus(statusBar)
  const data = await callShared<ViewSelectionPayload>('view_selection_app', args)
  if (!data) return
  render(data)
  announce(shownNow(data))
}

function shownNow(data: ViewSelectionPayload): string {
  if (data.view === 'summary') return `${(data.selections || []).length} active selection(s)`
  if (data.view === 'filter') return `${data.total || 0} record(s) match the selection's filters`
  if (data.view === 'ids') {
    const shown = (data.records || []).length
    return shownSummary({ shown, total: data.total || shown, model: data.model! })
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
