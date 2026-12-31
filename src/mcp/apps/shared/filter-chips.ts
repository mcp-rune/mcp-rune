/**
 * Shared filter chip rendering for table-view MCP apps.
 *
 * Renders active filter chips from a `filterDefinitions` map. The
 * interactive filter editor lives in `filter-popover.ts`; this module is
 * the read-only summary shown next to the title bar.
 */

import type { FilterDefinition, FilterValues } from '#src/mcp/apps/app-payloads.js'

import { escapeHtml, humanize } from './helpers.js'

/**
 * Render the active filters as chips into `container`: one chip per filter,
 * labelled from its definition. `append` adds to the chips already there
 * instead of replacing them.
 */
export function renderFilterChips(
  container: HTMLElement,
  filters: FilterValues,
  definitions: Record<string, FilterDefinition>,
  { append = false }: { append?: boolean } = {}
): void {
  const keys = Object.keys(filters)

  if (keys.length === 0) {
    if (!append) container.style.display = 'none'
    return
  }

  container.style.display = 'flex'
  if (!append) container.innerHTML = ''

  for (const name of keys) {
    const value = filters[name]
    const def = definitions[name] || {}
    const label = def.label || humanize(name)
    const displayValue = formatFilterValue(value, def)

    const chip = document.createElement('span')
    chip.className = 'mr-badge neutral'
    chip.innerHTML =
      `<span class="pk">${escapeHtml(label)}</span> ` +
      `<span class="v">${escapeHtml(displayValue)}</span>`

    container.appendChild(chip)
  }
}

/** A filter value as a chip shows it: a string, a number, a list or a range. */
export function formatFilterValue(value: unknown, definition: FilterDefinition): string {
  if (Array.isArray(value)) {
    return value.map((v) => humanize(String(v))).join(', ')
  }

  if (typeof value === 'object' && value !== null) {
    return formatRangeValue(value as Record<string, unknown>, definition)
  }

  if (typeof value === 'string') {
    if (definition.type === 'text') return `"${value}"`
    return humanize(value)
  }

  return String(value)
}

/** A range filter's value, with `from`/`to` or `min`/`max` keys, as a chip shows it. */
export function formatRangeValue(
  value: Record<string, unknown>,
  definition: FilterDefinition
): string {
  const isDate = definition.type === 'date_range'
  const fromKey = value.from !== undefined ? 'from' : value.min !== undefined ? 'min' : null
  const toKey = value.to !== undefined ? 'to' : value.max !== undefined ? 'max' : null

  const from = fromKey ? value[fromKey] : null
  const to = toKey ? value[toKey] : null

  if (from != null && to != null) return `${from} — ${to}`
  if (from != null) return isDate ? `from ${from}` : `≥ ${from}`
  if (to != null) return isDate ? `until ${to}` : `≤ ${to}`
  return '(any)'
}
