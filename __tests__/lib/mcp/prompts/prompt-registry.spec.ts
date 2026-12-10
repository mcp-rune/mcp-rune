/**
 * Tests for BasePromptRegistry — the framework-shipped concrete PromptRegistry.
 *
 * Covers:
 * - register / lookup by name
 * - register / lookup by model
 * - getDefinitions surfaces description + required
 * - getPrompt instantiates the registered class with the `prompts/get` arguments
 * - a prompt returns text, or a message list with image and embedded-resource content
 * - collision detection: duplicate name fails fast with both contributor keys
 * - collision detection: duplicate model fails fast with the conflicting prompt name
 * - the view a caller granted some scopes sees names no prompt it may not read
 */

import { describe, expect, it } from 'vitest'

import { BasePrompt } from '../../../../src/mcp/prompts/base-prompt.js'
import {
  BasePromptRegistry,
  promptsGrantedBy
} from '../../../../src/mcp/prompts/prompt-registry.js'
import type { PromptMessage } from '../../../../src/mcp/protocol/protocol-definitions.js'

class BookPrompt extends BasePrompt {
  override get promptContent(): never[] {
    return []
  }
}

class MoviePrompt extends BasePrompt {
  override get promptContent(): never[] {
    return []
  }
}

describe('BasePromptRegistry', () => {
  describe('register / lookup by name', () => {
    it('registers a prompt and looks it up', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt)

      expect(registry.getPromptClass('book')).toBe(BookPrompt)
      expect(registry.getAllPromptNames()).toEqual(['book'])
    })

    it('returns null for unknown names', () => {
      const registry = new BasePromptRegistry()
      expect(registry.getPromptClass('unknown')).toBeNull()
    })
  })

  describe('register / lookup by model', () => {
    it('binds a prompt to a model and looks it up by model', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt, { model: 'book' })

      expect(registry.getPromptNameByModel('book')).toBe('book')
      expect(registry.getPromptClassByModel('book')).toBe(BookPrompt)
    })

    it('returns null when no prompt is bound to a model', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt)
      expect(registry.getPromptNameByModel('book')).toBeNull()
      expect(registry.getPromptClassByModel('book')).toBeNull()
    })
  })

  describe('getDefinitions', () => {
    it('returns name only when description and required are omitted', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt)
      expect(registry.getDefinitions()).toEqual([{ name: 'book' }])
    })

    it('surfaces description and required when provided', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt, {
        description: 'Create a book',
        required: true
      })
      expect(registry.getDefinitions()).toEqual([
        { name: 'book', description: 'Create a book', required: true }
      ])
    })
  })

  describe('getPrompt', () => {
    it('instantiates the registered prompt class', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt, { description: 'Create a book' })

      const result = registry.getPrompt('book')
      expect(result.description).toBe('Create a book')
      expect(result.messages).toEqual([])
    })

    it('throws for unknown prompt names', () => {
      const registry = new BasePromptRegistry()
      expect(() => registry.getPrompt('missing')).toThrow(/Prompt "missing" not found/)
    })

    it('a prompt receives the arguments of prompts/get', () => {
      class ReviewPrompt extends BasePrompt {
        override get promptContent(): string {
          return `Review "${this.args.title}" by ${this.args.author}.`
        }
      }
      const registry = new BasePromptRegistry()
      registry.register('review_book', ReviewPrompt)

      const result = registry.getPrompt('review_book', { title: 'Dune', author: 'Frank Herbert' })

      expect(result.messages).toEqual([
        { role: 'user', content: { type: 'text', text: 'Review "Dune" by Frank Herbert.' } }
      ])
    })

    it('a prompt can return an image and an embedded resource', () => {
      const cover: PromptMessage = {
        role: 'user',
        content: { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }
      }
      class CoverPrompt extends BasePrompt {
        override get promptContent(): PromptMessage[] {
          return [
            cover,
            {
              role: 'user',
              content: {
                type: 'resource',
                resource: { uri: this.args.uri!, mimeType: 'text/plain', text: 'Chapter one' }
              }
            },
            { role: 'user', content: { type: 'text', text: 'Describe the cover.' } }
          ]
        }
      }
      const registry = new BasePromptRegistry()
      registry.register('describe_cover', CoverPrompt)

      const result = registry.getPrompt('describe_cover', { uri: 'books://dune/chapter-1' })

      expect(result.messages).toEqual([
        cover,
        {
          role: 'user',
          content: {
            type: 'resource',
            resource: { uri: 'books://dune/chapter-1', mimeType: 'text/plain', text: 'Chapter one' }
          }
        },
        { role: 'user', content: { type: 'text', text: 'Describe the cover.' } }
      ])
    })
  })

  describe('collision detection', () => {
    it('throws when the same name is registered twice with built-in owners', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt)
      expect(() => registry.register('book', MoviePrompt)).toThrow(
        /Prompt "book" attempted by "<built-in>" is already registered by "<built-in>"/
      )
    })

    it('error message includes both contributor keys', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt, { ownerKey: 'core' })
      expect(() => registry.register('book', MoviePrompt, { ownerKey: 'stripe-ext' })).toThrow(
        /Prompt "book" attempted by "stripe-ext" is already registered by "core"/
      )
    })

    it('throws when two prompts try to bind to the same model', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt, { model: 'book' })
      expect(() =>
        registry.register('book-v2', MoviePrompt, { model: 'book', ownerKey: 'ext' })
      ).toThrow(/Model "book" already has prompt "book"; cannot also bind to "book-v2"/)
    })
  })

  describe('ownerOf', () => {
    it('exposes the contributor key for diagnostic logging', () => {
      const registry = new BasePromptRegistry()
      registry.register('book', BookPrompt, { ownerKey: 'core' })
      expect(registry.ownerOf('book')).toBe('core')
      expect(registry.ownerOf('unknown')).toBeUndefined()
    })
  })
})

describe('promptsGrantedBy', () => {
  class SecretPrompt extends BasePrompt {
    static override requiredScopes = ['secrets:read']
    override get promptContent(): string {
      return 'secret'
    }
  }

  class PublicPrompt extends BasePrompt {
    override get promptContent(): string {
      return 'public'
    }
  }

  class NamingRegistry extends BasePromptRegistry {
    override getBulkRecommendations(): string | null {
      return '- "secret_model" - call get_prompt_guide(guide_name: "secret_prompt")'
    }
    getUnknownPromptError(name: string): string {
      return `Unknown prompt ${name}; try one of ${this.getAllPromptNames().join(', ')}`
    }
  }

  function registry(): NamingRegistry {
    const prompts = new NamingRegistry()
    prompts.register('secret_prompt', SecretPrompt, {
      description: 'Secret guide',
      model: 'secret_model',
      required: true
    })
    prompts.register('public_prompt', PublicPrompt, {
      description: 'Public guide',
      model: 'public_model',
      required: true
    })
    return prompts
  }

  it('names no prompt, nor its model, that the granted scopes do not reach, in anything the view answers', () => {
    const view = promptsGrantedBy(registry(), [])

    const answers = JSON.stringify([
      view.getDefinitions(),
      view.getAllPromptNames?.(),
      view.getRequiredPromptRestrictions?.(),
      view.getBulkRecommendations?.(),
      view.getPromptRequiredModels?.(),
      view.getRequiredPrompts?.(),
      view.getPromptMap?.(),
      view.getBulkRecommendedPrompts?.(),
      view.getToolDocDescriptionList?.(),
      view.getUnknownPromptError?.('missing_prompt')
    ])

    expect(answers).not.toMatch(/secret/)
    expect(view.getRequiredPromptRestrictions?.()).toBe(
      '- "public_model" - First call get_prompt_guide(guide_name: "public_prompt")'
    )
    expect(view.getPromptRequiredModels?.()).toEqual(['public_model'])
    expect(view.getPromptMap?.()).toEqual({ public_model: 'public_prompt' })
  })

  it("passes the registry's own descriptions through to a caller granted every prompt", () => {
    const prompts = registry()
    const view = promptsGrantedBy(prompts, ['secrets:read'])

    expect(view.getRequiredPromptRestrictions?.()).toBe(prompts.getRequiredPromptRestrictions())
    expect(view.getBulkRecommendations?.()).toBe(prompts.getBulkRecommendations())
    expect(view.getUnknownPromptError?.('missing_prompt')).toBe(
      prompts.getUnknownPromptError('missing_prompt')
    )
  })
})
