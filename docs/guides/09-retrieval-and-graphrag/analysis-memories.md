# Analysis memories

Six tools for running LLM-driven qualitative analysis over large, paginated datasets without putting raw rows in the model's context window, and for acting on a subset of that dataset without putting its IDs there either.

The model downloads records once into offline storage, stores its own qualitative findings as semantic embeddings, then queries both layers by meaning, aggregate, filter, or stratified sample until it can write the final answer. For a hands-on tour, see the [Analysis Quickstart](./analysis-quickstart.md).

## Data flow

Three tables back the feature: `analysis_memories`, `ingested_records`, and `ingested_edges`. `analysis_memories` embeds findings and page summaries. `ingested_records` holds the raw JSONB rows plus an optional per-record embedding (`embed_records`, default true). `ingested_edges` is the plain relationship graph. The model stitches the six tools together: ingest once, then read, reason, and store (optionally re-summarize without re-fetching, optionally act), then clear.

<!-- illustration: analysis-memories#life -->

```
═══════════════════════════════════════════════════════════════════════════════
  SESSION LIFECYCLE  ·  the LLM is the loop driver
═══════════════════════════════════════════════════════════════════════════════

  ① BOOTSTRAP — runs once at the start of an analysis_id
  ──────────────────────────────────────────────────────
  analysis_ingest(model, filters, hop_depth?, embed_records?)
       │  GET /api/<model>?page=N  (auto-paginates up to 50)
       │
       │  record text (string attributes)
       │      ═════ EMBED ═════ per record — embed_records, default true
       │           │   MiniLM-L6-v2 (local, 384-dim)
       │           ▼
       ├─────────────────────────────────────► ingested_records
       │                                       (raw rows, JSONB +
       │                                        384-dim embedding, 7-day TTL)
       │
       │  declared associations, followed hop_depth hops
       ├─────────────────────────────────────► ingested_edges
       │                                       (typed src→dst edges,
       │                                        no vectors, 7-day TTL)
       │
       │  per-page summary text
       │  (distributions, numeric stats, date ranges)
       │           │
       │      ═════╪═════ EMBED ═════════════════════════════════
       │           │   MiniLM-L6-v2 (local, 384-dim)
       │           ▼
       └─────► analysis_memories
               (category: "page_summary:<strategy>",
                text + vector + metadata, 1h TTL)


  ② READ — LLM queries to understand the data
  ───────────────────────────────────────────
  analysis_query(analysis_id, mode, …)
       │
       ├── describe / aggregate / filter / sample
       │       │
       │       │  SQL: GROUP BY, JSONB @>, range casts,
       │       │  ROW_NUMBER() partitioned by stratify_by
       │       │  and/or date_bin() proximity buckets
       │       ▼
       │   ingested_records
       │
       ├── path
       │       │  recursive CTE over typed edges:
       │       │  from_model/from_id → to_model/to_id
       │       │  (max_depth default 4, capped at 6)
       │       ▼
       │   ingested_edges
       │
       ├── semantic (target: "findings", the default)
       │       │  ═════ EMBED(query) ═════  →  cosine distance
       │       ▼
       │   analysis_memories
       │   (page summaries + any findings stored so far)
       │
       └── semantic (target: "records")
               │  ═════ EMBED(query) ═════  →  cosine distance
               │  over per-record embeddings, hybrid with "where"
               │  in one SQL statement; ensureRecordEmbeddings
               │  back-fills missing embeddings first
               ▼
           ingested_records


  ③ WRITE — LLM commits insights it formed in step ②
  ──────────────────────────────────────────────────
  analysis_store(findings[])
       │           no API call — purely LLM → storage
       │
       │  finding text
       │      │
       │ ═════╪═════ EMBED ═════════════════════════════════════
       │      │   MiniLM-L6-v2 (local, 384-dim)
       │      ▼
       └─► analysis_memories
           (category set by LLM, e.g. "quality_issue", "pattern";
            1h TTL by default, or persistent: true)



  ③.5 ACT — optional: mutate a subset before teardown
  ────────────────────────────────────────────────────
  analysis_act(analysis_id, model, where?, action, attributes?, dry_run?)
       │
       │  SELECT record_id FROM ingested_records
       │  WHERE analysis_id = ? AND model = ? AND <where predicate>
       │           │
       │           ▼
       │      resolved IDs (server-side only — never returned to context)
       │           │
       │      batches of 50, concurrency 5
       │           │
       │           ▼
       │  PATCH/DELETE /api/<endpoint>/<id>   ── upstream API
       │
       └─► response = { summary: { total, succeeded, failed }, sample_errors }
                                (one aggregate line goes to the server log)


  ④ TEARDOWN — once the LLM has its final synthesis
  ─────────────────────────────────────────────────
  analysis_clear(analysis_id)
       ├── DELETE FROM ingested_records  WHERE analysis_id = ?
       ├── DELETE FROM ingested_edges    WHERE analysis_id = ?
       └── DELETE FROM analysis_memories WHERE analysis_id = ?
```

Embedding happens at five points: the per-record embeddings written at ingest, the page-summary side effect of `analysis_ingest`, every `analysis_store` finding, the query string in `semantic` mode (the memories or records being searched were embedded on write), and the `ensureRecordEmbeddings` back-fill that runs before a `target: "records"` ranking or a cluster stratifier. Aggregate, filter, sample, and path queries are cheap deterministic SQL, and semantic queries pay for one query-side embed.

## When to use it

Use the analysis tools for qualitative analysis over result sets that span many pages, for distribution questions across a whole collection, and for representative sampling from skewed datasets, where a naive `ORDER BY RANDOM()` favors the majority class.

Use the data tools instead for single-record lookups (`find_records`), for result sets that fit in one page and belong in context (`search_records` or `find_model_app`), and for transactional CRUD (`create_model`, `update_model`, `delete_model`). If you need the raw data in context, use the data tools; if you need to reason about a dataset too big for context, use these.

## Setup

You need PostgreSQL with the [`pgvector`](https://github.com/pgvector/pgvector) extension and a `pg` pool you own and inject. The framework never creates pools.

### 1. Run the migrations

The analysis tables are the migrations tagged `feature: 'analysis'`. Apply them with the runner in [Database setup → The manual path](../11-reference/database-setup.md#the-manual-path), and see [Database setup → Feature gating](../11-reference/database-setup.md#feature-gating) for filtering by feature. The `rune new` scaffold wires both for you.

### 2. Initialize vector storage

```ts file=src/pool.ts
import pg from 'pg'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/integrations/pgvector'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

vectorStorage.initVectorStorage({
  adapter: createPgvectorAdapter({
    pool, // required: pool lifecycle stays with you
    toolMemoriesRetentionDays: 30, // default 30
    ingestedRecordsRetentionDays: 7, // default 7
    ingestedEdgesRetentionDays: 7 // default: ingestedRecordsRetentionDays
  }),
  serviceName: 'my-mcp-server',
  version: '1.0.0',
  backgroundCleanupIntervalMs: 6 * 60 * 60 * 1000 // optional: periodic cleanup; omit to disable
})
```

```js file=src/pool.js
import pg from 'pg'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/integrations/pgvector'

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL })

vectorStorage.initVectorStorage({
  adapter: createPgvectorAdapter({
    pool, // required: pool lifecycle stays with you
    toolMemoriesRetentionDays: 30, // default 30
    ingestedRecordsRetentionDays: 7, // default 7
    ingestedEdgesRetentionDays: 7 // default: ingestedRecordsRetentionDays
  }),
  serviceName: 'my-mcp-server',
  version: '1.0.0',
  backgroundCleanupIntervalMs: 6 * 60 * 60 * 1000 // optional: periodic cleanup; omit to disable
})
```

Without an `adapter`, vector storage stays disabled: `initVectorStorage` returns `false` and every storage call is a no-op, with no error path. A live adapter is necessary but not sufficient for the tools to appear; the registry wiring below is the other half of the gate.

`backgroundCleanupIntervalMs` is opt-in because short-lived processes do not need it, and the boot-time sweep already evicts expired rows. Set it on long-running servers.

### 3. Wire the registry

Spread `ANALYSIS_TOOL_CLASSES` into `toolClasses` and pass the two flags. `analysisStorageEnabled` lets the tools with `requiresAnalysisStorage` register (all but `analysis_act`), and `vectorStorageEnabled` lets `analysis_act`, which has `requiresVectorStorage`, register; it defaults to `false`. Missing the class spread or a flag leaves those tools out of `tools/list` without an error.

```ts file=src/registry.ts check=skip reason=scaffold
import { ToolRegistry, DATA_TOOL_CLASSES, ANALYSIS_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'

const toolRegistry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, ...ANALYSIS_TOOL_CLASSES }, // half one
  models: MODEL_CLASSES,
  serverContext: { name: 'My Server' },
  namespace: 'my-server',
  createApiClient: (token) => createApiClient(token, { apiUrl }),
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled(), // half two
  vectorStorageEnabled: vectorStorage.isVectorStorageEnabled() // half three: analysis_act
})
```

```js file=src/registry.js
import { ToolRegistry, DATA_TOOL_CLASSES, ANALYSIS_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { vectorStorage } from '@mcp-rune/mcp-rune/runtime'

const toolRegistry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, ...ANALYSIS_TOOL_CLASSES }, // half one
  models: MODEL_CLASSES,
  serverContext: { name: 'My Server' },
  namespace: 'my-server',
  createApiClient: (token) => createApiClient(token, { apiUrl }),
  analysisStorageEnabled: vectorStorage.isVectorStorageEnabled(), // half two
  vectorStorageEnabled: vectorStorage.isVectorStorageEnabled() // half three: analysis_act
})
```

### 4. Embeddings

Embeddings run locally through `@huggingface/transformers` with `sentence-transformers/all-MiniLM-L6-v2` (384 dimensions, lazy-loaded). There are no API keys and no outbound calls. The first `analysis_store` or semantic `analysis_query` in a fresh process pays a one-time model warm-up of a second or two.

## The six tools

Five of the six are gated by `requiresAnalysisStorage` and `analysis_act` by `requiresVectorStorage`, so a registry with `analysisStorageEnabled` alone holds five. `analysis_ingest` and `analysis_act` call the upstream API; the rest work on the local pgvector tables.

### `analysis_ingest`

Downloads records from the model's API into `ingested_records` as JSONB. Only a status summary returns to context.

A top-level ingest is triggered by `model`. A nested ingest, triggered by `parent_model` plus `child_resource`, fetches a child resource for every previously ingested parent.

| Field | Notes |
| --- | --- |
| `analysis_id` | Required. The session key that every later tool uses |
| `model` | Required for top-level mode |
| `filters` | Optional. Validated by the data layer (`DataLayer.validateFilters`) against the model's declared filters, with the same operators as `search_records`; call `get_filters_guide` to see them |
| `page`, `per_page` | `per_page` defaults to 50 |
| `fields` | Optional projection. `{assoc}_id` keys are kept when you ask for a flattened association field |
| `ingest_all` | Auto-paginates up to 50 pages |
| `resume` | With `ingest_all`, skips already-stored pages and continues |
| `parent_model`, `child_resource`, `parent_ids` | Nested mode. `parent_ids` is capped at 25 and auto-resolved from the session when omitted. Nested fetches run 5 at a time |
| `hop_depth` | Follow declared associations this many hops (max 3), ingesting connected records and their typed edges into the same session. Default 0 extracts edges from root records only |
| `hop_follow` | `declared` (default), `declared+fk` to also follow undeclared `*_id` fields, or `none` |
| `hop_models` | Whitelist of destination models to traverse into |
| `embed_records` | Embed each record at write time. Default `true`; set `false` for large datasets where latency matters, and a lazy back-fill covers later needs |
| `embed_fields` | Restrict the embedded text to these fields |
| `summary_strategy`, `summary_strategies` | Which [summary strategies](./summary-strategies.md) write the per-page summary; default `distribution`. Mutually exclusive |

With `hop_depth` of 1 or more, one session holds records of several models: the session is a graph, not a table ([the analysis record](../../adr/analysis.md)). Shape-sensitive queries (`aggregate`, `filter`, `sample`) then need a `model` parameter.

Every successful page also writes one page-summary memory per strategy, with category `page_summary:<strategy>` and `metadata.strategy`, searchable right away through `analysis_query` with `mode: "semantic"`. To see the same records through another lens, call [`analysis_summarize`](#analysis_summarize) instead of re-ingesting.

`ingested_records` has a partial unique index on `(analysis_id, model, record_id)` and inserts use `ON CONFLICT ... DO UPDATE`, so re-ingesting a page, or resuming after a partial failure, replaces rows and never duplicates them. The caps are 50 pages per `ingest_all` call, 25 parent IDs per nested call, and 5 concurrent nested fetches.

### `analysis_store`

Stores the model's own findings, such as patterns, anomalies, and conclusions, as semantic embeddings. It is not for raw record data, which `analysis_ingest` has already stored.

| Field         | Notes                                                                            |
| ------------- | -------------------------------------------------------------------------------- |
| `analysis_id` | Required                                                                         |
| `findings`    | Array of `{ finding, category?, metadata? }`, at most 25 per call                |
| `persistent`  | Default `false`, with a one-hour TTL. `true` keeps the finding after the session |

`category` is a free-form grouping key for later recall (`naming_inconsistency`, `missing_metadata`), and `metadata` is arbitrary JSON, typically the record IDs that justify the finding.

### `analysis_query`

One tool with six modes. `analysis_id` and `mode` are always required.

| Mode | Required params | Returns |
| --- | --- | --- |
| `describe` | none | Fields, types, and query syntax derived from the model's `attributes`, plus the session's graph dimensions and proximity-capable date fields |
| `semantic` (`target: "findings"`, the default) | `query` | Findings and page summaries by cosine similarity; matches below a 0.5 similarity are dropped, so a weak query can return nothing; `top_k` defaults to 50; `category` narrows the pool |
| `semantic` (`target: "records"`) | `query` | Ingested records ranked over their embeddings, hybrid with `where`; `min_similarity` is an optional floor, and `rerank: true` over-fetches and reranks with a local cross-encoder |
| `aggregate` | `group_by` | `{ value, count }` rows by count, as a percentage distribution |
| `filter` | `where` | Matching rows; `limit` defaults to 20, hard cap 200 |
| `sample` | none | Sampled rows; `sample_size` defaults to 5, hard cap 50; composes `stratify_by`, `where`, `proximity`, and `stratifiers` |
| `path` | `from_model`, `from_id`, `to_model`, `to_id` | Shortest typed edge chains between two records over `ingested_edges`; `max_depth` defaults to 4 (cap 6); `top_k` caps the number of paths, default 5, maximum 20 |

The record-scoped modes (`aggregate`, `filter`, `sample`, and `semantic` with `target: "records"`) take `model`. A single-model session resolves it; a multi-model session requires it, and the error names the candidates with their record counts.

`where` supports exact match and the range operators `$gt`, `$gte`, `$lt`, `$lte`:

```json
{ "status": "active" }
{ "duration_minutes": { "$gte": 40, "$lte": 120 } }
{ "started_at": { "$gte": "2026-01-01" } }
```

Exact match is JSONB containment, so values must match the stored representation. The cast for a range (`::numeric` or `::timestamptz`) is inferred from the value's type. Field names are validated against `^[a-zA-Z_][a-zA-Z0-9_]*$` before they are interpolated into SQL, so dotted or hyphenated paths are rejected; flatten the data at ingest with `fields` or through model associations.

### `analysis_act`

Applies a bulk update or delete to records ingested in the session. It resolves the matching record IDs server-side from `ingested_records`, using the `where` vocabulary of `filter` mode, then mutates them in batches of 50 with a concurrency cap of 5 against the upstream API. Only an aggregate summary returns to context; per-record IDs and results never do.

It is annotated `destructiveHint: true`, requires auth, and has the same risk profile as `bulk_action_models`.

| Field | Notes |
| --- | --- |
| `analysis_id` | Required; must match a prior ingest |
| `model` | Required; a writable model present in the session |
| `where` | Optional; omit to match every record of `model` in the session |
| `action` | Required: `"update"` or `"delete"` |
| `attributes` | Required for `update`, ignored for `delete`; applied to every matched record |
| `dry_run` | When `true`, returns `{ matched_count, sample_ids, sample_data, ingestedAtRange }` without calling the API; `sample_ids` holds up to 10 IDs and `sample_data` the first 3 rows |

A live run returns:

```json
{
  "summary": { "total": 312, "succeeded": 308, "failed": 4, "action": "update" },
  "sample_errors": []
}
```

`sample_errors` holds the first 5 failures with `status_code` and `message`, and the server log holds one aggregate line (totals, model, action), not per-record outcomes.

`ingested_records` is a point-in-time copy. The dry run's `ingestedAt` timestamps let the model and the operator judge whether to re-ingest first; there is no automatic revalidation. Batches are not atomic across the whole set, so a failure partway leaves earlier batches applied. When the client sends a `progressToken`, the tool emits one `notifications/progress` event per completed record.

### `analysis_summarize`

Re-runs summary strategies on an already-ingested session without re-fetching. It reads records from `ingested_records` (`filter` mode when `where` is given, otherwise `sample` capped by `max_records`) and writes one memory per applicable strategy, with category `page_summary:<strategy>` and `metadata.source: "analysis_summarize"`.

| Field | Notes |
| --- | --- |
| `analysis_id` | Required |
| `model` | Optional on a single-model session, required on a multi-model one |
| `strategy`, `strategies` | One name, or an array that writes one memory each; strategies whose `appliesTo` returns false are skipped. Mutually exclusive |
| `where` | Optional filter, with the `filter` mode vocabulary |
| `max_records` | Records loaded per run; default 1000, max 5000 |

### `analysis_clear`

Cascade-deletes `analysis_memories`, `ingested_records`, and `ingested_edges` for the `analysis_id`. It is annotated `destructiveHint: true`. Call it when the synthesis is done.

## Stratified sampling

`sample` mode composes four partitioning dimensions in one call.

- **Discrete, `stratify_by`.** Distributes slots evenly across the values of a JSONB field with `ROW_NUMBER() OVER (PARTITION BY data->>'<field>' ORDER BY RANDOM())` and a per-group budget of `CEIL(sample_size / groups)`. With 85 `active`, 10 `draft`, and 5 `archived` records and `sample_size: 6`, a plain sample returns almost only `active`; `stratify_by: "status"` returns about two of each.
- **Temporal, `proximity`.** A date window around an origin, with optional origin-anchored buckets. See [Proximity sampling](./proximity-sampling.md).
- **Pre-filter, `where`.** Restricts the candidates before sampling, with the `filter` vocabulary.
- **Graph, `stratifiers`.** Up to three of `{ kind: "concept", concept }` (a `DomainConcept` that touches the model), `{ kind: "edge", edge_type, bucket? }` (`present` or `count`), and `{ kind: "cluster", k }` (2 to 20, anchor-nearest on the record embeddings, back-filled on demand). Each partition is balanced together with the other dimensions.

Composed:

```json
{
  "mode": "sample",
  "analysis_id": "q1-book-audit",
  "sample_size": 12,
  "stratify_by": "status",
  "where": { "pages": { "$gte": 300 } },
  "proximity": {
    "field": "added_at",
    "origin": "2026-03-15",
    "window": "30 days",
    "bucket": "1 week"
  }
}
```

This reads as "from books over 300 pages added within 30 days of March 15th, give me 12 examples spread across statuses and across weeks".

## End-to-end workflow

An audit of the `book` model in the bookshelf example: "what is the state of the library, and are there quality issues?"

Ingest once, with three lenses on every page:

```json
{
  "tool": "analysis_ingest",
  "args": {
    "analysis_id": "library-audit-2026-05",
    "model": "book",
    "ingest_all": true,
    "per_page": 50,
    "fields": ["id", "title", "author", "status", "rating", "updated_at"],
    "summary_strategies": ["distribution", "anomaly", "temporal"]
  }
}
```

Up to one memory per page per strategy is stored beside the raw rows, minus the strategies whose `appliesTo` fails: `temporal` needs an ISO-date field. Then:

1. `analysis_query` with `mode: "describe"` shows the shape of the data.
2. `mode: "aggregate", group_by: "status"` grounds the model in the distribution.
3. `mode: "filter", where: { "status": "completed", "rating": { "$lt": 2 } }` inspects one segment.
4. `mode: "sample", sample_size: 9, stratify_by: "status"` spot-checks three of each status.
5. `analysis_summarize` with `strategies: ["coverage", "entity-extraction"]` adds two more lenses without a refetch.
6. `analysis_store` commits findings as the model forms them, for example `{ "finding": "12 completed books rated 1, worth a re-read or de-listing", "category": "quality_issue", "metadata": { "count": 12 } }`.
7. `mode: "semantic", query: "issues with rating or quality"` recalls those findings, plus page summaries that point the same way.
8. `analysis_clear` tears the session down once the synthesis lands.

## Lifecycle and retention

| Layer | Expiry | Eviction |
| --- | --- | --- |
| `analysis_memories` (ephemeral) | 1 hour | Every `recallMemories` call deletes expired rows first |
| `analysis_memories` (persistent) | Never, until cleared | Set with `persistent: true` at store time |
| `ingested_records` | 7 days, `ingestedRecordsRetentionDays` | Every `queryRecords` call deletes expired rows first; the boot-time sweep |
| `ingested_edges` | Follows `ingested_records`, `ingestedEdgesRetentionDays` | Expired edges are hidden from every read and deleted by the boot-time sweep and the periodic one |
| `tool_memories` (separate feature) | `toolMemoriesRetentionDays` | The boot-time sweep and the periodic one |
| Background sweep | Every `backgroundCleanupIntervalMs` | Periodic cleanup of all four tables; off by default |

The seven-day TTL on `ingested_records` is the working window of a session: long enough to ingest in the morning and act after a weekend, short enough that an abandoned session frees its disk. A session whose records have expired returns empty matches from `analysis_act` and `analysis_query`; run `analysis_ingest` with `resume: true` to rebuild it, which regenerates the page summaries. Persistent findings outlive the session, so use `analysis_clear` rather than the TTL for cleanup.

## Troubleshooting

**The tools do not appear in `tools/list`.** Check that `initVectorStorage` was called with a live adapter (it returns `false` and logs a warning without one), that the `ToolRegistry` got `ANALYSIS_TOOL_CLASSES`, `analysisStorageEnabled` and, for `analysis_act`, `vectorStorageEnabled` ([Setup](#3-wire-the-registry)), and that the three tables exist because the migrations were applied.

**The tools appear but fail with `column "embedding" does not exist`.** The analysis migrations are missing or behind. Apply them, and guard startup with `assertMigrationsCurrent`, described in [Database setup → Detecting drift at startup](../11-reference/database-setup.md#detecting-drift-at-startup).

**`analysis_ingest` stops at 50 pages.** That is the page cap, reported in the response as `(capped at 50 pages)`. Tighten `filters`, or run several sessions with disjoint filters.

**`filter` returns nothing for a match that looks valid.** Exact match is JSONB containment against the stored representation. A numeric field stored as a string needs the string form for an exact match, while `{ "amount": { "$gte": 100 } }` infers `::numeric`.

**The first semantic query is slow.** The embedding model lazy-loads on first use; later calls are fast.

## Source

| Path | Purpose |
| --- | --- |
| `src/mcp/tools/analysis/` | The six tools, `base-analysis-tool.ts` (`requiresAnalysisStorage`), and `stratifier-validator.ts` (the `stratifiers` schema) |
| `src/mcp/analysis-layer/analysis-layer.ts` | The per-model `AnalysisLayer` seam: `extractEdges`, `buildEmbeddingText`, `walkHops` |
| `src/mcp/analysis-layer/summary-strategies/` | The strategy interface, the registry, and the nine built-ins |
| `src/runtime/vector-storage.ts` | The vendor-agnostic facade: `initVectorStorage`, `isVectorStorageEnabled`, and the store, query, and clear entry points |
| `src/runtime/integrations/pgvector/` | The pgvector adapter and the SQL for the three tables, the graph stratifiers, and the path query |
| `src/runtime/embeddings.ts`, `src/runtime/embedding-text.ts` | Local MiniLM embeddings and the text a record is embedded as |
| `src/db/migrations.ts` | Migration data, with `feature: 'analysis'` for these tables |

Related: [Proximity sampling](./proximity-sampling.md), [Transient context](./transient-context.md), and [Tool creation](../04-tools/tool-creation.md).
