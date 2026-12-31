# Prompt creation

A Prompt is a class that reads a Model and produces the instructions an LLM uses to fill its form. This guide covers the `BasePrompt` shape — `formStrategy`, `fieldGroups`, `sections`, `promptContent`, and the `derivePromptSchema(Model, …)` call that ties them together. By the end you'll be able to read [`bookshelf/prompts/book-prompt.ts`](https://github.com/mcp-rune/examples/blob/main/bookshelf/prompts/book-prompt.ts) and understand every line.

## Table of Contents

- [Overview](#overview)
- [Prompt Strategies](#prompt-strategies)
- [Sections & field groups](#sections--field-groups) — see [`sections-groups.md`](./sections-groups.md)
- [Schema Derivation](#schema-derivation)
- [PromptContentBuilder](#promptcontentbuilder)
- [Stateful prompts](#stateful-prompts) — see [`stateful.md`](./stateful.md)
- [Stateless Prompts](#stateless-prompts)
- [Registry Configuration](#registry-configuration)
- [Testing Prompts](#testing-prompts)
- [Checklist for New Prompts](#checklist-for-new-prompts)

## Overview

Prompts guide LLM interactions for creating/updating models. They define:

- Sections for user-facing workflow structure
- Field groups for validation and technical organization
- Field definitions with validation rules
- Prompt content for domain-specific documentation
- MCP arguments for discoverability

## Prompt Strategies

The three strategies are an escalation: as form complexity grows, the framework adds more LLM-facing tools so the agent can validate in smaller bites.

<!-- illustration: prompt-creation#strat -->

```
   ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
   │    STATELESS     │  │      HYBRID      │  │     STATEFUL     │
   ├──────────────────┤  ├──────────────────┤  ├──────────────────┤
   │ < 10 fields      │  │ 10 – 20 fields   │  │ 20+ fields       │
   │                  │  │                  │  │                  │
   │ Ops:             │  │ Ops:             │  │ Ops:             │
   │  getDocumen-     │  │  getDocumen-     │  │  getDocumen-     │
   │   tation         │  │   tation         │  │   tation         │
   │                  │  │  validateFields  │  │  validateFields  │
   │                  │  │  generateSummary │  │  generateSummary │
   │                  │  │                  │  │  validateSection │
   │                  │  │                  │  │  getProgress     │
   │                  │  │                  │  │                  │
   │ Validate at      │  │ Validate full    │  │ Validate per     │
   │ submit only      │  │ form once        │  │ section + track  │
   │                  │  │ before submit    │  │ progress         │
   └──────────────────┘  └──────────────────┘  └──────────────────┘
        Simple forms       Medium forms          Complex forms
```

Same model definition drives all three — choose by setting `static formStrategy = 'stateless' | 'hybrid' | 'stateful'` on the prompt class. Upgrading later doesn't change the model. Boot validation rejects unknown strategy strings ([the models record](../../adr/models.md)), but it cannot catch a wrong property _name_ — a typo like `static strategy = 'stateful'` silently falls back to the stateless default.

| Strategy    | Use Case      | Fields       | Validation           |
| ----------- | ------------- | ------------ | -------------------- |
| `stateless` | Simple forms  | < 10 fields  | None before submit   |
| `hybrid`    | Medium forms  | 10-20 fields | Full form validation |
| `stateful`  | Complex forms | 20+ fields   | Section-by-section   |

## Sections & field groups

Sections define the user-facing workflow; field groups carry validation. The two work together — one section can contain one or more field groups, and the framework auto-generates field tables, enum tables, and flow diagrams from both.

For the full reference — section content enrichment, per-group content for multi-group sections, helper methods, and flow-diagram generation — see the **[Sections & Field Groups guide](./sections-groups.md)**.

In short:

1. **Separation of concerns** — display structure (sections) vs validation structure (fieldGroups)
2. **Scalability** — add new fieldGroups to existing sections without changing the user-facing workflow
3. **Flexibility** — multiple fieldGroups can be grouped under one section
4. **Single source of truth** — section titles and descriptions defined once

## Schema Derivation

Field definitions are derived from model classes via `derivePromptSchema()`. This eliminates duplication between models and prompts.

### How It Works

```js file=src/prompts/activity-prompt.js
import { BasePrompt, derivePromptSchema } from '@mcp-rune/mcp-rune/prompts'
import { Activity } from '../models/index.js'

export class ActivityPrompt extends BasePrompt {
  static fieldGroups = {
    basics: {
      fields: ['title', 'description'],
      context: 'Basic Information',
      required: true
    }
  }

  // Schema derivation: generates fieldDefinitions FROM model's attributes
  static {
    const schema = derivePromptSchema(Activity, {
      fieldGroups: this.fieldGroups,
      fieldOverrides: {
        theme_id: { required: true }
      },
      promptFields: {
        book_ids: { type: 'array', required: false, description: 'Books read during the activity' }
      }
    })

    this.fieldGroups = schema.fieldGroups
    this.fieldDefinitions = schema.fieldDefinitions
  }
}
```

```ts file=src/prompts/activity-prompt.ts check=skip reason=scaffold
import { BasePrompt, derivePromptSchema, type FieldGroup } from '@mcp-rune/mcp-rune/prompts'
import { Activity } from '../models/index.js'

export class ActivityPrompt extends BasePrompt {
  static override fieldGroups: Record<string, FieldGroup> = {
    basics: {
      fields: ['title', 'description'],
      context: 'Basic Information',
      required: true
    }
  }

  // Schema derivation: generates fieldDefinitions FROM model's attributes
  static {
    const schema = derivePromptSchema(Activity, {
      fieldGroups: this.fieldGroups,
      fieldOverrides: {
        theme_id: { required: true }
      },
      promptFields: {
        book_ids: { type: 'array', required: false, description: 'Books read during the activity' }
      }
    })

    this.fieldGroups = schema.fieldGroups
    this.fieldDefinitions = schema.fieldDefinitions
  }
}
```

### Key Principles

1. **Model is source of truth**: `attributes` contains ALL field metadata
2. **Prompt groups fields**: `fieldGroups` specifies which fields belong together
3. **Schema derivation bridges them**: `derivePromptSchema()` generates `fieldDefinitions` from model config
4. **Never hardcode field tables**: Use generated documentation from `fieldDefinitions`

## PromptContentBuilder

The `PromptContentBuilder` is a fluent builder for assembling prompt content from configuration. It implements Layers 3-4 of the derivation framework.

### Usage

```js file=examples/prompt-creation-guide-02.js
import { PromptContentBuilder } from '@mcp-rune/mcp-rune/prompts'

get promptContent() {
  return PromptContentBuilder.for(ActivityPrompt, 'activity')
    .add(`# Activity Creation Guide

## What is an Activity?
...custom intro text...`)
    .standard()           // flowDiagram → guidance → allSections → summary
    .toolUsage()          // Auto-generated tool docs
    .attributeReference() // Auto-generated attribute reference table
    .build()
}
```

```ts file=examples/prompt-creation-guide-02.ts check=skip reason=member
import { PromptContentBuilder } from '@mcp-rune/mcp-rune/prompts'

get promptContent() {
  return PromptContentBuilder.for(ActivityPrompt, 'activity')
    .add(`# Activity Creation Guide

## What is an Activity?
...custom intro text...`)
    .standard()           // flowDiagram → guidance → allSections → summary
    .toolUsage()          // Auto-generated tool docs
    .attributeReference() // Auto-generated attribute reference table
    .build()
}
```

### Builder Methods

| Method | Description | Strategy |
| --- | --- | --- |
| `.add(content)` | Add custom markdown content | All |
| `.standard(options?)` | Canonical: flowDiagram → guidance → beforeSections → allSections → summary | All |
| `.flowDiagram()` | Add step-by-step roadmap | All |
| `.guidance()` | Add stateful guidance instructions | Stateful only |
| `.section(groupName, num)` | Add single section documentation | Stateful |
| `.allSections({ skip, customSections })` | Add all section docs | Stateful |
| `.summary()` | Add standard summary template | Stateful |
| `.toolUsage(overrides?)` | Add auto-generated tool usage docs from `static toolUsage` config | All |
| `.attributeReference()` | Add auto-generated attribute table | All |
| `.build(separator)` | Join all parts (default: `\n\n---\n\n`) | All |

The `.for(Cls, name, options?)` factory accepts a third argument — `{ appsEnabled }` — a capability flag that lets generators vary their output based on whether the deployer wired up the apps registry.

### The builder delegates to generators

The builder itself renders nothing. Every step delegates to a pure generator function in `src/mcp/prompts/generators/` — `.flowDiagram()` calls `generateFlowDiagram`, `.allSections()` calls `generateAllSections`, `.toolUsage()` calls `generateToolUsage`, and so on. Reach rendering only through the builder, never by importing a generator directly.

`BasePrompt` keeps a small set of statics that are configuration reads rather than rendering: `getStrategyIntro()` (strategy-specific description fragment), `getSectionForGroup(groupName)` (reverse section lookup), `getDefaults()` (field defaults), and `toFormSchema()` (transport-safe schema serialization).

### Strategy Patterns

**Standard** (all strategies — preferred):

```js file=examples/prompt-creation-guide-03.js
PromptContentBuilder.for(ActivityPrompt, 'activity')
  .add(intro)
  .standard() // Enforces canonical ordering
  .add(toolUsage)
  .attributeReference()
  .build()
```

```ts file=examples/prompt-creation-guide-03.ts check=skip reason=scaffold
PromptContentBuilder.for(ActivityPrompt, 'activity')
  .add(intro)
  .standard() // Enforces canonical ordering
  .add(toolUsage)
  .attributeReference()
  .build()
```

**With custom sections** (skip pattern):

```js file=examples/prompt-creation-guide-04.js
PromptContentBuilder.for(MyPrompt, 'model')
  .add(intro)
  .standard({
    beforeSections: [customSection], // Inserted before allSections
    skip: ['content'] // Skipped in allSections
  })
  .add(toolUsage)
  .attributeReference()
  .build()
```

```ts file=examples/prompt-creation-guide-04.ts check=skip reason=scaffold
PromptContentBuilder.for(MyPrompt, 'model')
  .add(intro)
  .standard({
    beforeSections: [customSection], // Inserted before allSections
    skip: ['content'] // Skipped in allSections
  })
  .add(toolUsage)
  .attributeReference()
  .build()
```

## Stateful prompts

For complex (20+ field) forms, mcp-rune ships a stateful strategy that walks the agent through one section at a time and validates as it goes. The strategy supports two interaction modes — `guided` (step-by-step for humans) and `quick` (minimal questions for agentic flows) — and exposes section progress through the `StatefulFormStrategy` API.

For mode configuration, the prompt class structure, the `BasePrompt` helpers, the validation flow, and the `StatefulFormStrategy.getSections()` / `getProgress()` reference, see the **[Stateful Strategies guide](./stateful.md)**.

## Stateless Prompts

For simple models (< 10 fields), use stateless strategy:

```js file=src/prompts/theme-prompt.js
import { BasePrompt } from '@mcp-rune/mcp-rune/prompts'

export class ThemePrompt extends BasePrompt {
  static formStrategy = 'stateless'

  static fieldGroups = {
    theme_identity: {
      fields: ['name', 'slug'],
      required: true
    }
  }

  // No mode argument needed - stateless prompts don't have sections
  static arguments = [{ name: 'name', description: 'Theme name', required: false }]
}
```

```ts file=src/prompts/theme-prompt.ts
import { BasePrompt } from '@mcp-rune/mcp-rune/prompts'

export class ThemePrompt extends BasePrompt {
  static override formStrategy = 'stateless' as const

  static fieldGroups = {
    theme_identity: {
      fields: ['name', 'slug'],
      required: true
    }
  }

  // No mode argument needed - stateless prompts don't have sections
  static arguments = [{ name: 'name', description: 'Theme name', required: false }]
}
```

Stateless prompts:

- Collect all fields at once
- No per-section validation
- No mode selection (no sections to walk through)

## Arguments and rich content

A prompt declares the arguments it takes in `static arguments`, each with a `name`, a `description` and whether it is `required`, and `prompts/list` lists them so a client can ask for them. It is built for one `prompts/get` request, with the request's arguments in `this.args`. A request missing a required argument is refused with invalid params (`-32602`) before the prompt is built, and an argument the prompt does not declare is ignored; a prompt that declares no arguments receives every argument sent. `promptContent` returns a string, sent as one user text message, or the messages themselves, when the prompt returns an image, an embedded resource or several messages:

```ts file=src/prompts/cover-prompt.ts
import { BasePrompt, type PromptMessage } from '@mcp-rune/mcp-rune/prompts'

export class CoverPrompt extends BasePrompt {
  static override arguments = [
    { name: 'title', description: "The book's title", required: true },
    { name: 'chapterUri', description: 'The chapter to read the cover from', required: true }
  ]

  override get promptContent(): PromptMessage[] {
    return [
      {
        role: 'user',
        content: {
          type: 'resource',
          resource: { uri: this.args.chapterUri, mimeType: 'text/plain', text: 'Chapter one' }
        }
      },
      { role: 'user', content: { type: 'text', text: `Suggest a cover for "${this.args.title}".` } }
    ]
  }
}
```

```js file=src/prompts/cover-prompt.js
import { BasePrompt } from '@mcp-rune/mcp-rune/prompts'

export class CoverPrompt extends BasePrompt {
  static arguments = [
    { name: 'title', description: "The book's title", required: true },
    { name: 'chapterUri', description: 'The chapter to read the cover from', required: true }
  ]

  get promptContent() {
    return [
      {
        role: 'user',
        content: {
          type: 'resource',
          resource: { uri: this.args.chapterUri, mimeType: 'text/plain', text: 'Chapter one' }
        }
      },
      { role: 'user', content: { type: 'text', text: `Suggest a cover for "${this.args.title}".` } }
    ]
  }
}
```

A message's content is one block of the kinds a tool result holds: text, an image, audio, a resource link or an embedded resource. Code that reads `promptContent` from a `BasePrompt` narrows it to a string or a message list first; `get_prompt_guide` renders a message list as the text of its text blocks.

## Registry Configuration

Register prompts on a `BasePromptRegistry` via `register(name, promptClass, options)`:

```js file=examples/prompt-creation-guide-06.js
import { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'

const promptRegistry = new BasePromptRegistry()

promptRegistry.register('create_activity', ActivityPrompt, {
  description: 'For tracking learning activities with timing and resources',
  model: 'activity',
  required: true
})
```

```ts file=examples/prompt-creation-guide-06.ts check=skip reason=scaffold
import { BasePromptRegistry } from '@mcp-rune/mcp-rune/prompts'

const promptRegistry = new BasePromptRegistry()

promptRegistry.register('create_activity', ActivityPrompt, {
  description: 'For tracking learning activities with timing and resources',
  model: 'activity',
  required: true
})
```

| Option | Description |
| --- | --- |
| `description` | Surfaced in MCP `prompts/list` and in tool-doc description lists |
| `model` | Binds the prompt to a model — powers `getPromptClassByModel` lookups and includes the prompt in automatic boot validation via `getModelBoundClasses` ([the models record](../../adr/models.md)). One prompt per model; a second binding to the same model throws at registration. |
| `required` | When `true`, `SaveModelBaseTool` injects a "call `get_prompt_guide` FIRST" usage rule into the `create_model`/`update_model` descriptions — guidance for the LLM, not hard blocking. |

## Testing Prompts

Test files should verify sections architecture. `BasePromptRegistry.getDefinitions()` lists a prompt's `static arguments` in `prompts/list`; a registry you write yourself lists them only if it adds them.

```js file=src/arg-names.js
import { describe, expect, it } from 'vitest'

describe('ActivityPrompt', () => {
  describe('static properties', () => {
    it('should have formStrategy of stateful', () => {
      expect(ActivityPrompt.formStrategy).toBe('stateful')
    })

    it('should have mode in arguments', () => {
      const argNames = ActivityPrompt.arguments.map((a) => a.name)
      expect(argNames).toContain('mode')
    })
  })

  describe('sections architecture', () => {
    it('should have sections defined', () => {
      expect(ActivityPrompt.sections).toBeDefined()
      expect(Object.keys(ActivityPrompt.sections).length).toBeGreaterThan(0)
    })

    it('each section has required properties', () => {
      for (const [name, section] of Object.entries(ActivityPrompt.sections)) {
        expect(section.title).toBeDefined()
        expect(section.description).toBeDefined()
        expect(typeof section.required).toBe('boolean')
        expect(Array.isArray(section.groups)).toBe(true)
      }
    })

    it('all groups in sections exist in fieldGroups', () => {
      const fieldGroupNames = Object.keys(ActivityPrompt.fieldGroups)
      for (const [, section] of Object.entries(ActivityPrompt.sections)) {
        for (const groupName of section.groups) {
          expect(fieldGroupNames).toContain(groupName)
        }
      }
    })
  })
})
```

```ts file=src/arg-names.ts check=skip reason=scaffold
import { describe, expect, it } from 'vitest'

describe('ActivityPrompt', () => {
  describe('static properties', () => {
    it('should have formStrategy of stateful', () => {
      expect(ActivityPrompt.formStrategy).toBe('stateful')
    })

    it('should have mode in arguments', () => {
      const argNames = ActivityPrompt.arguments.map((a) => a.name)
      expect(argNames).toContain('mode')
    })
  })

  describe('sections architecture', () => {
    it('should have sections defined', () => {
      expect(ActivityPrompt.sections).toBeDefined()
      expect(Object.keys(ActivityPrompt.sections).length).toBeGreaterThan(0)
    })

    it('each section has required properties', () => {
      for (const [name, section] of Object.entries(ActivityPrompt.sections)) {
        expect(section.title).toBeDefined()
        expect(section.description).toBeDefined()
        expect(typeof section.required).toBe('boolean')
        expect(Array.isArray(section.groups)).toBe(true)
      }
    })

    it('all groups in sections exist in fieldGroups', () => {
      const fieldGroupNames = Object.keys(ActivityPrompt.fieldGroups)
      for (const [, section] of Object.entries(ActivityPrompt.sections)) {
        for (const groupName of section.groups) {
          expect(fieldGroupNames).toContain(groupName)
        }
      }
    })
  })
})
```

### File-Based Snapshot Tests

Use `toMatchFileSnapshot()` to capture the complete rendered `promptContent` as individual `.prompt.md` files:

```js file=src/snap.js
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'

const SNAP_DIR = join(import.meta.dirname, '__file_snapshots__')
const snap = (name) => join(SNAP_DIR, `${name}.prompt.md`)

describe('Prompt Snapshots', () => {
  it('ActivityPrompt renders full output', async () => {
    const instance = new ActivityPrompt({})
    await expect(instance.promptContent).toMatchFileSnapshot(snap('activity-prompt'))
  })

  it('BookPrompt renders full output', async () => {
    const instance = new BookPrompt({})
    await expect(instance.promptContent).toMatchFileSnapshot(snap('book-prompt'))
  })
})
```

```ts file=src/snap.ts check=skip reason=scaffold
import { describe, expect, it } from 'vitest'
import { join } from 'node:path'

const SNAP_DIR = join(import.meta.dirname, '__file_snapshots__')
const snap = (name: string) => join(SNAP_DIR, `${name}.prompt.md`)

describe('Prompt Snapshots', () => {
  it('ActivityPrompt renders full output', async () => {
    const instance = new ActivityPrompt({})
    await expect(instance.promptContent).toMatchFileSnapshot(snap('activity-prompt'))
  })

  it('BookPrompt renders full output', async () => {
    const instance = new BookPrompt({})
    await expect(instance.promptContent).toMatchFileSnapshot(snap('book-prompt'))
  })
})
```

**Key rules:**

- All assertions must use `await` — `toMatchFileSnapshot` is async
- Naming convention: `{prompt-name}--{variant}.prompt.md`
- Update snapshots after intentional changes: `npx vitest run --update`

## Checklist for New Prompts

### All Prompts

- [ ] Choose strategy: `stateless`, `hybrid`, or `stateful`
- [ ] Define `sections` with user-facing structure (title, description, required, groups)
- [ ] Define `fieldGroups` with validation structure (fields, required, conditional)
- [ ] Use `derivePromptSchema()` to generate `fieldDefinitions` from model
- [ ] Use `PromptContentBuilder` builder in `promptContent` getter
- [ ] Use `.standard()` for canonical pipeline ordering
- [ ] Use `.attributeReference()` instead of manual attribute tables
- [ ] Register in `prompts/registry.js`
- [ ] Add unit tests
- [ ] Add file-based snapshot test(s) in `prompt-snapshots.spec.js`

### Additional for Stateful Prompts

- [ ] Add `mode` to `static arguments`
- [ ] Use `.standard({ beforeSections, skip })` for custom section handling
- [ ] Enrich sections with `content.intro` and `content.notes` for domain-specific context
- [ ] Ensure all groups in sections exist in fieldGroups
- [ ] Add tests for sections architecture
