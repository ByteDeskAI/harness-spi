---
type: Architecture
title: "Follow a call through Harness SPI"
description: "Trace the MCP, CLI, catalog and local runtime boundaries. Compare transports, inspect a wire request and understand the compiler."
status: stable
tags: [architecture, runtime, mcp, transport, ndjson, codegen]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:44:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Two questions drive the design. **What does this operation promise?** The catalog answers that with a versioned specification and tests. **Who can perform it here?** The local container answers that from installed descriptors, injected code and bindings.

## Find and verify a definition

```text
MCP host or Studio
       │ tools/call
       ▼
   MCP server ── subprocess ──► CLI ◄── terminal
                                 │
                           URI resolver
                              ╱     ╲
                    file mirror     HTTPS catalog
                              ╲     ╱
                       contract + test suite
                         │              │
                    generate SDK    verify provider
```

The Model Context Protocol (MCP) server delegates commands to a CLI worker or one-shot process. The CLI resolves the authoritative contract URI when it needs a definition. A catalog can also publish base objects, patterns, schemas and templates. Read [the registry reference](../reference/contracts-and-registry.md) to choose an artifact.

For generation, the SPI adapter resolves the input and hands the contract to the independent compiler in `lib/codegen-core/`. Language targets emit models, clients, provider helpers and tests, or a small bridge. Built-in TypeScript contract types come from `catalog/src/contracts.mts` via `npm run build:contracts`. Regenerate `lib/generated-contracts.mts` after a definition changes. See [SDK generation](../workflows/codegen.md).

## Invoke a local capability

[Trace a text transformation](https://harness-spi.helms.ai/playground/trace) one step at a time. Compare the request and response IDs, then inspect the rules that changed the sentence.

```text
consumer → typed port → container → selection plan
                            │
                  invocation middleware
                            │
                    transport adapter
                            │
                         provider
                            │
                  result or typed error
```

A typed port carries the contract ID and requirements. The container [resolves eligible candidates](resolution.md), then applies the call model. Each call to a selected candidate passes through invocation middleware. A singleton returns one answer. A collection gathers answers and errors in parallel. A pipeline combines stages using a strategy. The local TypeScript port can invoke an installed provider without an HTTP lookup, MCP host or language model.

## Choose a transport

| Mechanism | Fit | What to inspect |
| --- | --- | --- |
| `static` | Fixed operation data embedded in a descriptor | Advertised operations and payload size |
| `state` | A JSON snapshot, usually for fast reads | File path, freshness and stale metadata |
| `exec` | A program speaking newline-delimited JSON over standard I/O | Executable, arguments, timeout and worker reuse |
| `ipc` | An existing service | Unix socket, HTTP endpoint or MCP bridge configuration |
| `hybrid` | Several routes for the same provider | `opRouting` and the health of each sub-transport |
| Injected | An in-process implementation, often a test double | Caller-owned lifetime and behavior |

A hybrid route tries transports in operation order, or descriptor order if no operation route is specified. A stale state result can yield to a later route. `INVALID_PARAMS` stops the attempt. A later route can run after a transport failure, so use idempotent operations or deduplicate writes. Health of the whole descriptor does not guarantee success on a particular route.

## Inspect a request before running it

A newline separates complete JSON messages on stdio. Each request has an ID that the provider echoes. Save stdout for responses and send diagnostics to stderr. Use the [quickstart](quickstart.md) session to validate one request without executing it.

```bash
node "$cli" validate envelope --kind request \
  --contract voice-profile@0.1 --op get-profile \
  --json-input '{"spi":"0.2","id":"demo-1","contract":"voice-profile@0.1","op":"get-profile","params":{}}' \
  --json
```

A successful response carries `spi`, `id`, `ok`, `provider` and `result`. On failure, inspect `error.code`, `error.message` and, if set, `error.retryable`. The CLI wraps the result in a diagnostic report with `output`, transport details and validation status.

## Events take a separate path

A producer creates a contract-scoped event with a type, data, source, timestamp and optional correlation ID. `SpiEventBus` finds local subscriptions and dispatches notifications. Echo suppression helps prevent loops. Subscribers should tolerate duplicates. Durable delivery, distributed replay and process supervision belong to the application. See the [event recipe](../workflows/cookbook.md) and [trust boundaries](../workflows/security.md).
