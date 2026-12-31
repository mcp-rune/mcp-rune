/**
 * Multi-Pick Records MCP App — Client-side
 *
 * All records loaded upfront, instant client-side text filter, checkable list.
 */

import type { MultiPickPayload, PickResultPayload } from '#src/mcp/apps/app-payloads.js'

import {
  announce,
  connectApp,
  drawContent,
  initApp,
  readToolResult,
  showLoadError
} from '../../shared/app-init.js'
import { createApp } from '../../shared/apps-client.js'
import { byId, humanize, required, shownSummary } from '../../shared/helpers.js'
import { buildResultRow, updateSelectionBar } from '../../shared/result-list.js'
import type { SelectionArgs, StoredSelection } from '../../shared/selection.js'
import { storeSelection } from '../../shared/selection.js'

// ─── State ──────────────────────────────────────────────────────────────────

let modelName: string | null = null
let allRecords: PickResultPayload[] = []
let total = 0 // the records the model holds, of which allRecords is the first page
const selectedIds = new Map<string, PickResultPayload>() // id → { display, ...fields }
let sent: StoredSelection | null = null // the selection the last send stored, with its selectionId

// ─── MCP App Connection ─────────────────────────────────────────────────────

const app = createApp({ name: 'Multi-Pick Records', version: '1.0.0' })

app.addEventListener('toolresult', (result) => {
  const { data, error } = readToolResult<MultiPickPayload>(result, statusBar)
  if (!data?.model || data.records === undefined) {
    showLoadError(statusBar, error || 'The tool returned no records to pick from', {
      title: byId('title'),
      container: byId('results-container')
    })
    return
  }

  modelName = data.model
  allRecords = data.records || []
  total = Math.max(Number(data.total) || 0, allRecords.length)

  const model = data.model
  drawContent(statusBar, () => {
    renderHeader(model)
    renderResults()
  })
})

initApp(app)
await connectApp(app)

// ─── Rendering ──────────────────────────────────────────────────────────────

function renderHeader(model: string): void {
  const label = humanize(model)
  byId('title').textContent = `Select ${label}s`
  byId('subtitle').textContent =
    total > allRecords.length
      ? `Showing ${allRecords.length} of ${total}`
      : `${allRecords.length} records available`
}

function renderResults(): void {
  const container = byId('results-container')

  if (allRecords.length === 0) {
    container.innerHTML = '<div class="mr-empty">No records available</div>'
    return
  }

  const list = document.createElement('div')
  list.className = 'mr-results'
  list.id = 'result-list'

  for (const record of allRecords) {
    const row = buildResultRow(record, {
      selected: selectedIds.has(String(record.id)),
      onToggle: (checked) => toggleSelection(record, checked)
    })
    row.dataset.id = String(record.id)
    row.dataset.searchText = record.display.toLowerCase()
    list.appendChild(row)
  }

  container.innerHTML = ''
  container.appendChild(list)
}

// ─── Selection ──────────────────────────────────────────────────────────────

function toggleSelection(record: PickResultPayload, checked: boolean): void {
  const id = String(record.id)
  if (checked) {
    selectedIds.set(id, record)
  } else {
    selectedIds.delete(id)
  }
  updateSelectionBar(selectedIds.size)
  updateSelectAllCheckbox()
}

function updateSelectAllCheckbox(): void {
  const selectAll = byId<HTMLInputElement>('select-all')
  const visibleItems = getVisibleItems()
  if (visibleItems.length === 0) {
    selectAll.checked = false
    selectAll.indeterminate = false
    return
  }
  const allChecked = visibleItems.every((li) => selectedIds.has(li.dataset.id!))
  const someChecked = visibleItems.some((li) => selectedIds.has(li.dataset.id!))
  selectAll.checked = allChecked
  selectAll.indeterminate = someChecked && !allChecked
}

function toggleSelectAll(checked: boolean): void {
  const visibleItems = getVisibleItems()
  for (const li of visibleItems) {
    const id = li.dataset.id!
    const cb = li.querySelector<HTMLInputElement>('input[type="checkbox"]')!
    cb.checked = checked

    if (checked) {
      const record = allRecords.find((r) => String(r.id) === id)
      if (record) selectedIds.set(id, record)
    } else {
      selectedIds.delete(id)
    }
    li.classList.toggle('active', checked)
  }
  updateSelectionBar(selectedIds.size)
}

function getVisibleItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.mr-result:not(.hidden)')]
}

async function sendSelection(): Promise<void> {
  if (selectedIds.size === 0) return
  const args: SelectionArgs = {
    model: modelName,
    mode: 'ids',
    ids: [...selectedIds.keys()],
    total: selectedIds.size
  }
  if (sent?.model === modelName) args.selectionId = sent.selectionId
  const stored = await storeSelection(app, statusBar, 'select_multi_records', args)
  if (stored) sent = stored
}

// ─── Client-Side Filter ─────────────────────────────────────────────────────

function applyFilter(query: string): void {
  const items = document.querySelectorAll<HTMLElement>('.mr-result')
  const lower = query.toLowerCase()

  for (const li of items) {
    const matches = !lower || li.dataset.searchText!.includes(lower)
    li.classList.toggle('hidden', !matches)
  }

  updateSelectAllCheckbox()
  announce(
    shownSummary({
      shown: getVisibleItems().length,
      total: allRecords.length,
      // Typed into before any result arrived: there is no model to count records of.
      model: required(modelName, 'model')
    })
  )
}

// ─── Event Handlers ─────────────────────────────────────────────────────────

const filterInput = byId<HTMLInputElement>('filter-input')
filterInput.addEventListener('input', () => {
  applyFilter(filterInput.value.trim())
})

const selectAllInput = byId<HTMLInputElement>('select-all')
selectAllInput.addEventListener('change', () => {
  toggleSelectAll(selectAllInput.checked)
})

byId('btn-send-selection').addEventListener('click', sendSelection)

// ─── Helpers ────────────────────────────────────────────────────────────────

const statusBar = byId('status-bar')
