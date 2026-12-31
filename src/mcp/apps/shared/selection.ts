/**
 * Shared selection logic for MCP Apps.
 *
 * Centralizes the "store selection on server + show status feedback" pattern
 * used by all selection-enabled apps (find-model-app, pick-model-app,
 * multi-pick-model-app, view-selection-app). Also provides a table-selection
 * factory that encapsulates the full selection state management for paginated
 * table apps (find-model-app, view-selection-app).
 */

import type { FilterValues, PagePayload } from '#src/mcp/apps/app-payloads.js'

import {
  handResultToModel,
  keepDisabledUntilLoaded,
  loadErrorStands,
  readToolResult,
  showStatus
} from './app-init.js'
import type { App, ToolResult } from './apps-client.js'
import { byId, humanize, pluralize } from './helpers.js'

/** How a send combines with the selection already stored for the model. */
export type SelectionStrategy = 'replace' | 'add'

/** What a select tool is called with: the records chosen, by id or by the filters that match them. */
export type SelectionArgs = {
  /** The selection this send replaces or adds to; absent, a new one is stored. */
  selectionId?: string
  /** The model the records are of. The select tool refuses a send without one, which a view makes only when it was given none. */
  model: string | null | undefined
  mode?: 'ids' | 'filter'
  ids?: string[]
  filters?: FilterValues
  query?: string
  total?: number
  strategy?: SelectionStrategy
}

/** A selection as the select tool answers it, with the handle the server minted. */
export interface StoredSelection {
  selectionId: string
  model: string
}

// ─── Core ────────────────────────────────────────────────────────────────────

/**
 * Store selection on the server, show status feedback, and hand the stored
 * selection to the model.
 *
 * This is the single place that handles the server tool call + user-facing
 * status message for all selection-enabled apps. The select tool answers the
 * selection with the `selectionId` the server minted for it, and a `message`
 * telling the model how to use it; that result goes into the model's context
 * when the host accepts context updates, so the model can pass the handle to
 * the selection tools.
 *
 * A send that names the selection it replaces or adds to (`args.selectionId`)
 * and is answered that the selection was not found is sent once more as a new
 * selection, since the server forgets a selection after a while of no writes.
 * Any other refusal, such as adding IDs to a filter-mode selection, is shown
 * as the error it is.
 *
 * One send at a time: while a send is in flight, the buttons marked
 * `data-sends-selection` are disabled and another call answers null without
 * calling the server, so a second click cannot store a second selection
 * before the first one's handle is known.
 *
 * Answers the stored selection, with its `selectionId`; null on failure.
 */
export async function storeSelection(
  app: App,
  statusBar: HTMLElement,
  selectToolName: string,
  args: SelectionArgs
): Promise<StoredSelection | null> {
  if (sending) return null
  sending = true
  setSendButtonsDisabled(true)
  try {
    return await sendSelection(app, statusBar, selectToolName, args)
  } finally {
    sending = false
    setSendButtonsDisabled(false)
  }
}

let sending = false

/**
 * Disable the send buttons, or enable them; while a load error stands they
 * stay disabled until the view's own readable result comes.
 */
function setSendButtonsDisabled(disabled: boolean): void {
  const held = !disabled && loadErrorStands()
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-sends-selection]')) {
    if (held) keepDisabledUntilLoaded(button)
    else button.disabled = disabled
  }
}

async function sendSelection(
  app: App,
  statusBar: HTMLElement,
  selectToolName: string,
  args: SelectionArgs
): Promise<StoredSelection | null> {
  let stored: SelectToolAnswer
  try {
    stored = await callSelectTool(app, statusBar, selectToolName, args)
    if (stored.code === 'selection_not_found' && args.selectionId) {
      const { selectionId: _expired, ...fresh } = args
      stored = await callSelectTool(app, statusBar, selectToolName, fresh)
    }
  } catch (err) {
    showStatus(statusBar, 'Failed to save selection: ' + (err as Error).message, 'error')
    return null
  }
  if (!stored.data) {
    showStatus(statusBar, stored.error, 'error')
    return null
  }
  // Not awaited: the view must hold the new handle before the host can act on
  // it, or a second send would store a second selection.
  handResultToModel(app, stored.result)

  // The selection is stored, but the list it was made from is gone: the load error's alert stays.
  if (loadErrorStands()) return stored.data.selection ?? null

  const total = args.total
  const modelLabel = args.model ? humanize(args.model) : 'record'
  const pluralLabel = total !== 1 ? pluralize(modelLabel) : modelLabel
  const verb = args.strategy === 'add' ? 'added to selection' : 'selected'
  showStatus(statusBar, `${total} ${pluralLabel} ${verb}`, 'success')
  return stored.data.selection ?? null
}

async function callSelectTool(
  app: App,
  statusBar: HTMLElement,
  selectToolName: string,
  args: SelectionArgs
): Promise<SelectToolAnswer> {
  const result = await app.callServerTool({ name: selectToolName, arguments: args })
  return { result, ...readToolResult<{ selection?: StoredSelection }>(result, statusBar) }
}

type SelectToolAnswer = { result: ToolResult } & ReturnType<
  typeof readToolResult<{ selection?: StoredSelection }>
>

// ─── Table Selection Factory ─────────────────────────────────────────────────

/** What a paginated table shows now, as its view holds it. */
export interface TableState {
  modelName: string | null
  currentRecords: Record<string, unknown>[]
  currentPagination: PagePayload | null
  activeFilters: FilterValues
  currentQuery: string | null
}

/** The selection of a paginated table: what its checkboxes and its send buttons drive. */
export interface TableSelection {
  clear(): void
  toggleRecord(id: unknown, checked: boolean): void
  toggleAll(checked: boolean): void
  selectAllResults(): void
  send(strategy?: SelectionStrategy): Promise<void>
}

/**
 * Create a table selection controller for paginated table apps.
 *
 * Encapsulates all selection state (selectedIds Set, allResultsSelected flag)
 * and DOM updates (selection bar, escalation banner, select-all checkbox).
 * The app provides a `getState()` callback so the controller always reads
 * fresh data without maintaining duplicate state.
 *
 */
export function createTableSelection({
  app,
  statusBar,
  selectToolName,
  getState
}: {
  /** MCP App instance */
  app: App
  statusBar: HTMLElement
  /** Server-side select tool name */
  selectToolName: string
  getState: () => TableState
}): TableSelection {
  const selectedIds = new Set<string>()
  let allResultsSelected = false
  let sent: StoredSelection | null = null

  function clear() {
    selectedIds.clear()
    allResultsSelected = false
    updateBar()
  }

  function toggleRecord(id: unknown, checked: boolean): void {
    const key = String(id)
    if (checked) {
      selectedIds.add(key)
    } else {
      selectedIds.delete(key)
      if (allResultsSelected) allResultsSelected = false
    }
    const row = document.querySelector(`tbody tr[data-id="${id}"]`)
    if (row) row.classList.toggle('sel', checked)
    updateBar()
    updateCheckbox()
  }

  function toggleAll(checked: boolean): void {
    const checkboxes = document.querySelectorAll<HTMLInputElement>(
      'tbody td.check input[type="checkbox"]'
    )
    for (const cb of checkboxes) {
      const id = cb.dataset.id!
      cb.checked = checked
      if (checked) {
        selectedIds.add(id)
      } else {
        selectedIds.delete(id)
      }
      const row = cb.closest('tr')
      if (row) row.classList.toggle('sel', checked)
    }

    if (!checked) allResultsSelected = false
    updateBar()
  }

  function updateBar() {
    const { currentRecords, currentPagination } = getState()
    const info = byId('selection-info')
    const sendGroup = document.getElementById('send-selection-group')
    const addBtn = document.getElementById('btn-send-add')
    const banner = byId('select-all-banner')
    const totalCount = byId('total-results-count')
    const count = byId('selection-count')

    if (selectedIds.size > 0 || allResultsSelected) {
      info.style.display = 'inline'
      if (sendGroup) sendGroup.style.visibility = 'visible'

      if (allResultsSelected) {
        const total = currentPagination?.total || selectedIds.size
        count.textContent = `All ${total} selected`
        banner.style.display = 'none'
        if (addBtn) addBtn.style.display = 'none'
      } else {
        count.textContent = `${selectedIds.size} selected`
        if (addBtn) addBtn.style.display = ''

        const allOnPageSelected =
          selectedIds.size === currentRecords.length && currentRecords.length > 0
        const total = currentPagination?.total ?? 0
        if (allOnPageSelected && total > currentRecords.length) {
          totalCount.textContent = String(total)
          banner.style.display = 'inline'
        } else {
          banner.style.display = 'none'
        }
      }
    } else {
      info.style.display = 'none'
      if (sendGroup) sendGroup.style.visibility = 'hidden'
      banner.style.display = 'none'
    }
  }

  function updateCheckbox() {
    const selectAll = document.getElementById('select-all') as HTMLInputElement | null
    if (!selectAll) return
    const total = document.querySelectorAll('tbody td.check input[type="checkbox"]').length
    if (total === 0) return
    selectAll.checked = selectedIds.size === total
    selectAll.indeterminate = selectedIds.size > 0 && selectedIds.size < total
  }

  function selectAllResults() {
    allResultsSelected = true
    updateBar()
  }

  /**
   * Submit the current selection to the server. `strategy` is how to combine
   * it with the stored selection for this model. 'add' is rejected by the
   * server when either side is filter-mode; callers should hide the "Add"
   * button under those conditions to keep the UX honest.
   */
  async function send(strategy: SelectionStrategy = 'replace'): Promise<void> {
    if (selectedIds.size === 0 && !allResultsSelected) return

    const { modelName, activeFilters, currentPagination, currentQuery } = getState()
    const args: SelectionArgs = { model: modelName, strategy }
    if (sent?.model === modelName) args.selectionId = sent.selectionId
    if (allResultsSelected) {
      // The query and the filters together name the results the user saw.
      args.mode = 'filter'
      args.filters = { ...activeFilters }
      if (currentQuery) args.query = currentQuery
      args.total = currentPagination?.total || selectedIds.size
    } else {
      args.mode = 'ids'
      args.ids = [...selectedIds]
      args.total = selectedIds.size
    }

    const stored = await storeSelection(app, statusBar, selectToolName, args)
    if (stored) sent = stored
  }

  return { clear, toggleRecord, toggleAll, selectAllResults, send }
}
