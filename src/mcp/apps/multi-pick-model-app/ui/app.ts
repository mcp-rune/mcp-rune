/**
 * Multi-Pick Records MCP App — Client-side
 *
 * All records loaded upfront, instant client-side text filter, checkable list.
 */

import type { MultiPickPayload, PickResultPayload } from '#src/mcp/apps/app-payloads.js'

import {
  announce,
  connectApp,
  initApp,
  readToolResult,
  showLoadError
} from '../../shared/app-init.js'
import { createApp } from '../../shared/apps-client.js'
import { byId, humanize, shownSummary } from '../../shared/helpers.js'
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

  renderHeader()
  renderResults()
  byId('filter-input').focus()
})

initApp(app)
await connectApp(app)

// ─── Rendering ──────────────────────────────────────────────────────────────

function renderHeader() {
  const label = humanize(modelName!)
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
    const row = document.createElement('div')
    row.className = 'mr-result'
    row.dataset.id = String(record.id)
    row.dataset.searchText = record.display.toLowerCase()
    if (selectedIds.has(String(record.id))) {
      row.classList.add('active')
    }

    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.className = 'mr-check'
    cb.checked = selectedIds.has(String(record.id))
    cb.setAttribute('aria-label', `Select ${record.display}`)
    cb.addEventListener('change', (e) => {
      e.stopPropagation()
      toggleSelection(record, cb.checked)
      row.classList.toggle('active', cb.checked)
    })
    row.appendChild(cb)

    const mark = document.createElement('span')
    mark.className = 'rmark'
    mark.textContent =
      record.display
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 2)
        .toUpperCase() || '?'
    row.appendChild(mark)

    const body = document.createElement('span')
    body.className = 'rbody'

    const display = document.createElement('span')
    display.className = 'rname'
    display.textContent = record.display
    body.appendChild(display)

    const extraFields = Object.entries(record)
      .filter(([k]) => k !== 'id' && k !== 'display')
      .map(([k, v]) => `${humanize(k)}: ${v}`)
      .join(' · ')

    if (extraFields) {
      const fields = document.createElement('span')
      fields.className = 'rmeta'
      fields.textContent = extraFields
      body.appendChild(fields)
    }

    row.appendChild(body)

    row.addEventListener('click', (e) => {
      if (e.target === cb) return
      cb.checked = !cb.checked
      toggleSelection(record, cb.checked)
      row.classList.toggle('active', cb.checked)
    })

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
  updateSelectionBar()
  updateSelectAllCheckbox()
}

function updateSelectionBar(): void {
  const info = byId('selection-info')
  const sendBtn = byId('btn-send-selection')

  if (selectedIds.size > 0) {
    info.style.display = 'inline'
    sendBtn.style.visibility = 'visible'
    byId('selection-count').textContent = `${selectedIds.size} selected`
  } else {
    info.style.display = 'none'
    sendBtn.style.visibility = 'hidden'
  }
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
  updateSelectionBar()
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
    shownSummary({ shown: getVisibleItems().length, total: allRecords.length, model: modelName! })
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
