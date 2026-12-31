# `entity-extraction` strategy

Tallies foreign-key references on a page. For every `*_id` field other than the record's own `id`, it counts how often each referenced value appears and keeps the five most frequent.

Source: [`entity-extraction.ts`](../../../../src/mcp/analysis-layer/summary-strategies/entity-extraction.ts).

## Applies when

`appliesTo` returns `true` when at least one record has a key, other than `id`, that ends in `_id`. Otherwise the strategy is skipped. It declares no `requires`, so it works as soon as data is ingested, with no edge table.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#entity-extraction -->

```
┌───────────────────────────┐    ┌───────────────────────────┐    ┌───────────────────────────┐
│           INPUT           │    │         ALGORITHM         │    │          OUTPUT           │
├───────────────────────────┤    ├───────────────────────────┤    ├───────────────────────────┤
│ Records with keys         │    │ For each such key         │    │ fields[name]              │
│ ending in _id             │    │ (union over records):     │    │   total_refs              │
│ (other than ‘id’):        │    │                           │    │   unique_refs             │
│                           │ ─▶ │ skip null / missing       │ ─▶ │   top: [                  │
│ author_id: a-3            │    │ count per String(value)   │    │     {id, count}           │
│ author_id: a-7            │    │ sort descending           │    │     up to 5               │
│ genre_id:  g-software     │    │ take top 5                │    │   ]                       │
│ genre_id:  g-architecture │    │                           │    │                           │
└───────────────────────────┘    └───────────────────────────┘    └───────────────────────────┘
```

1. The fields are the union of such keys across all records on the page.
2. For each field, null and missing values are skipped, and each remaining value is counted as a string.
3. It records `total_refs`, `unique_refs`, and the top 5 values by count.

Only the singular `*_id` suffix is detected. A `hasMany` array such as `tag_ids` is not, and [`relationship-coverage`](./relationship-coverage.md) covers those through the edge table.

## Output

```json
{
  "finding": "Page 1/100 of book records (50 records). Entities: author_id: 50 refs across 10 unique (top: a-3=8, a-7=7, a-1=6, a-5=5, a-9=5). genre_id: 50 refs across 6 unique (top: g-software=12, g-architecture=9, g-testing=8, g-management=7, g-databases=7).",
  "metadata": {
    "page": 1,
    "model": "book",
    "record_count": 50,
    "fields": {
      "author_id": {
        "total_refs": 50,
        "unique_refs": 10,
        "top": [
          { "id": "a-3", "count": 8 },
          { "id": "a-7", "count": 7 }
        ]
      }
    }
  }
}
```

## Edge cases

- A compound value such as `books/42/chapters/7` is one string and is tallied as it is.
- If your foreign keys use another naming convention, the strategy finds none and is skipped; write a custom strategy.

## When to pick

Pick it for a first look at how records hang together, such as which authors or genres dominate a page. With multi-hop ingest, pair it with `relationship-coverage`: this one shows the most-referenced targets per field, and that one shows per-edge-type coverage and degree.

See also [`concept-touch`](./concept-touch.md) and the [overview](../summary-strategies.md).
