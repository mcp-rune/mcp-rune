/**
 * The result list the pick and multi-pick views share: the row a result is
 * shown in, and the bar that counts the selection and offers to send it.
 * Its styles are `result-list.css`.
 */

import type { PickResultPayload } from '#src/mcp/apps/app-payloads.js'

import { byId, humanize } from './helpers.js'

export interface ResultRowOptions {
  /** Whether the result is in the selection already. */
  selected: boolean
  /**
   * Whether results carry the type of entity they are, as a group search's
   * do: the row then shows `entityType` as a badge and seeds its avatar from
   * it, and leaves it out of the fields listed under the name.
   */
  typed?: boolean
  /** Called with the new state when the checkbox, or a click on the row, toggles it. */
  onToggle: (checked: boolean) => void
}

/**
 * Build the row of one result: its checkbox, an avatar of initials, the text
 * it is shown by, and the lookup fields it carries beside it.
 */
export function buildResultRow(
  result: PickResultPayload,
  { selected, typed = false, onToggle }: ResultRowOptions
): HTMLDivElement {
  const entityType = typed ? result.entityType : undefined

  const row = document.createElement('div')
  row.className = 'mr-result'
  if (selected) row.classList.add('active')

  const toggle = (): void => {
    onToggle(cb.checked)
    row.classList.toggle('active', cb.checked)
  }

  const cb = document.createElement('input')
  cb.type = 'checkbox'
  cb.className = 'mr-check'
  cb.checked = selected
  cb.setAttribute('aria-label', `Select ${result.display}`)
  cb.addEventListener('change', (e) => {
    e.stopPropagation()
    toggle()
  })
  row.appendChild(cb)

  // Initials avatar: of the entity type where results carry one, otherwise of the display text.
  const mark = document.createElement('span')
  mark.className = 'rmark'
  mark.textContent =
    (entityType || result.display || '?')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 2)
      .toUpperCase() || '?'
  row.appendChild(mark)

  const body = document.createElement('span')
  body.className = 'rbody'

  if (entityType) {
    const tag = document.createElement('span')
    tag.className = 'mr-badge neutral'
    tag.style.marginRight = '6px'
    tag.textContent = humanize(entityType)
    body.appendChild(tag)
  }

  const display = document.createElement('span')
  display.className = 'rname'
  display.textContent = result.display
  body.appendChild(display)

  const extraFields = Object.entries(result)
    .filter(([k]) => k !== 'id' && k !== 'display' && !(typed && k === 'entityType'))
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
    toggle()
  })

  return row
}

/** Show how many results are selected, with the button that sends them, or hide both when none is. */
export function updateSelectionBar(count: number): void {
  const info = byId('selection-info')
  const sendBtn = byId('btn-send-selection')

  if (count > 0) {
    info.style.display = 'inline'
    sendBtn.style.visibility = 'visible'
    byId('selection-count').textContent = `${count} selected`
  } else {
    info.style.display = 'none'
    sendBtn.style.visibility = 'hidden'
  }
}
