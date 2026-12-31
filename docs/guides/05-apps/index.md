# Apps

Tools serve the model; **apps** serve the person looking at the screen. An app is a sandboxed HTML view that an MCP host (Claude Desktop, the MCP Inspector, and others) renders beside the conversation, delivered through a `ui://` resource and built from the same model declarations as the tools. Apps consume the same `DataLayer`, `ModelLayer` and `AnalysisLayer` that tools do ([the three layers](../04-tools/the-three-layers.md)).

**Read in this order:**

1. [MCP apps](./mcp-apps-arch.md): what an app is, the seven default apps and the models each offers, what a result carries, how the apps adapt to a host that renders no views, selections, theming, and how the views are built.
2. [Model form customization](./model-form.md): extending `BaseAppForm` with `fields` and `fieldsets`, supplied through `createDefaultAppRegistry`'s `formClasses`, for when the synthesized form does not fit.

An app with its own HTML is in [custom apps](../10-extensions/custom-app.md). [Part II](../06-the-three-layers-up-close/index.md) takes the three layers up close, for when you swap the backend or extend a layer.
