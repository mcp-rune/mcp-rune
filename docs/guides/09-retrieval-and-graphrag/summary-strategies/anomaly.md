# `anomaly` strategy

Surfaces the records that do not look like the rest of the page, through numeric z-score outliers and rare values in enum-like fields.

Source: [`anomaly.ts`](../../../../src/mcp/analysis-layer/summary-strategies/anomaly.ts).

## Applies when

It has no `appliesTo` gate and always writes a memory. On a page with fewer than 4 records the memory says `Insufficient data for anomaly detection (need at least 4).` and carries `insufficient_data: true`, with no analysis.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#anomaly -->

```
┌──────────────────────────┐    ┌──────────────────────────┐    ┌──────────────────────────┐
│          INPUT           │    │        ALGORITHM         │    │          OUTPUT          │
├──────────────────────────┤    ├──────────────────────────┤    ├──────────────────────────┤
│ Page of N records        │    │ Numeric fields:          │    │ numeric_outliers[]       │
│ N < 4: insufficient_data │    │   mean, stddev           │    │   {field, id,            │
│ fields: first record     │    │   flag |z| > 2           │    │    value, z}             │
│                          │    │                          │    │                          │
│ e.g. pages, N = 10:      │ ─▶ │ String / boolean         │ ─▶ │ rare_values[]            │
│ 312, 285, 401, 268,      │    │ (2 to 20 distinct):      │    │   {field, value,         │
│ 297, 330, 275, 290,      │    │   flag rate < 5%         │    │    count, rate}          │
│ 305, 2854                │    │                          │    │                          │
│ mean 561.7, σ 764.9      │    │ each list: top 5         │    │                          │
│ 2854 → z = 3.00          │    │                          │    │                          │
└──────────────────────────┘    └──────────────────────────┘    └──────────────────────────┘
```

The field lists come from the first record, and `id` is always skipped.

- **Numeric outliers:** for each number-valued field with at least two values and a non-zero standard deviation (population), a record is an outlier when `|value - mean| / stddev` is greater than 2. The result is sorted by `|z|`, largest first.
- **Rare values:** for each string or boolean field with 2 to 20 distinct values, a value is rare when its share of the page is below 5%, sorted by share, smallest first.

Each list is capped at 5 entries.

## Output

```json
{
  "finding": "Page 7/100 of book records (50 records). Numeric outliers (|z|>2): pages=2854 (id=2147) z=6.81. Rare values (<5%): status=\"archived\" 1/50 (2%).",
  "metadata": {
    "page": 7,
    "model": "book",
    "record_count": 50,
    "z_threshold": 2,
    "rare_value_rate": 0.05,
    "numeric_outliers": [{ "field": "pages", "id": "2147", "value": 2854, "z": 6.81 }],
    "rare_values": [{ "field": "status", "value": "archived", "count": 1, "rate": 0.02 }]
  }
}
```

An outlier carries `id` only when the record's `id` is a string. With nothing to report, the finding ends with `No anomalies detected.`

## Edge cases

- The 5% threshold is relative to the page, so on a 50-record page one occurrence (2%) is rare, and on a 10-record page (10%) it is not.
- A numeric field with identical values is skipped, and missing values are left out of the mean, while each share is a count divided by all the records on the page.

## When to pick

Pick it after a [`distribution`](./distribution.md) pass, to triage a large dataset when only a handful of records can be inspected, or to catch a new status value as a rare enum. The outlier IDs in `metadata` let the model sample around them.

See also [`semantic-cluster`](./semantic-cluster.md), which finds groups that differ from each other rather than individuals that differ from the page, and the [overview](../summary-strategies.md).
