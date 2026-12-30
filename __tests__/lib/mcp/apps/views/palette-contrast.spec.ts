/**
 * The contrast of the framework's default palette.
 *
 * Covers: the light and dark palettes in `shared/base.css`, the colours a view
 * shows when the host passes no style variables, and the text colours the
 * views' stylesheets set.
 *
 * Contract: in both palettes, every text token meets WCAG 2.2 AA (4.5:1) on
 * every background token, the text drawn on a tint meets it on that tint over
 * the page and surface backgrounds, and the accent button's text meets it on
 * its fill, as the apps record claims. A view's stylesheet colours text only with
 * those tokens, so the pairs checked here are the pairs a user sees. Read from
 * the source: without it, tertiary text, the status colours and the accent
 * button fell below AA in a host that passes no colours, and no view test,
 * which reads one colour at a time, noticed.
 */

import fs from 'node:fs'
import path from 'node:path'

const APPS_DIR = path.resolve(import.meta.dirname, '../../../../../src/mcp/apps')
const BASE_CSS = fs.readFileSync(path.join(APPS_DIR, 'shared/base.css'), 'utf8')

const NEUTRAL_TEXT = ['ink', 'ink-2', 'ink-3', 'ink-4']
const TEXT = [...NEUTRAL_TEXT, 'acc', 'acc-2', 'mint', 'amber', 'rose']
const BACKGROUNDS = ['app-bg', 'surface', 'surface-2']
/** Each tint, with the text drawn on it: a selected row or result, the selection bar, a badge, the status bar. */
const TINTS: Record<string, string[]> = {
  'acc-tint': [...NEUTRAL_TEXT, 'acc-2'],
  'mint-tint': [...NEUTRAL_TEXT, 'mint'],
  'amber-tint': ['amber'],
  'rose-tint': ['rose']
}
const TINTED_BACKGROUNDS = ['app-bg', 'surface']
const FILLED: Array<[text: string, fill: string]> = [['on-acc', 'acc-fill']]
const AA = 4.5

type Rgba = [number, number, number, number]
type Palette = Record<string, Rgba>

function block(selector: string): string {
  const start = BASE_CSS.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`base.css has no ${selector} block`)
  return BASE_CSS.slice(start, BASE_CSS.indexOf('}', start))
}

function parseColour(value: string): Rgba | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const rgba = /^rgba?\(([\d.\s,]+)\)$/.exec(value)
  if (rgba) {
    const [r, g, b, a = 1] = rgba[1].split(',').map(Number)
    return [r, g, b, a]
  }
  return undefined
}

/** Each colour token a block declares, at the palette's own value: the fallback of a host variable. */
function tokens(css: string): Palette {
  const palette: Palette = {}
  for (const [, name, value] of css.matchAll(/--([\w-]+):\s*([^;]+);/g)) {
    const fallback = /^var\(--[\w-]+,\s*(.+)\)$/.exec(value.trim())?.[1] ?? value.trim()
    const colour = parseColour(fallback)
    if (colour) palette[name] = colour
  }
  return palette
}

const LIGHT = tokens(block(':where(:root)'))
const DARK = { ...LIGHT, ...tokens(block(":where([data-theme='dark'])")) }
const PALETTES: Array<[string, Palette]> = [
  ['light', LIGHT],
  ['dark', DARK]
]

function over([r, g, b, a]: Rgba, [br, bg, bb]: Rgba): Rgba {
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a), 1]
}

function luminance([r, g, b]: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((channel) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

function contrast(a: Rgba, b: Rgba): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

function colour(palette: Palette, name: string): Rgba {
  const value = palette[name]
  if (!value) throw new Error(`The palette has no --${name}`)
  return value
}

it('the dark palette a system preference selects is the dark palette a host theme selects', () => {
  expect(tokens(block(":where(:root:not([data-theme='light']))"))).toEqual(
    tokens(block(":where([data-theme='dark'])"))
  )
})

it('every text colour in both default palettes meets WCAG AA on every background it is drawn on', () => {
  const failing: string[] = []
  for (const [theme, palette] of PALETTES) {
    const pairs: Array<[string, string, Rgba]> = []
    for (const background of BACKGROUNDS) {
      const base = colour(palette, background)
      for (const text of TEXT) pairs.push([text, background, base])
    }
    for (const background of TINTED_BACKGROUNDS) {
      for (const [tint, texts] of Object.entries(TINTS)) {
        const tinted = over(colour(palette, tint), colour(palette, background))
        for (const text of texts) pairs.push([text, `${tint} on --${background}`, tinted])
      }
    }
    for (const [text, fill] of FILLED) pairs.push([text, fill, colour(palette, fill)])

    for (const [text, background, behind] of pairs) {
      const ratio = contrast(colour(palette, text), behind)
      if (ratio < AA)
        failing.push(`${theme}: --${text} on --${background} is ${ratio.toFixed(2)}:1`)
    }
  }

  expect(failing).toEqual([])
})

it("every text colour a view's stylesheet sets is a palette text token", () => {
  const allowed = new Set([...TEXT, ...FILLED.map(([text]) => text)].map((t) => `var(--${t})`))
  const stylesheets = fs
    .readdirSync(APPS_DIR, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.css') && !file.split(path.sep).includes('dist'))
  const other: string[] = []
  for (const file of stylesheets) {
    const css = fs.readFileSync(path.join(APPS_DIR, file), 'utf8')
    for (const [, value] of css.matchAll(/(?<![\w-])color:\s*([^;]+);/g)) {
      if (value !== 'inherit' && !allowed.has(value)) other.push(`${file}: color: ${value}`)
    }
  }

  expect(stylesheets.length).toBeGreaterThan(0)
  expect(other).toEqual([])
})
