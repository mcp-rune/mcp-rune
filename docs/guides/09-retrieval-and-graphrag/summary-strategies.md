# Summary strategies

`analysis_ingest` and `analysis_summarize` persist a page summary for every batch of records they process. The summary is embedded and recallable through `analysis_query` in `semantic` mode, so it is the model's starter pack before any findings have been written.

A summary strategy decides what the page summary contains. A data-quality audit wants coverage and anomalies, a relationship-mapping task wants entity crosswalks, and a temporal investigation wants cadence and gaps. mcp-rune ships a small interface, nine built-ins, and an extension point for your own.

For the tool family, see [Analysis Memories](./analysis-memories.md). To register a strategy through an `ApiExtension`, see [API Extensions](../10-extensions/api-extensions.md).

<!-- illustration: summary-strategies#families -->

```
       ┌──────────────────────────────────────────────────────┐
       │              9 SUMMARY STRATEGIES                    │
       ├──────────────────────────┬───────────────────────────┤
       │      Field-level (5)     │     GraphRAG-aware (4)    │
       │      (records only)      │  (records + auxiliary)    │
       ├──────────────────────────┼───────────────────────────┤
       │  distribution            │  relationship-coverage    │
       │  coverage                │    requires: edges        │
       │  anomaly                 │                           │
       │  temporal                │  concept-touch            │
       │  entity-extraction       │    requires: edges +      │
       │                          │              domain       │
       │                          │                           │
       │                          │  rule-violation           │
       │                          │    requires: domain       │
       │                          │                           │
       │                          │  semantic-cluster         │
       │                          │    requires: embeddings   │
       └──────────────────────────┴───────────────────────────┘
              always runs             only when the dispatcher
            (or simple shape gate)    can load the required
                                      auxiliary data
```

A field-level strategy works on any page with records. A GraphRAG-aware strategy needs auxiliary data that `analysis_ingest` populates: `edges` extracted at ingest (`hop_depth`, `hop_follow`), `embeddings` from `embed_records: true`, or a `domainRegistry` passed at boot. Each strategy declares its needs in `requires`, and the tool loads those slices for the page before calling the strategy. Whether a strategy runs is decided by its own `appliesTo`, which returns `false` when a slice is missing; `requires` alone never skips a strategy, so a custom strategy that declares it also guards in `appliesTo`.

## The contract

A strategy is a deterministic pure function over a page of records. `SummaryInput`, `SummaryOutput`, and `SummaryStrategy` are exported from `@mcp-rune/mcp-rune/api-extensions`.

```ts file=src/summary-input.ts check=skip reason=shape
// import type { SummaryConcept, SummaryDomainRegistry, SummaryEdge, SummaryInput, SummaryOutput, SummaryRequirement, SummaryRule, SummaryStrategy } from '@mcp-rune/mcp-rune/models'

export interface SummaryEdge {
  src_id: string
  dst_model: string
  dst_id: string
  edge_type: string
}

export type SummaryRequirement = 'edges' | 'embeddings' | 'domainRegistry'

export interface SummaryConcept {
  readonly name: string
  readonly title?: string
  readonly description?: string
  readonly models: ReadonlyArray<string>
}

export interface SummaryRule {
  readonly name: string
  readonly description?: string
  readonly scope: ReadonlyArray<string>
  readonly severity?: 'error' | 'warning' | 'info'
  evaluate(
    data: Record<string, unknown>,
    context?: Record<string, unknown>
  ): { passed: boolean; message?: string } | Promise<{ passed: boolean; message?: string }>
}

// Loosely-typed view of the DomainRegistry, so strategies stay decoupled
// from the domain module.
export interface SummaryDomainRegistry {
  knowledge?: { getConceptsForModel?: (model: string) => ReadonlyArray<SummaryConcept> }
  rules?: { getRulesForModel?: (model: string) => ReadonlyArray<SummaryRule> }
}

export interface SummaryInput {
  analysisId: string
  model: string
  page: number
  totalPages: number | null
  records: ReadonlyArray<Record<string, unknown>>
  fields?: ReadonlyArray<string>
  options?: Readonly<Record<string, unknown>>
  edges?: ReadonlyArray<SummaryEdge> // populated only for `requires: ['edges', …]`
  embeddings?: ReadonlyMap<string, Float32Array> // record-id → 384-dim vector; only for `requires: ['embeddings', …]`
  domainRegistry?: SummaryDomainRegistry // concepts + rules; only for `requires: ['domainRegistry', …]`
}

export interface SummaryOutput {
  finding: string // embedded as the memory row text
  metadata: Record<string, unknown> // stored alongside
  category?: string // defaults to `page_summary:<strategy.name>`
}

export interface SummaryStrategy {
  readonly name: string // lowercase kebab-case, globally unique
  readonly description: string // one-line LLM-facing hint
  readonly requires?: ReadonlyArray<SummaryRequirement> // auxiliary data the dispatcher loads per page
  appliesTo?(input: SummaryInput): boolean // optional gate; omit = always applies
  generate(input: SummaryInput): SummaryOutput | Promise<SummaryOutput>
}
```

```js file=src/summary-input.js
/**
 * One typed edge originating from a record on the page.
 *
 * @typedef {Object} SummaryEdge
 * @property {string} src_id
 * @property {string} dst_model
 * @property {string} dst_id
 * @property {string} edge_type
 */

/**
 * Auxiliary data a strategy can declare via `requires`.
 *
 * @typedef {'edges' | 'embeddings' | 'domainRegistry'} SummaryRequirement
 */

/**
 * What the framework hands to a SummaryStrategy when it asks for a
 * per-page summary during `analysis_ingest`.
 *
 * @typedef {Object} SummaryInput
 * @property {string} analysisId
 * @property {string} model
 * @property {number} page
 * @property {number | null} totalPages
 * @property {ReadonlyArray<Object>} records
 * @property {ReadonlyArray<string>} [fields]
 * @property {Readonly<Object>} [options]
 * @property {ReadonlyArray<SummaryEdge>} [edges]           populated only for `requires: ['edges', …]`
 * @property {ReadonlyMap<string, Float32Array>} [embeddings]  record-id → 384-dim vector; only for `requires: ['embeddings', …]`
 * @property {Object} [domainRegistry]                      concepts + rules; only for `requires: ['domainRegistry', …]`
 */

/**
 * What a SummaryStrategy returns. `finding` is embedded as the memory
 * row's searchable text; `metadata` is stored alongside.
 *
 * @typedef {Object} SummaryOutput
 * @property {string} finding
 * @property {Object} metadata
 * @property {string} [category]   defaults to `page_summary:<strategy.name>`
 */

/**
 * A pluggable strategy contributed via an ApiExtension. Globally
 * registered (single `name` namespace); strategies opt-in to specific
 * pages via `appliesTo`.
 *
 * @typedef {Object} SummaryStrategy
 * @property {string} name                       lowercase kebab-case, globally unique
 * @property {string} description                one-line LLM-facing hint
 * @property {ReadonlyArray<SummaryRequirement>} [requires]  auxiliary data the dispatcher loads per page
 * @property {(input: SummaryInput) => boolean} [appliesTo]  optional gate; omit = always applies
 * @property {(input: SummaryInput) => SummaryOutput | Promise<SummaryOutput>} generate
 */
```

A strategy's guarantees:

- It is deterministic: the same input gives the same output, with no LLM call, network, or clock inside `generate()`. Take a seed through `options` if you need randomness.
- `records` is the flattened, field-picked page, what the model would see sampling the same page.
- `appliesTo(input)` returning `false` skips the strategy silently, with no memory stored and no error. Use it for data-shape preconditions, such as "at least one ISO-date field". Omitting it means the strategy always applies.
- Names match `^[a-z][a-z0-9-]*$` and are unique across the built-ins and all extensions. A collision throws at boot with both owner keys in the message.

A strategy must not call an LLM, the network, the disk, or a database, because it runs inside the `analysis_ingest` page loop. It must not mutate `records`. It must not throw to say it does not apply, because a throw aborts the page's ingest and surfaces to the model as a tool error; use `appliesTo`.

## Built-ins

`distribution` is the default. The model picks others with `summary_strategy` or `summary_strategies`, or runs them afterwards with `analysis_summarize`.

### Field-level strategies

| Name | Applies when | Output |
| --- | --- | --- |
| [`distribution`](./summary-strategies/distribution.md) | always | Per-field value distributions, numeric stats, date ranges |
| [`coverage`](./summary-strategies/coverage.md) | always | Null or empty rate per field, flagging fields at 50% or more missing |
| [`anomaly`](./summary-strategies/anomaly.md) | always; fewer than 4 records stores an insufficient-data note | Numeric z-score outliers and rare enum values |
| [`temporal`](./summary-strategies/temporal.md) | at least 1 ISO-date field | Time-bucketed counts and empty-bucket detection |
| [`entity-extraction`](./summary-strategies/entity-extraction.md) | at least 1 `*_id` field | Top-N references per `*_id` field |

### GraphRAG-aware strategies

They read the edges, embeddings, and domain registry that `analysis_ingest` makes available. The two that read the registry take it as `domainRegistry.knowledge` and `domainRegistry.rules`; see their pages.

| Name | Requires | Output |
| --- | --- | --- |
| [`relationship-coverage`](./summary-strategies/relationship-coverage.md) | `edges` | Per-edge-type coverage, degree stats, gap records |
| [`concept-touch`](./summary-strategies/concept-touch.md) | `edges`, `domainRegistry` | Per-concept participation and per-target-model breakdown |
| [`rule-violation`](./summary-strategies/rule-violation.md) | `domainRegistry` | Per-`BusinessRule` pass and fail counts with failing IDs |
| [`semantic-cluster`](./summary-strategies/semantic-cluster.md) | `embeddings` | Anchor-nearest clusters with sizes and representatives |

A strategy's `description` is what the model reads when picking, so keep it sharp. The [Analysis Quickstart](./analysis-quickstart.md) walks all nine against a runnable example.

## Choosing a strategy at call time

At ingest, one strategy or several per page. The two parameters are mutually exclusive, and passing both fails validation:

```json
{
  "tool": "analysis_ingest",
  "args": {
    "model": "book",
    "analysis_id": "q1-audit",
    "ingest_all": true,
    "summary_strategies": ["distribution", "anomaly", "temporal"]
  }
}
```

After the fact, without re-fetching:

```json
{
  "tool": "analysis_summarize",
  "args": {
    "analysis_id": "q1-audit",
    "strategies": ["anomaly", "entity-extraction"],
    "where": { "status": "invalid" },
    "max_records": 500
  }
}
```

## Authoring a custom strategy

```ts file=src/book-narrative-strategy.ts
import type {
  SummaryStrategy,
  SummaryInput,
  SummaryOutput
} from '@mcp-rune/mcp-rune/api-extensions'

export const bookNarrativeStrategy: SummaryStrategy = {
  name: 'book-narrative',
  description:
    'One-paragraph prose summary of a book page: status mix and top authors. ' +
    'Pick this when preparing a reading report.',

  // Only run when the page holds books.
  appliesTo(input: SummaryInput): boolean {
    return input.model === 'book' && input.records.length > 0
  },

  generate(input: SummaryInput): SummaryOutput {
    const byStatus = countBy(input.records, 'status')
    const byAuthor = countBy(input.records, 'author_id')
    const topStatus = topEntry(byStatus)
    const topAuthor = topEntry(byAuthor)
    return {
      finding:
        `Page ${input.page}: ${input.records.length} books. ` +
        `Status mix favors ${topStatus.key} (${topStatus.count}). ` +
        `Top author ${topAuthor.key} has ${topAuthor.count} books.`,
      metadata: { page: input.page, by_status: byStatus, by_author: byAuthor }
    }
  }
}

function countBy(records: ReadonlyArray<Record<string, unknown>>, field: string) {
  const out: Record<string, number> = {}
  for (const r of records) {
    const v = r[field]
    if (v === null || v === undefined) continue
    out[String(v)] = (out[String(v)] ?? 0) + 1
  }
  return out
}

function topEntry(counts: Record<string, number>) {
  const [key, count] = Object.entries(counts).sort(([, a], [, b]) => b - a)[0] ?? ['none', 0]
  return { key, count }
}
```

```js file=src/book-narrative-strategy.js
export const bookNarrativeStrategy = {
  name: 'book-narrative',
  description:
    'One-paragraph prose summary of a book page: status mix and top authors. ' +
    'Pick this when preparing a reading report.',

  // Only run when the page holds books.
  appliesTo(input) {
    return input.model === 'book' && input.records.length > 0
  },

  generate(input) {
    const byStatus = countBy(input.records, 'status')
    const byAuthor = countBy(input.records, 'author_id')
    const topStatus = topEntry(byStatus)
    const topAuthor = topEntry(byAuthor)
    return {
      finding:
        `Page ${input.page}: ${input.records.length} books. ` +
        `Status mix favors ${topStatus.key} (${topStatus.count}). ` +
        `Top author ${topAuthor.key} has ${topAuthor.count} books.`,
      metadata: { page: input.page, by_status: byStatus, by_author: byAuthor }
    }
  }
}

function countBy(records, field) {
  const out = {}
  for (const r of records) {
    const v = r[field]
    if (v === null || v === undefined) continue
    out[String(v)] = (out[String(v)] ?? 0) + 1
  }
  return out
}

function topEntry(counts) {
  const [key, count] = Object.entries(counts).sort(([, a], [, b]) => b - a)[0] ?? ['none', 0]
  return { key, count }
}
```

Register it from an `ApiExtension`, one strategy per `registerSummaryStrategy()` call:

```ts file=src/reading-extension.ts check=scaffold
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'
import { ToolRegistry, DATA_TOOL_CLASSES, ANALYSIS_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'

import { bookNarrativeStrategy } from './book-narrative-strategy.js'
import { MODEL_CLASSES } from './models/index.js'

const readingExtension: ApiExtension = {
  register(ctx) {
    ctx.registerSummaryStrategy(bookNarrativeStrategy)
  }
}

new ToolRegistry({
  // Strategies run inside the analysis tools, so register them and open the storage gate.
  toolClasses: { ...DATA_TOOL_CLASSES, ...ANALYSIS_TOOL_CLASSES },
  models: MODEL_CLASSES,
  apiExtensions: { reading: readingExtension },
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled()
})
```

```js file=src/reading-extension.js
import { ToolRegistry, DATA_TOOL_CLASSES, ANALYSIS_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'

import { bookNarrativeStrategy } from './book-narrative-strategy.js'
import { MODEL_CLASSES } from './models/index.js'

const readingExtension = {
  register(ctx) {
    ctx.registerSummaryStrategy(bookNarrativeStrategy)
  }
}

new ToolRegistry({
  // Strategies run inside the analysis tools, so register them and open the storage gate.
  toolClasses: { ...DATA_TOOL_CLASSES, ...ANALYSIS_TOOL_CLASSES },
  models: MODEL_CLASSES,
  apiExtensions: { reading: readingExtension },
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled()
})
```

Once registered, `book-narrative` appears in the `summary_strategy` and `summary_strategies` enums of `analysis_ingest` and the `strategy` and `strategies` enums of `analysis_summarize`, with its `description` in the parameter text, and it is recallable with `category: "page_summary:book-narrative"`.

## Category scheme and recall

Every memory a strategy produces is written with:

- `category`: `page_summary:<strategy.name>`. A strategy may override it by returning `category`, but the default scheme lets `analysis_query` filter cleanly.
- `metadata.strategy`: the strategy name.
- `metadata.source`: `"analysis_summarize"`, only on memories written by `analysis_summarize`, which tells post-hoc re-summaries from per-page ingest summaries.

```json
{
  "tool": "analysis_query",
  "args": { "analysis_id": "q1-audit", "mode": "semantic", "category": "page_summary:anomaly" }
}
```

Without `category`, a semantic query ranks the summaries of all strategies together; with it, the model recalls one strategy's memories without the others competing.

See also [Authoring extensions](../10-extensions/authoring-extensions.md) for shipping an extension step by step.
