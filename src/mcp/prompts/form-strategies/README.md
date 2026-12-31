# Form strategies

A prompt class picks how the model and the server collect a form with `static formStrategy`: `stateless`, `hybrid` or `stateful`. What each does, and how a prompt chooses, is in the prompt guides under [`docs/guides/03-the-prompt/`](../../../../docs/guides/03-the-prompt/), starting with [stateful prompts](../../../../docs/guides/03-the-prompt/stateful.md). This file holds what they do not cover.

## The summary renderer

`get_form_summary` returns a human half, markdown, and a technical half, the payload the backend takes. A `FormSummaryRenderer`, with `renderHuman(promptClass, fields)` and `renderTechnical(promptClass, fields, context)`, produces both, and a deployer supplies one with the `summaryRenderer` option of the tool registry, with no subclassing of a strategy.

The option travels `ToolRegistryConfig.summaryRenderer`, `ToolDependencies.summaryRenderer`, `BaseFormStrategyTool.summaryRenderer`, then the strategy's `generateSummary`. When it is omitted the default is `defaultFormSummaryRenderer` from `default-form-summary-renderer.ts`, which groups the markdown by `fieldGroups`. Both halves are overridable on their own, by extending `DefaultFormSummaryRenderer` and overriding one method.

A stateful strategy appends section progress to the renderer's output itself, so a renderer knows nothing of progress.

## Logging

The strategies log through a child logger carrying `service: 'form-strategy'` and `formStrategy` set to the strategy that wrote the line. The stateless strategy logs nothing. The hybrid strategy logs `validateFields` and `generateSummary` at debug level. The stateful strategy logs those two and also `validateSection` and `getProgress`, which exist only on it; its `validateFields` and `generateSummary` delegate to the hybrid strategy, so each call also writes the hybrid strategy's lines. An error thrown by a prompt's `crossSectionValidation` is logged at error level by the hybrid strategy, so with `formStrategy: 'hybrid'` even for a stateful prompt, and an error thrown by a stateful prompt's group `validateSection` is logged at error level with `formStrategy: 'stateful'`. `LOG_LEVEL=debug` shows the debug lines.

An unknown strategy name passed to `getFormStrategy` logs a warning on the root logger, without those fields, and falls back to the stateless strategy.
