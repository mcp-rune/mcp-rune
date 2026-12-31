# `rule-violation` strategy

Evaluates every `BusinessRule` scoped to the model against each record on the page and reports pass and fail counts with the first failing IDs. Recall can then answer "any rating violations?" by meaning.

Source: [`rule-violation.ts`](../../../../src/mcp/analysis-layer/summary-strategies/rule-violation.ts).

## Requires and applies when

It declares `requires: ['domainRegistry']`. `appliesTo` returns `true` when the page has records and the registry reports at least one rule for the model.

The strategy reads rules as `input.domainRegistry.rules.getRulesForModel(model)`, a synchronous lookup. `DomainRegistry` itself (see [Domain knowledge](../../08-domain-knowledge/domain-knowledge.md)) exposes rules through `describeRules` and `checkRules` and has no `rules` member, so a registry of that class gives the strategy no rules and it is skipped.

## What it computes

The data flow of one page:

<!-- illustration: summary-strategies#rule-violation -->

```
┌─────────────────────────────┐    ┌─────────────────────────────┐    ┌─────────────────────────────┐
│            INPUT            │    │          ALGORITHM          │    │           OUTPUT            │
├─────────────────────────────┤    ├─────────────────────────────┤    ├─────────────────────────────┤
│ Records on the page         │    │ for each rule scoping       │    │ rules[name]                 │
│ + input.domainRegistry      │    │ the model:                  │    │ passed / failed             │
│   .rules.getRulesForModel   │    │                             │    │ severity                    │
│                             │    │ iterate records             │    │ description                 │
│ scope includes [book]       │    │ rule.evaluate()             │    │ failed_ids[]                │
│ completed-books-need-rating │ ─▶ │ tally pass / fail           │ ─▶ │   (cap 10)                  │
│   severity: warning         │    │ collect first 10 ids        │    │ example_messages[]          │
│ books-need-author           │    │ keep 3 distinct msgs        │    │   (cap 3)                   │
│   severity: error           │    │                             │    │                             │
│                             │    │                             │    │                             │
│ requires: domainRegistry    │    │                             │    │                             │
└─────────────────────────────┘    └─────────────────────────────┘    └─────────────────────────────┘
```

For each rule, the strategy calls `rule.evaluate(record)` for every record. No `context` argument is passed, so a rule that reads `context` takes its no-context path, which is usually a pass. A `BusinessRule` that throws is reported as a failure, because `BusinessRule.evaluate` catches the error; a plain `SummaryRule` that throws is not caught, and the exception ends the page's summary.

Per rule it keeps:

- `passed` and `failed` counts, and the rule's `severity` (`info` when the rule has none) and `description`.
- `failed_ids`, up to 10 IDs of failing records.
- `example_messages`, up to 3 distinct failure messages.

## Output

```json
{
  "finding": "Page 4/10 of book records (50 records). Business rules: completed-books-need-rating (warning): 4/50 failed (e.g. b127, b223, b301). books-need-author: passed (50/50).",
  "metadata": {
    "page": 4,
    "model": "book",
    "record_count": 50,
    "rules": {
      "completed-books-need-rating": {
        "passed": 46,
        "failed": 4,
        "severity": "warning",
        "description": "A completed book should have a rating",
        "failed_ids": ["b127", "b223", "b301", "b355"],
        "example_messages": ["Completed book has no rating"]
      }
    }
  }
}
```

The finding names at most the first three failing IDs per rule, and `metadata.rules.<name>.failed_ids` holds up to ten. A failing record with no `id` is counted in `failed` but never listed.

## When to pick

Pick it to find rule violations across a large dataset without fetching every record: the failing IDs feed `analysis_query` in `filter` mode, and a violation list feeds `analysis_act`. Rules and severities come from [Domain knowledge](../../08-domain-knowledge/domain-knowledge.md#businessrule).

See also [`concept-touch`](./concept-touch.md) and the [overview](../summary-strategies.md).
