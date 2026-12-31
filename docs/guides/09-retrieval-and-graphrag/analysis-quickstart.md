# Analysis Quickstart

The hands-on entry to chapter 9, and Part 2 of the [Quickstart](../01-getting-started/quickstart.md). With the bookshelf running on its 5,000-book dataset, this guide brings up Postgres with pgvector, points the analysis tools at it, and walks the built-in summary strategies: five field-level strategies on the `large` dataset, then the GraphRAG-aware strategies on the `graph` dataset (500 books with authors, genres, and deliberate gaps).

The commands on this page are run by hand against a database. They are not verified by the executable-docs suite, so a step can drift from the bookshelf template without a test failing. For the architecture first, read [Retrieval & GraphRAG](./retrieval-graphrag.md).

## Prerequisites

- Part 1 of the [Quickstart](../01-getting-started/quickstart.md) running locally, specifically the bookshelf template scaffolded as `bookshelf-demo` (`rune new bookshelf-demo --template bookshelf`), which ships the datasets this guide uses.
- Docker and a free port on `5432`.
- The Postgres driver, which mcp-rune does not install: `npm install pg`.

The six analysis tools (`analysis_ingest`, `analysis_summarize`, `analysis_query`, `analysis_clear`, `analysis_store` and `analysis_act`) stay out of `tools/list` until the registry is told storage is live: the first five by `analysisStorageEnabled`, `analysis_act` by `vectorStorageEnabled`. Step 2 sets both (see [Analysis Memories → Troubleshooting](./analysis-memories.md#troubleshooting)).

## 1. Start pgvector

Drop this `docker-compose.yml` into `bookshelf-demo/` (next to `server.ts`) and run `docker compose up -d`:

```yaml
services:
  pgvector:
    image: pgvector/pgvector:pg17
    environment:
      POSTGRES_USER: bookshelf
      POSTGRES_PASSWORD: bookshelf
      POSTGRES_DB: bookshelf
    ports:
      - '5432:5432'
```

Then apply mcp-rune's migrations against the new database with the runner in [Database setup → The manual path](../11-reference/database-setup.md#the-manual-path), including the `analysis` feature ([Feature gating](../11-reference/database-setup.md#feature-gating)).

The analysis migrations create the three tables the feature relies on: `analysis_memories` (vectors + JSONB), `ingested_records` (raw rows + optional per-record embeddings), and `ingested_edges` (the relationship graph).

## 2. Wire vector storage into the bookshelf

Open `bookshelf-demo/config.ts` and add the storage init at the top of the file, before `buildToolRegistry()` runs:

```ts file=bookshelf-demo/config.ts
import { Pool } from 'pg'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/integrations/pgvector'

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
vectorStorage.initVectorStorage({
  adapter: createPgvectorAdapter({ pool }),
  serviceName: 'bookshelf-mcp',
  version: '1.0.0'
})
```

```js file=bookshelf-demo/config.js
import { Pool } from 'pg'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/integrations/pgvector'
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
vectorStorage.initVectorStorage({
  adapter: createPgvectorAdapter({ pool }),
  serviceName: 'bookshelf-mcp',
  version: '1.0.0'
})
```

Storage init is only half the gate. The bookshelf template registers just the data and form-strategy tool classes, so the analysis tools also need to be spread into the registry's `toolClasses`, with `analysisStorageEnabled` and `vectorStorageEnabled` telling the registry the storage is live. In the same `config.ts`, extend the `new ToolRegistry({ … })` call in `buildToolRegistry`:

```ts file=bookshelf-demo/config.ts check=skip reason=elision
import {
  ToolRegistry,
  DATA_TOOL_CLASSES,
  FORM_STRATEGY_TOOL_CLASSES,
  ANALYSIS_TOOL_CLASSES
} from '@mcp-rune/mcp-rune/tools'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'

const toolRegistry = new ToolRegistry({
  toolClasses: {
    ...DATA_TOOL_CLASSES,
    ...FORM_STRATEGY_TOOL_CLASSES,
    ...ANALYSIS_TOOL_CLASSES // add: the analysis tools must be in the class map
  },
  // …keep the template's existing config here (models, serverContext, createApiClient)…
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled(), // add: registers the tools with requiresAnalysisStorage
  vectorStorageEnabled: vectorStorage.isVectorStorageEnabled() // add: registers analysis_act, which requires vector storage
})
```

```js file=bookshelf-demo/config.js
import {
  ToolRegistry,
  DATA_TOOL_CLASSES,
  FORM_STRATEGY_TOOL_CLASSES,
  ANALYSIS_TOOL_CLASSES
} from '@mcp-rune/mcp-rune/tools'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'

const toolRegistry = new ToolRegistry({
  toolClasses: {
    ...DATA_TOOL_CLASSES,
    ...FORM_STRATEGY_TOOL_CLASSES,
    ...ANALYSIS_TOOL_CLASSES // add: the analysis tools must be in the class map
  },
  // …keep the template's existing config here (models, serverContext, createApiClient)…
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled(), // add: registers the tools with requiresAnalysisStorage
  vectorStorageEnabled: vectorStorage.isVectorStorageEnabled() // add: registers analysis_act, which requires vector storage
})
```

Without an adapter, `initVectorStorage` returns `false` and the analysis tools stay out of `tools/list`. If the analysis migrations are behind, the tools register but fail at call time; [Database setup → Detecting drift at startup](../11-reference/database-setup.md#detecting-drift-at-startup) shows how to fail fast instead.

## 3. Boot the bookshelf with the big dataset

```bash
DATABASE_URL=postgres://bookshelf:bookshelf@localhost:5432/bookshelf \
BOOKSHELF_DATASET=large \
npx @modelcontextprotocol/inspector -- npx tsx server.ts
```

In the Inspector, confirm the six analysis tools appear beside the CRUD tools. If they do not, check that `initVectorStorage` got a live adapter and that the registry got the `ANALYSIS_TOOL_CLASSES` spread and both flags from step 2.

## 4. One strategy at a time

`analysis_ingest` downloads records once and writes a per-page summary through the strategy you pick. After that, `analysis_summarize` re-runs strategies against the stored rows without hitting the API again.

### `distribution` (the default)

```jsonc
analysis_ingest({
  analysis_id: "tour",
  model: "book",
  ingest_all: true,
  per_page: 50
})
```

`ingest_all` stops after 50 pages, so at `per_page: 50` it stores the first 2,500 of the 5,000 books and the first line of the result ends with "(capped at 50 pages)"; the analysis ID and model follow on their own lines. The fixture is deterministic, so the same books are stored on every run. Each page writes one memory with category `page_summary:distribution`. Add `fields: [...]` to store only some attributes; the result then also says how many fields per record.

### `coverage`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "coverage",
  max_records: 2500
})
```

`analysis_summarize` runs the strategy once over the stored records, not once per page, and writes one memory with category `page_summary:coverage`. It flags the fields missing in at least half of the records and records every field's missing rate in the metadata. The generated books lack `notes` about 40% of the time and `rating` about 25%, both under the threshold, so the finding says no sparse fields were detected.

### `anomaly`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "anomaly",
  max_records: 2500
})
```

The memory has category `page_summary:anomaly` and surfaces numeric outliers (the generator gives about 1% of books an extreme `pages` value) and rare enum values.

### `temporal`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "temporal",
  max_records: 2500
})
```

The memory has category `page_summary:temporal`. For each ISO-date field of the first record (`created_at`, `updated_at`) it reports the span in days, the bucket size (month once the span passes 90 days), the number of buckets and how many of them are empty, and the earliest and latest date.

### `entity-extraction`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "entity-extraction",
  max_records: 2500
})
```

The memory has category `page_summary:entity-extraction` and summarizes the most frequent values of the `*_id` fields, here `genre_id`.

## 5. Several strategies in one pass

The same lens menu is available at ingest time. Run all five at once on a fresh `analysis_id` to see what a multi-strategy ingest looks like end to end:

```jsonc
analysis_ingest({
  analysis_id: "tour-multi",
  model: "book",
  ingest_all: true,
  per_page: 50,
  summary_strategies: [
    "distribution",
    "coverage",
    "anomaly",
    "temporal",
    "entity-extraction"
  ]
})
```

Each page writes one memory per strategy whose `appliesTo` check passed: `temporal` needs an ISO-date field on the page's first record, `entity-extraction` needs a `*_id` field. With the 50-page cap that is up to 250 memories.

`summary_strategy` (singular) and `summary_strategies` (plural) are mutually exclusive — passing both fails fast at validation time.

## 6. Switch to the graph dataset for the GraphRAG strategies

The remaining four strategies (`relationship-coverage`, `concept-touch`, `rule-violation`, `semantic-cluster`) read edges, embeddings, or the domain registry, which the flat `large` dataset lacks. Restart the bookshelf with the `graph` dataset, which seeds 500 books plus `author` and `genre` rows with foreign keys. The template always declares the three models and the domain registry; only the rows change. About 5% of the books have no `author_id` and about 15% of the completed books have no `rating`.

Stop the running Inspector, then:

```bash
DATABASE_URL=postgres://bookshelf:bookshelf@localhost:5432/bookshelf \
BOOKSHELF_DATASET=graph \
npx @modelcontextprotocol/inspector -- npx tsx server.ts
```

Run a fresh ingest with `hop_depth: 1` (follow declared associations) and `embed_records: true` (the default, needed for `semantic-cluster`):

```jsonc
analysis_ingest({
  analysis_id: "graphrag",
  model: "book",
  ingest_all: true,
  hop_depth: 1,
  embed_records: true,
  summary_strategies: [
    "relationship-coverage",
    "concept-touch",
    "rule-violation",
    "semantic-cluster"
  ]
})
```

The result reports the stored records, the pages, and the records hopped per model, summed over the pages. Each page writes a memory for `relationship-coverage` and `semantic-cluster`. `concept-touch` and `rule-violation` read `domainRegistry.knowledge` and `domainRegistry.rules`, which a `DomainRegistry` does not have, so with the registry the template holds both are skipped and write no memory. Their guides explain the lookups they make.

Walk the lenses that write memories one at a time.

### `relationship-coverage`

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  category: "page_summary:relationship-coverage",
  query: "missing author edge"
})
```

The top finding gives, per edge type on the page (`belongsTo:author`, `belongsTo:genre`), how many of the page's books have an edge and the mean and maximum degree. The IDs of the books that lack an edge are in the memory's metadata (`gap_ids`), not in the finding text. The [`relationship-coverage` guide](./summary-strategies/relationship-coverage.md) explains the per-edge-type statistics.

### `semantic-cluster`

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  category: "page_summary:semantic-cluster",
  query: "natural book groupings"
})
```

The finding lists each cluster's size, mean distance and representative record, with a title hint.

See the [`semantic-cluster` guide](./summary-strategies/semantic-cluster.md).

## 7. Graph-aware sampling with stratifiers

With edges, embeddings, and concepts in the session, `sample` mode can balance a sample across graph dimensions. `stratifiers` takes up to 3 entries that compose with `where`, `proximity`, and `stratify_by`. First list the dimensions the session offers:

```jsonc
analysis_query({
  mode: "describe",
  analysis_id: "graphrag"
})
```

The result has a "Graph dimensions available" section listing the registered concepts, the observed edge types and the embedding coverage. `describe` takes no `model` param: it documents the whole session, listing every model.

A three-stratifier sample, pre-filtered to completed books:

```jsonc
analysis_query({
  mode: "sample",
  analysis_id: "graphrag",
  sample_size: 12,
  where: { status: "completed" },
  stratifiers: [
    { kind: "concept", concept: "catalogue" },
    { kind: "edge",    edge_type: "belongsTo:genre", bucket: "present" },
    { kind: "cluster", k: 3 }
  ],
  model: "book"
})
```

The result is 12 completed books balanced across the concept (`catalogue` touched or not), edge presence (a genre edge or none, which is uniform on the bookshelf) and three semantic clusters.

When `kind: "cluster"` is requested on a session that was ingested with `embed_records: false`, the tool auto-back-fills missing embeddings before sampling. No re-ingest required.

## 8. Path chains and semantic record ranking

The hop-expanded session also supports `path` mode, which walks the typed edge graph between two records. Swap in any two IDs from earlier results:

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "path",
  from_model: "book",
  from_id: "34",
  to_model: "book",
  to_id: "17",
  max_depth: 4
})
```

A result reads "1 path(s) between book/34 and book/17 (shortest: 2 edge(s))", followed by the chain, for example `book/34 —belongsTo:author→ author/a-7 ←belongsTo:author— book/17`.

Traversal is undirected over the directed edges, and each step renders with the direction it used — a chain like the one above reads "books 34 and 17 share author a-7". When nothing connects within `max_depth` (default 4, capped at 6), the tool says so and suggests re-ingesting with a deeper `hop_depth`.

`semantic` with `target: "records"` ranks the ingested rows themselves by meaning — and composes with `where` for hybrid semantic + filter retrieval in one SQL statement. Because `graphrag` holds three models, the `model` param is required (the error would name the candidates):

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  target: "records",
  model: "book",
  query: "space exploration epics",
  where: { status: "completed" },
  min_similarity: 0.3,
  top_k: 5
})
```

The result starts with "Top 5 record(s) by similarity to \"space exploration epics\":", lists each record with its similarity percentage, and adds an embedding-coverage footer when not every record is embedded.

Only the query string pays for an embed. Because the step 6 ingest ran with `embed_records: true` (the default), every record was embedded at write time; on a session ingested with `embed_records: false`, each records-targeted query back-fills up to 500 missing embeddings before ranking. `min_similarity` is an optional floor — omit it for rank-only results.

## 9. Recall by category

Every memory is written with `category: "page_summary:<strategy>"`, which lets `analysis_query mode: semantic` filter cleanly:

```jsonc
analysis_query({
  analysis_id: "tour-multi",
  mode: "semantic",
  category: "page_summary:anomaly",
  query: "outlier page count"
})
```

Only the anomaly memories can rank.

Drop the `category` to search across all strategies:

```jsonc
analysis_query({
  analysis_id: "tour-multi",
  mode: "semantic",
  query: "missing metadata"
})
```

The memories of every strategy compete, ranked by similarity to the query.

## 10. Teardown

`analysis_clear` cascade-deletes the session's rows from all three tables:

```jsonc
analysis_clear({ analysis_id: "tour" })
analysis_clear({ analysis_id: "tour-multi" })
```

The result states how many ingested records, edges and findings were cleared.

`docker compose down -v` drops the container and its volume.

## Where to go next

- [Summary Strategies](./summary-strategies.md) covers the catalog, the contract, and how to ship your own strategy through an `ApiExtension`.
- Per-strategy guides linked from the [Summary Strategies catalog](./summary-strategies.md) — one file each for the nine built-ins; explains the algorithm, inputs consumed, output shape, and edge cases.
- [Analysis Memories](./analysis-memories.md) — the full feature reference: ingest modes, the six-mode `analysis_query` API, stratified sampling, `analysis_act`, lifecycle and retention.
- [Proximity Sampling](./proximity-sampling.md) — date-windowed bucketed sampling for the `analysis_query mode: sample` path.
- [Domain Knowledge Guide](../08-domain-knowledge/domain-knowledge.md) — how `DomainConcept` and `BusinessRule` are declared and served by the domain tools.
