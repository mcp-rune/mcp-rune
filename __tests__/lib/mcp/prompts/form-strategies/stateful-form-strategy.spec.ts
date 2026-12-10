/**
 * Covers how `StatefulFormStrategy.getSections` reads a prompt class.
 *
 * Contract: sections are the user-facing workflow and are declared in
 * `sections`; each aggregates the fields and the conditional of the field
 * groups it names. A prompt that declares field groups without sections has no
 * sections, since field groups are the validation unit and imply no user
 * journey. Without this, such a prompt silently got one section per group.
 */
import { describe, expect, it } from 'vitest'

import { StatefulFormStrategy } from '../../../../../src/mcp/prompts/form-strategies/stateful-form-strategy.js'

const fieldGroups = {
  identity: { fields: ['title', 'author'], required: true, context: 'Identity' },
  timing: {
    fields: ['starts_at'],
    conditional: { when: 'scheduled' },
    context: 'Timing'
  },
  extras: { fields: ['notes'] }
}

describe('lib/mcp/prompts/form-strategies/stateful-form-strategy', () => {
  describe('getSections', () => {
    it('returns each declared section with the fields of the groups it names', () => {
      const sections = StatefulFormStrategy.getSections({
        fieldGroups,
        sections: {
          basics: {
            title: 'Basics',
            required: true,
            description: 'Who and what',
            groups: ['identity', 'extras']
          },
          schedule: { title: 'Schedule', groups: ['timing'] }
        }
      } as never)

      expect(sections).toEqual([
        {
          name: 'basics',
          title: 'Basics',
          required: true,
          conditional: null,
          fields: ['title', 'author', 'notes'],
          groups: ['identity', 'extras'],
          description: 'Who and what'
        },
        {
          name: 'schedule',
          title: 'Schedule',
          required: false,
          conditional: { when: 'scheduled' },
          fields: ['starts_at'],
          groups: ['timing'],
          description: undefined
        }
      ])
    })

    it('returns no sections for a prompt that declares field groups and no sections', () => {
      expect(StatefulFormStrategy.getSections({ fieldGroups } as never)).toEqual([])
    })

    it('returns no sections for a prompt that declares neither', () => {
      expect(StatefulFormStrategy.getSections({} as never)).toEqual([])
    })
  })
})
