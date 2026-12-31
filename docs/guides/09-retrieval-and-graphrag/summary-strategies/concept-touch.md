# `concept-touch` strategy

For each `DomainConcept` that covers the model being summarized, how many of the page's records have at least one edge into the concept's other models. It shows which slices of the relationship graph are thinly populated, in your domain's vocabulary.

Source: [`concept-touch.ts`](../../../../src/mcp/analysis-layer/summary-strategies/concept-touch.ts).

## Requires and applies when

It declares `requires: ['edges', 'domainRegistry']`. `appliesTo` returns `true` when the page has records, edges were supplied, and the registry reports at least one concept for the model.

The strategy reads concepts as `input.domainRegistry.knowledge.getConceptsForModel(model)`, a synchronous lookup. `DomainRegistry` itself (see [Domain knowledge](../../08-domain-knowledge/domain-knowledge.md)) exposes concepts through the async `getConceptsForModel` and has no `knowledge` member, so a registry of that class gives the strategy no concepts and it is skipped.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#concept-touch -->

```
┌────────────────────────┐    ┌────────────────────────┐    ┌────────────────────────┐
│         INPUT          │    │       ALGORITHM        │    │         OUTPUT         │
├────────────────────────┤    ├────────────────────────┤    ├────────────────────────┤
│ Records + edges +      │    │ For each concept       │    │ concepts[name]         │
│ input.domainRegistry   │    │ covering the model:    │    │   touched / total      │
│   .knowledge           │    │   targets =            │    │   target_models[]      │
│   .getConceptsForModel │    │    concept.models      │    │   touched_by_          │
│                        │    │    - { model }         │    │     target{model}      │
│ Concept "catalogue"    │ ─▶ │   count records        │ ─▶ │   missing_ids[]        │
│   = [book, author,     │    │   with ≥ 1 edge        │    │    (first 10 with      │
│       genre]           │    │   into any target      │    │     no touch)          │
│                        │    │                        │    │                        │
│ requires: edges,       │    │                        │    │                        │
│   domainRegistry       │    │                        │    │                        │
└────────────────────────┘    └────────────────────────┘    └────────────────────────┘
```

For each concept, the target models are the concept's `models` minus the current model; a concept with no other model is ignored. Then:

- `touched` counts the records with an edge into any target model, out of `total`.
- `touched_by_target` counts the touched records per target model.
- `missing_ids` lists up to 10 records with no edge into any target.

## Output

```json
{
  "finding": "Page 2/10 of book records (50 records). Concept touch: catalogue → [author, genre]: 47/50 (94%); per-target author=47, genre=44.",
  "metadata": {
    "page": 2,
    "model": "book",
    "record_count": 50,
    "concepts": {
      "catalogue": {
        "touched": 47,
        "total": 50,
        "target_models": ["author", "genre"],
        "touched_by_target": { "author": 47, "genre": 44 },
        "missing_ids": ["b34", "b48", "b61"]
      }
    }
  }
}
```

## When to pick

Pick it when the question is about a business concept rather than an edge type, for example "how much of the catalogue is complete". [`relationship-coverage`](./relationship-coverage.md) is the domain-blind version, per edge type.

See also [`rule-violation`](./rule-violation.md), the other strategy that reads the domain registry, and the [overview](../summary-strategies.md).
