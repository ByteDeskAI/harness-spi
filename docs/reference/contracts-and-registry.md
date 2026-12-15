---
type: Reference
title: "Standard contracts and registry"
description: "All 15 standard contracts and 59 operations in this release, with links to schemas, examples, failure behavior and conformance tests."
status: stable
tags: [contracts, reference, tck, compatibility, registry]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-13T18:00:00Z"
stale_after: "2027-06-13T18:00:00Z"
---

## Choose a contract

The [registry](https://harness-spi.helms.ai/registry) contains the definitions shipped with Harness SPI. Follow an operation link to inspect its request, required fields, result shape, test coverage and validation command. The registry describes interfaces. To use an operation you need a local implementation, an injected implementation or an applicable fallback.

| Contract | Revision | Model | Failure mode | Operations |
| --- | --- | --- | --- | --- |
| [`harness-discovery@1`](https://harness-spi.helms.ai/registry/harness-discovery@1) | 1.0.0 | singleton | fail-open | [`detect`](https://harness-spi.helms.ai/registry/harness-discovery@1/detect), [`resolve-homes`](https://harness-spi.helms.ai/registry/harness-discovery@1/resolve-homes), [`get-harness`](https://harness-spi.helms.ai/registry/harness-discovery@1/get-harness), [`scan`](https://harness-spi.helms.ai/registry/harness-discovery@1/scan) |
| [`policy-guard@1`](https://harness-spi.helms.ai/registry/policy-guard@1) | 1.0.0 | pipeline | fail-closed | [`evaluate-command`](https://harness-spi.helms.ai/registry/policy-guard@1/evaluate-command), [`evaluate-network`](https://harness-spi.helms.ai/registry/policy-guard@1/evaluate-network), [`evaluate-file-write`](https://harness-spi.helms.ai/registry/policy-guard@1/evaluate-file-write) |
| [`harness-catalog@1`](https://harness-spi.helms.ai/registry/harness-catalog@1) | 1.0.0 | collection | fail-open | [`list-definitions`](https://harness-spi.helms.ai/registry/harness-catalog@1/list-definitions) |
| [`context-provider@1`](https://harness-spi.helms.ai/registry/context-provider@1) | 1.0.0 | collection | fail-open | [`collect`](https://harness-spi.helms.ai/registry/context-provider@1/collect) |
| [`agent-messaging@1`](https://harness-spi.helms.ai/registry/agent-messaging@1) | 1.3.0 | singleton | fail-open | [`status`](https://harness-spi.helms.ai/registry/agent-messaging@1/status), [`send`](https://harness-spi.helms.ai/registry/agent-messaging@1/send), [`inbox`](https://harness-spi.helms.ai/registry/agent-messaging@1/inbox), [`rooms`](https://harness-spi.helms.ai/registry/agent-messaging@1/rooms), [`peers`](https://harness-spi.helms.ai/registry/agent-messaging@1/peers), [`ack`](https://harness-spi.helms.ai/registry/agent-messaging@1/ack), [`webhook-verify`](https://harness-spi.helms.ai/registry/agent-messaging@1/webhook-verify), [`ask`](https://harness-spi.helms.ai/registry/agent-messaging@1/ask), [`reply`](https://harness-spi.helms.ai/registry/agent-messaging@1/reply), [`outstanding`](https://harness-spi.helms.ai/registry/agent-messaging@1/outstanding) |
| [`voice-profile@0.1`](https://harness-spi.helms.ai/registry/voice-profile@0.1) | 0.1.0 | singleton | fail-open | [`get-profile`](https://harness-spi.helms.ai/registry/voice-profile@0.1/get-profile), [`render-directives`](https://harness-spi.helms.ai/registry/voice-profile@0.1/render-directives), [`transform-text`](https://harness-spi.helms.ai/registry/voice-profile@0.1/transform-text), [`audit-text`](https://harness-spi.helms.ai/registry/voice-profile@0.1/audit-text) |
| [`rulebook-engine@0.1`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1) | 0.1.1 | singleton | fail-open | [`status`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/status), [`effective-rules`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/effective-rules), [`sync`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/sync), [`subscribe`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/subscribe), [`explain`](https://harness-spi.helms.ai/registry/rulebook-engine@0.1/explain) |
| [`secret-provider@0.1`](https://harness-spi.helms.ai/registry/secret-provider@0.1) | 0.1.0 | singleton | fail-closed | [`resolve-env`](https://harness-spi.helms.ai/registry/secret-provider@0.1/resolve-env), [`list-names`](https://harness-spi.helms.ai/registry/secret-provider@0.1/list-names), [`provision`](https://harness-spi.helms.ai/registry/secret-provider@0.1/provision), [`health`](https://harness-spi.helms.ai/registry/secret-provider@0.1/health) |
| [`dlp-sanitizer@0.1`](https://harness-spi.helms.ai/registry/dlp-sanitizer@0.1) | 0.1.0 | pipeline | fail-closed | [`scan-payload`](https://harness-spi.helms.ai/registry/dlp-sanitizer@0.1/scan-payload), [`redact-payload`](https://harness-spi.helms.ai/registry/dlp-sanitizer@0.1/redact-payload) |
| [`agent-invocation@0.1`](https://harness-spi.helms.ai/registry/agent-invocation@0.1) | 0.1.0 | singleton | fail-open | [`list-targets`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/list-targets), [`invoke-turn`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/invoke-turn), [`fanout`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/fanout), [`list-sessions`](https://harness-spi.helms.ai/registry/agent-invocation@0.1/list-sessions) |
| [`plugin-lifecycle@0.1`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1) | 0.1.0 | singleton | fail-open | [`audit`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/audit), [`scaffold`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/scaffold), [`validate-deploy`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/validate-deploy), [`configure-deploy`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/configure-deploy), [`bump-version`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/bump-version), [`vendor`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.1/vendor) |
| [`plugin-lifecycle@0.2`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2) | 0.2.0 | singleton | fail-closed | [`inspect`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/inspect), [`diff`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/diff), [`plan`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/plan), [`adopt`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/adopt), [`repair`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/repair), [`prepare-release`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/prepare-release), [`apply`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/apply), [`verify-release`](https://harness-spi.helms.ai/registry/plugin-lifecycle@0.2/verify-release) |
| [`session-wakeup@1`](https://harness-spi.helms.ai/registry/session-wakeup@1) | 1.0.0 | singleton | fail-closed | [`capabilities`](https://harness-spi.helms.ai/registry/session-wakeup@1/capabilities), [`wake`](https://harness-spi.helms.ai/registry/session-wakeup@1/wake), [`status`](https://harness-spi.helms.ai/registry/session-wakeup@1/status) |
| [`marketplace-repository@0.1`](https://harness-spi.helms.ai/registry/marketplace-repository@0.1) | 0.1.0 | singleton | fail-closed | [`resolve-ref`](https://harness-spi.helms.ai/registry/marketplace-repository@0.1/resolve-ref), [`read-file`](https://harness-spi.helms.ai/registry/marketplace-repository@0.1/read-file) |
| [`marketplace-release@0.1`](https://harness-spi.helms.ai/registry/marketplace-release@0.1) | 0.1.0 | singleton | fail-closed | [`find-release`](https://harness-spi.helms.ai/registry/marketplace-release@0.1/find-release), [`read-asset`](https://harness-spi.helms.ai/registry/marketplace-release@0.1/read-asset) |

## Marketplace repository access and release discovery

Select each provider independently. Resolve the exact Git ref and use the resulting commit identity for file reads. Supply an explicit byte ceiling for each read. Repository credentials and authorized repository identifiers belong in provider configuration.

Discover a release by its exact version, then read an asset using both the release identifier and the asset identifier. The byte ceiling applies to decoded bytes. Supply a trusted digest when available and keep the exact identities and digest on retry. A provider may discover a release whose host allows edits. Consumers that require immutable releases must enforce that policy independently. Both contracts expose read operations in revision `0.1.0`.

## Plugin lifecycle

Bind the experimental `plugin-lifecycle@0.2` separately. Existing 0.1 descriptors and consumers keep their original six operations. Check descriptor features and `inspect.operations` before using optional operations. A catalog entry alone says nothing about installed provider support.

- Run `inspect`, `diff` and `plan` with a repository root. Missing baselines produce unknown drift. For planning, specify an intent of `upgrade`, `adopt`, `repair` or `prepare-release`. Only repair accepts finding codes and only release preparation accepts a version, which it requires.
- Optional `adopt`, `repair` and `prepare-release` return the same read-only plan as the corresponding intent. Preserve unknown ownership and report conflicts. Sort repository-relative changes and conflicts consistently. Hash repository identity, normalized inputs, file snapshots, policy, conflicts and exact edits with SHA-256. Identical inputs and state must yield identical plans.
- Only `apply` writes. After independent approval, repeat the plan inputs with the reviewed lowercase hexadecimal `planDigest` and `approval` set to `apply`. Recompute before writing. Reject malformed approval with `INVALID_PARAMS`, digest mismatch with `STALE_PLAN` and unresolved conflicts with `CONFLICT`. Run the TCK only in a disposable plugin checkout.
- In 0.1, `vendor` with `checkOnly` validates. Even a successful validation, package build or workflow dispatch cannot establish that files were vendored or published. Require evidence of the actual destination contents and source revision. In 0.2, `verify-release` reads evidence for a nonempty list of distinct targets. Require the requested version and revision, exactly one result per target and verified evidence for every target. Pending, unknown and failed results leave the release incomplete.

## Session wakeup

Bind one trusted provider per session. Ask which modes local policy allows before requesting a notification, a resume or a separately authorized launch. Derive a stable 64-character lowercase hexadecimal request ID for the same event and target. Never pass content, executable names or credentials. The host must reject conflicting reuse and deduplicate retries. Read the receipt on reconnect. A pending or unknown receipt needs reconciliation. Acceptance confirms the host accepted the request and says nothing about a reply. Run conformance against a disposable target.

## Rulebook Engine revisions

Revision `0.1.1` of `rulebook-engine@0.1` changes the conformance examples without changing the operation schemas. The status and subscription fixtures use the public [ryanhelms/rulebook-global-hub](https://github.com/ryanhelms/rulebook-global-hub) remote. Effective rules and explanations identify the source by its name, `rulebook-global-hub`. The examples do not change workspace subscriptions.

The catalog retains the original contract and test suite at `0.1.0` so existing lockfiles still verify.

## Messaging contract revisions

The `agent-messaging@1` channel still requires only `status` and `send`. The catalog retains the original `1.1.0` and `1.2.0` contract and TCK bytes so existing lockfiles can verify against their original digests. Revision `1.2.0` added these optional features.

| Feature | Behavior |
|---|---|
| `conversations` | `ask` sends a question that needs an answer. `reply` addresses the exact `replyTo` parent. `outstanding` returns sent requests still awaiting answers. |
| `cursor` | `inbox` accepts a session checkpoint and returns `nextCursor`, including for an empty page. |
| `dispositions` | `ack` distinguishes terminal `handled` and `rejected` outcomes from a recoverable `deferred` message. |

Revision `1.3.0` adds the optional `mentions` feature. For a room post, keep `to` and `room` set to the room ID. Supply `mentions` on `send` to alert particular members. For a directed answer use `responders` with `ask`, `send` or a room `reply`. Each responder also receives an alert. An answer request with mentions requires named responders. Responders imply `needs: "answer"` and cannot be combined with `none` or `ack`. Ordinary exchanges without mentions keep their existing behavior.

The provider resolves up to 12 distinct, verified room members at send time. Each selector is a handle or mailbox address with an optional leading `@`. The name starts with an ASCII letter or digit and may contain letters, digits, underscores, dots and hyphens, up to 64 characters. Providers must reject ambiguous targets, viewers and mass alerts. A human handle addresses only the operator’s mailbox. A mention grants no authority to execute a command.

Delivery results and messages expose canonical `mentions` and `responders` addresses without `@`. On a directed request, `outstanding` reports the remaining subset in `awaiting`. Only an authenticated answer from the requested mailbox for the same parent message and conversation removes that mailbox. A courtesy reply or progress update leaves the request pending. Read personal alerts with `inbox({ mentionedOnly: true })`. Keep its checkpoint separate from the unfiltered room inbox.

The optional `status.endpoint` field identifies the active mailbox while `status.identity` names the principal. In `1.3.0`, `status.actorKind` identifies a verified active `agent` or human `operator`. Omit it for unbound sessions and viewers. A supervisor’s name on an agent session cannot substitute for the operator’s own mailbox. See [private operator delivery](typescript-sdk.md#notify-an-operator-in-the-host).

Message fields include `subject`, `marker`, `refs`, `needs`, `ttlSeconds` and an absolute RFC 3339 `deadline`. A delivery result can identify individual successes and failures in `receipts` and `failures`. A delivery receipt alone never implies a response.

Use a fresh `submissionId` for each distinct send. Reuse it only for an identical retry in the same session. Keep `correlationId` stable for the exchange, `conversationId` stable across the broader conversation and `replyTo` specific to the parent message ID.

For a working example, see [session messaging](typescript-sdk.md#session-messaging).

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
