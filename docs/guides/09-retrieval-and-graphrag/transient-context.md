> **Customization:** none for the response side, which the framework emits. The deployer hook is the `contextHint` field on the workflow steps you declare, which `get_workflow_step` forwards to the client.

# Transient context protocol

A server-to-client protocol for keeping conversation context from growing during fetch-and-analyze loops. A data tool marks its response as transient, a consumer tool marks a response as consumed, and a client that honors the markers can replace the earlier transient result with its compact summary.

The server only sends markers. Collapsing a result is the client's choice, and a client that ignores `_meta.context` simply keeps the full data in the conversation.

## Problem

In a loop that fetches a page of records, analyzes it, and stores a finding, every fetched page stays in context after its findings are stored server-side. After several iterations the conversation is mostly raw data the model no longer needs.

Transient context is complementary to the analysis tools: [`analysis_ingest`](./analysis-memories.md#analysis_ingest) keeps the data out of context entirely, while transient context lets the model see the data once and then drop it.

## Protocol

<!-- illustration: transient-context-protocol#life -->

```
get_workflow_step → _meta.contextHints (declares transient/consumer pairs)
       ↓
search_records    → _meta.context.lifecycle: 'transient' + summary
       ↓
the model analyzes the data
       ↓
analysis_store    → _meta.context.consumed: true
       ↓
a client that honors the markers replaces the search_records result with its summary
```

## Transient responses

`search_records` and `find_records` attach `_meta.context` when a response holds five or more records. `search_records` writes the summary as `15 book records (page 1/9, IDs: 72, 73, 74...)`; `find_records` writes `15 book records (page 1, IDs: 72, 73, 74...)`, with no page total. The example shows the `search_records` form:

```json
{
  "content": [{ "type": "text", "text": "...full data..." }],
  "_meta": {
    "context": {
      "lifecycle": "transient",
      "summary": "15 book records (page 1/9, IDs: 72, 73, 74...)"
    }
  }
}
```

- `lifecycle: 'transient'` marks the result as collapsible once consumed.
- `summary` is the compact replacement text.
- There is no `consumedBy` field on the response; the client learns the consumer from the workflow step's `contextHint`.

App tool results follow the same shape for a host that renders views: the view's data travels in `structuredContent`, the result is tagged transient with the same summary that sits in `content`, and nothing is tagged when the view may not have been shown, because the data would then be the only copy.

## Consumed responses

`analysis_ingest`, `analysis_store`, and `analysis_summarize` mark a successful response as consumed:

```json
{
  "content": [
    { "type": "text", "text": "Stored 3 analysis finding(s) (ephemeral (expires in 1 hour))." }
  ],
  "_meta": { "context": { "consumed": true } }
}
```

`consumed: true` tells the client that the most recent uncollapsed transient result of the paired fetch tool has been used.

## `contextHint` on workflow steps

A workflow step declares the pair with `contextHint` (type `ContextHint`, `{ lifecycle?, consumedBy? }`), so the tools stay generic: `search_records` does not know about `analysis_store`.

```ts file=examples/transient-context-protocol-01.ts check=skip reason=member
{
  order: 2,
  title: 'Fetch books',
  tool: 'search_records',
  loopGroup: 'fetch-analyze',
  contextHint: {
    lifecycle: 'transient',
    consumedBy: 'analysis_store'
  }
}
```

```js file=examples/transient-context-protocol-01.js
{
  order: 2,
  title: 'Fetch books',
  tool: 'search_records',
  loopGroup: 'fetch-analyze',
  contextHint: {
    lifecycle: 'transient',
    consumedBy: 'analysis_store'
  }
}
```

[`get_workflow_step`](../08-domain-knowledge/domain-knowledge.md#get_workflow_step) returns the hints of the steps it renders in `_meta.contextHints`, each with the step number, the step's `tool`, and the `contextHint` fields:

```json
{
  "content": [{ "type": "text", "text": "## Steps 2–3 — loop..." }],
  "_meta": {
    "contextHints": [
      {
        "step": 2,
        "tool": "search_records",
        "lifecycle": "transient",
        "consumedBy": "analysis_store"
      }
    ]
  }
}
```

The `lifecycle: 'transient'` marker on a tool response is self-contained, so it works outside workflows; the `contextHint` only adds the consumer pairing.

## What a client does

A client that implements the protocol:

1. Registers each `_meta.contextHints` entry as a pair of a transient tool and its `consumedBy` tool.
2. Shows a result with `_meta.context.lifecycle === 'transient'` in full and remembers its `summary`.
3. On a result from a registered consumer with `_meta.context.consumed === true`, replaces the content of the most recent uncollapsed transient result of the paired tool with its `summary`.
4. Does not collapse when the consumer result is an error, because the model may retry.

## Example

```
[get_workflow_step] → contextHints: search_records transient, consumed by analysis_store

[search_records page 1] → 15 books (full data)                  [transient]
[analysis_store] → "Stored 1 analysis finding(s)"                    [consumed]
  ↓ the client collapses the search_records result
[collapsed] "15 book records (page 1/9, IDs: 72, 73, 74...)"

[search_records page 2] → 15 books (full data)                  [transient]
[analysis_store] → "Stored 1 analysis finding(s)"                    [consumed]
  ↓ the client collapses the search_records result
[collapsed] "15 book records (page 2/9, IDs: 87, 88, 89...)"
```

After the loop the conversation holds compact summaries and findings instead of every fetched record.
