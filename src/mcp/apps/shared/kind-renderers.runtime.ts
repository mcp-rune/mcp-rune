/**
 * Iframe runtime: declarative kind renderers from AppRegistry.
 *
 * Delivered through `AppRegistry.injectIntoHead` as an inline `<script>` that
 * runs before the app bundle. The injected blob looks like:
 *
 *   window.__MCP_RUNE_KIND_RENDERERS__ = {
 *     "string:isbn": { template: "ISBN: {value}" },
 *     "date":        { locale: "en-GB", dateStyle: "long" }
 *   }
 *
 * Each value is a `KindRenderHint` — a closed allowlist of display operations
 * (template substitution, `Intl.DateTimeFormat` locale, badge variant) that
 * this module compiles into a DOM renderer and hands to `registerKindRenderer`.
 * CSP-safe: never executes inline JS.
 *
 * Server-side behavior (parse, serialize, validate, describe, htmlInputType,
 * promptType, label) is sourced from `src/mcp/models/kinds/` — the single
 * source of truth. AppRegistry registers the descriptor half there at
 * construction time; only the `render` hint flows through this module.
 */

import type { KindRenderHint } from '#src/mcp/models/kinds/index.js'

import { hostFormat } from './host-format.js'
import type { KindRenderer } from './kind-renderers.js'
import { helpers, registerKindRenderer } from './kind-renderers.js'

declare global {
  interface Window {
    /** The render hints `AppRegistry` injects, keyed by `kind` or `kind:format`. */
    __MCP_RUNE_KIND_RENDERERS__?: Record<string, KindRenderHint>
  }
}

/**
 * The renderer a hint asks for. A locale hint formats a `date` kind, a
 * date-only value, in UTC, so the stored day is the day shown; any other
 * kind in the host's time zone.
 */
function hintToRenderer(hint: KindRenderHint | undefined, kind: string): KindRenderer | null {
  if (hint?.template) {
    const tpl = hint.template
    return (v) => helpers.text(tpl.replace('{value}', String(v)))
  }
  if (hint?.locale) {
    const locale = hint.locale
    const dateStyle = hint.dateStyle ?? 'medium'
    const timeStyle = hint.timeStyle
    const dateOnly = kind.toLowerCase() === 'date'
    return (v) => {
      if (!(v instanceof Date) || isNaN(v.getTime())) return helpers.empty()
      const timeZone = dateOnly ? 'UTC' : hostFormat().timeZone
      return helpers.text(
        new Intl.DateTimeFormat(locale, {
          dateStyle,
          ...(timeStyle && { timeStyle }),
          ...(timeZone && { timeZone })
        }).format(v)
      )
    }
  }
  if (hint?.badge) {
    const variant = hint.badge
    return (v) => helpers.badge(String(v), variant)
  }
  return null
}

export function applyKindRenderers(
  win: Pick<Window, '__MCP_RUNE_KIND_RENDERERS__'> = window
): void {
  const declarative = win.__MCP_RUNE_KIND_RENDERERS__
  if (!declarative || typeof declarative !== 'object') return

  for (const [k, hint] of Object.entries(declarative)) {
    const sep = k.indexOf(':')
    const render = hintToRenderer(hint, sep === -1 ? k : k.slice(0, sep))
    if (!render) continue
    if (sep === -1) registerKindRenderer(k, { render })
    else registerKindRenderer(k.slice(0, sep), { render }, { format: k.slice(sep + 1) })
  }
}

if (typeof window !== 'undefined') {
  applyKindRenderers(window)
}
