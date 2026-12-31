# Retrieval & GraphRAG

The architectural map for chapter 9. To see it working first, run the [Analysis quickstart](./analysis-quickstart.md), which brings up pgvector and walks every summary strategy.

mcp-rune does not hand an agent raw rows. It indexes a whole dataset three ways and lets the agent answer by meaning, aggregate, or stratified sample. Vectors give semantic recall, and a relationship graph and a domain registry make that recall GraphRAG-aware. This page shows how they fit together and which guide owns each piece.

```
RETRIEVAL / GRAPHRAG PIPELINE                      MiniLM-L6-v2 · 384-dim · pgvector

  ① INGEST              ② INDEX (GraphRAG)        ③ QUERY                ④ ANSWER
  ----------            ------------------        -------                --------
  your API        ┌──>  vectors                   analysis_query         findings[]
  GET /api/<m>    │     analysis_memories          · describe   ┐         stored &
  analysis_ingest │     MiniLM · 384-dim           · aggregate  │ SQL     recallable
  paginate ≤ 50   ├──>  edges                      · filter     │           │
                  │     multi-hop ingest           · sample     │           ▼
                  │     relationship graph          · path      ┘          the answer
                  ├──>  domain                      · semantic  → cosine   synthesised
                  │     DomainRegistry              9 summary strategies   0 raw rows
                  │     concepts · rules            5 field-level          in context
                  └──>  ingested_records            4 GraphRAG-aware
                        (raw JSONB · 7-day TTL)
```

## Three indexes, one ingest

A single `analysis_ingest` call auto-paginates an API model into offline storage (up to 50 pages) and, depending on how it is invoked, populates up to three indexes over the same records:

| Index | What it stores | Lit up by | Deep dive |
| --- | --- | --- | --- |
| **Vectors** | every page summary and stored finding, embedded with `all-MiniLM-L6-v2` (384 dimensions) in pgvector, plus per-record embeddings on the ingested rows (`embed_records`, default on) | always | [Analysis Memories](./analysis-memories.md) |
| **Edges** | relationships between records, optionally followed across models, persisted in `ingested_edges` | declared associations (`hop_depth` extends them) | [Analysis Memories](./analysis-memories.md) |
| **Domain** | concepts + business rules that ground findings in your vocabulary | a `DomainRegistry` passed at boot | [Domain Knowledge](../08-domain-knowledge/domain-knowledge.md) |

The raw rows land in `ingested_records` (JSONB plus optional embeddings, 7-day TTL), which the SQL query modes read directly. The full dataset never crosses the context window: the agent pulls only capped, filtered, or sampled slices, and otherwise works from summaries and findings.

## Six query modes

`analysis_query` has six modes. Five are deterministic SQL over `ingested_records` and `ingested_edges`; `semantic` embeds the query string:

- **describe** — shape of the data: counts, numeric stats, date ranges.
- **aggregate** — `GROUP BY` over fields.
- **filter** — JSONB predicates (`@>`, range casts).
- **sample** — random or **stratified** samples (incl. proximity buckets).
- **path** — recursive-CTE typed edge chains between two records over `ingested_edges`: `from_model`/`from_id` → `to_model`/`to_id`, with `max_depth` defaulting to 4 (capped at 6).
- **semantic** — ranks by cosine distance: stored findings and page summaries by default (`target: "findings"`), or the ingested records themselves (`target: "records"`), which composes with `where` for hybrid semantic and filter retrieval in one SQL statement. `rerank: true` on `target: "records"` over-fetches by cosine and reranks with a local cross-encoder ([the analysis record](../../adr/analysis.md)), degrading to cosine order when the reranker model is unavailable.

On multi-model (hop-expanded) sessions, `aggregate`/`filter`/`sample` require the `model` parameter — the error names the candidate models with their record counts (see [the analysis record](../../adr/analysis.md)).

Only `semantic` pays for an embed (of the query, not the data). The rest are cheap, deterministic SQL.

## Nine summary strategies

Every ingested page gets a page summary, searchable before the agent has written anything. A summary strategy decides what it contains. The nine built-ins split by the auxiliary data they need:

- **Field-level (5)** — work on records alone: `distribution`, `coverage`, `anomaly`, `temporal`, `entity-extraction`.
- **GraphRAG-aware (4)** — need an auxiliary index:
  - `relationship-coverage` — requires **edges**
  - `concept-touch` — requires **edges + domain**
  - `rule-violation` — requires **domain**
  - `semantic-cluster` — requires **embeddings**

The tools load the slices a strategy names in `requires`, and each strategy's own `appliesTo` skips the page when its inputs are not present. `concept-touch` and `rule-violation` read `domainRegistry.knowledge` and `domainRegistry.rules`, which a `DomainRegistry` does not have, so with that registry both are skipped. See [Summary Strategies](./summary-strategies.md).

## Proximity sampling

`sample` mode takes a `proximity` window and date buckets, so a sample around a date spreads across time instead of clustering on the densest day. See [Proximity Sampling](./proximity-sampling.md).

## The six tools

The LLM drives the loop; the framework provides the seams:

| Tool                 | Role                                                               |
| -------------------- | ------------------------------------------------------------------ |
| `analysis_ingest`    | download once, build the indexes                                   |
| `analysis_query`     | read — describe / aggregate / filter / sample / semantic / path    |
| `analysis_store`     | commit a finding (embedded, recallable)                            |
| `analysis_summarize` | re-summarize a page without re-fetching                            |
| `analysis_act`       | mutate a filtered subset server-side — IDs never return to context |
| `analysis_clear`     | tear down the analysis_id                                          |

## Enable it

Retrieval is opt-in, with a four-part gate: a pgvector adapter passed to `initVectorStorage({ adapter })`, `ANALYSIS_TOOL_CLASSES` in the registry's `toolClasses`, `analysisStorageEnabled` on the `ToolRegistry` (five of the six tools), and `vectorStorageEnabled` (for `analysis_act`). [Analysis Memories → Setup](./analysis-memories.md#setup) shows the wiring. You provide a Postgres database with the `pgvector` extension, and embeddings run locally with MiniLM, with no external vector database and no embedding API.

## Where to go next

- [Analysis Memories](./analysis-memories.md) covers the six tools, data flow, lifecycle, and retention.
- [Summary Strategies](./summary-strategies.md) covers the nine strategies and how to author your own.
- [Proximity Sampling](./proximity-sampling.md) covers date-windowed sampling.
- [Domain Knowledge](../08-domain-knowledge/domain-knowledge.md) covers the concepts and rules that ground the GraphRAG-aware strategies.
