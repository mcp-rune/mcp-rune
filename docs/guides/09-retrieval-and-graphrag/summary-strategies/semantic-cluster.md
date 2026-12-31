# `semantic-cluster` strategy

Anchor-nearest clustering over a page's record embeddings: how many natural groupings there are, how large each is, and a representative record for each. It runs client-side over the page, so the model gets a narrative of the groupings without a sample query.

Source: [`semantic-cluster.ts`](../../../../src/mcp/analysis-layer/summary-strategies/semantic-cluster.ts).

## Requires and applies when

It declares `requires: ['embeddings']`, which the dispatcher loads for the page's records. `appliesTo` returns `true` when the page has records and at least `k` of them have an embedding. Embeddings exist when the session was ingested with `embed_records: true`, the default. `analysis_summarize` reads the stored embeddings and does not create them, so a session ingested with `embed_records: false` skips this strategy there; only `analysis_query` back-fills missing record embeddings.

`k` is 5 unless `input.options.k` is an integer from 2 to 20. The analysis tools do not pass strategy options, so the built-in dispatch always uses 5.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#semantic-cluster -->

```
┌───────────────────────┐    ┌───────────────────────┐    ┌───────────────────────┐
│         INPUT         │    │       ALGORITHM       │    │        OUTPUT         │
├───────────────────────┤    ├───────────────────────┤    ├───────────────────────┤
│ Records +             │    │ Pick first k          │    │ clusters{}            │
│ embeddings            │    │ embedded records      │    │   keyed cluster_N     │
│ Float32Array(384)     │    │ as anchors            │    │   size                │
│                       │    │ (default k = 5)       │    │   mean_distance       │
│ rec1: [embedding]     │ ─▶ │                       │ ─▶ │   representative_     │
│ rec2: [embedding]     │    │ Each embedded record: │    │     id + hint         │
│ …                     │    │ cosine dist to        │    │     (title, name      │
│ needs ≥ k embedded    │    │   each anchor;        │    │      or subject)      │
│                       │    │ assign nearest        │    │   member_ids[]        │
│ requires: embeddings  │    │                       │    │                       │
└───────────────────────┘    └───────────────────────┘    └───────────────────────┘
```

1. The anchors are the first `k` embedded records on the page, in page order, so the result is deterministic.
2. Every embedded record is assigned to the anchor with the smallest cosine distance, `1 - dot product` for the normalized embeddings.
3. For each non-empty cluster it reports the size, the representative (the member closest to its anchor), the mean distance, and the member IDs.
4. The representative's hint is its first non-empty `title`, `name`, or `subject` field, cut at 60 characters.

## Output

```json
{
  "finding": "Page 1/10 of book records (50 records, 50 embedded). Semantic clusters (k=5): cluster 1 (size 14, mean dist 0.18): rep b3 \"Clean Patterns #3\". cluster 2 (size 9, mean dist 0.22): rep b11 \"Testing in Depth #1\".",
  "metadata": {
    "page": 1,
    "model": "book",
    "record_count": 50,
    "embedded_count": 50,
    "k": 5,
    "clusters": {
      "cluster_1": {
        "size": 14,
        "representative_id": "b3",
        "representative_hint": "Clean Patterns #3",
        "mean_distance": 0.1812,
        "member_ids": ["b3", "b7"]
      }
    }
  }
}
```

## When to pick

Pick it for a quick read on a page's natural groupings. It complements the SQL `cluster` stratifier of `analysis_query`'s `sample` mode, which runs server-side to balance a sample across clusters (see [Analysis Quickstart → Graph-aware sampling](../analysis-quickstart.md#7-graph-aware-sampling-with-stratifiers)). Because anchors are the first records, the clusters are an overview of the page, not an optimal partition.

See also [`anomaly`](./anomaly.md) and the [overview](../summary-strategies.md).
