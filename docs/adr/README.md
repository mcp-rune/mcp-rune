# Decision records

Each record here owns one theme of mcp-rune's architecture and states the position the code holds on it, why, what was weighed and rejected, and what is left open and what reopens it.

**A decision amends the record that owns its theme; never open a record per decision.**

| Record | Owns |
| --- | --- |
| [Analysis](analysis.md) | What the server computes for analysis and what it leaves to the calling LLM: determinism, sessions, storage gates, recall ranking, the capabilities kept out |
| [Data access](data-access.md) | How projection code reaches the backend: data-layer configuration, search, conventions, the error taxonomy, failed reads |
| [Models](models.md) | How a deployer declares models, kinds, prompts and forms, and how they are checked at boot |
| [Protocol](protocol.md) | How the framework speaks MCP: the SDK seam, the public protocol types, transport and revisions, cross-request state, a tool call's pipeline |
| [Authorization](authorization.md) | The HTTP server as an OAuth resource server: tokens, scopes, discovery, registration, backend tokens, rate limits |
| [Apps](apps.md) | MCP Apps in the host: rendering by declared capability, view policy, theme, accessibility, bundle budget, kinds in the iframe, how the views are written and built |
| [Packaging](packaging.md) | What the npm package publishes and depends on: exports, optional peers, integration facades, overrides |

## Format

A record opens with `# Theme`, then `**Status:** Accepted · **Decision log:** #N`, and has these sections, in order:

- `## Context`: the situation the theme answers, in a few sentences.
- `## Decisions`: each decision a `###` heading stating the position as a sentence, then a few sentences.
- `## Rejected`: one line per option someone would reach for again, and why it lost.
- `## Left open`: one line per fork, and the condition that reopens it.
- `## References`: one line of paths and tests.

A record states the current position only, one line per sentence or paragraph, and carries no dates, no log and no narrative. A citation names the theme in words, such as "the protocol record", and links the file.

## On immutability

The record is not append-only: it is rewritten whenever the position changes, so it never disagrees with the code. History lives in the theme's issue labelled `decision-log`, titled `Decision log — <Theme>`: one dated line per amendment, naming the pull request, and the numbered records the theme absorbed, so an old reference stays findable.
