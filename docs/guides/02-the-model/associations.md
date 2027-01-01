# Associations

The previous chapter covered single-attribute kinds. This chapter covers the second kind of declaration in a model: how it points at other models. An association is a static field that tells the framework "every record of this type has an FK to a record of that type" — and from that one declaration the framework derives foreign-key columns, pickers, validators, prompt fields, and join logic.

## Try it — wire `Book belongsTo Author`

> Verified against rune CLI 0.11.0 · @mcp-rune/mcp-rune 0.109.0 · MCP 2026-07-28 and 2025-11-25 · Node 24.

Three edits to your scaffolded `bookshelf-tour` project make the derivation visible: add a second model, declare the FK, and observe two surfaces that weren't there before.

**1. Add the second model**

```bash
rune add model Author --attrs name:string,bio:text
```

Expected output:

```
✓ added model Author
  + src/models/author.ts
  + src/prompts/author-prompt.ts
  ~ src/models/index.ts
  ~ src/prompts/index.ts

Edit src/models/author.ts to declare attributes.
```

**2. Declare the `belongsTo` on `Book`**

Edit `src/models/book.ts` and add three things: a `convention` on the `api` block (associations require it), an `associations` field, and the import for the convention. The minimal diff:

```ts file=src/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'

export class Book extends BaseModel {
  static override description = 'A Book record'
  static override api = { endpoint: 'books', convention: jsonApiConvention }

  static override associations = {
    belongsTo: {
      author: { target_model: 'author' as const, required: true }
    }
  }

  // …attributes unchanged…
}
```

```js file=src/book.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'

export class Book extends BaseModel {
  static description = 'A Book record'
  static api = { endpoint: 'books', convention: jsonApiConvention }
  static associations = {
    belongsTo: {
      author: { target_model: 'author', required: true }
    }
  }
}
```

> **Gotcha:** A `belongsTo` on a model with no API convention throws `apiConvention is required when model has associations. Set static apiConvention on the model class (e.g., jsonApiConvention).` The message names a static `apiConvention` on the model class, which is what the convention in your `static api` block supplies: add `convention:` to the block. A `hasMany` alone does not trigger it. Without the convention, the prompt-derivation pass fails at server boot.

Confirm it typechecks:

```bash
npm run typecheck
```

(Prints nothing on success.)

**3. Observe two derived surfaces**

Restart the Inspector and call `list_models` with `{}`. The `book` entry of its `models` now has a derived `belongs_to` slot the framework synthesised from the association:

```json
{
  "name": "book",
  "endpoint": "books",
  "description": "A Book record",
  "attributes": ["name", "description"],
  "required_attributes": ["name"],
  "read_only": false,
  "belongs_to": ["author"]
}
```

Call `validate_form` with `{ "model": "book", "fields": { "name": "Dune" } }`. The required `author_id` foreign key (synthesised from the association name + `_id`) is missing, and the framework reports it with a humanised label:

```json
{
  "valid": false,
  "ready_to_submit": false,
  "errors": [{ "field": "author_id", "message": "ID of the author is required" }],
  "warnings": [],
  "computed": {},
  "fields": { "name": "Dune" }
}
```

**Observe:** you didn't declare `author_id` as an attribute, and you didn't write a validator for it. One `belongsTo` line synthesised the FK and the required-field check at validate-form time — listed in the [derivation overview](./derivation-overview.md) under "Foreign-key columns". The association supplies the field a picker would fill; `pick_model_app({ model: 'author' })` is offered only for a model the picker offers, which this tutorial's models are not; [the default apps](../05-apps/mcp-apps-arch.md#the-default-apps) states the condition.

## The two shapes

mcp-rune supports two association shapes, declared in a single `static associations` block.

File: `tasks/models/task.ts`

```ts file=src/task.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import type { AssociationConfig } from '@mcp-rune/mcp-rune/models'

export class Task extends BaseModel {
  static override associations: AssociationConfig = {
    belongsTo: {
      project: { target_model: 'project', required: true }
    },
    hasMany: {
      tags: { target_model: 'tag', many: true }
    }
  }

  // …attributes…
}
```

```js file=src/task.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'
export class Task extends BaseModel {
  static associations = {
    belongsTo: {
      project: { target_model: 'project', required: true }
    },
    hasMany: {
      tags: { target_model: 'tag', many: true }
    }
  }
}
```

- **`belongsTo`** — a single foreign key from this model to another. The framework infers an attribute named `{key}_id` (here, `project_id`) and treats it as required-or-optional according to the association's `required:` flag.
- **`hasMany`** — a collection foreign-key from this model to many records of another. The inferred attribute is `{key}_ids` (here, `tag_ids`), typed as an array. The `many: true` flag is required by the type as an explicit discriminant.

A single model can declare any mix: a `Task` belongs to a `Project` and has many `Tag`s; a `Book` belongs to an `Author` and a `Genre`.

File: `bookshelf/models/book.ts`

```ts file=src/book.ts
import { BaseModel, type AssociationConfig } from '@mcp-rune/mcp-rune/models'

export class Book extends BaseModel {
  static override associations: AssociationConfig = {
    belongsTo: {
      author: { target_model: 'author' },
      genre: { target_model: 'genre' }
    }
  }
  // …
}
```

```js file=src/book.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

export class Book extends BaseModel {
  static associations = {
    belongsTo: {
      author: { target_model: 'author' },
      genre: { target_model: 'genre' }
    }
  }
}
```

## What's derived from one association

A single `belongsTo` declaration causes the framework to:

1. **Synthesize the FK attribute** — `project_id` shows up in `find_records({ model: 'task', filters: { project_id: 7 } })` and in the form payload. You don't list it under `attributes:`.
2. **Supply the field a picker fills** — `project_id` in `new_model_app` / `edit_model_app` is the field `pick_model_app({ model: 'project' })` fills, for a model [the picker offers](../05-apps/mcp-apps-arch.md#the-default-apps).
3. **Validate the requirement** — `validate_form` treats the synthesized `project_id` as a first-class field: required when the association says so, checked for a well-formed value. Whether the ID points at a real `Project` is the backend's concern at write time.
4. **Drive prompt content** — `get_prompt_guide({ guide_name: 'task' })` lists `project_id` among the fields; a prompt that declares the static `associationTransformers` adds the instructions for the picker that fills it, in the section that holds the field.

`hasMany` is symmetric: `tag_ids` is an array attribute, `multi_pick_model_app({ model: 'tag' })` fills it for a model [the multi-picker offers](../05-apps/mcp-apps-arch.md#the-default-apps), and `validate_form` applies the same required and shape checks to the array.

## When to declare it on each side

Both directions of an association are useful, but they serve different purposes.

- Declare `belongsTo` on the **child** (the side that owns the FK). The framework will derive the FK attribute and its validators from this declaration alone.
- Declare `hasMany` on the **parent** when you want the framework to surface the inverse (e.g., to power "show me this project's tasks" in app navigation, or to drive `find_records` filters from the parent side). You can omit `hasMany` if no consumer of the parent needs the inverse; nothing else in the framework requires symmetry.

The `tasks` server declares both: `Task.belongsTo.project` is the canonical side, and `Project.hasMany.tasks` (in the full example) exists so the project app can list its tasks.

## What associations do NOT do

- They do not load related records eagerly. `find_records({ model: 'task' })` returns task rows with `project_id` populated, not the project object. To pull related display data onto a record, declare a `derived: { from, field }` attribute on the model (the `derived:` block is explained in chapter 6).
- They do not enforce referential integrity — at validate-form time or at write time. The framework checks that a required FK is present and well-formed; whether it points at a real record is your backend's concern when the write lands.
- They do not modify the table layout in the backend. Conventions and the `DataLayer` adapter decide how `project_id` is serialized to your API (flat REST: `project_id`; JSON:API: `relationships.project.data.id`). Chapter 6 covers conventions.

## A richer association graph

The `bookshelf-graph` example wires `Book ↔ Author ↔ Genre` and uses the resulting graph as the substrate for GraphRAG edge extraction in Part III. The model declarations themselves stay simple — the analysis layer does the rest.

File: `bookshelf-graph/models/book.ts`

```ts file=src/book.ts
import {
  BaseModel,
  type AssociationConfig,
  type AttributeDefinition
} from '@mcp-rune/mcp-rune/models'

export class Book extends BaseModel {
  static override associations: AssociationConfig = {
    belongsTo: {
      author: { target_model: 'author' },
      genre: { target_model: 'genre' }
    }
  }
  static override attributes: Record<string, AttributeDefinition> = {
    title: { type: 'string', required: true },
    status: { type: 'enum', enumValues: ['unread', 'reading', 'completed'], default: 'unread' },
    rating: { type: 'integer', format: 'rating', max: 5 }
    // …
  }
}
```

```js file=src/book.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

export class Book extends BaseModel {
  static associations = {
    belongsTo: {
      author: { target_model: 'author' },
      genre: { target_model: 'genre' }
    }
  }
  static attributes = {
    title: { type: 'string', required: true },
    status: { type: 'enum', enumValues: ['unread', 'reading', 'completed'], default: 'unread' },
    rating: { type: 'integer', format: 'rating', max: 5 }
    // …
  }
}
```

The `AnalysisLayer`'s `extractEdges` method consumes this declaration to produce graph edges of the form `(book → author)` and `(book → genre)` — without your needing to write any graph code. See [Retrieval & GraphRAG](../09-retrieval-and-graphrag/retrieval-graphrag.md) for what's downstream of that.

## What's next

The `attributes` block plus the `associations` block together declare _which fields exist_. The next chapter, [Validation and defaults](./validation-and-defaults.md), covers _what makes a field valid_: the `required:`, `default:`, and `validation: { minimum, maximum }` knobs, and where in the request lifecycle each one fires.
