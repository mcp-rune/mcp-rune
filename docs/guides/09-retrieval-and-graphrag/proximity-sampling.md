# Proximity sampling

Date-windowed, bucket-stratified sampling for the `analysis_query` tool in `sample` mode. It answers "show me representative records around a specific date": a sample of ten records around March 15th spreads across the window instead of clustering on the densest day.

It builds on the [Analysis Memories](./analysis-memories.md) tools and composes with the other two sample dimensions, `where` (pre-filter) and `stratify_by` (discrete stratification).

## Core concepts

### Proximity window

A window is a date-centered region of interest, symmetric around the origin:

```
origin: "2026-03-15"
window: "7 days"

Timeline: [Mar 8] ←--- 7 days ---→ [Mar 15] ←--- 7 days ---→ [Mar 22]
```

Records whose date field falls in the range form the sample pool.

### Temporal bucketing

Without a `bucket`, the window returns a uniform random sample, so if most records fall on March 10th you mostly see March 10th. With a `bucket` interval the window is divided into equal-width bins, and each non-empty bin gets an equal share of the sample slots, `CEIL(sample_size / non_empty_buckets)`. Other days still appear even when 90% of the records are on one day.

Bins are anchored on the origin with PostgreSQL's `date_bin(bucket, value, origin)` (PostgreSQL 14 or later), so boundaries align with the investigation target rather than with calendar weeks or months:

```
date_bin('1 day', '2026-03-14 10:30', '2026-03-15')  → '2026-03-14 00:00'
date_bin('1 week', '2026-03-10', '2026-03-15')       → '2026-03-08 00:00'
```

### Composite stratification

With both `proximity.bucket` and `stratify_by`, the partition key is the pair of the date bucket and the field value, which produces one slot per (status × week) cell:

```
PARTITION BY (date_bin('1 week', created_at, origin), data->>'status')
```

With 3 statuses and 4 weekly buckets, a sample of 12 yields one record per cell.

## Parameters

All parameters are passed to `analysis_query` with `mode: "sample"`.

| Parameter | Type | Default | Description |
| --- | --- | --- | --- |
| `sample_size` | number | 5 | Maximum records to return (cap 50) |
| `stratify_by` | string | none | Discrete field for stratification, for example `"status"` |
| `where` | object | none | Pre-filter, with the same syntax as `filter` mode: exact match and `$gt`/`$gte`/`$lt`/`$lte` |
| `proximity` | object | none | Date-windowed sampling |

The `proximity` object:

| Field | Required | Description |
| --- | --- | --- |
| `field` | yes | Date or datetime field to center on, for example `"created_at"` |
| `origin` | yes | Center date in ISO 8601, for example `"2026-03-15"` |
| `window` | yes | Symmetric window width, for example `"7 days"`, `"2 weeks"`, `"1 month"` |
| `bucket` | no | Bucket interval for temporal stratification, for example `"1 day"`, `"1 week"` |

`window` and `bucket` must match `^\d+\s+(day|days|week|weeks|month|months|hour|hours|minute|minutes)$` (case-insensitive), and field names must match `^[a-zA-Z_][a-zA-Z0-9_]*$`. Anything else is rejected before it reaches SQL.

### Composition

| `where` | `proximity` | `stratify_by` | Behavior |
| --- | --- | --- | --- |
| none | none | none | Uniform random sample |
| none | none | `"status"` | Discrete stratified sample |
| `{...}` | none | none | Pre-filtered random sample |
| none | `{...}` without `bucket` | none | Date-windowed uniform random sample |
| none | `{..., bucket}` | none | Date-windowed, bucket-stratified sample |
| `{...}` | `{..., bucket}` | none | Pre-filtered, date-windowed, bucket-stratified |
| `{...}` | `{..., bucket}` | `"status"` | Pre-filtered with composite (status × bucket) stratification |

The query is a three-stage CTE pipeline. `filtered` applies the base conditions, `where`, and the proximity date range. `ranked` assigns a `ROW_NUMBER()` at random within each bucket or group. A group count then sets the per-group budget `GREATEST(1, CEIL(sample_size / groups))`, and the result is trimmed to `sample_size`. Only populated groups are counted, so empty buckets never reduce the budget.

## Example investigation

An audit of a `book` model finds 47 records with a null `notes` field, and the first few all date from March 2026. A proximity sample shows whether that is a one-time import problem or an ongoing pattern:

```json
{
  "analysis_id": "audit-books-2026",
  "mode": "sample",
  "sample_size": 10,
  "where": { "notes": null },
  "proximity": {
    "field": "created_at",
    "origin": "2026-03-15",
    "window": "14 days",
    "bucket": "1 day"
  }
}
```

This returns up to 10 records with null notes, spread across daily buckets within 14 days of March 15th. The `describe` mode lists a proximity section for the session's date fields, so the model can discover which fields qualify.

Other shapes:

```json
{
  "analysis_id": "audit-2026",
  "mode": "sample",
  "sample_size": 15,
  "where": { "pages": { "$lte": 100 } },
  "proximity": {
    "field": "published_on",
    "origin": "2026-01-15",
    "window": "1 month",
    "bucket": "1 week"
  }
}
```

```json
{
  "analysis_id": "audit-2026",
  "mode": "sample",
  "sample_size": 12,
  "stratify_by": "status",
  "proximity": {
    "field": "created_at",
    "origin": "2026-03-15",
    "window": "14 days",
    "bucket": "1 week"
  }
}
```

## Edge cases

| Scenario | Behavior |
| --- | --- |
| No records in the window | The tool answers `No ingested records found for analysis "<id>". Run analysis_ingest first.` |
| Null date values | Excluded, because a null comparison is false |
| More buckets than `sample_size` | Budget is 1 per bucket, so the sample is trimmed to `sample_size` from random buckets |
| All records in one bucket | The whole budget comes from that bucket, so the sample degrades to random within it |
| Sparse composite cells | Only populated (status × bucket) cells count |
| Invalid interval or field name | Rejected by the validation regexes above |

## Source

- `src/runtime/integrations/pgvector/ingested-records.ts` holds the SQL (`querySampleFiltered`, `buildWhereConditions`) and the interval and field validation.
- `src/mcp/tools/analysis/analysis-query-tool.ts` holds the `proximity` and `where` parameters for sample mode.
- `src/runtime/vector-storage-definitions-ingested-records.ts` declares `IngestedDataQuery`, with `where` and `proximity` on the sample variant.
