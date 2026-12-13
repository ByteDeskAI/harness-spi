---
type: Playbook
title: "Security and trust boundaries"
description: "Check artifact integrity, local execution permissions, pipeline coverage, credentials and event delivery before relying on an integration."
status: stable
tags: [security, policy, dlp, credentials, permissions, validation, trust]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-13T08:30:00Z"
stale_after: "2027-06-13T00:00:00Z"
---

A contract tells you what an operation promises. Decide separately whether you trust the code, whether it may run in this environment and how to verify its result. These checks belong at different points in the call.

## Separate the evidence

| Signal | What it establishes | What still needs checking |
| --- | --- | --- |
| Publisher attestation | A publisher reports a result | Identity, version, executable provenance and local conformance |
| Matching artifact digest | The bytes match an expected digest | Authenticity of the digest and trust in its source |
| Valid signature | The signer held a corresponding private key | Whether you trust that key and what the signature covers |
| Healthy descriptor | The implemented preflight check passed | Operation support, permission to execute and current behavior |
| Passing TCK | The executed checks passed against a specific suite | Skips, version alignment, edge cases and deployment policy |
| Successful invocation | A result was returned | Schema validity, business meaning and any safety decision |

Use a trusted registry origin. Check the authoritative URI, exact revision, TCK revision and [lockfile hashes](operations.md). A lock covers the definition, any recorded test suite, and optional pinned provider entrypoint SHA-256 digests (`lock generate --include-providers`). Enable `lockfileMode: 'strict'` (or `HARNESS_SPI_LOCKFILE_MODE=strict`) on `SpiContainer` to fail closed if a contract is unlocked or a pinned provider version or entrypoint digest drifts at runtime. Verify signing support at the target before requiring signed content.

## Before running a provider

1. Review the executable, arguments, data paths, endpoint and transport order. An explicit CLI swap invokes the named descriptor directly and can bypass the usual resolution filters.
2. Restrict the SPI home. Writers use private directories and atomic files. On POSIX systems aim for `0700` directories and `0600` descriptor files. Strict checks reject symlinks, ownership mismatches and group- or world-writable descriptors. Those POSIX checks are skipped on Windows, where access controls need separate review.
3. Treat `exec` providers as local programs with the caller's privileges. Child processes can inherit the supplied environment and descriptor overrides. Use a minimal environment without unrelated secrets. Apply operating-system isolation where required.
4. Keep workspace bindings to reviewed IDs and constraints. A preference can fall through to another eligible provider. Restrict which implementations are allowed to execute before dispatching sensitive operations.
5. Validate untrusted inputs before invoking. The CLI's invocation report checks schemas **after execution** when a definition is available. See [the envelope example](../getting-started/architecture.md).

## After a call

- **Singleton** — check the selected provider, error, fallback indicators and result shape.
- **Collection** — inspect every error and validate individual results. The merged response skips output schema validation. Apply an aggregate budget and require mandatory contributors.
- **Policy pipeline** — require an enabled pipeline, all mandatory stages, successful results, valid decisions and a final explicit `allow`. Treat `ask` as requiring authorization. A denied request can still have `ok: true`. A missing or disabled chain can return `allow` even with `fail-closed`.
- **Redaction pipeline** — require evidence that all mandatory checks ran. Inspect findings and the actual redacted value. An empty chain can return the original input labeled clean. Withhold release if coverage is uncertain.
- **Comparison** — inspect every `runs[]` entry. Overall success can mean only one operation succeeded. Require explicit schema success where applicable and avoid repeating side effects.

Try the [policy recipe](cookbook.md) with a missing stage to see why checking the final verdict alone is insufficient.

## Protect operational data

Keep bearer tokens in a secret store, scope them to the intended registry and rotate them. Treat `credentials.json`, metadata, descriptor paths, logs, tool results, event bodies and CLI command history as sensitive. Use synthetic data in examples. Review what a Studio action sends to the host. Validate event source and payload, apply deduplication using the event ID and avoid logging full payloads.

Before invoking `verify`, `compare` or `events test`, review what they can execute. Keep test providers, subscribers, credentials and data separate from production. See [the operations guide](operations.md) and [incident diagnostics](troubleshooting.md).
