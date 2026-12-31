/**
 * Find Model MCP App — Client-side
 *
 * Single browseable surface for "show me records of X" with optional
 * text query, structured filters, columns, and pagination. Selection
 * sends with explicit Replace vs Add strategy.
 *
 * The interactive filter editor lives in shared/filter-popover.ts; this
 * module wires it to the title-bar Filters button and re-issues the
 * find_model_app tool call whenever filters change.
 */

import '../../shared/kind-renderers.runtime.js'

import type {
  FilterDefinition,
  FilterValues,
  FindPayload,
  ListSchema,
  PagePayload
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
import { createFilterPopover } from '../../shared/filter-popover.js'
import { byId, escapeHtml, humanize, shownSummary } from '../../shared/helpers.js'
import { isPlainIdentifier } from '../../shared/plain-identifier.js'
import { buildRecordTable } from '../../shared/record-table.js'
import { createRequestSequence } from '../../shared/request-sequence.js'
import { createTableSelection } from '../../shared/selection.js'

let listSchema: ListSchema | null = null
let currentRecords: Record<string, unknown>[] = []
let currentPage = 1
let modelName: string | null = null
let currentQuery: string | null = null
let activeFilters: FilterValues = {}
let filterDefinitions: Record<string, FilterDefinition> = {}
let currentPagination: PagePayload | null = null

const app = createApp({ name: 'Find Records', version: '1.0.0' })

app.addEventListener('toolresult', (result) => {
  const { data, error } = readToolResult<FindPayload>(result, statusBar)
  if (!data?.schema) {
    showLoadError(statusBar, error || 'The tool returned no list to show', {
      title: byId('list-title'),
      container: byId('table-container')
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

  const { schema, pagination } = data
  drawContent(statusBar, () => {
    renderHeader(schema)
    renderChips()
    updateFilterButton()
    renderTable(schema, currentRecords)
    renderPagination(pagination)
  })
})

initApp(app)
await connectApp(app)

function renderHeader(schema: ListSchema): void {
  byId('list-title').textContent = schema.title
}

function renderChips(): void {
  const container = byId('filter-chips')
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
      `<span class="pk">Search</span> ` + `<span class="v">${escapeHtml(currentQuery!)}</span>`
    container.appendChild(chip)
  }

  renderFilterChips(container, activeFilters, filterDefinitions, { append: true })
}

function updateFilterButton(): void {
  const badge = byId('filter-count-badge')
  const count = Object.keys(activeFilters).length
  if (count > 0) {
    badge.textContent = String(count)
    badge.style.display = 'inline'
  } else {
    badge.style.display = 'none'
  }
}

function renderTable(schema: ListSchema, records: Record<string, unknown>[]): void {
  const container = byId('table-container')

  selection.clear()

  if (records.length === 0) {
    container.innerHTML = '<div class="mr-empty">No records match the current filters</div>'
    return
  }

  const selectAllTh = document.createElement('th')
  selectAllTh.className = 'check'
  const selectAllCb = document.createElement('input')
  selectAllCb.type = 'checkbox'
  selectAllCb.id = 'select-all'
  selectAllCb.className = 'mr-check'
  selectAllCb.setAttribute('aria-label', `Select all ${schema.title.toLowerCase()} on this page`)
  selectAllCb.addEventListener('change', () => selection.toggleAll(selectAllCb.checked))
  selectAllTh.appendChild(selectAllCb)

  // A row opens its record only on a host that takes a message from the view.
  const opens = canAskToShow()
  const table = buildRecordTable(schema, records, {
    ...(opens && { action: { className: 'open', label: 'Open' } }),
    leadingHeader: selectAllTh,
    row: (record, tr) => {
      const label = recordLabel(record, schema)

      const cbTd = document.createElement('td')
      cbTd.className = 'check'
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.className = 'mr-check'
      cb.dataset.id = String(record.id)
      cb.setAttribute('aria-label', `Select ${label}`)
      cb.addEventListener('change', () => {
        selection.toggleRecord(record.id, cb.checked)
      })
      cbTd.addEventListener('click', (e) => e.stopPropagation())
      cbTd.appendChild(cb)
      // A record whose id is not a plain one is never sent as the user: its
      // row selects, and offers no Open control that would do nothing.
      if (!opens || !isPlainIdentifier(record.id)) return { leading: cbTd }

      // Named "Open <record>", whose visible part is "Open".
      const openBtn = document.createElement('button')
      openBtn.type = 'button'
      openBtn.className = 'mr-open'
      const recordName = document.createElement('span')
      recordName.className = 'mr-visually-hidden'
      recordName.textContent = ` ${label}`
      openBtn.append('Open', recordName)
      openBtn.addEventListener('click', (e) => {
        e.stopPropagation()
        void askToShow(record, label, tr)
      })

      tr.classList.add('opens')
      tr.addEventListener('click', (e) => {
        // A link or a control inside a cell does what it does, not open the row.
        const target = e.target as Element | null
        if (target?.closest('a, button, input, select, textarea, label')) return
        void askToShow(record, label, tr)
      })

      return { leading: cbTd, action: openBtn }
    }
  })

  container.innerHTML = ''
  container.appendChild(table)
}

/** The name a row's controls give its record: the first column's value, or its id. */
function recordLabel(record: Record<string, unknown>, schema: ListSchema): string {
  const first = schema.columns[0] && record[schema.columns[0].name]
  if (typeof first === 'string' && first.trim()) return first
  if (typeof first === 'number') return String(first)
  return `record ${record.id}`
}

function renderPagination(pagination: PagePayload | undefined): void {
  if (!pagination) return
  const container = byId('pagination')
  container.style.display = 'flex'

  // The backend's values are coerced to counts and set as text.
  const total = count(pagination.total, 0)
  const perPage = count(pagination.per_page, 0) || 20
  const totalPages = Math.ceil(total / perPage) || 1

  const pageInfo = byId('page-info')
  const bold = (value: number) => {
    const b = document.createElement('b')
    b.textContent = String(value)
    return b
  }
  pageInfo.replaceChildren(
    ...(total > 0
      ? ['Page ', bold(currentPage), ' of ', bold(totalPages), ` · ${total} records`]
      : ['Page ', bold(currentPage)])
  )

  byId<HTMLButtonElement>('btn-prev').disabled = currentPage <= 1
  byId<HTMLButtonElement>('btn-next').disabled = currentPage >= totalPages
}

/** `value` as a whole number of at least zero, or `fallback` when it is none. */
function count(value: unknown, fallback: number): number {
  const n = Math.floor(Number(value))
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

/** The pages, filters and searches this view fetches: only the one asked for last is drawn. */
const fetches = createRequestSequence()

/**
 * Fetch a page of records, with the filters and query in `overrides` or
 * those showing. While it is in flight the table is marked busy; what is
 * showing changes only when it succeeds, and only when no later fetch has
 * started since, so a failed fetch leaves the rows, the filters and the
 * page as they were and says why.
 */
async function fetchPage(
  page: number,
  overrides: { filters?: FilterValues; query?: string | null } = {}
): Promise<void> {
  if (!modelName || !listSchema) return
  const isLatest = fetches.start()
  const table = byId('table-container')
  table.setAttribute('aria-busy', 'true')
  // What the status bar said of the page shown, such as a row asked for, is no longer news.
  clearStatus(statusBar)

  const nextFilters = overrides.filters ?? activeFilters
  const nextQuery = overrides.query !== undefined ? overrides.query : currentQuery

  try {
    const args: Record<string, unknown> = { model: modelName, page }
    // The columns the view was opened with, which may not be the model's defaults.
    if (listSchema.columns?.length) args.columns = listSchema.columns.map((col) => col.name)
    if (currentPagination?.per_page) args.per_page = currentPagination.per_page
    if (nextQuery) args.query = nextQuery
    if (Object.keys(nextFilters).length > 0) args.filters = nextFilters

    const result = await app.callServerTool({
      name: 'find_model_app',
      arguments: args
    })
    if (!isLatest()) return

    const { data, error } = readToolResult<FindPayload>(result, statusBar)
    if (!data) {
      showStatus(statusBar, error, 'error')
      return
    }

    currentRecords = data.records || []
    currentPage = count(data.pagination?.page, 0) || page
    currentPagination = data.pagination || null
    currentQuery = data.query ?? nextQuery
    activeFilters = data.activeFilters ?? nextFilters

    // A page of the view's own tool is its content, whoever asked for it.
    const schema = listSchema
    drawContent(statusBar, () => {
      renderHeader(schema)
      renderChips()
      updateFilterButton()
      renderTable(schema, currentRecords)
      renderPagination(data.pagination)
    })
    announce(
      shownSummary({
        shown: currentRecords.length,
        total: currentPagination?.total ?? currentRecords.length,
        model: modelName,
        page: currentPage
      })
    )
  } catch (err) {
    if (isLatest()) showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
  } finally {
    if (isLatest()) table.removeAttribute('aria-busy')
  }
}

/** Whether the host takes a text message from the view, which is how a row opens its record. */
function canAskToShow(): boolean {
  return Boolean(app.getHostCapabilities()?.message?.text)
}

/** Whether a request to show a record is in flight: one is sent at a time. */
let asking = false

/**
 * Open a row's record: ask the conversation, through a message to the host,
 * to show it with `show_model_app`, the app that shows a record. A view
 * cannot open another app itself; the model answers the message.
 *
 * The message is sent as the user, so it names the model and the record's
 * id, as JSON, and nothing else: a title cannot speak for the person, and
 * an id is sent only when it is a plain identifier (`isPlainIdentifier`). The row's label is only shown, in the status bar. While the
 * request is in flight the row is marked busy, the status bar says so, and
 * another open is ignored.
 */
async function askToShow(
  record: Record<string, unknown>,
  label: string,
  row: HTMLTableRowElement
): Promise<void> {
  if (!modelName || !listSchema || asking || !isPlainIdentifier(record.id)) return
  asking = true
  row.setAttribute('aria-busy', 'true')
  showStatus(statusBar, `Asking to show ${label}…`, 'info')
  const id = JSON.stringify(String(record.id))
  const text =
    `Show the ${humanize(modelName)} with id ${id}: ` +
    `call show_model_app with model ${JSON.stringify(modelName)} and ids [${id}].`
  try {
    const result = await app.sendMessage({ role: 'user', content: [{ type: 'text', text }] })
    if (result.isError)
      showStatus(statusBar, `The host did not take the request to show ${label}`, 'error')
    else showStatus(statusBar, `Asked to show ${label}`, 'success')
  } catch (err) {
    showStatus(statusBar, `Could not ask to show ${label}: ${(err as Error).message}`, 'error')
  } finally {
    asking = false
    row.removeAttribute('aria-busy')
  }
}

const statusBar = byId('status-bar')

const selection = createTableSelection({
  app,
  statusBar,
  selectToolName: 'select_find_records',
  getState: () => ({ modelName, currentRecords, currentPagination, activeFilters, currentQuery })
})

const popover = createFilterPopover({
  trigger: byId('btn-filters'),
  panel: byId('filter-popover'),
  rowsContainer: byId('filter-rows'),
  addBtn: byId('btn-add-filter'),
  clearBtn: byId('btn-clear-filters'),
  applyBtn: byId('btn-apply-filters'),
  getDefinitions: () => filterDefinitions,
  getCurrentFilters: () => activeFilters,
  // The active filters change only when the read made with them succeeds
  // (fetchPage), so a failed read leaves "Select all" storing what is shown.
  onApply: (filters) => fetchPage(1, { filters })
})

byId('btn-prev').addEventListener('click', () => {
  if (currentPage > 1) fetchPage(currentPage - 1)
})

byId('btn-next').addEventListener('click', () => {
  fetchPage(currentPage + 1)
})

byId('btn-send-replace').addEventListener('click', () => selection.send('replace'))
byId('btn-send-add').addEventListener('click', () => selection.send('add'))

byId('btn-select-all-results').addEventListener('click', (e) => {
  e.preventDefault()
  selection.selectAllResults()
})

// Hide popover when clicking outside it. Use `mousedown` so containment is
// checked before any click handler inside the panel detaches its row (e.g.
// the per-row remove button) and makes `e.target` ineligible.
document.addEventListener('mousedown', (e) => {
  const panel = byId('filter-popover')
  const trigger = byId('btn-filters')
  const target = e.target as Node | null
  if (panel.style.display === 'none') return
  if (panel.contains(target) || trigger.contains(target)) return
  popover.close()
})
