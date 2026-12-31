# Form strategies

A prompt class picks how the model and the server collect a form with `static formStrategy`: `stateless`, `hybrid` or `stateful`. What each does, and how a prompt chooses, is in the prompt guides under [`docs/guides/03-the-prompt/`](../../../../docs/guides/03-the-prompt/), starting with [stateful prompts](../../../../docs/guides/03-the-prompt/stateful.md). This file holds what they do not cover.

## The summary renderer

`get_form_summary` returns a human half, markdown, and a technical half, the payload the backend takes. A `FormSummaryRenderer`, with `renderHuman(promptClass, fields)` and `renderTechnical(promptClass, fields, context)`, produces both, and a deployer supplies one with the `summaryRenderer` option of the tool registry, with no subclassing of a strategy.

The option travels `ToolRegistryConfig.summaryRenderer`, `ToolDependencies.summaryRenderer`, `BaseFormStrategyTool.summaryRenderer`, then the strategy's `generateSummary`. When it is omitted the default is `defaultFormSummaryRenderer` from `default-form-summary-renderer.ts`, which groups the markdown by `fieldGroups`. Both halves are overridable on their own, by extending `DefaultFormSummaryRenderer` and overriding one method.

A stateful strategy appends section progress to the renderer's output itself, so a renderer knows nothing of progress.

## Logging

Every log carries `service: 'form-strategy'` and the strategy in `formStrategy`. The stateless strategy logs nothing. The hybrid strategy logs `validateFields` and `generateSummary` at debug level. The stateful strategy logs the same two and also `validateSection` and `getProgress`, which exist only on it. An error thrown by a callback a prompt supplies, `crossSectionValidation` on a hybrid or stateful prompt or a group's `validateSection` on a stateful one, is logged at error level. `LOG_LEVEL=debug` shows the rest.

An unknown strategy name passed to `getFormStrategy` logs a warning and falls back to the stateless strategy.
