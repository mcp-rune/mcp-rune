/**
 * Interactive filter editor for MCP App table views.
 *
 * Drives a popover panel containing one row per active filter:
 * `[type-selector] [value-input] [remove]`. "Add filter" appends a new
 * row populated from any unused filter definition; "Clear all" empties
 * the panel; "Apply" gathers the row values into a filter object and
 * dispatches `onApply(filters)`.
 *
 * Filter metadata comes from the app's payload (`filterDefinitions`,
 * which is `getSearchConfig(ModelClass).filters`). The popover does not
 * invent type information — supported shapes:
 *
 *   - `{ enumValues: [...] }`         → <select> populated from enumValues
 *                                       (wins regardless of `type`, so a relation
 *                                       filter that pre-resolves its options
 *                                       renders as a dropdown)
 *   - `{ type: 'text' }`              → <input type="text">
 *   - `{ type: 'relation' }`          → <input type="text"> (id string) when no
 *                                       enumValues are supplied
 *   - `{ type: 'date_range' }`        → two <input type="date">
 *   - `{ type: 'integer_range' | 'numeric_range' }` → two <input type="number">
 *
 * Any unknown type falls back to a plain text input.
 */

import type { FilterDefinition, FilterValues } from '#src/mcp/apps/app-payloads.js'

import { escapeHtml, humanize } from './helpers.js'

type FilterDefinitions = Record<string, FilterDefinition>

export interface FilterPopoverOptions {
  /** Button that toggles the panel. */
  trigger: HTMLElement
  /** Container element for the popover. */
  panel: HTMLElement
  /** Where filter rows are rendered. */
  rowsContainer: HTMLElement
  /** "Add filter" button. */
  addBtn: HTMLElement
  /** "Clear all" button. */
  clearBtn: HTMLElement
  /** "Apply" button. */
  applyBtn: HTMLElement
  /** Returns the current filterDefinitions map. */
  getDefinitions: () => FilterDefinitions | null | undefined
  /** Returns the currently applied filters. */
  getCurrentFilters: () => FilterValues | null | undefined
  /** Called with the gathered filter values. */
  onApply: (filters: FilterValues) => void
}

export interface FilterPopover {
  open(): void
  close(): void
  toggle(): void
}

export function createFilterPopover({
  trigger,
  panel,
  rowsContainer,
  addBtn,
  clearBtn,
  applyBtn,
  getDefinitions,
  getCurrentFilters,
  onApply
}: FilterPopoverOptions): FilterPopover {
  function open() {
    syncRowsFromCurrentFilters()
    panel.style.display = 'flex'
    trigger.setAttribute('aria-expanded', 'true')
  }

  function close() {
    const focusWasInside = panel.contains(panel.ownerDocument.activeElement)
    panel.style.display = 'none'
    trigger.setAttribute('aria-expanded', 'false')
    if (focusWasInside) trigger.focus()
  }

  function isOpen() {
    return panel.style.display !== 'none' && Boolean(panel.style.display)
  }

  function toggle() {
    if (isOpen()) {
      close()
    } else {
      open()
    }
  }

  function syncRowsFromCurrentFilters() {
    rowsContainer.innerHTML = ''
    const filters = getCurrentFilters() || {}
    const defs = getDefinitions() || {}
    const keys = Object.keys(filters)
    if (keys.length === 0) {
      // Seed with one empty row so the user has something to fill in.
      appendRow(null, defs, filters)
      return
    }
    for (const name of keys) {
      appendRow(name, defs, filters)
    }
  }

  function appendRow(
    initialName: string | null,
    definitions: FilterDefinitions,
    currentFilters: FilterValues
  ): void {
    const row = document.createElement('div')
    row.className = 'mr-popover-row'

    const select = document.createElement('select')
    select.className = 'field-type'
    select.setAttribute('aria-label', 'Filter field')
    const usedKeys = new Set(getUsedKeys(rowsContainer))
    const allKeys = Object.keys(definitions)
    const optionKeys = allKeys.filter((k) => k === initialName || !usedKeys.has(k))
    if (optionKeys.length === 0 && allKeys.length > 0) optionKeys.push(allKeys[0]!)

    for (const key of optionKeys) {
      const opt = document.createElement('option')
      opt.value = key
      opt.textContent = definitions[key]?.label || humanize(key)
      if (key === initialName) opt.selected = true
      select.appendChild(opt)
    }
    row.appendChild(select)

    const valueWrap = document.createElement('span')
    valueWrap.className = 'field-value'
    row.appendChild(valueWrap)

    const removeBtn = document.createElement('button')
    removeBtn.type = 'button'
    removeBtn.className = 'btn-remove'
    removeBtn.textContent = '×'
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      const nextFocus =
        row.nextElementSibling?.querySelector<HTMLElement>('select.field-type') ?? addBtn
      row.remove()
      nextFocus.focus()
    })
    row.appendChild(removeBtn)

    function renderValueInput(filterName: string): void {
      valueWrap.innerHTML = ''
      const def = definitions[filterName] || {}
      const fieldLabel = def.label || (filterName ? humanize(filterName) : 'Filter value')
      removeBtn.setAttribute('aria-label', `Remove filter ${fieldLabel}`)
      const initialValue = initialName === filterName ? currentFilters[filterName] : undefined
      const input = buildInput(def, initialValue, fieldLabel)
      valueWrap.appendChild(input)
    }

    select.addEventListener('change', () => renderValueInput(select.value))
    renderValueInput(select.value)

    rowsContainer.appendChild(row)
  }

  function getUsedKeys(container: HTMLElement): string[] {
    return Array.from(container.querySelectorAll<HTMLSelectElement>('select.field-type')).map(
      (s) => s.value
    )
  }

  function buildInput(
    definition: FilterDefinition,
    initialValue: unknown,
    fieldLabel: string
  ): HTMLElement {
    const type = definition.type || 'text'

    if (Array.isArray(definition.enumValues)) {
      const select = document.createElement('select')
      select.dataset.kind = 'enum'
      select.setAttribute('aria-label', fieldLabel)
      const blank = document.createElement('option')
      blank.value = ''
      blank.textContent = '— Any —'
      select.appendChild(blank)
      for (const v of definition.enumValues) {
        const opt = document.createElement('option')
        opt.value = String(v)
        opt.textContent = humanize(String(v))
        select.appendChild(opt)
      }
      // Chosen once every option is in, as a browser keeps it and a DOM written for tests may not.
      if (definition.enumValues.some((v) => String(v) === String(initialValue))) {
        select.value = String(initialValue)
      }
      return select
    }

    if (type === 'date_range' || type === 'integer_range' || type === 'numeric_range') {
      const wrap = document.createElement('span')
      wrap.className = 'field-range'
      wrap.dataset.kind = type
      const inputType = type === 'date_range' ? 'date' : 'number'
      const from = document.createElement('input')
      from.type = inputType
      from.placeholder = 'from'
      from.setAttribute('aria-label', `${fieldLabel} from`)
      const to = document.createElement('input')
      to.type = inputType
      to.placeholder = 'to'
      to.setAttribute('aria-label', `${fieldLabel} to`)

      if (initialValue && typeof initialValue === 'object') {
        const range = initialValue as Record<string, unknown>
        const fromKey = range.from !== undefined ? 'from' : 'min'
        const toKey = range.to !== undefined ? 'to' : 'max'
        if (range[fromKey] != null) from.value = String(range[fromKey])
        if (range[toKey] != null) to.value = String(range[toKey])
      }

      wrap.appendChild(from)
      const sep = document.createElement('span')
      sep.textContent = '–'
      wrap.appendChild(sep)
      wrap.appendChild(to)
      return wrap
    }

    const input = document.createElement('input')
    input.type = 'text'
    input.dataset.kind = type
    input.setAttribute('aria-label', fieldLabel)
    input.placeholder = escapeHtml(definition.label || '')
    if (initialValue != null) input.value = String(initialValue)
    return input
  }

  function collectFilters(): FilterValues {
    const filters: FilterValues = {}
    const rows = rowsContainer.querySelectorAll('.mr-popover-row')
    for (const row of rows) {
      const select = row.querySelector<HTMLSelectElement>('select.field-type')
      if (!select) continue
      const name = select.value
      if (!name) continue
      const value = readRowValue(row)
      if (value !== undefined && value !== '') {
        filters[name] = value
      }
    }
    return filters
  }

  function readRowValue(row: Element): unknown {
    const range = row.querySelector<HTMLElement>('.field-range')
    if (range) {
      const inputs = range.querySelectorAll('input')
      const from = inputs[0]?.value || ''
      const to = inputs[1]?.value || ''
      if (!from && !to) return undefined
      const obj: { from?: string | number; to?: string | number } = {}
      if (from) obj.from = range.dataset.kind === 'date_range' ? from : Number(from)
      if (to) obj.to = range.dataset.kind === 'date_range' ? to : Number(to)
      return obj
    }
    const valueEl = row.querySelector<HTMLSelectElement | HTMLInputElement>(
      '.field-value select, .field-value input'
    )
    if (!valueEl) return undefined
    return valueEl.value
  }

  trigger.addEventListener('click', (e) => {
    e.stopPropagation()
    toggle()
  })

  for (const target of [trigger, panel]) {
    target.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !isOpen()) return
      e.preventDefault()
      close()
      trigger.focus()
    })
  }

  addBtn.addEventListener('click', () => {
    appendRow(null, getDefinitions() || {}, getCurrentFilters() || {})
  })

  clearBtn.addEventListener('click', () => {
    rowsContainer.innerHTML = ''
    onApply({})
    close()
  })

  applyBtn.addEventListener('click', () => {
    const filters = collectFilters()
    onApply(filters)
    close()
  })

  return { open, close, toggle }
}
