import type { KindDescriptor } from './registry.js'

/**
 * The schemes a link may have: a `url` value is refused on write with any
 * other, and a view renders any other as text. The one list both read.
 */
export const LINK_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:'])

export const url: Partial<KindDescriptor> = {
  label: 'URL',
  htmlInputType: 'url',
  promptType: 'string',
  jsonSchema: () => ({ type: 'string' }),
  describe: (v) => (v === null || v === undefined ? '' : String(v)),
  validate: (v) => {
    if (v === null || v === undefined || v === '') return null
    if (typeof v !== 'string') return 'must be a URL string'
    let protocol: string
    try {
      protocol = new URL(v).protocol
    } catch {
      return 'must be a valid URL'
    }
    return LINK_SCHEMES.has(protocol) ? null : 'must be an http, https or mailto URL'
  }
}
