/**
 * Shared selection logic for MCP Apps.
 *
 * Centralizes the "store selection on server + show status feedback" pattern
 * used by all selection-enabled apps (find-model-app, pick-model-app,
 * multi-pick-model-app, view-selection-app). Also provides a table-selection
 * factory that encapsulates the full selection state management for paginated
 * table apps (find-model-app, view-selection-app).
 */

import { humanize, pluralize } from './helpers.js'
import { showStatus, readToolResult, handResultToModel } from './app-init.js'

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
 * @param {Object} app - MCP App instance
 * @param {HTMLElement} statusBar - Status bar element
 * @param {string} selectToolName - Server-side select tool name
 * @param {Object} args - Selection args (selectionId?, model, mode, ids/filters, total, strategy)
 * @returns {Promise<Object|null>} The stored selection, with its `selectionId`; null on failure
 */
export async function storeSelection(app, statusBar, selectToolName, args) {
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

function setSendButtonsDisabled(disabled) {
  for (const button of document.querySelectorAll('[data-sends-selection]')) {
    button.disabled = disabled
  }
}

async function sendSelection(app, statusBar, selectToolName, args) {
  let stored
  try {
    stored = await callSelectTool(app, statusBar, selectToolName, args)
    if (stored.code === 'selection_not_found' && args.selectionId) {
      const { selectionId: _expired, ...fresh } = args
      stored = await callSelectTool(app, statusBar, selectToolName, fresh)
    }
  } catch (err) {
    showStatus(statusBar, 'Failed to save selection: ' + err.message, 'error')
    return null
  }
  if (stored.error) {
    showStatus(statusBar, stored.error, 'error')
    return null
  }
  // Not awaited: the view must hold the new handle before the host can act on
  // it, or a second send would store a second selection.
  handResultToModel(app, stored.result)

  const total = args.total
  const modelLabel = args.model ? humanize(args.model) : 'record'
  const pluralLabel = total !== 1 ? pluralize(modelLabel) : modelLabel
  const verb = args.strategy === 'add' ? 'added to selection' : 'selected'
  showStatus(statusBar, `${total} ${pluralLabel} ${verb}`, 'success')
  return stored.data.selection ?? null
}

async function callSelectTool(app, statusBar, selectToolName, args) {
  const result = await app.callServerTool({ name: selectToolName, arguments: args })
  const { data, error, code } = readToolResult(result, statusBar)
  return { result, data, error, code }
}

// ─── Table Selection Factory ─────────────────────────────────────────────────

/**
 * Create a table selection controller for paginated table apps.
 *
 * Encapsulates all selection state (selectedIds Set, allResultsSelected flag)
 * and DOM updates (selection bar, escalation banner, select-all checkbox).
 * The app provides a `getState()` callback so the controller always reads
 * fresh data without maintaining duplicate state.
 *
 * @param {Object} options
 * @param {Object} options.app - MCP App instance
 * @param {HTMLElement} options.statusBar - Status bar element
 * @param {string} options.selectToolName - Server-side select tool name
 * @param {Function} options.getState - Returns { modelName, currentRecords, currentPagination, activeFilters, currentQuery }
 */
export function createTableSelection({ app, statusBar, selectToolName, getState }) {
  const selectedIds = new Set()
  let allResultsSelected = false
  let sent = null

  function clear() {
    selectedIds.clear()
    allResultsSelected = false
    updateBar()
  }

  function toggleRecord(id, checked) {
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

  function toggleAll(checked) {
    const checkboxes = document.querySelectorAll('tbody td.check input[type="checkbox"]')
    for (const cb of checkboxes) {
      const id = cb.dataset.id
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
    const info = document.getElementById('selection-info')
    const sendGroup = document.getElementById('send-selection-group')
    const addBtn = document.getElementById('btn-send-add')
    const banner = document.getElementById('select-all-banner')
    const totalCount = document.getElementById('total-results-count')

    if (selectedIds.size > 0 || allResultsSelected) {
      info.style.display = 'inline'
      if (sendGroup) sendGroup.style.visibility = 'visible'

      if (allResultsSelected) {
        const total = currentPagination?.total || selectedIds.size
        document.getElementById('selection-count').textContent = `All ${total} selected`
        banner.style.display = 'none'
        if (addBtn) addBtn.style.display = 'none'
      } else {
        document.getElementById('selection-count').textContent = `${selectedIds.size} selected`
        if (addBtn) addBtn.style.display = ''

        const allOnPageSelected =
          selectedIds.size === currentRecords.length && currentRecords.length > 0
        const moreResultsExist = currentPagination?.total > currentRecords.length
        if (allOnPageSelected && moreResultsExist) {
          totalCount.textContent = currentPagination.total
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
    const selectAll = document.getElementById('select-all')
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
   * Submit the current selection to the server.
   *
   * @param {'replace' | 'add'} [strategy='replace'] — how to combine with the
   *   stored selection for this model. 'add' is rejected by the server when
   *   either side is filter-mode; callers should hide the "Add" button under
   *   those conditions to keep the UX honest.
   */
  async function send(strategy = 'replace') {
    if (selectedIds.size === 0 && !allResultsSelected) return

    const { modelName, activeFilters, currentPagination, currentQuery } = getState()
    const args = { model: modelName, strategy }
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
