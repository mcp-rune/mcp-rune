import type { KindDescriptor } from './registry.js'

export const string: Partial<KindDescriptor> = {
  label: 'Text',
  jsonSchema: () => ({ type: 'string' })
}
