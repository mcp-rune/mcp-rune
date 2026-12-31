# Domain knowledge framework

Models tell the framework about your data. Domain knowledge tells it about your business: how entities relate, which constraints must hold, and which multi-step processes a user follows.

A domain declaration is a set of `DomainConcept`s, `BusinessRule`s, and `WorkflowDefinition`s, bundled per area into `DomainModule`s, stored by a `DomainAdapter`, and served to the model by four domain tools. The summary strategies `concept-touch` and `rule-violation` ([chapter 9](../09-retrieval-and-graphrag/index.md)) read concepts and rules through `domainRegistry.knowledge` and `domainRegistry.rules`, which a `DomainRegistry` does not have, so with a `DomainRegistry` both are skipped.

The framework is declarative: every component is a data structure, not procedural code.

## Architecture

<!-- illustration: domain-knowledge#arch -->

```
src/mcp/domain/                      # Framework classes (shared)
├── domain-definitions.ts            # Pure types: *Config interfaces + DomainModule
├── knowledge.ts                     # DomainConcept + DomainKnowledge
├── business-rules.ts                # BusinessRule + RuleSet
├── workflows.ts                     # WorkflowStep + WorkflowDefinition + WorkflowRegistry
├── registry.ts                      # DomainRegistry (facade over DomainAdapter)
└── adapters/
    ├── base-adapter.ts              # DomainAdapter interface
    └── inmemory.ts                  # InMemoryDomainAdapter

src/mcp/tools/domain/                # Domain tools (shared)
├── base-domain-tool.ts              # BaseDomainTool (requiresAuth = false, requiresDomainRegistry = true)
├── get-domain-context-tool.ts       # Composed context for a model or concept
├── check-business-rules-tool.ts     # Validates data against business rules
├── suggest-workflow-tool.ts         # Workflow roadmap + first step
└── get-workflow-step-tool.ts        # Detail for one workflow step

src/<server>/domain/                 # Your domain data
├── registry.ts                      # Factory: createMyDomainRegistry()
└── modules/
    └── <area>.ts                    # DomainModule: { concepts, rules, workflows }
```

The data flow:

1. Your code defines one `DomainModule` per domain area (`tasks`, `projects`, `books`).
2. `InMemoryDomainAdapter` merges the modules and builds the value-object instances.
3. `DomainRegistry` wraps the adapter and is passed to `ToolRegistry` as `domainRegistry`.
4. The four domain tools read the registry and expose it to the model.

### Concept, rule, or workflow

| I want to...                                    | Use                    |
| ----------------------------------------------- | ---------------------- |
| Explain how entities relate to each other       | **DomainConcept**      |
| Document inheritance, terminology, or processes | **DomainConcept**      |
| Validate constraints between entities           | **BusinessRule**       |
| Catch field-level errors before API calls       | **BusinessRule**       |
| Guide users through a multi-step process        | **WorkflowDefinition** |
| Script a demo or a troubleshooting session      | **WorkflowDefinition** |

- A concept is knowledge about what exists and how things relate: "projects contain tasks, which inherit priority and due date".
- A rule is a testable constraint that can pass or fail: "in-progress tasks must have a due date".
- A workflow is an ordered sequence of steps toward a goal: "set up a project with tasks".

A concept with an `evaluate` function is a rule. A rule with ten steps is a workflow. Field-level knowledge (enum descriptions, conditionals, examples) belongs on the model; domain knowledge adds what spans models.

### DomainModule

`DomainModule` groups the concepts, rules, and workflows of one domain area. Group by area, not by component type: each concept, rule, and workflow goes in the module of the area it describes.

```ts file=src/domain/modules/tasks.ts check=skip reason=elision
import type { DomainModule } from '@mcp-rune/mcp-rune/domain'
import { DomainConcept, BusinessRule } from '@mcp-rune/mcp-rune/domain'

export const taskModule: DomainModule = {
  concepts: [new DomainConcept({ name: 'task_completion_status', ... })],
  rules: [new BusinessRule({ name: 'task_requires_due_date', ... })],
  workflows: [{ name: 'create_project_workflow', ... }]
}
```

```js file=src/domain/modules/tasks.js
import { DomainConcept, BusinessRule } from '@mcp-rune/mcp-rune/domain'

export const taskModule = {
  concepts: [new DomainConcept({ name: 'task_completion_status', ... })],
  rules: [new BusinessRule({ name: 'task_requires_due_date', ... })],
  workflows: [{ name: 'create_project_workflow', ... }]
}
```

Each of the three arrays is optional. A concept or a rule entry may be a class instance or its plain config object, and a workflow entry is a plain config object (`WorkflowDefinitionConfig`): the adapter wraps plain objects in the class.

## DomainConcept

A `DomainConcept` captures knowledge that spans several models and cannot be expressed in one model's `static attributes`.

```ts file=examples/domain-knowledge-guide-01.ts
import { DomainConcept } from '@mcp-rune/mcp-rune/domain'

new DomainConcept({
  name: 'project_task_hierarchy', // unique identifier (snake_case)
  title: 'Project → Task → Tag', // human-readable title
  description: 'Projects contain tasks, which in turn have tags.', // 1-2 sentences
  models: ['project', 'task', 'tag'], // models this concept spans
  tags: ['hierarchy', 'structure'], // for filtering and search
  details: {
    inheritance: { from: 'project', to: 'task', fields: ['priority', 'due_date'] },
    process: 'Create the project first → add tasks under it → assign tags per task',
    tips: ['Tag assignment is per task, not per project']
  }
})
```

```js file=examples/domain-knowledge-guide-01.js
import { DomainConcept } from '@mcp-rune/mcp-rune/domain'

new DomainConcept({
  name: 'project_task_hierarchy', // unique identifier (snake_case)
  title: 'Project → Task → Tag', // human-readable title
  description: 'Projects contain tasks, which in turn have tags.', // 1-2 sentences
  models: ['project', 'task', 'tag'], // models this concept spans
  tags: ['hierarchy', 'structure'], // for filtering and search
  details: {
    inheritance: { from: 'project', to: 'task', fields: ['priority', 'due_date'] },
    process: 'Create the project first → add tasks under it → assign tags per task',
    tips: ['Tag assignment is per task, not per project']
  }
})
```

`name`, `title`, `description`, and `models` are required; `tags` and `details` are optional.

### The `details` object

`details` is freeform, but `get_domain_context` renders only three keys:

| Key | Type | Rendered as |
| --- | --- | --- |
| `inheritance` | `{ from, to, fields }` | `**Inheritance:** project → task (fields: ...)`, concept view |
| `process` | `string` | `**Process:** ...`, in the concept view and the model view |
| `tips` | `string[]` | A bulleted list under `**Tips:**`, in both views |

Any other key (`statuses`, `restrictions`, `example`) is stored on the concept and returned by `DomainRegistry.getConcept`, but the tool does not print it. Put what the model must read into `description`, `process`, or `tips`.

A status concept uses the same shape, with the transitions in `process`:

```ts file=examples/domain-knowledge-guide-03.ts
import { DomainConcept } from '@mcp-rune/mcp-rune/domain'

new DomainConcept({
  name: 'task_completion_status',
  title: 'Task Status Lifecycle',
  description: 'A task moves through a defined lifecycle as it is created and updated.',
  models: ['task', 'project'],
  tags: ['status', 'lifecycle', 'tasks'],
  details: {
    statuses: {
      pending: 'Task has not been started yet',
      in_progress: 'Task is actively being worked on',
      completed: 'Task has been finished',
      cancelled: 'Task was abandoned before completion'
    },
    process: 'pending → in_progress when started → completed when done (or cancelled)',
    tips: ['Update the status to reflect the current state of the work']
  }
})
```

```js file=examples/domain-knowledge-guide-03.js
import { DomainConcept } from '@mcp-rune/mcp-rune/domain'

new DomainConcept({
  name: 'task_completion_status',
  title: 'Task Status Lifecycle',
  description: 'A task moves through a defined lifecycle as it is created and updated.',
  models: ['task', 'project'],
  tags: ['status', 'lifecycle', 'tasks'],
  details: {
    statuses: {
      pending: 'Task has not been started yet',
      in_progress: 'Task is actively being worked on',
      completed: 'Task has been finished',
      cancelled: 'Task was abandoned before completion'
    },
    process: 'pending → in_progress when started → completed when done (or cancelled)',
    tips: ['Update the status to reflect the current state of the work']
  }
})
```

Here `statuses` is stored but not printed, so the readable summary lives in `process`.

A concept can also be computed from model metadata when the knowledge is derived rather than written:

```ts file=src/domain/create-mutability-concept.ts
import { DomainConcept } from '@mcp-rune/mcp-rune/domain'
import type { ModelClass } from '@mcp-rune/mcp-rune/domain'

export function createMutabilityConcept(modelClasses: Record<string, ModelClass>) {
  const readOnlyModels = Object.entries(modelClasses)
    .filter(([, M]) => M.api?.readOnly)
    .map(([name]) => name)

  return new DomainConcept({
    name: 'model_mutability',
    title: 'Read-only models',
    description: 'Some models are read-only lookups.',
    models: readOnlyModels,
    tags: ['read-only'],
    details: { tips: ['Do not attempt to create or update read-only models'] }
  })
}
```

```js file=src/domain/create-mutability-concept.js
import { DomainConcept } from '@mcp-rune/mcp-rune/domain'

export function createMutabilityConcept(modelClasses) {
  const readOnlyModels = Object.entries(modelClasses)
    .filter(([, M]) => M.api?.readOnly)
    .map(([name]) => name)

  return new DomainConcept({
    name: 'model_mutability',
    title: 'Read-only models',
    description: 'Some models are read-only lookups.',
    models: readOnlyModels,
    tags: ['read-only'],
    details: { tips: ['Do not attempt to create or update read-only models'] }
  })
}
```

## BusinessRule

A `BusinessRule` validates constraints between entities that one model's validation cannot express. Each rule is a data structure with an `evaluate` function, so it is testable and introspectable.

```ts file=examples/domain-knowledge-guide-06.ts
import { BusinessRule } from '@mcp-rune/mcp-rune/domain'

new BusinessRule({
  name: 'task_requires_due_date', // unique identifier (snake_case)
  description: 'Tasks in progress must have a due_date set',
  scope: ['task'], // models this rule applies to
  severity: 'error', // 'error' (default) | 'warning' | 'info'
  tags: ['in-progress', 'required-fields'],
  evaluate(data, context = {}) {
    if (data.status !== 'in_progress') {
      return { passed: true, message: 'Not an in-progress task, rule not applicable' }
    }
    if (!data.due_date) {
      return {
        passed: false,
        message: 'In-progress tasks require: due_date',
        suggestion: 'Set due_date to an ISO date string (e.g., "2026-03-01T00:00:00Z")'
      }
    }
    return { passed: true, message: 'Task due date is set' }
  }
})
```

```js file=examples/domain-knowledge-guide-06.js
import { BusinessRule } from '@mcp-rune/mcp-rune/domain'

new BusinessRule({
  name: 'task_requires_due_date', // unique identifier (snake_case)
  description: 'Tasks in progress must have a due_date set',
  scope: ['task'], // models this rule applies to
  severity: 'error', // 'error' (default) | 'warning' | 'info'
  tags: ['in-progress', 'required-fields'],
  evaluate(data, context = {}) {
    if (data.status !== 'in_progress') {
      return { passed: true, message: 'Not an in-progress task, rule not applicable' }
    }
    if (!data.due_date) {
      return {
        passed: false,
        message: 'In-progress tasks require: due_date',
        suggestion: 'Set due_date to an ISO date string (e.g., "2026-03-01T00:00:00Z")'
      }
    }
    return { passed: true, message: 'Task due date is set' }
  }
})
```

### The `evaluate` function

`evaluate(data, context)` receives the entity data being checked (`{ status: 'in_progress', due_date: null }`) and a context object with related entities, parent data, or anything else the caller passes. It returns `{ passed, message, details?, suggestion? }`.

If `evaluate` throws, the rule fails with the message `Rule evaluation error: <message>`, so a bug in a rule shows up as a failed check, never as a crashed tool.

Rules that read `context` must handle its absence, because the caller decides what it passes:

```ts file=examples/domain-knowledge-guide-09.ts check=skip reason=member
evaluate(data, context = {}) {
  if (!data.starts && !data.ends) {
    return { passed: true, message: 'Project has no date constraints' }
  }
  const tasks = Array.isArray(context.tasks) ? context.tasks : []
  if (tasks.length === 0) {
    return { passed: true, message: 'No tasks in context to validate against' }
  }
  const start = typeof data.starts === 'string' ? new Date(data.starts) : null
  const early = tasks.filter((t) => start && t.due_date && new Date(t.due_date) < start)
  if (early.length > 0) {
    return {
      passed: false,
      message: `${early.length} task(s) are due before the project starts`,
      suggestion: 'Extend project dates to encompass all task due dates'
    }
  }
  return { passed: true, message: 'Project dates encompass all task due dates' }
}
```

```js file=examples/domain-knowledge-guide-09.js
evaluate(data, context = {}) {
  if (!data.starts && !data.ends) {
    return { passed: true, message: 'Project has no date constraints' }
  }
  const tasks = Array.isArray(context.tasks) ? context.tasks : []
  if (tasks.length === 0) {
    return { passed: true, message: 'No tasks in context to validate against' }
  }
  const start = typeof data.starts === 'string' ? new Date(data.starts) : null
  const early = tasks.filter((t) => start && t.due_date && new Date(t.due_date) < start)
  if (early.length > 0) {
    return {
      passed: false,
      message: `${early.length} task(s) are due before the project starts`,
      suggestion: 'Extend project dates to encompass all task due dates'
    }
  }
  return { passed: true, message: 'Project dates encompass all task due dates' }
}
```

A rule that applies to several models can share one `evaluate`:

```ts file=examples/domain-knowledge-guide-11.ts
import { BusinessRule } from '@mcp-rune/mcp-rune/domain'

new BusinessRule({
  name: 'end_date_after_start_date',
  description: 'An end date must not precede its start date',
  scope: ['task', 'project'], // runs for both models
  severity: 'warning',
  evaluate(data) {
    if (typeof data.starts !== 'string' || typeof data.ends !== 'string') {
      return { passed: true, message: 'No date range to compare' }
    }
    const ordered = new Date(data.ends) >= new Date(data.starts)
    return ordered
      ? { passed: true, message: 'The date range is ordered' }
      : {
          passed: false,
          message: 'ends is before starts',
          details: { starts: data.starts, ends: data.ends },
          suggestion: 'Set ends to a date on or after starts'
        }
  }
})
```

```js file=examples/domain-knowledge-guide-11.js
import { BusinessRule } from '@mcp-rune/mcp-rune/domain'

new BusinessRule({
  name: 'end_date_after_start_date',
  description: 'An end date must not precede its start date',
  scope: ['task', 'project'], // runs for both models
  severity: 'warning',
  evaluate(data) {
    if (typeof data.starts !== 'string' || typeof data.ends !== 'string') {
      return { passed: true, message: 'No date range to compare' }
    }
    const ordered = new Date(data.ends) >= new Date(data.starts)
    return ordered
      ? { passed: true, message: 'The date range is ordered' }
      : {
          passed: false,
          message: 'ends is before starts',
          details: { starts: data.starts, ends: data.ends },
          suggestion: 'Set ends to a date on or after starts'
        }
  }
})
```

### Scope and severity

`scope` lists the model names a rule applies to; a rule with `scope: ['task', 'project']` runs for both. `check_business_rules` evaluates every rule whose scope contains the model it is given.

| Severity  | Meaning                      | Effect on the overall result |
| --------- | ---------------------------- | ---------------------------- |
| `error`   | Must fix before proceeding   | Fails the overall check      |
| `warning` | Should fix, but not blocking | Does not fail it             |
| `info`    | Informational observation    | Does not fail it             |

Write rules that exit early when they do not apply, return a `suggestion` that tells the model how to fix the violation, and keep one constraint per rule.

## WorkflowDefinition

A `WorkflowDefinition` is a structured multi-step process guide with tool calls, decision points, and tips. Two common shapes are onboarding (how to accomplish a task) and demo (choreographed narration, tagged `demo`).

```ts file=examples/domain-knowledge-guide-15.ts
import { WorkflowDefinition } from '@mcp-rune/mcp-rune/domain'

new WorkflowDefinition({
  name: 'create_project_workflow', // unique identifier (snake_case)
  title: 'Set Up a New Project',
  description: 'Set up a project and populate it with tasks.',
  tags: ['project', 'tasks', 'onboarding'], // for filtering
  models: ['project', 'task', 'tag'], // models involved
  steps: [
    {
      order: 1,
      title: 'Find the project',
      description: 'Search for the project you want to set up.',
      tool: 'find_records',
      toolArgs: { model: 'project', filters: { name: '<project_name>' } },
      tips: ['You need the project ID for the next step']
    },
    {
      order: 2,
      title: 'Choose how to create the task',
      description: 'Create one task or several.',
      decision: {
        question: 'One task or many?',
        options: [
          { label: 'One', description: 'Create a single task', nextStep: 3 },
          { label: 'Many', description: 'Create tasks in bulk', nextStep: 4 }
        ]
      }
    }
    // ... more steps
  ]
})
```

```js file=examples/domain-knowledge-guide-15.js
import { WorkflowDefinition } from '@mcp-rune/mcp-rune/domain'

new WorkflowDefinition({
  name: 'create_project_workflow', // unique identifier (snake_case)
  title: 'Set Up a New Project',
  description: 'Set up a project and populate it with tasks.',
  tags: ['project', 'tasks', 'onboarding'], // for filtering
  models: ['project', 'task', 'tag'], // models involved
  steps: [
    {
      order: 1,
      title: 'Find the project',
      description: 'Search for the project you want to set up.',
      tool: 'find_records',
      toolArgs: { model: 'project', filters: { name: '<project_name>' } },
      tips: ['You need the project ID for the next step']
    },
    {
      order: 2,
      title: 'Choose how to create the task',
      description: 'Create one task or several.',
      decision: {
        question: 'One task or many?',
        options: [
          { label: 'One', description: 'Create a single task', nextStep: 3 },
          { label: 'Many', description: 'Create tasks in bulk', nextStep: 4 }
        ]
      }
    }
    // ... more steps
  ]
})
```

A demo workflow is mostly narrative steps with no `tool`, tagged `demo` so `suggest_workflow({ tag: 'demo' })` finds it:

```ts file=examples/domain-knowledge-guide-18.ts
import { WorkflowDefinition } from '@mcp-rune/mcp-rune/domain'

new WorkflowDefinition({
  name: 'demo_task_tracking',
  title: 'Demo: Task Tracking',
  description: 'Choreographed demo with audience-friendly explanations.',
  tags: ['tasks', 'demo'],
  models: ['project', 'task'],
  steps: [
    {
      order: 1,
      title: 'Set the scene',
      description: 'Explain task tracking: "Tasks break a project into actionable steps."',
      tips: ['Key value: tasks make large goals manageable']
    },
    {
      order: 2,
      title: 'Find a demo project',
      description: 'Search for a project the audience will recognize.',
      tool: 'find_records',
      toolArgs: { model: 'project', filters: { name: 'Website Redesign' } }
    },
    {
      order: 3,
      title: 'Check the rules before saving',
      description: 'Validate a proposed task against its business rules.',
      tool: 'check_business_rules',
      toolArgs: { model: 'task', data: { status: 'in_progress' } },
      tips: ['Show the error and its suggestion, then fix the data']
    }
  ]
})
```

```js file=examples/domain-knowledge-guide-18.js
import { WorkflowDefinition } from '@mcp-rune/mcp-rune/domain'

new WorkflowDefinition({
  name: 'demo_task_tracking',
  title: 'Demo: Task Tracking',
  description: 'Choreographed demo with audience-friendly explanations.',
  tags: ['tasks', 'demo'],
  models: ['project', 'task'],
  steps: [
    {
      order: 1,
      title: 'Set the scene',
      description: 'Explain task tracking: "Tasks break a project into actionable steps."',
      tips: ['Key value: tasks make large goals manageable']
    },
    {
      order: 2,
      title: 'Find a demo project',
      description: 'Search for a project the audience will recognize.',
      tool: 'find_records',
      toolArgs: { model: 'project', filters: { name: 'Website Redesign' } }
    },
    {
      order: 3,
      title: 'Check the rules before saving',
      description: 'Validate a proposed task against its business rules.',
      tool: 'check_business_rules',
      toolArgs: { model: 'task', data: { status: 'in_progress' } },
      tips: ['Show the error and its suggestion, then fix the data']
    }
  ]
})
```

`draftRequired` and `mutationPlans` are optional workflow-level fields that the tool rendering reads. Each step is a plain object, wrapped in `WorkflowStep`:

| Field | Purpose |
| --- | --- |
| `order` | Step number, 1-based; `get_workflow_step` looks steps up by it |
| `title`, `description` | What the step is and what to do |
| `tool`, `toolArgs` | The MCP tool the step names and example arguments; the framework never runs them |
| `decision` | A question with `options`; `nextStep` branches to another step |
| `tips` | Guidance for this step |
| `parallelGroup` | Steps sharing a value are returned together; `dependsOn` lists prerequisite steps |
| `loopGroup` | Steps sharing a value are returned together as a loop; `exhaustive` marks a loop to run to completion |
| `optional` | The step may be skipped; `fallbackDescription` says what to do instead |
| `changeset` | `{ mutating?, requiresPlan? }`, marks a step that mutates data |
| `contextHint` | `{ lifecycle?, consumedBy? }`, surfaced in the response's `_meta.contextHints` for [transient context](../09-retrieval-and-graphrag/transient-context.md) |

Steps that share a `parallelGroup` or `loopGroup` are returned together by `get_workflow_step`:

```ts file=examples/domain-knowledge-guide-19.ts
import type { WorkflowStepConfig } from '@mcp-rune/mcp-rune/domain'

export const steps: WorkflowStepConfig[] = [
  { order: 1, title: 'Find the project', description: '...', tool: 'find_records' },
  {
    order: 2,
    title: 'Load tasks',
    description: '...',
    tool: 'list_models',
    parallelGroup: 'load',
    dependsOn: [1]
  },
  {
    order: 4,
    title: 'Fix each task',
    description: '...',
    tool: 'update_model',
    loopGroup: 'fix',
    exhaustive: true,
    changeset: { mutating: true }
  }
]
```

```js file=examples/domain-knowledge-guide-19.js
export const steps = [
  { order: 1, title: 'Find the project', description: '...', tool: 'find_records' },
  {
    order: 2,
    title: 'Load tasks',
    description: '...',
    tool: 'list_models',
    parallelGroup: 'load',
    dependsOn: [1]
  },
  {
    order: 4,
    title: 'Fix each task',
    description: '...',
    tool: 'update_model',
    loopGroup: 'fix',
    exhaustive: true,
    changeset: { mutating: true }
  }
]
```

A step without a `tool` is a narrative step, common in demos. `toolArgs` are examples shown to the model, never executed for it.

A workflow is offered only to callers who can follow it: when the server lists tools per caller scope, a workflow that names a tool the caller is not listed is answered as if it did not exist.

## Assembling the registry

`DomainRegistry` is a facade over a `DomainAdapter`. It takes the adapter and, optionally, the `models` record so `getContextForModel` can include field metadata:

```ts file=src/domain/registry.ts check=skip reason=scaffold
import { DomainRegistry, InMemoryDomainAdapter } from '@mcp-rune/mcp-rune/domain'

import { taskModule } from './modules/tasks.js'
import { projectModule } from './modules/projects.js'

export function createMyDomainRegistry() {
  return new DomainRegistry({
    adapter: new InMemoryDomainAdapter([taskModule, projectModule]),
    models: MODEL_CLASSES // optional: field metadata for get_domain_context
  })
}
```

```js file=src/domain/registry.js
import { DomainRegistry, InMemoryDomainAdapter } from '@mcp-rune/mcp-rune/domain'

import { taskModule } from './modules/tasks.js'
import { projectModule } from './modules/projects.js'

export function createMyDomainRegistry() {
  return new DomainRegistry({
    adapter: new InMemoryDomainAdapter([taskModule, projectModule]),
    models: MODEL_CLASSES // optional: field metadata for get_domain_context
  })
}
```

Pass the registry to `ToolRegistry` as `domainRegistry`, with `DOMAIN_TOOL_CLASSES` among the tool classes:

```ts file=src/config.ts check=skip reason=scaffold
import { DATA_TOOL_CLASSES, DOMAIN_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

const toolRegistry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES },
  models: MODEL_CLASSES,
  domainRegistry: createMyDomainRegistry(),
  createApiClient
})
```

```js file=src/config.js
import { DATA_TOOL_CLASSES, DOMAIN_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

const toolRegistry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES },
  models: MODEL_CLASSES,
  domainRegistry: createMyDomainRegistry(),
  createApiClient
})
```

When `domainRegistry` is not set, the four domain tools are filtered out of the tool list and every other tool works normally.

`DomainRegistry` methods, all async: `getContextForModel`, `getConcept`, `getAllConcepts`, `getConceptsForModel`, `searchConcepts`, `checkRules`, `describeRules`, `suggestWorkflow`, `getWorkflow`, `getAllWorkflows`, `getWorkflowsByTag`, and `initSearch`.

### DomainAdapter

The registry stores nothing itself. A `DomainAdapter` (`src/mcp/domain/adapters/base-adapter.ts`) is the storage interface: `init`, `close`, optional `initSearch`, concept lookups (`getConcept`, `getAllConcepts`, `searchConcepts`, `getConceptsForModel`), rule operations (`getRulesForModel`, `describeRules`, `evaluateRules`), and workflow lookups (`getWorkflow`, `getAllWorkflows`, `searchWorkflows`, `getWorkflowsByModel`, `getWorkflowsByTag`).

It is an adapter, not a layer, because a storage backend may have no local definitions to project, and the interface lives in the domain module's own `adapters/` folder.

`InMemoryDomainAdapter` is the shipped implementation. It serves items defined in code from process memory:

- Domain datasets are small, tens to a few hundred items, so a scan or a cosine pass over them takes microseconds.
- Items are authored code, with types, git history, and refactoring tools.
- The server starts without a database.

`InMemoryDomainAdapter` takes one `DomainModule` or an array and merges the concepts, rules, and workflows of all of them into flat registries. `evaluate` is a JavaScript closure and cannot be serialized, which is why rule logic lives in code, where it can be tested, reviewed, and versioned.

## The domain tools

The four tools extend `BaseDomainTool`, which sets `requiresAuth = false` and `requiresDomainRegistry = true`. They are read-only.

### `get_domain_context`

Input: `model?` and `concept?`.

| Input | Behavior |
| --- | --- |
| No arguments | Overview: every concept and every workflow offered to the caller |
| `{ model: 'task' }` | Field metadata (when `models` is set), concepts, rules, and workflows for the model |
| `{ concept: 'project_task_hierarchy' }` | The full concept by exact name, otherwise a search over concepts |
| `{ model: 'task', concept: 'status' }` | Both of the above |

### `check_business_rules`

Input: `model`, `data`, and optional `context`.

| Input | Behavior |
| --- | --- |
| `{ model: 'task', data: { status: 'in_progress' } }` | Evaluates every rule scoped to `task` |
| `{ model: 'project', data: {...}, context: { tasks: [...] } }` | Evaluates with cross-entity context |

A model with no rules returns `No business rules defined for model "<model>".` Otherwise the output is `PASSED` or `FAILED`, grouped as Errors (must fix), Warnings (should fix), Info, then Passed, with each violation's `suggestion`.

### `suggest_workflow`

Input: `goal?`, `workflow?`, `tag?`. It returns a roadmap of step titles plus the first step in full, and the model then calls `get_workflow_step` for each later step.

| Input                                     | Behavior                                       |
| ----------------------------------------- | ---------------------------------------------- |
| No arguments                              | Lists all workflows                            |
| `{ goal: 'project tasks' }`               | Searches name, title, description, and tags    |
| `{ workflow: 'create_project_workflow' }` | The roadmap and first step of a named workflow |
| `{ tag: 'demo' }`                         | Workflows with the tag                         |

One match returns the roadmap and first step; several matches return a list.

### `get_workflow_step`

Input: `workflow` and `step` (the step's `order`). It returns the tool, arguments, tips, and a hint for the next step; a step in a loop or parallel group returns the whole group.

An unknown workflow lists the available names, and an unknown step lists the workflow's step numbers. The tool is stateless: the model drives progress by calling it once per step, and the server never tracks a current step. Steps with a `contextHint` add them to the response's `_meta.contextHints`.

## Authoring path

<!-- illustration: domain-knowledge#setup -->

```
src/<server>/domain/
├── registry.ts                      # Factory: createMyDomainRegistry()
└── modules/
    └── <area>.ts                    # DomainModule: { concepts, rules, workflows }
```

1. Create `src/<server>/domain/modules/<area>.ts` and define the area's concepts, rules, and workflows as shown above.
2. Export them as a `DomainModule`.
3. Create `src/<server>/domain/registry.ts` with `createMyDomainRegistry()`, wrapping the modules in `InMemoryDomainAdapter` and passing `models` when `get_domain_context` should show field metadata.
4. Pass the registry to `ToolRegistry` as `domainRegistry` and add `DOMAIN_TOOL_CLASSES`.
5. Optionally call `domainRegistry.initSearch('embedding')` at startup.

### A complete module

One module file holds the three arrays for an area. Here is the smallest module that exercises all three:

```ts file=src/domain/modules/books.ts
import type { DomainModule } from '@mcp-rune/mcp-rune/domain'
import { BusinessRule, DomainConcept } from '@mcp-rune/mcp-rune/domain'

export const bookModule: DomainModule = {
  concepts: [
    new DomainConcept({
      name: 'reading_pipeline',
      title: 'Reading pipeline',
      description: 'A book moves from to-read to reading to completed.',
      models: ['book'],
      tags: ['status'],
      details: { process: 'unread → reading → completed' }
    })
  ],
  rules: [
    new BusinessRule({
      name: 'rating_requires_completed',
      description: 'A rated book must have status completed',
      scope: ['book'],
      severity: 'error',
      evaluate: (data) =>
        data.rating && data.status !== 'completed'
          ? {
              passed: false,
              message: 'A rating is set but the book is not completed',
              suggestion: 'Set status to completed, or clear the rating'
            }
          : { passed: true, message: 'Rating and status agree' }
    })
  ],
  workflows: [
    {
      name: 'log_finished_book',
      title: 'Log a finished book',
      description: 'Record a book you finished and rate it.',
      tags: ['onboarding'],
      models: ['book'],
      steps: [
        {
          order: 1,
          title: 'Find the book',
          description: 'Search for the book by title.',
          tool: 'find_records',
          toolArgs: { model: 'book', filters: { title: '<title>' } }
        },
        {
          order: 2,
          title: 'Mark it completed',
          description: 'Set status and rating together.',
          tool: 'update_model',
          toolArgs: { model: 'book', attributes: { status: 'completed', rating: 5 } },
          tips: ['Run check_business_rules first']
        }
      ]
    }
  ]
}
```

```js file=src/domain/modules/books.js
import { BusinessRule, DomainConcept } from '@mcp-rune/mcp-rune/domain'

export const bookModule = {
  concepts: [
    new DomainConcept({
      name: 'reading_pipeline',
      title: 'Reading pipeline',
      description: 'A book moves from to-read to reading to completed.',
      models: ['book'],
      tags: ['status'],
      details: { process: 'unread → reading → completed' }
    })
  ],
  rules: [
    new BusinessRule({
      name: 'rating_requires_completed',
      description: 'A rated book must have status completed',
      scope: ['book'],
      severity: 'error',
      evaluate: (data) =>
        data.rating && data.status !== 'completed'
          ? {
              passed: false,
              message: 'A rating is set but the book is not completed',
              suggestion: 'Set status to completed, or clear the rating'
            }
          : { passed: true, message: 'Rating and status agree' }
    })
  ],
  workflows: [
    {
      name: 'log_finished_book',
      title: 'Log a finished book',
      description: 'Record a book you finished and rate it.',
      tags: ['onboarding'],
      models: ['book'],
      steps: [
        {
          order: 1,
          title: 'Find the book',
          description: 'Search for the book by title.',
          tool: 'find_records',
          toolArgs: { model: 'book', filters: { title: '<title>' } }
        },
        {
          order: 2,
          title: 'Mark it completed',
          description: 'Set status and rating together.',
          tool: 'update_model',
          toolArgs: { model: 'book', attributes: { status: 'completed', rating: 5 } },
          tips: ['Run check_business_rules first']
        }
      ]
    }
  ]
}
```

## Search

Domain search has two strategies, picked by `domainRegistry.initSearch(strategy)`:

- `SubstringSearch`, the default: case-insensitive matching on name, title, description, and tags. It needs no model loading.
- `EmbeddingSearch`, enabled with `initSearch('embedding')`: the shared local MiniLM-L6-v2 model (384 dimensions) and cosine similarity, ranked by score. It falls back to substring matching when embeddings are not ready or return nothing, so domain tools always work.

Concepts and workflows each get their own index, built from the text `{name} {title}: {description} {tags joined by space}`. Call it fire-and-forget at startup:

```ts file=examples/domain-knowledge-guide-33.ts check=scaffold
import { logger } from '@mcp-rune/mcp-rune/runtime'

// The scaffold builds domainRegistry only when the domain module is enabled.
domainRegistry
  ?.initSearch('embedding')
  .then(() => logger.info('Domain semantic search initialized'))
  .catch((err) =>
    logger.warn('Domain semantic search unavailable, using substring', { error: err.message })
  )
```

```js file=examples/domain-knowledge-guide-33.js
import { logger } from '@mcp-rune/mcp-rune/runtime'

// The scaffold builds domainRegistry only when the domain module is enabled.
domainRegistry
  ?.initSearch('embedding')
  .then(() => logger.info('Domain semantic search initialized'))
  .catch((err) =>
    logger.warn('Domain semantic search unavailable, using substring', { error: err.message })
  )
```

`SemanticSearch` (`@mcp-rune/mcp-rune/domain`) is the composable utility behind `EmbeddingSearch`:

```ts file=src/search.ts check=skip reason=scaffold
import { SemanticSearch } from '@mcp-rune/mcp-rune/domain'

const search = new SemanticSearch({ threshold: 0.3, topK: 10 })
await search.initialize(items, (item) => `${item.name} ${item.title}: ${item.description}`)

const results = await search.search('project hierarchy')
// [{ item: <DomainConcept>, score: 0.72 }, ...]
```

```js file=src/search.js
import { SemanticSearch } from '@mcp-rune/mcp-rune/domain'

const search = new SemanticSearch({ threshold: 0.3, topK: 10 })
await search.initialize(items, (item) => `${item.name} ${item.title}: ${item.description}`)

const results = await search.search('project hierarchy')
// [{ item: <DomainConcept>, score: 0.72 }, ...]
```

`threshold` (default `0.3`) is the minimum cosine similarity and `topK` (default `10`) the maximum result count. Both are set per instance and can be overridden per `search(query, options?)` call. Before `initialize` completes, `isInitialized` is `false` and `search` returns `[]`.

## Testing

Rules are pure functions, so test them directly from the module:

```ts file=__tests__/domain/rule.spec.ts check=skip reason=scaffold
import { describe, it, expect } from 'vitest'
import { taskModule } from '../../src/domain/modules/tasks.js'

describe('task_requires_due_date', () => {
  const rule = taskModule.rules?.find((r) => r.name === 'task_requires_due_date')

  it('passes when due_date is present', () => {
    expect(rule?.evaluate({ status: 'in_progress', due_date: '2026-03-01' }).passed).toBe(true)
  })

  it('fails with a suggestion when due_date is missing', () => {
    const result = rule?.evaluate({ status: 'in_progress' })
    expect(result?.passed).toBe(false)
    expect(result?.suggestion).toBeDefined()
  })
})
```

```js file=__tests__/domain/rule.spec.js
import { describe, it, expect } from 'vitest'
import { taskModule } from '../../src/domain/modules/tasks.js'

describe('task_requires_due_date', () => {
  const rule = taskModule.rules?.find((r) => r.name === 'task_requires_due_date')

  it('passes when due_date is present', () => {
    expect(rule?.evaluate({ status: 'in_progress', due_date: '2026-03-01' }).passed).toBe(true)
  })

  it('fails with a suggestion when due_date is missing', () => {
    const result = rule?.evaluate({ status: 'in_progress' })
    expect(result?.passed).toBe(false)
    expect(result?.suggestion).toBeDefined()
  })
})
```

Test the assembled registry through its async API:

```ts file=__tests__/domain/registry.spec.ts check=skip reason=scaffold
import { describe, it, expect } from 'vitest'
import { createMyDomainRegistry } from '../../src/domain/registry.js'

describe('domain registry', () => {
  const registry = createMyDomainRegistry()

  it('provides context for known models', async () => {
    const context = await registry.getContextForModel('task')
    expect(context.concepts.length).toBeGreaterThan(0)
  })

  it('evaluates rules for a model', async () => {
    const result = await registry.checkRules('task', { status: 'pending' })
    expect(result.passed).toBe(true)
  })
})
```

```js file=__tests__/domain/registry.spec.js
import { describe, it, expect } from 'vitest'
import { createMyDomainRegistry } from '../../src/domain/registry.js'

describe('domain registry', () => {
  const registry = createMyDomainRegistry()

  it('provides context for known models', async () => {
    const context = await registry.getContextForModel('task')
    expect(context.concepts.length).toBeGreaterThan(0)
  })

  it('evaluates rules for a model', async () => {
    const result = await registry.checkRules('task', { status: 'pending' })
    expect(result.passed).toBe(true)
  })
})
```

Test files use the `.spec.ts` extension and live in `__tests__/`, mirroring the source structure.
