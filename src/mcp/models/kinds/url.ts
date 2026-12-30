import type { KindDescriptor } from './registry.js'

/** The schemes a `url` value may have: the ones a view renders as a link. */
const URL_SCHEMES = new Set(['http:', 'https:', 'mailto:'])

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
    return URL_SCHEMES.has(protocol) ? null : 'must be an http, https or mailto URL'
  }
}
