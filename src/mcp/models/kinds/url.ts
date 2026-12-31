import type { KindDescriptor } from './registry.js'

/**
 * The schemes a view may link: `helpers.link` renders an anchor for these and
 * text for any other. It includes `mailto:` so an `email` value is a mail link.
 */
export const LINK_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:'])

/**
 * The schemes a `url` attribute may hold: the `url` kind's `validate` and
 * `ModelLayer.writeRefusal` refuse a value with any other.
 */
export const URL_ATTRIBUTE_SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:'])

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
    return URL_ATTRIBUTE_SCHEMES.has(protocol) ? null : 'must be an http or https URL'
  }
}
