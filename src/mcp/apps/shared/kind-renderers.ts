/**
 * Browser DOM rendering for kinds.
 *
 * The kind taxonomy (parse / serialize / toInput / fromInput / describe /
 * validate / label / htmlInputType / promptType) lives in
 * `src/mcp/models/kinds/`. This module is the only place that adds the one
 * piece those descriptors cannot carry: `render(value, opts) -> Node`.
 *
 * `getKindRenderer(kind, format)` returns a kind descriptor decorated with a
 * `render` function. `renderCellValue` is the single consumption point for
 * list, detail, and search cell rendering. Deployers extend rendering
 * through the `kinds: { <name>: { render: { … } } }` option on
 * `AppRegistry`, which the iframe runtime in `kind-renderers.runtime.ts`
 * translates into `registerKindRenderer` calls before the bundled app code
 * runs.
 */

import { humanize } from '#src/mcp/models/kinds/helpers.js'
import type { KindDescriptor, KindOpts } from '#src/mcp/models/kinds/index.js'
import { getKind, LINK_SCHEMES, UnknownKindError } from '#src/mcp/models/kinds/index.js'

import { calendarDay } from './calendar-day.js'
import { hostFormat, onHostFormatChange } from './host-format.js'

export interface FormatHelpers {
  text(str: string | null | undefined): HTMLSpanElement
  empty(): HTMLSpanElement
  badge(label: string, opts?: { icon?: string; className?: string }): HTMLSpanElement
  link(href: string, label?: string): HTMLAnchorElement
  tagList(items: unknown[] | null | undefined, opts?: { humanizeItems?: boolean }): HTMLSpanElement
  rating(value: number, max?: number): HTMLSpanElement
  /** A date and time, in the host's locale and time zone unless `locale` names another. */
  intlDateTime(
    date: Date,
    opts?: { locale?: string; dateStyle?: string; timeStyle?: string }
  ): string
  /**
   * A date-only value, in the host's locale unless `locale` names another,
   * formatted in UTC. `date` is the UTC midnight of the day shown:
   * `renderCellValue` reads a `date` kind's value with `calendarDay`, which
   * answers the day it names as that midnight whatever shape it was stored
   * in, so the day shown is the day stored in every time zone.
   */
  intlDate(date: Date, opts?: { locale?: string; dateStyle?: string }): string
}

function linkable(href: string): boolean {
  try {
    return LINK_SCHEMES.has(new URL(href).protocol)
  } catch {
    return false
  }
}

export const helpers: FormatHelpers = {
  text(str) {
    const span = document.createElement('span')
    span.textContent = str == null ? '' : String(str)
    return span
  },
  empty() {
    const span = document.createElement('span')
    span.textContent = '—'
    span.style.color = 'var(--ink-4)'
    return span
  },
  badge(label, { icon, className } = {}) {
    const span = document.createElement('span')
    span.className = `mr-badge${className ? ' ' + className : ''}`
    span.textContent = icon ? `${icon} ${label}` : label
    return span
  },
  /** A link to `href` when its scheme is http, https or mailto; otherwise an anchor with no `href`, which reads as text. */
  link(href, label) {
    const a = document.createElement('a')
    a.textContent = label ?? href
    if (!linkable(href)) return a
    a.className = 'mr-detail-link'
    a.href = href
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
    return a
  },
  tagList(items, { humanizeItems = true } = {}) {
    if (!items?.length) {
      const span = document.createElement('span')
      span.className = 'mr-empty-val'
      span.textContent = 'None'
      return span
    }
    const container = document.createElement('span')
    container.className = 'mr-badge-row'
    for (const item of items) {
      const tag = document.createElement('span')
      tag.className = 'mr-badge'
      tag.textContent = humanizeItems ? humanize(String(item)) : String(item)
      container.appendChild(tag)
    }
    return container
  },
  /** Stars drawn as an image named by the rating, "4 of 5", which a screen reader reads in place of the glyphs. */
  rating(value, max = 5) {
    const span = document.createElement('span')
    span.className = 'mr-rating'
    const n = Math.max(0, Math.min(max, Number(value) || 0))
    span.setAttribute('role', 'img')
    span.setAttribute('aria-label', `${n} of ${max}`)
    span.textContent = '★'.repeat(n) + '☆'.repeat(max - n)
    return span
  },
  intlDateTime(date, { locale, dateStyle = 'medium', timeStyle = 'short' } = {}) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return ''
    const host = hostFormat()
    return new Intl.DateTimeFormat(locale ?? host.locale, {
      dateStyle: dateStyle as 'full' | 'long' | 'medium' | 'short',
      timeStyle: timeStyle as 'full' | 'long' | 'medium' | 'short',
      ...(host.timeZone && { timeZone: host.timeZone })
    }).format(date)
  },
  intlDate(date, { locale, dateStyle = 'medium' } = {}) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return ''
    return new Intl.DateTimeFormat(locale ?? hostFormat().locale, {
      dateStyle: dateStyle as 'full' | 'long' | 'medium' | 'short',
      timeZone: 'UTC'
    }).format(date)
  }
}

export type KindRenderer = (value: unknown, opts?: KindRenderOpts) => Node

export interface KindRenderOpts extends KindOpts {
  column?: Record<string, unknown>
}

export interface KindWithRenderer extends KindDescriptor {
  render: KindRenderer
}

const rendererRegistry = new Map<string, KindRenderer>()

const defaultRender: KindRenderer = (v) => helpers.text(v == null ? '' : String(v))

function key(kind: string, format?: string): string {
  return format ? `${kind.toLowerCase()}:${format.toLowerCase()}` : kind.toLowerCase()
}

/**
 * Override the DOM `render` function for a kind (optionally narrowed by
 * `format`). Non-DOM behavior (parse / serialize / describe / validate)
 * stays in `src/mcp/models/kinds/`; this layer only adds the
 * `(value, opts) => Node` decoration.
 */
export function registerKindRenderer(
  kind: string,
  renderer: { render: KindRenderer },
  { format }: { format?: string } = {}
): void {
  if (!renderer || typeof renderer.render !== 'function') {
    throw new Error(
      `registerKindRenderer expects a { render } DOM renderer. Got: ${JSON.stringify(Object.keys(renderer || {}))}`
    )
  }
  rendererRegistry.set(key(kind, format), renderer.render)
}

const warnedUnknownKinds = new Set<string>()

/**
 * Never throws: the iframe bundle bakes the built-in kind registry at build
 * time, so a deployer kind registered only server-side resolves here as
 * unknown. Display degrades to string semantics (with a one-time console
 * warning) instead of killing the cell or the form — server-side behavior
 * (parse, validate, describe) remains authoritative and loud. Render-hint
 * resolution mirrors `getKind`'s three steps: `kind:format` narrowing, then
 * `format` as a top-level kind, then the bare `kind`. See the apps record.
 */
export function getKindRenderer(kind: string | undefined, format?: string): KindWithRenderer {
  let descriptor: KindDescriptor
  try {
    descriptor = getKind(kind, format)
  } catch (err) {
    if (!(err instanceof UnknownKindError)) throw err
    const unknown = `${kind ?? ''}${format ? `:${format}` : ''}`
    if (!warnedUnknownKinds.has(unknown)) {
      warnedUnknownKinds.add(unknown)
      console.warn(
        `[mcp-rune] Unknown kind "${unknown}" in this app bundle — rendering with string semantics. ` +
          `Add a render hint via AppRegistry({ kinds }) for custom display, or declare the ` +
          `attribute as a kind:format narrowing of a built-in to inherit its input handling.`
      )
    }
    descriptor = getKind('string')
  }
  const k = (kind || 'string').toLowerCase()
  const f = format?.toLowerCase()
  const render =
    (f ? (rendererRegistry.get(key(k, f)) ?? rendererRegistry.get(f)) : undefined) ??
    rendererRegistry.get(k) ??
    defaultRender
  return { ...descriptor, render }
}

/** What picks a cell's renderer: the column's kind (or `type`) and its format. */
type CellColumn = { kind?: string; type?: string; format?: string }

/**
 * Single consumption point for list/detail/search cell rendering.
 * Returns a DOM Node ready to append. Null/undefined renders as an em-dash.
 *
 * `column` is the column or field the cell belongs to: one a list or detail
 * schema declares, passed as it is, or any object that names a kind. A
 * renderer reads whatever else it carries (`enumHints`, `max`) from
 * `opts.column`.
 */
export function renderCellValue(
  rawApiValue: unknown,
  column: CellColumn | (CellColumn & { [k: string]: unknown }) = {},
  opts: KindRenderOpts = {}
): Node {
  if (rawApiValue === null || rawApiValue === undefined || rawApiValue === '') {
    return helpers.empty()
  }
  const r = getKindRenderer(column.kind || column.type, column.format)
  const callOpts: KindRenderOpts = { column, ...opts }
  // A date-only value is the day it names, whatever shape it is stored in.
  const value = r.htmlInputType === 'date' ? (calendarDay(rawApiValue) ?? rawApiValue) : rawApiValue
  const node = r.render(r.parse(value, callOpts), callOpts)
  if (DATED_INPUTS.has(r.htmlInputType) && node.nodeType === 1) {
    ;(node as Element).setAttribute(DATED, '')
    redraws.set(node as Element, () => renderCellValue(rawApiValue, column, opts))
  }
  return node
}

/** The input types of the kinds whose values are shown in the host's locale or time zone. */
const DATED_INPUTS = new Set(['date', 'datetime-local'])
/** Marks a cell value drawn from a dated kind, to be redrawn when the host's format changes. */
const DATED = 'data-mr-dated'
const redraws = new WeakMap<Element, () => Node>()

// A host that changes its locale or time zone has every date the view shows
// redrawn in place, in the find, selection and show views alike.
onHostFormatChange(() => {
  if (typeof document === 'undefined') return
  for (const node of document.querySelectorAll(`[${DATED}]`)) {
    const redraw = redraws.get(node)
    if (redraw) node.replaceWith(redraw())
  }
})

registerKindRenderer('text', { render: (v) => helpers.text(String(v)) })

registerKindRenderer('integer', { render: (v) => helpers.text(String(v)) })

registerKindRenderer('decimal', { render: (v) => helpers.text(String(v)) })

registerKindRenderer('boolean', { render: (v) => helpers.text(v ? 'Yes' : 'No') })

registerKindRenderer('date', {
  render: (v) => helpers.text(helpers.intlDate(v as Date))
})

registerKindRenderer('datetime', {
  render: (v) => helpers.text(helpers.intlDateTime(v as Date))
})

registerKindRenderer('time', { render: (v) => helpers.text(String(v).substring(0, 5)) })

registerKindRenderer('enum', {
  render: (v, opts) => {
    const column = (opts?.column ?? {}) as {
      enumHints?: Record<string, { icon?: string; className?: string }>
    }
    const hint = column.enumHints?.[String(v)]
    return helpers.badge(humanize(String(v)), hint)
  }
})

registerKindRenderer('array', { render: (v) => helpers.tagList(v as unknown[]) })

registerKindRenderer('uuid', {
  render: (v) => {
    const span = helpers.text(String(v))
    span.style.fontFamily = 'var(--font-mono)'
    return span
  }
})

registerKindRenderer('json', {
  render: (v) => {
    const pre = document.createElement('pre')
    pre.style.margin = '0'
    pre.style.fontFamily = 'var(--font-mono)'
    pre.style.whiteSpace = 'pre-wrap'
    pre.textContent = typeof v === 'string' ? v : JSON.stringify(v, null, 2)
    return pre
  }
})

registerKindRenderer('color', {
  render: (v) => {
    const span = document.createElement('span')
    span.className = 'mr-swatch'
    span.style.display = 'inline-flex'
    span.style.alignItems = 'center'
    span.style.gap = '6px'
    const swatch = document.createElement('span')
    swatch.style.display = 'inline-block'
    swatch.style.width = '0.9em'
    swatch.style.height = '0.9em'
    swatch.style.borderRadius = '3px'
    swatch.style.background = String(v)
    swatch.style.border = '1px solid var(--line-2)'
    span.appendChild(swatch)
    span.appendChild(document.createTextNode(String(v)))
    return span
  }
})

registerKindRenderer('email', { render: (v) => helpers.link(`mailto:${v}`, String(v)) })

registerKindRenderer('url', { render: (v) => helpers.link(String(v)) })

registerKindRenderer('base64', { render: () => helpers.text('(binary)') })

registerKindRenderer('rating', {
  render: (v, opts) => {
    const column = (opts?.column ?? {}) as { max?: number }
    return helpers.rating(Number(v) || 0, column.max ?? opts?.max ?? 5)
  }
})
