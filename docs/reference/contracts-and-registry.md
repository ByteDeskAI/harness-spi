---
type: Reference
title: "Standard contracts and registry"
description: "All 11 standard contracts and 41 operations in this release, with links to schemas, examples, failure behavior and conformance tests."
status: stable
tags: [contracts, reference, tck, compatibility, registry]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:35:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

## Choose a contract

The [registry](https://harness-spi.helms.ai/registry) contains the definitions shipped with Harness SPI. Follow an operation link to inspect its request, required fields, result shape, test coverage and validation command. The registry describes interfaces. To use an operation you need a local implementation, an injected implementation or an applicable fallback.

| Contract | Revision | Model | Failure mode | Operations |
| --- | --- | --- | --- | --- |
| [`harness-discovery@1`](https://harness-spi.helms.ai/registry/harness-discovery@1) | 1.0.0 | singleton | fail-open | [`detect`](https://harness-spi.helms.ai/registry/harness-discovery@1/detect), [`resolve-homes`](https://harness-spi.helms.ai/registry/harness-discovery@1/resolve-homes), [`get-harness`](https://harness-spi.helms.ai/registry/harness-discovery@1/get-harness), [`scan`](https://harness-spi.helms.ai/registry/harness-discovery@1/scan) |
| [`policy-guard@1`](https://harness-spi.helms.ai/registry/policy-guard@1) | 1.0.0 | pipeline | fail-closed | [`evaluate-command`](https://harness-spi.helms.ai/registry/policy-guard@1/evaluate-command), [`evaluate-network`](https://harness-spi.helms.ai/registry/policy-guard@1/evaluate-network), [`evaluate-file-write`](https://harness-spi.helms.ai/registry/policy-guard@1/evaluate-file-write) |
| [`harness-catalog@1`](https://harness-spi.helms.ai/registry/harness-catalog@1) | 1.0.0 | collection | fail-open | [`list-definitions`](https://harness-spi.helms.ai/registry/harness-catalog@1/list-definitions) |
| [`context-provider@1`](https://harness-spi.helms.ai/registry/context-provider@1) | 1.0.0 | collection | fail-open | [`collect`](https://harness-spi.helms.ai/registry/context-provider@1/collect) |
| [`agent-messaging@1`](https://harness-spi.helms.ai/registry/agent-messaging@1) | 1.1.0 | singleton | fail-open | [`status`](https://harness-spi.helms.ai/registry/agent-messaging@1/status), [`send`](https://harness-spi.helms.ai/registry/agent-messaging@1/send), [`inbox`](https://harness-spi.helms.ai/registry/agent-messaging@1/inbox), [`rooms`](https://harness-spi.helms.ai/registry/agent-messaging@1/rooms), [`peers`](https://harness-spi.helms.ai/registry/agent-messaging@1/peers), [`ack`](https://harness-spi.helms.ai/registry/agent-messaging@1/ack), [`webhook-verify`](https://harness-spi.helms.ai/registry/agent-messaging@1/webhook-verify) |
| [`voice-profile@0.1`](https://harness-spi.helms.ai/registry/voice-profile@0.1) | 0.1.0 | singleton | fail-open | [`get-profile`](https://harness-spi.helms.ai/registry/voice-profile@0.1/get-profile), [`render-directives`](https://harness-spi.helms.ai/registry/voice-profile@0.1/render-directives), [`transform-text`](https://harness-spi.helms.ai/registry/voice-profile@0.1/transform-text), [`audit-text`](https://harness-spi.helms.ai/registry/voice-profile@0.1/audit-text) |
| [`rulebook-engine@0.1`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1) | 0.1.0 | singleton | fail-open | [`status`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/status), [`effective-rules`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/effective-rules), [`sync`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/sync), [`subscribe`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/subscribe), [`explain`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/explain) |
| [`secret-provider@0.1`](https://harness-spi.helms.ai/registry/secret-provider@0.1) | 0.1.0 | singleton | fail-closed | [`resolve-env`](https://harness-spi.helms.ai/registry/secret-provider@0.1/resolve-env), [`list-names`](https://harness-spi.helms.ai/registry/secret-provider@0.1/list-names), [`provision`](https://harness-spi.helms.ai/registry/secret-provider@0.1/provision), [`health`](https://harness-spi.helms.ai/registry/secret-provider@0.1/health) |
| [`dlp-sanitizer@0.1`](https://harness-spi.helms.ai/registry/dlp-sanitizer@0.1) | 0.1.0 | pipeline | fail-closed | [`scan-payload`](https://harness-spi.helms.ai/registry/dlp-sanitizer@0.1/scan-payload), [`redact-payload`](https://harness-spi.helms.ai/registry/dlp-sanitizer@0.1/redact-payload) |
| [`agent-invocation@0.1`](https://harness-spi.helms.ai/registry/agent-invocation@0.1) | 0.1.0 | singleton | fail-open | [`list-targets`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/list-targets), [`invoke-turn`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/invoke-turn), [`fanout`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/fanout), [`list-sessions`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/list-sessions) |
| [`plugin-lifecycle@0.1`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1) | 0.1.0 | singleton | fail-open | [`audit`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/audit), [`scaffold`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/scaffold), [`validate-deploy`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/validate-deploy), [`configure-deploy`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/configure-deploy), [`bump-version`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/bump-version), [`vendor`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/vendor) |

## Select an artifact

| Need | Start with | What to check |
| --- | --- | --- |
| Call a capability | [Contract](https://harness-spi.helms.ai/registry?kind=contracts) | Epoch, feature requirements, operation schema and transport options |
| Implement the boundary | [Base object](https://harness-spi.helms.ai/registry?kind=base-objects) | Language, dependencies and caller responsibilities |
| Choose how providers combine | [Pattern](https://harness-spi.helms.ai/registry?kind=patterns) | Selection, ordering, failure conditions and fallback |
| Validate a file or message | [Schema](https://harness-spi.helms.ai/registry?kind=schemas) | Exact field names, types and required values |
| Start a new project | [Template](https://harness-spi.helms.ai/registry?kind=templates) | Generated files, entry point and required edits |
| Check conformance | [Test suite](https://harness-spi.helms.ai/registry?kind=tck) | Matching revision, required features, negative cases and skips |

## Understand success

A singleton chooses one implementation. For a collection, inspect each result and error and apply any shared budget after combining. A pipeline depends on its policy and the stages that actually ran. An empty policy chain can allow an action. See [security and trust](../workflows/security.md) before enforcing a guard.

The portable [kernel suite](https://harness-spi.helms.ai/registry/tck/kernel-tck) tests range matching, resolution, framing, pipeline and collection behavior. A contract suite tests a specific interface. Neither proves the identity of an executable. See [locks and verification](../workflows/operations.md).

## Use an exact revision

Run in the [quickstart shell](../getting-started/quickstart.md). A contract ID includes a compatibility channel. The exact revision replaces that suffix in a lock reference.

```bash
node "$cli" contract versions voice-profile@0.1 --json
node "$cli" contract get voice-profile@0.1 --version 0.1.0 --json
node "$cli" lock generate --contracts voice-profile@0.1.0 --workspace "$demo" --json
node "$cli" lock verify --workspace "$demo" --json
```

Check [RFC-0002](rfc-0002.md) for revision semantics, [the HTTP API](http-api.md) for live catalog reads and [the SDK guide](../workflows/codegen.md) to generate code from the selected version.
