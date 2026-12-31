# Domain Knowledge

Models tell the framework about your _data_. Domain knowledge tells it about your _business_. This section covers the second declarative layer mcp-rune supports, the one that turns a polymorphic CRUD server into something an LLM can reason against, not just operate.

A domain declaration is a registry of `DomainConcept`s, `BusinessRule`s, and `WorkflowDefinition`s. The framework serves them through the tools `get_domain_context`, `check_business_rules`, `suggest_workflow`, and `get_workflow_step`. The GraphRAG `concept-touch` and `rule-violation` summary strategies of chapter 9 read concepts and rules through `domainRegistry.knowledge` and `domainRegistry.rules`, which a `DomainRegistry` does not have, so with a `DomainRegistry` both are skipped.

**Read in this order:**

1. [Domain knowledge framework](./domain-knowledge.md) covers `DomainConcept`, `BusinessRule`, `WorkflowDefinition`, the `DomainRegistry`, the `DomainAdapter` storage seam behind it, the four domain tools, search, and testing.

When you finish this chapter, [chapter 9](../09-retrieval-and-graphrag/) picks up with retrieval: pgvector, summary strategies, proximity sampling, and the analysis tools that consume both your Models and your Domain.
