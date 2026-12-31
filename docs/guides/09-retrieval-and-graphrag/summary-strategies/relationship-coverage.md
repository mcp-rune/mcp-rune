# `relationship-coverage` strategy

Per-edge-type statistics over the edges that `analysis_ingest` persists in `ingested_edges`: how many of the page's records have an edge of each type, the degree, and which records have none.

Source: [`relationship-coverage.ts`](../../../../src/mcp/analysis-layer/summary-strategies/relationship-coverage.ts).

## Requires and applies when

It declares `requires: ['edges']`, and the dispatcher loads the outgoing edges of the page's records from `ingested_edges`. `appliesTo` returns `true` when edges were supplied (an empty list counts) and the page has records. Edges are extracted at ingest from the models' declared associations (`hop_follow` chooses which count, `none` disables them), and [`hop_depth`](../analysis-memories.md#analysis_ingest) extends them across models.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#relationship-coverage -->

```
┌──────────────────────┐    ┌──────────────────────┐    ┌──────────────────────┐
│        INPUT         │    │      ALGORITHM       │    │        OUTPUT        │
├──────────────────────┤    ├──────────────────────┤    ├──────────────────────┤
│ Records + edges      │    │ Per edge_type:       │    │ edge_types[name]     │
│ from the persisted   │    │   unique src_ids     │    │   coverage_pct       │
│ ingested_edges       │    │   coverage_pct =     │    │   mean_degree        │
│                      │    │    round(100 ×       │    │   max_degree         │
│ belongsTo:author     │ ─▶ │    unique / records) │ ─▶ │   target_models{}    │
│ belongsTo:genre      │    │   mean degree        │    │   gap_ids[]          │
│                      │    │   max degree         │    │    (first 10 page    │
│ requires: edges      │    │   target dist.       │    │     ids, no edge)    │
│                      │    │   first 10 gaps      │    │                      │
└──────────────────────┘    └──────────────────────┘    └──────────────────────┘
```

For each edge type present among the page's edges (for example `belongsTo:author`):

- `total` edges and `unique_sources`, the records on the page that have at least one.
- `coverage_pct`, the unique sources as a percentage of the page's records, rounded.
- `mean_degree` (two decimals) and `max_degree`, edges per source record.
- `target_models`, the count of edges per destination model.
- `gap_ids`, up to 10 page records that have no edge of this type.

Edge types with no edge on the page do not appear, so a type that is entirely absent cannot show as 0%.

## Output

```json
{
  "finding": "Page 3/10 of book records (50 records). Edges: belongsTo:author: 47/50 sources (94%), mean degree 1, max 1, targets [author=47]. belongsTo:genre: 50/50 sources (100%), mean degree 1, max 1, targets [genre=50].",
  "metadata": {
    "page": 3,
    "model": "book",
    "record_count": 50,
    "edge_types": {
      "belongsTo:author": {
        "total": 47,
        "unique_sources": 47,
        "coverage_pct": 94,
        "mean_degree": 1,
        "max_degree": 1,
        "target_models": { "author": 47 },
        "gap_ids": ["b34", "b48", "b61"]
      }
    }
  }
}
```

The finding text carries the percentages and degrees but not the gap IDs, which are in `metadata.edge_types.<type>.gap_ids`. With no edges, the finding reads `No edges recorded for this page (multi-hop ingest may have been disabled).`

## When to pick

Pick it to find records with missing relationships once edges are ingested. Unlike [`entity-extraction`](./entity-extraction.md), which reads `*_id` fields on the records, it reads the persisted edge table and so includes `hasMany` references. [`concept-touch`](./concept-touch.md) is the domain-aware version.

See also the [overview](../summary-strategies.md).
