# `distribution` strategy

The default summary strategy: the shape of a page without taking a position on what is interesting. It reports value distributions for low-cardinality fields, numeric statistics, and ISO-date ranges. If a call names no strategy, `analysis_ingest` runs this one.

Source: [`distribution.ts`](../../../../src/mcp/analysis-layer/summary-strategies/distribution.ts).

## Applies when

Always. It declares no `requires` and no `appliesTo`, and an empty page still writes a finding with zero records.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#distribution -->

```
┌─────────────────────────┐    ┌─────────────────────────┐    ┌─────────────────────────┐
│          INPUT          │    │        ALGORITHM        │    │         OUTPUT          │
├─────────────────────────┤    ├─────────────────────────┤    ├─────────────────────────┤
│ First record's          │    │ Per field type:         │    │ distributions           │
│ fields, then            │    │ string/bool/null →      │    │   {field: counts}       │
│ scan all records:       │    │   counts if ≤ 20        │    │ numericStats            │
│                         │    │   distinct, ≤ ½ records │    │   min/max/avg/          │
│ status (string)         │ ─▶ │ number → stats          │ ─▶ │   median/count          │
│ pages (number)          │    │ ISO-date string →       │    │ dateRanges              │
│ created_at (ISO date)   │    │   range (and counts)    │    │   earliest/latest/      │
│ title (many values)     │    │ else → skipped          │    │   count                 │
│                         │    │                         │    │ top 5 in finding        │
└─────────────────────────┘    └─────────────────────────┘    └─────────────────────────┘
```

The field lists come from the first record on the page, and `id` is always skipped.

- **Distributions:** string, boolean, and null-valued fields with at most 20 distinct values and no more than half as many distinct values as records. The finding lists the top 5 values per field, and the metadata keeps every count.
- **Numeric stats:** number-valued fields, with `min`, `max`, `avg` (two decimals), `median`, and `count`.
- **Date ranges:** string fields that start with an ISO date (`YYYY-MM-DD`), with `earliest`, `latest`, and `count`.

Anything else, such as a high-cardinality string, contributes nothing.

## Output

```json
{
  "finding": "Page 1/100 of book records (50 records). Distribution: status: completed=18, reading=17, unread=15. Numeric stats: pages: min=121, max=519, avg=276, median=260, n=50. Date ranges: created_at: 2024-01-04..2025-12-30 (50 values).",
  "metadata": {
    "page": 1,
    "model": "book",
    "record_count": 50,
    "distributions": { "status": { "completed": 18, "reading": 17, "unread": 15 } },
    "numericStats": { "pages": { "min": 121, "max": 519, "avg": 276, "median": 260, "count": 50 } },
    "dateRanges": {
      "created_at": { "earliest": "2024-01-04", "latest": "2025-12-30", "count": 50 }
    }
  }
}
```

When `analysis_ingest` was given `fields`, the finding also names them after the record count. `metadata.strategy` is added by the dispatcher.

## Edge cases

- A field with a single observed value is reported as `field: value=count` only when the page has at least two records, because a field is kept when its distinct values number at most half the records; on a one-record page every field is dropped.
- The first record decides which fields are examined, so a field that is absent from it is not reported.
- Use [`coverage`](./coverage.md) or [`entity-extraction`](./entity-extraction.md) for the high-cardinality fields this strategy skips.

See also [`anomaly`](./anomaly.md), the lens for what is unusual rather than typical, and the [overview](../summary-strategies.md).
