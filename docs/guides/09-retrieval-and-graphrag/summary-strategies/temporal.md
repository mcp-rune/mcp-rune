# `temporal` strategy

Time patterns over ISO-date fields: counts per day, week, or month, and the number of empty buckets inside the observed span.

Source: [`temporal.ts`](../../../../src/mcp/analysis-layer/summary-strategies/temporal.ts).

## Applies when

`appliesTo` returns `true` when the first record has at least one string field, other than `id`, that starts with an ISO date (`YYYY-MM-DD`). Otherwise the strategy is skipped and no memory is stored. It declares no `requires`.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#temporal -->

```
┌─────────────────────┐    ┌─────────────────────┐    ┌─────────────────────┐
│        INPUT        │    │      ALGORITHM      │    │       OUTPUT        │
├─────────────────────┤    ├─────────────────────┤    ├─────────────────────┤
│ ISO-date fields of  │    │ Pick bucket size:   │    │ fields[name]        │
│ the first record:   │    │   span ≤ 14d  day   │    │   bucket            │
│ created_at values:  │    │   span ≤ 90d  week  │    │   earliest/latest   │
│ 2024-01-04          │ ─▶ │   else      month   │ ─▶ │   span_days         │
│ 2024-02-11          │    │                     │    │   per_bucket{}      │
│ 2024-10-22          │    │ Bucket + walk;      │    │   empty_buckets     │
│ …                   │    │ count empty buckets │    │                     │
└─────────────────────┘    └─────────────────────┘    └─────────────────────┘
```

For every such date field on the first record, over the values on the page truncated to the date part:

1. `span_days` is the distance between the earliest and latest date, at least 1.
2. The bucket size follows the span: `day` up to 14 days, `week` up to 90 days, `month` beyond that. Week buckets start on Monday and are keyed by that date, and month buckets are keyed `YYYY-MM`.
3. `per_bucket` counts the records in each populated bucket.
4. `empty_buckets` counts the buckets inside the span, from the first to the last, that hold no record.

The strategy does not compare against the current time, so it reports no recency.

## Output

```json
{
  "finding": "Page 1/100 of book records (50 records). Temporal: created_at: 726d span, month-bucketed (23 buckets, 1 empty); 2024-01-04 → 2025-12-30.",
  "metadata": {
    "page": 1,
    "model": "book",
    "record_count": 50,
    "fields": {
      "created_at": {
        "bucket": "month",
        "earliest": "2024-01-04",
        "latest": "2025-12-30",
        "span_days": 726,
        "per_bucket": { "2024-01": 3, "2024-02": 2 },
        "empty_buckets": 1
      }
    }
  }
}
```

## Edge cases

- Date fields are detected from the first record only, so a date that is null there is missed.
- All records on one day give a span of 1, day buckets, one bucket, and no empty buckets.
- A value that matches the date prefix but is otherwise not a date still counts as that prefix.

## When to pick

Pick it for datasets with an `*_at` or `*_date` field where cadence matters, and to spot ingestion gaps. When you find a gap, [proximity sampling](../proximity-sampling.md) pulls records around its edges. [`distribution`](./distribution.md) reports only the earliest and latest dates.

See also the [overview](../summary-strategies.md).
