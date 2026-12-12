---
type: Reference
title: "Glossary and version guide"
description: "Distinguish release, protocol, channel and contract versions. Look up the vocabulary of resolution, invocation and verification."
status: stable
tags: [glossary, versions, terms, spi, tck]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

## Which version am I looking at?

| Example | Meaning | Where to find it |
| --- | --- | --- |
| `0.9.0` | Harness SPI software release | Website and source package |
| `0.2` | SPI wire protocol and descriptor format | Envelope `spi` or descriptor `spiVersion` |
| `/v0.1/` | Catalog API path prefix | Registry resource URL |
| `voice-profile@0.1` | Contract ID with compatibility channel | Consumer request and descriptor `contract` |
| `0.1.0` | Concrete contract revision | Descriptor `contractVersion` |
| `^0.1.0` | SemVer range accepting compatible revisions | Consumer `contractRange` |
| `version` on a descriptor | Release of the implementation itself | Provider metadata |

From version 1.0.0 onward, the channel tracks the major number. Before 1.0.0, it includes the minor number. For a pinned reference, replace the channel suffix with the complete version, as in `voice-profile@0.1.0`. See [contract authoring](../workflows/authoring-and-publishing.md).

## Terms by task

| Term | Meaning |
| --- | --- |
| Harness | The environment hosting a coding assistant and its tools |
| SPI | Service Provider Interface, the boundary implementations agree to satisfy |
| Contract | A versioned definition of operations, features, inputs, results, events and errors |
| IDL | Interface definition language, the machine-readable description from which code can be generated |
| Catalog | A discoverable collection of specifications and related artifacts |
| Contract URI | The address or reference the resolver uses to find a definition |
| Consumer / port | The calling program and the typed interface it calls |
| Provider / descriptor | An implementation and the local record describing how to reach it |
| Binding | A preference or constraint used to choose a provider |
| IoC / DI | Inversion of control and dependency injection. The caller delegates implementation selection to a container or receives an implementation directly |
| Cardinality | Whether a call selects one provider, gathers several results or runs a pipeline |
| Transport | The mechanism for accessing a provider, such as stdio or a socket |
| NDJSON | Newline-delimited JSON. One complete JSON message occupies each line |
| Middleware | Code that wraps a provider invocation, for example to collect timings |
| MCP | Model Context Protocol, the tool and resource interface used by [Studio](../workflows/studio.md) |
| TCK | Technology Compatibility Kit, the conformance checks for a contract revision |
| Digest | A content hash used to detect byte changes |
| Lockfile | A recorded set of contract revisions, locations and hashes used for repeatable verification |
| Attestation | A publisher's statement about an implementation and its tests |
| Federation | Discovery of definitions hosted by another catalog domain |

Start with [the overview](overview.md) or follow [a request through the runtime](architecture.md).
