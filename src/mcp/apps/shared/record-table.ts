/**
 * The table the find and view-selection views share: a header and a cell per
 * column of a list schema, each cell drawn by its kind's renderer, and, for a
 * view that acts on a row's record, a last column for the control that does.
 * What a view adds, it passes in: a first column, a line in place of a
 * record that could not be read, and that control.
 */

import type { ListSchema } from '#src/mcp/apps/app-payloads.js'

import { renderCellValue } from './kind-renderers.js'

type TableRecord = Record<string, unknown>

/** What a view puts in a row beside the cells of its columns. */
export interface RecordRowParts {
  /** The cell that opens the row, before its columns. */
  leading?: HTMLTableCellElement
  /** Why the record could not be read: shown across the columns, in place of their cells. */
  error?: string | undefined
  /** The control that acts on the record, in the row's last cell, left empty without one. */
  action?: HTMLElement
}

export interface RecordTableOptions {
  /**
   * The last column: the class of its cells, and the name its header gives
   * it to a screen reader. Absent, the table has no such column.
   */
  action?: { className: string; label: string }
  /** The header cell that opens the header row, for a view whose rows open with a cell of their own. */
  leadingHeader?: HTMLTableCellElement
  /** Builds what a row carries beside its columns; `tr` is the row, for a view that listens on it. */
  row: (record: TableRecord, tr: HTMLTableRowElement) => RecordRowParts
}

/** Build the table of `records`, a row each, under the columns `schema` declares. */
export function buildRecordTable(
  schema: ListSchema,
  records: TableRecord[],
  { action, leadingHeader, row }: RecordTableOptions
): HTMLTableElement {
  const table = document.createElement('table')
  table.className = 'mr-table'

  const thead = document.createElement('thead')
  const headerRow = document.createElement('tr')
  if (leadingHeader) headerRow.appendChild(leadingHeader)
  for (const col of schema.columns) {
    const th = document.createElement('th')
    th.textContent = col.label
    headerRow.appendChild(th)
  }
  if (action) {
    const actionTh = document.createElement('th')
    actionTh.className = action.className
    const actionThLabel = document.createElement('span')
    actionThLabel.className = 'mr-visually-hidden'
    actionThLabel.textContent = action.label
    actionTh.appendChild(actionThLabel)
    headerRow.appendChild(actionTh)
  }
  thead.appendChild(headerRow)
  table.appendChild(thead)

  const tbody = document.createElement('tbody')
  for (const record of records) {
    const tr = document.createElement('tr')
    tr.dataset.id = String(record.id)
    const parts = row(record, tr)

    if (parts.leading) tr.appendChild(parts.leading)

    if (parts.error) {
      const td = document.createElement('td')
      td.colSpan = schema.columns.length
      td.textContent = parts.error
      tr.appendChild(td)
    } else {
      for (const col of schema.columns) {
        const td = document.createElement('td')
        td.appendChild(renderCellValue(record[col.name], col))
        tr.appendChild(td)
      }
    }

    // A row with no control still has its last cell, empty, so every row
    // has a cell under each header.
    if (action) {
      const actionTd = document.createElement('td')
      actionTd.className = action.className
      if (parts.action) actionTd.appendChild(parts.action)
      tr.appendChild(actionTd)
    }

    tbody.appendChild(tr)
  }
  table.appendChild(tbody)

  return table
}
