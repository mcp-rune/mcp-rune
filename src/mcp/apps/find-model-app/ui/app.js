/**
 * Find Model MCP App — Client-side
 *
 * Single browseable surface for "show me records of X" with optional
 * text query, structured filters, columns, and pagination. Selection
 * sends with explicit Replace vs Add strategy.
 *
 * The interactive filter editor lives in shared/filter-popover.js; this
 * module wires it to the title-bar Filters button and re-issues the
 * find_model_app tool call whenever filters change.
 */

import { createApp } from '../../shared/apps-client.js'
import { escapeHtml, shownSummary } from '../../shared/helpers.js'
import {
  initApp,
  connectApp,
  showStatus,
  clearStatus,
  showLoadError,
  readToolResult,
  announce
} from '../../shared/app-init.js'
import { renderFilterChips } from '../../shared/filter-chips.js'
import { createFilterPopover } from '../../shared/filter-popover.js'
import { createTableSelection } from '../../shared/selection.js'
import { renderCellValue } from '../../shared/kind-renderers.js'
import '../../shared/kind-renderers.runtime.js'

let listSchema = null
let currentRecords = []
let currentPage = 1
let modelName = null
let currentQuery = null
let activeFilters = {}
let filterDefinitions = {}
let currentPagination = null

const app = createApp({ name: 'Find Records', version: '1.0.0' })

app.addEventListener('toolresult', (result) => {
  const { data, error } = readToolResult(result, statusBar)
  if (error || !data.schema) {
    showLoadError(statusBar, error || 'The tool returned no list to show', {
      title: document.getElementById('list-title'),
      container: document.getElementById('table-container')
    })
    return
  }

  listSchema = data.schema
  modelName = data.schema.model
  currentRecords = data.records || []
  currentPage = count(data.pagination?.page, 0) || 1
  currentQuery = data.query || null
  activeFilters = data.activeFilters || {}
  filterDefinitions = data.filterDefinitions || {}
  currentPagination = data.pagination || null

  renderHeader(data.schema)
  renderChips()
  updateFilterButton()
  renderTable(data.schema, currentRecords)
  renderPagination(data.pagination)
})

initApp(app)
await connectApp(app)

function renderHeader(schema) {
  document.getElementById('list-title').textContent = schema.title
}

function renderChips() {
  const container = document.getElementById('filter-chips')
  const hasQuery = currentQuery && currentQuery.trim().length > 0
  const hasFilters = Object.keys(activeFilters).length > 0

  if (!hasQuery && !hasFilters) {
    container.style.display = 'none'
    return
  }

  container.style.display = 'flex'
  container.innerHTML = ''

  if (hasQuery) {
    const chip = document.createElement('span')
    chip.className = 'mr-badge acc'
    chip.innerHTML =
      `<span class="pk">Search</span> ` + `<span class="v">${escapeHtml(currentQuery)}</span>`
    container.appendChild(chip)
  }

  renderFilterChips(container, activeFilters, filterDefinitions, { append: true })
}

function updateFilterButton() {
  const badge = document.getElementById('filter-count-badge')
  const count = Object.keys(activeFilters).length
  if (count > 0) {
    badge.textContent = String(count)
    badge.style.display = 'inline'
  } else {
    badge.style.display = 'none'
  }
}

function renderTable(schema, records) {
  const container = document.getElementById('table-container')

  selection.clear()

  if (records.length === 0) {
    container.innerHTML = '<div class="mr-empty">No records match the current filters</div>'
    return
  }

  const table = document.createElement('table')
  table.className = 'mr-table'

  const thead = document.createElement('thead')
  const headerRow = document.createElement('tr')

  const selectAllTh = document.createElement('th')
  selectAllTh.className = 'check'
  const selectAllCb = document.createElement('input')
  selectAllCb.type = 'checkbox'
  selectAllCb.id = 'select-all'
  selectAllCb.className = 'mr-check'
  selectAllCb.setAttribute('aria-label', `Select all ${schema.title.toLowerCase()} on this page`)
  selectAllCb.addEventListener('change', (e) => selection.toggleAll(e.target.checked))
  selectAllTh.appendChild(selectAllCb)
  headerRow.appendChild(selectAllTh)

  for (const col of schema.columns) {
    const th = document.createElement('th')
    th.textContent = col.label
    headerRow.appendChild(th)
  }
  const openTh = document.createElement('th')
  openTh.className = 'open'
  const openThLabel = document.createElement('span')
  openThLabel.className = 'mr-visually-hidden'
  openThLabel.textContent = 'Open'
  openTh.appendChild(openThLabel)
  headerRow.appendChild(openTh)
  thead.appendChild(headerRow)
  table.appendChild(thead)

  const tbody = document.createElement('tbody')
  for (const record of records) {
    const tr = document.createElement('tr')
    tr.dataset.id = record.id
    const label = recordLabel(record, schema)

    const cbTd = document.createElement('td')
    cbTd.className = 'check'
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.className = 'mr-check'
    cb.dataset.id = record.id
    cb.setAttribute('aria-label', `Select ${label}`)
    cb.addEventListener('change', (e) => {
      selection.toggleRecord(record.id, e.target.checked)
    })
    cbTd.addEventListener('click', (e) => e.stopPropagation())
    cbTd.appendChild(cb)
    tr.appendChild(cbTd)

    for (const col of schema.columns) {
      const td = document.createElement('td')
      td.appendChild(renderCellValue(record[col.name], col))
      tr.appendChild(td)
    }

    const openTd = document.createElement('td')
    openTd.className = 'open'
    const openBtn = document.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'mr-open'
    openBtn.textContent = '→'
    openBtn.setAttribute('aria-label', `Open ${label}`)
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      openEditForm(record.id)
    })
    openTd.appendChild(openBtn)
    tr.appendChild(openTd)

    tr.addEventListener('click', () => {
      openEditForm(record.id)
    })

    tbody.appendChild(tr)
  }
  table.appendChild(tbody)

  container.innerHTML = ''
  container.appendChild(table)
}

/** The name a row's controls give its record: the first column's value, or its id. */
function recordLabel(record, schema) {
  const first = schema.columns[0] && record[schema.columns[0].name]
  if (typeof first === 'string' && first.trim()) return first
  if (typeof first === 'number') return String(first)
  return `record ${record.id}`
}

function renderPagination(pagination) {
  if (!pagination) return
  const container = document.getElementById('pagination')
  container.style.display = 'flex'

  // The backend's values are coerced to counts and set as text.
  const total = count(pagination.total, 0)
  const perPage = count(pagination.per_page, 0) || 20
  const totalPages = Math.ceil(total / perPage) || 1

  const pageInfo = document.getElementById('page-info')
  const bold = (value) => {
    const b = document.createElement('b')
    b.textContent = String(value)
    return b
  }
  pageInfo.replaceChildren(
    ...(total > 0
      ? ['Page ', bold(currentPage), ' of ', bold(totalPages), ` · ${total} records`]
      : ['Page ', bold(currentPage)])
  )

  document.getElementById('btn-prev').disabled = currentPage <= 1
  document.getElementById('btn-next').disabled = currentPage >= totalPages
}

/** `value` as a whole number of at least zero, or `fallback` when it is none. */
function count(value, fallback) {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

async function fetchPage(page, overrides = {}) {
  if (!modelName) return
  clearStatus(statusBar)
  showStatus(statusBar, 'Loading…', 'info')

  const nextFilters = overrides.filters ?? activeFilters
  const nextQuery = overrides.query !== undefined ? overrides.query : currentQuery

  try {
    const args = { model: modelName, page }
    // The columns the view was opened with, which may not be the model's defaults.
    if (listSchema?.columns?.length) args.columns = listSchema.columns.map((col) => col.name)
    if (currentPagination?.per_page) args.per_page = currentPagination.per_page
    if (nextQuery) args.query = nextQuery
    if (Object.keys(nextFilters).length > 0) args.filters = nextFilters

    const result = await app.callServerTool({
      name: 'find_model_app',
      arguments: args
    })

    const { data, error } = readToolResult(result, statusBar)
    if (error) {
      showStatus(statusBar, error, 'error')
      return
    }

    currentRecords = data.records || []
    currentPage = count(data.pagination?.page, 0) || page
    currentPagination = data.pagination || null
    currentQuery = data.query ?? nextQuery
    activeFilters = data.activeFilters ?? nextFilters

    renderChips()
    updateFilterButton()
    renderTable(listSchema, currentRecords)
    renderPagination(data.pagination)
    clearStatus(statusBar)
    announce(
      shownSummary({
        shown: currentRecords.length,
        total: currentPagination?.total ?? currentRecords.length,
        model: modelName,
        page: currentPage
      })
    )
  } catch (err) {
    showStatus(statusBar, 'Error: ' + err.message, 'error')
  }
}

async function openEditForm(recordId) {
  if (!modelName) return

  try {
    const result = await app.callServerTool({
      name: 'edit_model_app',
      arguments: { model: modelName, record_id: String(recordId) }
    })
    const { error } = readToolResult(result, statusBar)
    if (error) showStatus(statusBar, 'Error opening record: ' + error, 'error')
  } catch {
    try {
      await app.callServerTool({
        name: 'find_records',
        arguments: { model: modelName, record_id: String(recordId) }
      })
    } catch (err) {
      showStatus(statusBar, 'Error opening record: ' + err.message, 'error')
    }
  }
}

const statusBar = document.getElementById('status-bar')

const selection = createTableSelection({
  app,
  statusBar,
  selectToolName: 'select_find_records',
  getState: () => ({ modelName, currentRecords, currentPagination, activeFilters, currentQuery })
})

const popover = createFilterPopover({
  trigger: document.getElementById('btn-filters'),
  panel: document.getElementById('filter-popover'),
  rowsContainer: document.getElementById('filter-rows'),
  addBtn: document.getElementById('btn-add-filter'),
  clearBtn: document.getElementById('btn-clear-filters'),
  applyBtn: document.getElementById('btn-apply-filters'),
  getDefinitions: () => filterDefinitions,
  getCurrentFilters: () => activeFilters,
  // The active filters change only when the read made with them succeeds
  // (fetchPage), so a failed read leaves "Select all" storing what is shown.
  onApply: (filters) => fetchPage(1, { filters })
})

document.getElementById('btn-prev').addEventListener('click', () => {
  if (currentPage > 1) fetchPage(currentPage - 1)
})

document.getElementById('btn-next').addEventListener('click', () => {
  fetchPage(currentPage + 1)
})

document
  .getElementById('btn-send-replace')
  .addEventListener('click', () => selection.send('replace'))
document.getElementById('btn-send-add').addEventListener('click', () => selection.send('add'))

document.getElementById('btn-select-all-results').addEventListener('click', (e) => {
  e.preventDefault()
  selection.selectAllResults()
})

// Hide popover when clicking outside it. Use `mousedown` so containment is
// checked before any click handler inside the panel detaches its row (e.g.
// the per-row remove button) and makes `e.target` ineligible.
document.addEventListener('mousedown', (e) => {
  const panel = document.getElementById('filter-popover')
  const trigger = document.getElementById('btn-filters')
  if (panel.style.display === 'none') return
  if (panel.contains(e.target) || trigger.contains(e.target)) return
  popover.close()
})
