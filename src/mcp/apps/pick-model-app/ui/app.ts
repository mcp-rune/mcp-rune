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
import { createRequestSequence } from '../../shared/request-sequence.js'
import { buildResultRow, updateSelectionBar } from '../../shared/result-list.js'
import type { SelectionArgs } from '../../shared/selection.js'
import { storeSelection } from '../../shared/selection.js'

// ─── State ──────────────────────────────────────────────────────────────────

let modelName: string | null = null
let searchFields: string[] = []
let currentResults: PickResultPayload[] = []
let maxLimit = 10
const selectedIds = new Map<string, PickResultPayload>() // id → { display, entityType?, ...fields }
const sentSelections = new Map<string | null | undefined, string>() // model → the selectionId its last send stored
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
    updateSelectionBar(selectedIds.size)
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

    renderHeader(`Search ${groupLabel || humanize(groupName)}`, 'Search across all entity types')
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

    renderHeader(
      `Search ${pluralize(humanize(modelName))}`,
      `Search by ${searchFields.join(', ') || 'text'}`
    )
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

function renderHeader(title: string, subtitle: string): void {
  byId('title').textContent = title
  byId('search-label').textContent = title
  byId('subtitle').textContent = subtitle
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
    list.appendChild(
      buildResultRow(result, {
        selected: selectedIds.has(String(result.id)),
        typed: true,
        onToggle: (checked) => toggleSelection(result, checked)
      })
    )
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
  updateSelectionBar(selectedIds.size)
}

async function sendSelection(): Promise<void> {
  if (selectedIds.size === 0) return

  if (groupName && typeToModel) {
    // Group mode: group selected IDs by entity type, send one selection per model key
    // A result the search gave no entity type goes under no model, which the select tool refuses.
    const byModel = new Map<string | undefined, string[]>()
    for (const [id, result] of selectedIds) {
      const entityType = result.entityType
      const modelKey = entityType === undefined ? undefined : typeToModel[entityType] || entityType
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

async function sendIds(model: string | null | undefined, ids: string[]): Promise<void> {
  const args: SelectionArgs = { model, mode: 'ids', ids, total: ids.length }
  const sent = sentSelections.get(model)
  if (sent !== undefined) args.selectionId = sent
  const stored = await storeSelection(app, statusBar, 'select_autocomplete_records', args)
  if (stored) sentSelections.set(model, stored.selectionId)
}

// ─── Search ─────────────────────────────────────────────────────────────────

/** The searches this view sends: only the one typed last is drawn, and none once the input is emptied. */
const searches = createRequestSequence()

async function doSearch(query: string): Promise<void> {
  if (!modelName && !groupName) return

  const isLatest = searches.start()
  const results = byId('results-container')
  results.setAttribute('aria-busy', 'true')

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
    if (!isLatest()) return

    const { data, error } = readToolResult<PickPayload>(result, statusBar)
    if (!data) {
      showStatus(statusBar, error, 'error')
      return
    }

    currentResults = data.results || []
    renderResults(currentResults)
    announce(`${currentResults.length} ${currentResults.length === 1 ? 'result' : 'results'} found`)
  } catch (err) {
    if (isLatest()) showStatus(statusBar, 'Error: ' + (err as Error).message, 'error')
  } finally {
    if (isLatest()) results.removeAttribute('aria-busy')
  }
}

// ─── Event Handlers ─────────────────────────────────────────────────────────

const searchInput = byId<HTMLInputElement>('search-input')
searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim()

  if (debounceTimer) clearTimeout(debounceTimer)

  if (!query) {
    searches.cancel()
    byId('results-container').removeAttribute('aria-busy')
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
