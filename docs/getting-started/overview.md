---
type: Overview
title: "What is Harness SPI?"
description: "Learn how a contract connects a caller to local implementations and when to choose one, several, or an ordered chain."
status: stable
tags: [overview, spi, contracts, consumer, provider]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Harness SPI is an open Service Provider Interface for AI coding harnesses. It lets a program ask for a capability by name, find compatible implementations on the machine and call them through a common interface.

Imagine a writing tool with two audiences. An operator needs concise instructions. A manager wants the conclusion first. With the same request to `voice-profile@0.1`, the caller can get either style. The caller knows the operation `transform-text` and its input and output. A binding chooses who handles the request.

## Four parts of a call

| Part | Responsibility | Example |
| --- | --- | --- |
| Consumer | Asks for an operation and checks the result | Send the text to rewrite |
| Contract | Describes allowed requests, responses, events and errors | `voice-profile@0.1` takes a `text` string for `transform-text` |
| Container | Selects compatible local implementations and dispatches calls | Choose the highest priority healthy candidate |
| Provider | Implements the requested operation | Return `transformedText` and readability metrics |

A catalog publishes the definition. Registering a provider records how to reach a local implementation. Reading a contract from the catalog leaves the local provider list unchanged.

## Which model fits?

- **Singleton** selects one implementation. Use it when one answer is enough, as with a text rewrite.
- **Collection** calls providers concurrently and returns successes and errors separately. Use it to gather contributions, then apply an overall size limit.
- **Pipeline** applies a strategy to several stages. Use it for policy decisions or successive transformations. Require evidence that mandatory stages ran.
- **Events** deliver notifications to local subscribers. They are separate from the three request models.

SPI is useful where implementations can change, different languages must agree, or independent teams need a testable interface. A direct function call is simpler for a private helper with a single implementation. The application remains responsible for installing trusted code, managing processes, deciding what to do with results and persisting workflows.

## Choose your route

| I want to… | Start here | Continue with |
| --- | --- | --- |
| See a working example | [Run the quickstart](quickstart.md) | [Explain provider selection](resolution.md) |
| Understand the design | [Follow a call](architecture.md) | [Look up a term](glossary.md) |
| Build an integration | [Write a consumer](../workflows/consumer.md) | [Implement a provider](../workflows/provider.md) |
| Work in another language | [Generate an SDK](../workflows/codegen.md) | [Inspect the contracts](../reference/contracts-and-registry.md) |
| Design a contract | [Author and version a draft](../workflows/authoring-and-publishing.md) | [Operate a catalog](../workflows/operations.md) |
| Investigate behavior | [Use Studio](../workflows/studio.md) | [Diagnose a failed call](../workflows/troubleshooting.md) |
