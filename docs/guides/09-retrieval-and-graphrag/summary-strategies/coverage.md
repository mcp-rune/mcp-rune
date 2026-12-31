# `coverage` strategy

Per-field null and empty rates for a page. It flags fields that are at least 50% missing, so the model knows where the data is incomplete before it draws conclusions from aggregates.

Source: [`coverage.ts`](../../../../src/mcp/analysis-layer/summary-strategies/coverage.ts).

## Applies when

Always. It declares no `requires` and no `appliesTo`.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#coverage -->

```
┌─────────────────────┐    ┌─────────────────────┐    ┌─────────────────────┐
│        INPUT        │    │      ALGORITHM      │    │       OUTPUT        │
├─────────────────────┤    ├─────────────────────┤    ├─────────────────────┤
│ All records, all    │    │ Per field:          │    │ coverage[field]     │
│ fields:             │    │   count null,       │    │   {present,         │
│ (present / records) │    │   undefined, ""     │    │    missing,         │
│                     │ ─▶ │                     │ ─▶ │    missing_rate}    │
│ title    50/50      │    │ missing_rate =      │    │                     │
│ rating   38/50      │    │   missing / records │    │ sparse_fields[]     │
│ notes    21/50      │    │ Sparse if ≥ 0.5     │    │   rate ≥ 0.5        │
│ genre_id 50/50      │    │                     │    │   worst first       │
└─────────────────────┘    └─────────────────────┘    └─────────────────────┘
```

1. It takes the union of the keys of every record on the page.
2. A value counts as missing when it is `null`, `undefined`, or `""`, so an absent key counts as missing. An empty array or object is present.
3. Each field gets `missing_rate`, `missing / records`, rounded to three decimals.
4. Fields with a rate of `0.5` or more are flagged as sparse, most missing first. The threshold is fixed in the source; for another one, write a custom strategy.

## Output

```json
{
  "finding": "Page 1/100 of book records (50 records). Coverage across 6 field(s). Sparse fields (>=50% missing): notes: 58% missing (29/50).",
  "metadata": {
    "page": 1,
    "model": "book",
    "record_count": 50,
    "coverage": {
      "title": { "present": 50, "missing": 0, "missing_rate": 0 },
      "rating": { "present": 38, "missing": 12, "missing_rate": 0.24 },
      "notes": { "present": 21, "missing": 29, "missing_rate": 0.58 }
    },
    "sparse_threshold": 0.5,
    "sparse_fields": ["notes"]
  }
}
```

With no sparse field the finding ends with `No sparse fields detected.` and `sparse_fields` is empty.

## Edge cases

- An empty page produces `Coverage across 0 field(s)` and an empty `coverage` object.
- The strategy reports rates only for fields that appear in at least one record on the page.

## When to pick

Pick it for data-quality audits, and before trusting an aggregate: a `group_by` over a field that is 60% missing tells a misleading story. For gaps in relationships rather than fields, see [`relationship-coverage`](./relationship-coverage.md).

See also [`distribution`](./distribution.md), the "what is present" counterpart, and the [overview](../summary-strategies.md).
