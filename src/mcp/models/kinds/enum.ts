import { humanize } from './helpers.js'
import type { KindDescriptor } from './registry.js'

export const enumKind: Partial<KindDescriptor> = {
  label: 'Choice',
  htmlInputType: 'select',
  promptType: 'enum',
  jsonSchema: (opts) =>
    opts?.enumValues?.length ? { type: 'string', enum: [...opts.enumValues] } : { type: 'string' },
  describe: (v) => (v === null || v === undefined ? '' : humanize(String(v)))
}
