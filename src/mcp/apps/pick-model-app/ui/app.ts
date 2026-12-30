/**
 * Pick Record MCP App — Client-side
 *
 * Type-ahead search with debounced server calls and checkable result list.
 * Supports single-model search and cross-model group search.
 */

import type { PickPayload, PickResultPayload } from '#src/mcp/apps/app-payloads.js'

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
import { byId, humanize, pluralize } from '../../shared/helpers.js'
import type { SelectionArgs } from '../../shared/selection.js'
import { storeSelection } from '../../shared/selection.js'

// ─── State ──────────────────────────────────────────────────────────────────

let modelName: string | null = null
let searchFields: string[] = []
let currentResults: PickResultPayload[] = []
let maxLimit = 10
const selectedIds = new Map<string, PickResultPayload>() // id → { display, entityType?, ...fields }
const sentSelections = new Map<string | null, string>() // model → the selectionId its last send stored
let requestCounter = 0
let debounceTimer: number | undefined

// Group mode state
let groupName: string | null = null
let groupLabel: string | null | undefined = null
let typeToModel: Record<string, string> | null = null
let currentContext: string | null = null // tracks model or group to detect context changes

// ─── MCP App Connection ─────────────────────────────────────────────────────

const app = createApp({ name: 'Pick Record', version: '1.0.0' })

app.addEventListener('toolresult', (result) => {
  const { data, error } = readToolResult<PickPayload>(result, statusBar)
  if (!data) {
    failLoading(error)
    return
  }

  // Detect context change and clear stale selections
  const newContext = data.model || data.group || null
  if (newContext !== currentContext) {
    selectedIds.clear()
    updateSelectionBar()
  }
  currentContext = newContext

  // Group mode response
  if (data.group) {
    groupName = data.group
    groupLabel = data.groupLabel
    typeToModel = data.typeToModel || null
    modelName = null
    searchFields = []
    maxLimit = data.limit || 10
    currentResults = data.results || []

    renderHeader()
    fillSearchInput(data.query)
    renderResults(currentResults)
    return
  }

  // Single-model response
  if (data.model && data.searchFields !== undefined) {
    modelName = data.model
    searchFields = data.searchFields || []
    groupName = null
    groupLabel = null
    typeToModel = null
    maxLimit = data.limit || 10
    currentResults = data.results || []

    renderHeader()
    fillSearchInput(data.query)
    renderResults(currentResults)
    return
  }

  failLoading('The tool returned nothing to search')
})

function failLoading(message: string): void {
  showLoadError(statusBar, message, {
    title: byId('title'),
    container: byId('results-container')
  })
}

function fillSearchInput(query: string | undefined): void {
  const input = byId<HTMLInputElement>('search-input')
  if (query) input.value = query
  input.focus()
}

initApp(app, { onTeardown: () => clearTimeout(debounceTimer) })
await connectApp(app)

// ─── Rendering ──────────────────────────────────────────────────────────────

function renderHeader() {
  const title = groupName
    ? `Search ${groupLabel || humanize(groupName)}`
    : `Search ${pluralize(humanize(modelName!))}`
  byId('title').textContent = title
  byId('search-label').textContent = title
  byId('subtitle').textContent = groupName
    ? 'Search across all entity types'
    : `Search by ${searchFields.join(', ') || 'text'}`
}

function renderResults(results: PickResultPayload[]): void {
  const container = byId('results-container')

  if (results.length === 0) {
    const input = byId<HTMLInputElement>('search-input')
    container.innerHTML = input.value
      ? '<div class="mr-empty">No results found</div>'
      : '<div class="mr-empty">Type to search for records</div>'
    return
  }

  const list = document.createElement('div')
  list.className = 'mr-results'

  for (const result of results) {
    const row = document.createElement('div')
    row.className = 'mr-result'
    if (selectedIds.has(String(result.id))) {
      row.classList.add('active')
    }

    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.className = 'mr-check'
    cb.checked = selectedIds.has(String(result.id))
    cb.setAttribute('aria-label', `Select ${result.display}`)
    cb.addEventListener('change', (e) => {
      e.stopPropagation()
      toggleSelection(result, cb.checked)
      row.classList.toggle('active', cb.checked)
    })
    row.appendChild(cb)

    // Initials avatar — uses entityType in group mode, otherwise first letters of display.
    const mark = document.createElement('span')
    mark.className = 'rmark'
    const seed = result.entityType || result.display || '?'
    mark.textContent =
      seed
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 2)
        .toUpperCase() || '?'
    row.appendChild(mark)

    const body = document.createElement('span')
    body.className = 'rbody'

    if (result.entityType) {
      const tag = document.createElement('span')
      tag.className = 'mr-badge neutral'
      tag.style.marginRight = '6px'
      tag.textContent = humanize(result.entityType)
      body.appendChild(tag)
    }

    const display = document.createElement('span')
    display.className = 'rname'
    display.textContent = result.display
    body.appendChild(display)

    const extraFields = Object.entries(result)
      .filter(([k]) => k !== 'id' && k !== 'display' && k !== 'entityType')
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
      toggleSelection(result, cb.checked)
      row.classList.toggle('active', cb.checked)
    })

    list.appendChild(row)
  }

  container.innerHTML = ''
  container.appendChild(list)
}

// ─── Selection ──────────────────────────────────────────────────────────────

function toggleSelection(result: PickResultPayload, checked: boolean): void {
  const id = String(result.id)
  if (checked) {
    selectedIds.set(id, result)
  } else {
    selectedIds.delete(id)
  }
  updateSelectionBar()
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

async function sendSelection(): Promise<void> {
  if (selectedIds.size === 0) return

  if (groupName && typeToModel) {
    // Group mode: group selected IDs by entity type, send one selection per model key
    const byModel = new Map<string, string[]>()
    for (const [id, result] of selectedIds) {
      const entityType = result.entityType!
      const modelKey = typeToModel[entityType] || entityType
      if (!byModel.has(modelKey)) {
        byModel.set(modelKey, [])
      }
      byModel.get(modelKey)!.push(id)
    }

    // Send one selection per model key
    for (const [modelKey, ids] of byModel) {
      await sendIds(modelKey, ids)
    }
  } else {
    await sendIds(modelName, [...selectedIds.keys()])
  }
}

async function sendIds(model: string | null, ids: string[]): Promise<void> {
  const args: SelectionArgs = { model, mode: 'ids', ids, total: ids.length }
  if (sentSelections.has(model)) args.selectionId = sentSelections.get(model)
  const stored = await storeSelection(app, statusBar, 'select_autocomplete_records', args)
  if (stored) sentSelections.set(model, stored.selectionId)
}

// ─── Search ─────────────────────────────────────────────────────────────────

async function doSearch(query: string): Promise<void> {
  if (!modelName && !groupName) return

  const thisRequest = ++requestCounter
  clearStatus(statusBar)
  showStatus(statusBar, 'Searching…', 'info')

  const args: Record<string, unknown> = { query, limit: maxLimit }
  if (groupName) {
    args.group = groupName
  } else {
    args.model = modelName
  }

  try {
    const result = await app.callServerTool({
      name: 'pick_model_app',
      arguments: args
    })

    // Ignore stale responses
    if (thisRequest !== requestCounter) return

    const { data, error } = readToolResult<PickPayload>(result, statusBar)
    if (!data) {
      showStatus(statusBar, error, 'error')
      return
    }

    currentResults = data.results || []
    renderResults(currentResults)
    clearStatus(statusBar)
    announce(`${currentResults.length} ${currentResults.length === 1 ? 'result' : 'results'} found`)
  } catch (err) {
    if (thisRequest === requestCounter) {
      showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
    }
  }
}

// ─── Event Handlers ─────────────────────────────────────────────────────────

const searchInput = byId<HTMLInputElement>('search-input')
searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim()

  if (debounceTimer) clearTimeout(debounceTimer)

  if (!query) {
    currentResults = []
    renderResults([])
    clearStatus(statusBar)
    return
  }

  debounceTimer = setTimeout(() => doSearch(query), 300)
})

byId('btn-send-selection').addEventListener('click', sendSelection)

// ─── Helpers ────────────────────────────────────────────────────────────────

const statusBar = byId('status-bar')
