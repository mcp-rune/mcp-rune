# Models

**Status:** Accepted · **Decision log:** #496

## Context

A deployer declares models, the kinds of their attributes, prompts and forms as classes, and the framework derives tools, forms and schemas from them. This record states which seam projection code reads those declarations through, and when a wrong declaration is refused.

## Decisions

### Kinds are shared vocabulary, read directly; `ModelLayer` holds only reads a consumer uses.

Projection code reads kind descriptors from `src/mcp/models/kinds/`: `getKind(type, format)`, `kindOptsFrom(definition)` for the definition's knobs (`format`, `enumValues`, `max`), and `resolveInputType(type, format, opts)` for input widening; the lint guard leaves those imports open, since kinds are pure and fixed at boot, and prompt-only fields that no model declares need them. `ModelLayer`, bound to one model, holds four members, each with a consumer: `resolveDerivedFields`, `recordSchema` (the `find_records` output schema), `kindContradiction` (a backend value its kind contradicts) and `formFor` (the form `create_model` asks with); a read joins it only with a named consumer.

### The kind registry owns membership, and the type union stays open.

`registerKind` wraps every descriptor's `validate`, built-in or a deployer's, so a value is checked against `enumValues` before the kind's own rules, and no form strategy or schema builder checks membership again. `resolveInputType` is the one home of "`enumValues` means a select, a checkbox group for an array". `AttributeDefinition.type` is `KnownKind | (string & {})`: completion for the 17 built-ins, open to registered kinds, with boot validation as the check.

### Boot validation runs by itself, at the composition root that holds each declaration.

`createServer` validates the tool registry's models and the prompt registry's model-bound classes (`PromptRegistry.getModelBoundClasses`, optional, so a bespoke registry without it sits outside the check); `createDefaultAppRegistry` validates its models, its form classes, explicit and synthesized, and its prompt classes, after registering the deployer's kinds. Both take `validate: 'throw' | 'warn' | 'off'`, `'throw'` by default, and `validateRegistries` stays a public pure function. An unknown `formStrategy` is a boot error with a suggestion, and a tool whose input schema cannot be serialized fails registration whatever the policy, since it is a programming error.

## Rejected

- Kinds behind `ModelLayer` (`kindFor`): a model-bound lookup throws on the prompt-only fields where kind lookups matter most, and a second, unbound path would fork the registry.
- Validation in the registry constructors, or only in `createServer`: no one constructor sees every declaration, and form classes never reach `createServer`.
- Validation left to the deployer: the deployment that forgets the call is the one that needed it.
- A policy for an unserializable tool schema: "warn and ship without the tool" is a silent absence.

## Left open

- None.

## References

`src/mcp/models/kinds/registry.ts`, `src/mcp/models/model-definitions.ts`, `src/mcp/model-layer/model-layer.ts`, `src/mcp/schema/validate-registries.ts`, `src/mcp/prompts/prompt-validator.ts`, `src/mcp/server-factory.ts`, `src/mcp/apps/lib/create-default-registry.ts`; `__tests__/lib/mcp/models/kinds.spec.ts`, `__tests__/lib/mcp/schema/validate-registries.spec.ts`, `__tests__/lib/mcp/boot-validation.spec.ts`.
