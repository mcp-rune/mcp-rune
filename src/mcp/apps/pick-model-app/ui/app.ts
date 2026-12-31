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
  drawContent,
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
/**
 * The picked results, by `selectionKey`: a group search returns records of
 * several models, whose ids may be the same.
 */
const selected = new Map<string, PickResultPayload>()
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
    selected.clear()
    updateSelectionBar(selected.size)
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

    const title = `Search ${groupLabel || humanize(groupName)}`
    drawContent(statusBar, () => {
      renderHeader(title, 'Search across all entity types')
      fillSearchInput(data.query)
      renderResults(currentResults)
    })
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

    const title = `Search ${pluralize(humanize(modelName))}`
    drawContent(statusBar, () => {
      renderHeader(title, `Search by ${searchFields.join(', ') || 'text'}`)
      fillSearchInput(data.query)
      renderResults(currentResults)
    })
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

/**
 * Put the query the result was searched with in the search input. The input
 * is not focused: a result arrives without a gesture of the person's, and a
 * focus taken then would take it from the host.
 */
function fillSearchInput(query: string | undefined): void {
  const input = byId<HTMLInputElement>('search-input')
  if (query) input.value = query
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
        selected: selected.has(selectionKey(result)),
        typed: true,
        onToggle: (checked) => toggleSelection(result, checked)
      })
    )
  }

  container.innerHTML = ''
  container.appendChild(list)
}

// ─── Selection ──────────────────────────────────────────────────────────────

/** What tells a result apart from every other: the model it is a record of, and its id. */
function selectionKey(result: PickResultPayload): string {
  return JSON.stringify([modelOf(result) ?? null, String(result.id)])
}

/** The model a result is a record of: the one searched, or, in a group, the one its entity type maps to. */
function modelOf(result: PickResultPayload): string | null | undefined {
  if (!groupName) return modelName
  // A result the search gave no entity type goes under no model, which the select tool refuses.
  const entityType = result.entityType
  return entityType === undefined ? undefined : typeToModel?.[entityType] || entityType
}

function toggleSelection(result: PickResultPayload, checked: boolean): void {
  if (checked) {
    selected.set(selectionKey(result), result)
  } else {
    selected.delete(selectionKey(result))
  }
  updateSelectionBar(selected.size)
}

/** Send one selection per model the picked results are records of. */
async function sendSelection(): Promise<void> {
  if (selected.size === 0) return
  const byModel = new Map<string | null | undefined, string[]>()
  for (const result of selected.values()) {
    const model = modelOf(result)
    byModel.set(model, [...(byModel.get(model) ?? []), String(result.id)])
  }
  for (const [model, ids] of byModel) await sendIds(model, ids)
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
    drawContent(statusBar, () => renderResults(currentResults))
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
