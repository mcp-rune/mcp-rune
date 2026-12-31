/**
 * Show Record MCP App — Client-side
 *
 * Renders read-only detail cards for one or more records from a schema
 * received via the MCP Apps protocol.
 */

import '../../shared/kind-renderers.runtime.js'

import type {
  DetailFieldDefinition,
  DetailSchema,
  ShowPayload,
  ShowRecordPayload
} from '#src/mcp/apps/app-payloads.js'

import {
  connectApp,
  drawContent,
  initApp,
  readToolResult,
  showLoadError
} from '../../shared/app-init.js'
import { createApp } from '../../shared/apps-client.js'
import { byId, pluralize } from '../../shared/helpers.js'
import { renderCellValue } from '../../shared/kind-renderers.js'

// ─── MCP App Connection ─────────────────────────────────────────────────────

const app = createApp({ name: 'Show Record', version: '1.0.0' })

app.addEventListener('toolresult', (result) => {
  const { data, error } = readToolResult<ShowPayload>(result, statusBar)
  if (!data?.schema || !data.records) {
    showLoadError(statusBar, error || 'The tool returned no records to show', {
      title: byId('detail-title'),
      container: byId('detail-container')
    })
    return
  }

  const { schema, records, cappedMessage } = data
  drawContent(statusBar, () => renderRecords(schema, records, cappedMessage))
})

initApp(app)
await connectApp(app)

// ─── Rendering ──────────────────────────────────────────────────────────────

function renderRecords(
  schema: DetailSchema,
  records: ShowRecordPayload[],
  cappedMessage: string | undefined
): void {
  const isMulti = records.length > 1
  const titleEl = byId('detail-title')
  titleEl.textContent = isMulti ? pluralize(schema.title) + ' Details' : schema.title + ' Detail'

  const container = byId('detail-container')
  container.innerHTML = ''

  if (cappedMessage) {
    const cap = document.createElement('p')
    cap.className = 'mr-cap'
    cap.textContent = cappedMessage
    container.appendChild(cap)
  }

  if (records.length === 0) {
    container.innerHTML = '<div class="mr-empty">No records found</div>'
    return
  }

  for (const entry of records) {
    if (entry.error) {
      const line = document.createElement('p')
      line.className = 'mr-errline'
      line.textContent = `Record #${entry.id}: ${entry.error}`
      container.appendChild(line)
      continue
    }

    if (!entry.data) continue

    // Per-card heading for multi-record views
    if (isMulti) {
      const heading = document.createElement('div')
      heading.className = 'mr-recordhd'
      heading.textContent = getRecordTitle(schema, entry.data)
      container.appendChild(heading)
    }

    const card = buildCard(schema.fields, entry.data)

    if (card.children.length === 0) {
      const empty = document.createElement('div')
      empty.className = 'mr-empty'
      empty.textContent = 'No data available'
      container.appendChild(empty)
      continue
    }

    container.appendChild(card)
  }
}

/**
 * Derive a human-readable title for a record.
 * Checks title, name, first string field, falls back to #id.
 */
function getRecordTitle(schema: DetailSchema, record: Record<string, unknown>): string {
  if (record.title) return String(record.title)
  if (record.name) return String(record.name)

  // First non-empty string field
  for (const field of schema.fields) {
    const val = record[field.name]
    if (field.name !== 'id' && typeof val === 'string' && val) return val
  }

  return record.id ? `#${record.id}` : 'Record'
}

function buildCard(fields: DetailFieldDefinition[], record: Record<string, unknown>): HTMLElement {
  const card = document.createElement('div')
  card.className = 'mr-detail'

  for (const field of fields) {
    const value = record[field.name]
    if (value === null || value === undefined || value === '') continue
    if (value === false && field.type !== 'boolean') continue

    const isWide = field.type === 'text'

    const row = document.createElement('div')
    row.className = 'mr-detail-row' + (isWide ? ' wide' : '')

    const label = document.createElement('div')
    label.className = 'mr-detail-label'
    label.textContent = field.label

    const valueEl = document.createElement('div')
    valueEl.className = 'mr-detail-value'
    valueEl.appendChild(renderCellValue(value, field))

    row.appendChild(label)
    row.appendChild(valueEl)
    card.appendChild(row)
  }

  return card
}

// ─── Status ─────────────────────────────────────────────────────────────────

const statusBar = byId('status-bar')
