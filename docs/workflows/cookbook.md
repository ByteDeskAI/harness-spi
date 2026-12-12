---
type: Playbook
title: "Collections, policy checks and events"
description: "Try three runnable TypeScript recipes for combining contributions, requiring policy evidence and creating a local event."
status: stable
tags: [cookbook, collection, pipeline, events, injection, typescript]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Save each example as a separate `.mts` file in the [source checkout](../getting-started/quickstart.md). Run it with Node.js 22.18 or later. The first two inject small, in-memory test doubles. The last creates an event in memory. None require additional registrations.

## Limit the total size of a collection

A `maxTokens` value goes to every contributor. Two independent contributions of three and four tokens can each respect a five-token request and still exceed a shared budget. Keep an aggregate budget in the consumer.

```ts
import { HarnessSpiClient } from './lib/client.mts'
import type {
  ContextProviderV1CollectResult,
} from './lib/generated-contracts.mts'

const spi = HarnessSpiClient.builder()
  .withInjectedProvider('context-provider@1', [
    { id: 'first', invoke: (): ContextProviderV1CollectResult => ({
      items: [{ id: 'a', markdown: 'First', tokens: 3 }],
    }) },
    { id: 'second', invoke: (): ContextProviderV1CollectResult => ({
      items: [{ id: 'b', markdown: 'Second', tokens: 4 }],
    }) },
  ])
  .build()

const batch = await spi.collection('context-provider@1')
  .invoke('collect', { maxTokens: 5 })
if (batch.disabled || batch.errors.length || !batch.results.length) {
  throw new Error('Context incomplete')
}
let remaining = 5
for (const source of batch.results) {
  for (const item of source.result?.items ?? []) {
    const cost = item.tokens
    if (cost === undefined || !Number.isSafeInteger(cost) || cost < 0 || cost > remaining) continue
    remaining -= cost
    console.log(item.id)
  }
}
```

Expect only `a`. This example accepts items in provider order and skips missing, invalid or oversized cost estimates. For a hard limit, measure the final combined text with the target tokenizer. Decide how to handle duplicates, partial errors and empty results before using the collection.

## Require evidence from a policy pipeline

A policy pipeline can succeed while returning `ask` or `deny`. This test models two required stages configured by the caller. The evaluated command is data. The example never runs it.

```ts
import { HarnessSpiClient } from './lib/client.mts'
import type {
  PolicyVerdict,
} from './lib/generated-contracts.mts'

const client = HarnessSpiClient.builder()
  .withInjectedProvider('policy-guard@1', [
    { id: 'first', invoke: (): PolicyVerdict => ({ decision: 'allow' }) },
    { id: 'second', invoke: (): PolicyVerdict => ({ decision: 'ask' }) },
  ])
  .build()

const report = await client.pipeline('policy-guard@1', {
  policy: 'fail-fast-deny',
  failMode: 'fail-closed',
}).invoke('evaluate-command', { command: 'echo hello' })
const required = ['first', 'second']
const permitted = report.ok && !report.disabled &&
  report.verdict?.decision === 'allow' &&
  required.every(id => report.stages.some(stage => stage.provider === id)) &&
  report.stages.every(stage => stage.ok && stage.result?.decision === 'allow')
console.log(report.verdict?.decision, permitted)
```

Expect `ask false`. Change the second response to `allow` and expect `allow true`. Remove the second injected entry and expect `allow false`. In production, derive required stages from trusted configuration, require the expected identities and validate every decision. Read [the safety checklist](security.md) before applying a policy to real work.

## Create an event without dispatching

```ts
import { HarnessSpiClient } from './lib/client.mts'

const spi = new HarnessSpiClient()
const event = spi.events.create('voice-profile@0.1', 'profile.updated', {
  profileId: 'local-voice', standard: 'Local',
}, { correlationId: 'demo-1' })
console.log(event.type, event.correlationId)
```

Expect `profile.updated demo-1`. The correlation ID groups related work, while the event ID identifies this particular notification. `create` constructs the envelope. `publish` also dispatches to matching local subscribers.

To test dispatch in the **isolated** quickstart shell, where no subscribers are registered, run the following command.

```bash
node "$cli" events test voice-profile@0.1 --type profile.updated \
  --data '{"profileId":"local-voice","standard":"Local"}' --json
```

Check `subscriptionCount`, `suppressed` and `dispatched`. In a populated environment this command can launch subscriber programs. Inspect each delivery outcome. A successful asynchronous launch alone cannot establish that the subscriber completed its work.

See [the TypeScript SDK](../reference/typescript-sdk.md) for policy options and event controls. For a single response, try [the singleton walkthrough](consumer.md).
