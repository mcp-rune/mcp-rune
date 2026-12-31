# Analysis Quickstart

The hands-on entry to chapter 9, and Part 2 of the [Quickstart](../01-getting-started/quickstart.md). With the bookshelf running on its 5,000-book dataset, this guide brings up Postgres with pgvector, points the analysis tools at it, and walks all nine built-in summary strategies: five field-level strategies on the `large` dataset, then four GraphRAG-aware strategies on the `graph` dataset (500 books with authors, genres, and deliberate gaps).

The commands on this page are run by hand against a database. They are not verified by the executable-docs suite, so a step can drift from the bookshelf template without a test failing. For the architecture first, read [Retrieval & GraphRAG](./retrieval-graphrag.md).

## Prerequisites

- Part 1 of the [Quickstart](../01-getting-started/quickstart.md) running locally, specifically the bookshelf template scaffolded as `bookshelf-demo` (`rune new bookshelf-demo --template bookshelf`), which ships the datasets this guide uses.
- Docker and a free port on `5432`.
- The Postgres driver, which mcp-rune does not install: `npm install pg`.

The six analysis tools (`analysis_ingest`, `analysis_summarize`, `analysis_query`, `analysis_act`, `analysis_clear`, `analysis_store`) are gated by `requiresVectorStorage` and stay out of `tools/list` without pgvector (see [Analysis Memories → Troubleshooting](./analysis-memories.md#troubleshooting)).

## 1. Start pgvector

Drop this `docker-compose.yml` into `bookshelf-demo/` (next to `src/server.ts`) and run `docker compose up -d`:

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

Open `bookshelf-demo/src/server.ts` and add the storage init before `createServer` is called:

```ts file=src/pool.ts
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

```js file=src/pool.js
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

Storage init is only half the gate. The bookshelf template registers just the data and form-strategy tool classes, so the analysis tools also need to be spread into the registry's `toolClasses`, with `analysisStorageEnabled` telling the registry the analysis adapter is live. In the same `src/server.ts`, extend the existing `new ToolRegistry({ … })` call:

```ts file=src/server-registry.ts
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
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled() // add: lets requiresAnalysisStorage tools register
})
```

```js file=src/server-registry.js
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
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled() // add: lets requiresAnalysisStorage tools register
})
```

Without an adapter, `initVectorStorage` returns `false` and the six analysis tools stay out of `tools/list`. If the analysis migrations are behind, the tools register but fail at call time; [Database setup → Detecting drift at startup](../11-reference/database-setup.md#detecting-drift-at-startup) shows how to fail fast instead.

## 3. Boot the bookshelf with the big dataset

```bash
DATABASE_URL=postgres://bookshelf:bookshelf@localhost:5432/bookshelf \
BOOKSHELF_DATASET=large \
npx @modelcontextprotocol/inspector -- npx tsx src/server.ts
```

In the Inspector, confirm the six analysis tools appear beside the CRUD tools. If they do not, check that `initVectorStorage` got a live adapter and that the registry got both halves from step 2, the `ANALYSIS_TOOL_CLASSES` spread and `analysisStorageEnabled`.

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
// → "Stored 5000 record(s) (8 fields per record) across 100 page(s)."
// → 100 memories written with category "page_summary:distribution".
```

### `coverage`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "coverage",
  max_records: 5000
})
// → category "page_summary:coverage", flags `notes` and `rating`
//   on pages where the missing rate crosses 50%.
```

### `anomaly`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "anomaly",
  max_records: 5000
})
// → category "page_summary:anomaly", surfaces the ~1% of records
//   with extreme `pages` values (|z| > 2) plus rare enum values.
```

### `temporal`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "temporal",
  max_records: 5000
})
// → category "page_summary:temporal", buckets `created_at` by week,
//   reports the recency window, and flags the 60-day gap baked into
//   the generator.
```

### `entity-extraction`

```jsonc
analysis_summarize({
  analysis_id: "tour",
  strategy: "entity-extraction",
  max_records: 5000
})
// → category "page_summary:entity-extraction", top-N `genre_id`
//   crosswalk for the page.
```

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
// → Stored 5000 records across 100 pages.
// → ~500 memories written: one per page per strategy that passed its
//   `appliesTo` check (temporal needs ≥1 ISO-date field;
//   entity-extraction needs ≥1 *_id field).
```

`summary_strategy` (singular) and `summary_strategies` (plural) are mutually exclusive — passing both fails fast at validation time.

## 6. Switch to the graph dataset for the GraphRAG strategies

The remaining four strategies (`relationship-coverage`, `concept-touch`, `rule-violation`, `semantic-cluster`) read edges, embeddings, and the domain registry, which the flat `large` dataset lacks. Restart the bookshelf with the `graph` dataset, which adds `author` and `genre` models with foreign keys, two `DomainConcept`s (`reading-pipeline`, `catalogue`), and two `BusinessRule`s (`completed-books-need-rating`, `books-need-author`). About 5% of its books have no `author_id` and about 15% of its completed books have no `rating`, so every GraphRAG strategy has something to report.

Stop the running Inspector, then:

```bash
DATABASE_URL=postgres://bookshelf:bookshelf@localhost:5432/bookshelf \
BOOKSHELF_DATASET=graph \
npx @modelcontextprotocol/inspector -- npx tsx src/server.ts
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
// → Stored 500 record(s) across 10 page(s). Hopped: 10 author, 6 genre.
// → ~40 memories written (one per page per strategy, modulo appliesTo gates).
```

Walk the four lenses one at a time. `concept-touch` and `rule-violation` read the registry as `domainRegistry.knowledge` and `domainRegistry.rules`, and their guides say what happens when the registry the server holds does not expose them.

### `relationship-coverage`

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  category: "page_summary:relationship-coverage",
  query: "missing author edge"
})
// → top finding names belongsTo:author coverage % per page (around 94%)
//   and the 1–3 gap IDs per page that lack an author edge.
```

The [`relationship-coverage` guide](./summary-strategies/relationship-coverage.md) explains the per-edge-type statistics. The gap record IDs appear in the finding text, so the model can inspect them with `analysis_query` in `filter` mode.

### `concept-touch`

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  category: "page_summary:concept-touch",
  query: "catalogue gap"
})
// → finding contains "catalogue → [author, genre]: 47/50 (94%);
//   per-target author=47, genre=50". The 3-record gap matches the
//   bookshelf's missing-author rate.
```

`reading-pipeline` (book + genre) lands at 100% because every book has a genre, and `catalogue` (book + author + genre) lands lower because of the missing authors. See the [`concept-touch` guide](./summary-strategies/concept-touch.md).

### `rule-violation`

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  category: "page_summary:rule-violation",
  query: "completed books missing rating"
})
// → finding names the failing rule + the first few IDs per page:
//   "completed-books-need-rating (warning): N/50 failed (e.g. b127, b223)".
//   "books-need-author (error): 2/50 failed (e.g. b34, b48)".
```

See the [`rule-violation` guide](./summary-strategies/rule-violation.md).

### `semantic-cluster`

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "semantic",
  category: "page_summary:semantic-cluster",
  query: "natural book groupings"
})
// → finding names the cluster representatives by title hint:
//   "cluster 1 (size 14, mean dist 0.18): rep b3 \"Clean Patterns #3\""
//   …
```

See the [`semantic-cluster` guide](./summary-strategies/semantic-cluster.md).

## 7. Graph-aware sampling with stratifiers

With edges, embeddings, and concepts in the session, `sample` mode can balance a sample across graph dimensions. `stratifiers` takes up to 3 entries that compose with `where`, `proximity`, and `stratify_by`. First list the dimensions the session offers:

```jsonc
analysis_query({
  mode: "describe",
  analysis_id: "graphrag"
})
// → A "Graph dimensions available" section lists registered concepts,
//   observed edge types, and embedding coverage %. (describe takes no
//   model param — it documents the whole session, listing every model.)
```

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
// → 12 completed-status books, balanced across:
//   - concept (catalogue touched vs not)
//   - edge presence (has genre edge vs not — uniform on bookshelf)
//   - semantic cluster (3 anchor-nearest groups)
```

When `kind: "cluster"` is requested on a session that was ingested with `embed_records: false`, the tool auto-back-fills missing embeddings before sampling. No re-ingest required.

## 8. Path chains and semantic record ranking

The hop-expanded session also supports `path` mode, which walks the typed edge graph between two records. Swap in any two IDs from earlier results:

```jsonc
analysis_query({
  analysis_id: "graphrag",
  mode: "path",
  from_model: "book",
  from_id: "b34",
  to_model: "book",
  to_id: "b17",
  max_depth: 4
})
// → "1 path(s) between book/b34 and book/b17 (shortest: 2 edge(s)):
//    - book/b34 —belongsTo:author→ author/a7 ←belongsTo:author— book/b17"
```

Traversal is undirected over the directed edges, and each step renders with the direction it used — the chain above reads "b34 and b17 share author a7". When nothing connects within `max_depth` (default 4, capped at 6), the tool says so and suggests re-ingesting with a deeper `hop_depth`.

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
// → "Top 5 record(s) by similarity to \"space exploration epics\":
//    - [61.2%] {\"id\":\"b201\",\"title\":\"Voyages Beyond #12\",\"status\":\"completed\",…}"
//   …plus an embedding-coverage footer when not every record is embedded.
```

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
// → only the anomaly memories rank, no distribution noise in the results.
```

Drop the `category` to search across all strategies:

```jsonc
analysis_query({
  analysis_id: "tour-multi",
  mode: "semantic",
  query: "missing metadata"
})
// → ranks coverage memories highest, with relevant distribution and
//   anomaly memories trailing.
```

## 10. Teardown

`analysis_clear` cascade-deletes the session's rows from all three tables:

```jsonc
analysis_clear({ analysis_id: "tour" })
analysis_clear({ analysis_id: "tour-multi" })
// → "Cleared 5000 ingested record(s) and N finding(s) …"
```

`docker compose down -v` drops the container and its volume.

## Where to go next

- [Summary Strategies](./summary-strategies.md) covers the catalog, the contract, and how to ship your own strategy through an `ApiExtension`.
- Per-strategy guides linked from the [Summary Strategies catalog](./summary-strategies.md) — one file each for the nine built-ins; explains the algorithm, inputs consumed, output shape, and edge cases.
- [Analysis Memories](./analysis-memories.md) — the full feature reference: ingest modes, the six-mode `analysis_query` API, stratified sampling, `analysis_act`, lifecycle and retention.
- [Proximity Sampling](./proximity-sampling.md) — date-windowed bucketed sampling for the `analysis_query mode: sample` path.
- [Domain Knowledge Guide](../08-domain-knowledge/domain-knowledge.md) — how `DomainConcept` and `BusinessRule` feed `concept-touch` and `rule-violation`.
