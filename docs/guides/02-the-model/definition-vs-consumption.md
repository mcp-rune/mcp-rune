# Definition vs consumption

> **Customization:** none — this chapter is the architectural rule for where declaration code lives versus where consumption code lives. It applies equally to mcp-rune itself (`src/mcp/models/` vs `src/mcp/model-layer/`) and to your own server (your `models/` folder vs how the framework reads them). Inside the framework, `no-restricted-imports` holds the split for the projection layer; in your own server it is a convention, since the framework's lint config does not ship with the package.

You've now seen everything that goes _into_ a Model declaration. This chapter answers the next obvious question: _who reads it, and where does that reader live?_

mcp-rune answers with a single architectural rule: **what a thing IS lives in one folder; what consumes it lives in a sibling folder.** The rule applies to models and to prompts.

## Try it — see the split inside the framework you installed

> Verified against rune CLI 0.11.0 · @mcp-rune/mcp-rune 0.108.0 · MCP 2026-07-28 and 2025-11-25 · Node 24.

Your `bookshelf-tour` project pulled the framework's compiled code into `node_modules/@mcp-rune/mcp-rune/`. The same split this chapter describes is visible there — two steps surface it.

**1. List the declaration folder vs the consumption folders**

```bash
cd /tmp/bookshelf-tour
ls node_modules/@mcp-rune/mcp-rune/dist/mcp/models | head -10
ls node_modules/@mcp-rune/mcp-rune/dist/mcp/model-layer | head -10
ls node_modules/@mcp-rune/mcp-rune/dist/mcp/data-layer | head -10
```

`models/` holds `base-model.js`, `model-definitions.js`, and a `kinds/` subdirectory — declarations, no logic. `model-layer/` and `data-layer/` hold every file that _reads_ a model declaration: schema derivation, validation, the registry, the runtime services. Two folder names; two roles.

**2. Confirm your own project carries no guard**

```bash
ls .eslintrc* eslint.config.* 2>/dev/null || echo "no eslint config in the simple-preset scaffold — by design"
```

The simple preset ships no eslint config. The framework holds the split in its own lint configuration, which is not part of the published package, and you don't need to repeat it because you're not editing framework internals — your `src/models/` classes consume the framework through public subpath imports (`@mcp-rune/mcp-rune/models`, `@mcp-rune/mcp-rune/prompts`) that are stable and already on the right side of the split.

**Observe:** the rule applies to mcp-rune itself and stops there. Your project writes only declaration code (`models/` and `prompts/`); the consumption code is the framework, behind a stable import surface. That is the practical payoff of the split.

## The split, in code

| Declaration | Consumption |
| --- | --- |
| `src/mcp/models/` — `BaseModel`, kinds, definitions | `src/mcp/model-layer/`, `src/mcp/data-layer/`, `src/mcp/analysis-layer/` |
| `src/mcp/prompts/` declaration files (`base-prompt.ts`, `prompt-definitions.ts`) | `src/mcp/prompts/` consumption files (`prompt-content-builder.ts`, `generators/`, `prompt-registry.ts`, `prompt-cache.ts`, `prompt-validator.ts`, `form-strategies/`) |

`src/mcp/models/` contains:

- `base-model.ts` — the abstract class your models extend.
- `model-definitions.ts` — the type definitions (`AttributeDefinition`, `AssociationConfig`, …) you write against.
- `association-definitions.ts` — the association and completion declarations, which `model-definitions.ts` re-exports.
- `kinds/` — the 17 built-in kind descriptors (`string.ts`, `enum.ts`, `datetime.ts`, …) covered earlier in this chapter.

That's it. There is no logic in this folder that _reads_ a model: no derivation, no validation, no record transformation, no edge extraction. Everything that interprets a model lives one folder over, in `model-layer/`, `data-layer/`, or `analysis-layer/`.

## Why this matters to you

Three reasons. They get progressively more practical.

### 1. Adding a model touches one folder

When you write a new `Comment extends BaseModel`, you write one file in `models/`. Nothing in `model-layer/`, `data-layer/`, or `analysis-layer/` needs to change — those layers are model-agnostic. The framework binds each layer to your new model at construction time (`modelLayer('comment')`) and the derivation runs.

### 2. Reading framework code stays cheap

When you want to know "how does derivation actually work for a prompt's schema?", you open `src/mcp/model-layer/schema-derivation.ts`. When you want to know "how is `belongsTo` declared?", you open `src/mcp/models/association-definitions.ts`. The two questions never overlap, so you never have to grep one folder while reading the other.

### 3. The boundary is enforced

The consumption folders are reached only through their interfaces: `DataLayer`, `ModelLayer`, `AnalysisLayer`. Code in `apps/`, `tools/`, `prompts/`, and `data-layer/api-extensions/` is forbidden by a lint guard from importing internal helpers from any of the consumption folders directly, which makes the split a build error, not a guideline. [The three layers](../04-tools/the-three-layers.md#the-lint-guard) states the guard.

## The same split for prompts

The model split uses sibling folders (`models/` vs `model-layer/`); the prompt split uses **file-name conventions inside one folder**, because the prompt subsystem is smaller and the lint guard is scoped to the folder either way.

Inside `src/mcp/prompts/`:

- **Declaration side**: `base-prompt.ts`, `prompt-definitions.ts`. A prompt class is purely descriptive — it declares `fieldGroups`, `sections`, a `promptContent` getter.
- **Consumption side**: `prompt-content-builder.ts`, `association-transformers.ts`, `generators/`, `prompt-registry.ts`, `prompt-cache.ts`, `prompt-validator.ts`, `form-strategies/`. These are the runtime pieces that _consume_ a prompt class to validate input, cache derived schemas, and route through the right form strategy.

When you author a `BookPrompt`, you write it in your server's `prompts/` folder (which is to your project what `src/mcp/prompts/` is to the framework). The framework's registry, cache, and form strategies read it. Your prompt class imports `BasePrompt` and calls `PromptContentBuilder`, both from `@mcp-rune/mcp-rune/prompts`, and reaches no other consumption file; the framework's own `import-direction.spec.ts` holds that no module of `src` imports upward or in a cycle.

## What the next chapter assumes

You're now ready to read chapter 4 the way it's written. When that chapter says "tools call `this.dataLayer`, `this.modelLayer(name)`, and `this.analysisLayer(name)`", what it's actually saying is: tools consume the three peer interfaces in the consumption folders, while your models — and the framework's helpers that read them — stay quietly on the declaration side. The split is what makes the DI shape work.

But before we get there, chapter 3 introduces the Prompt. The Model is now fully covered as a declarative artifact; the Prompt is the first thing that _reads_ it.

## What's next

This closes the Model chapter. [Chapter 3 — The Prompt](../03-the-prompt/) picks up with the first major consumer of the Model: the prompt that teaches an LLM how to fill the form your model defines. If you want a recap of everything the Model drives before moving on, [Derivation overview](./derivation-overview.md) — the map you started this chapter with — is the one-page summary.
