---
type: Guide
title: "Write a typed consumer"
description: "Call transform-text through a TypeScript singleton port, require an optional feature and switch providers without editing the caller."
status: stable
tags: [consumer, typescript, singleton, voice-profile, sdk]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Continue in the [quickstart shell](../getting-started/quickstart.md) with the four voice providers registered. Write a small command that can use different writing styles while its code stays the same.

## 1. Check the contract

```bash
node "$cli" contract get voice-profile@0.1 --version 0.1.0 --json
```

Look under `contract.features`. A conforming provider must support `get-profile` and `render-directives`. Rewriting is optional, so ask for `transform-text` explicitly. The channel `@0.1` is experimental. Use a version range deliberately.

## 2. Save the caller

Save this as `try-voice.mts` in the source checkout root, next to `lib/`.

```ts
import { HarnessSpiClient } from './lib/client.mts'

const voice = new HarnessSpiClient().singleton('voice-profile@0.1', {
  contractRange: '^0.1.0',
  requiredFeatures: ['transform-text'],
})
const response = await voice.invoke('transform-text', {
  text: 'Prior to deployment, utilize the verification script.',
})
if (!response.ok || !response.result) {
  throw new Error(response.error?.message ?? 'Voice provider unavailable')
}
console.log(response.provider, response.result.transformedText)
```

The singleton port ties each operation to its parameters and result type. With strict TypeScript, misspelling `text` or requesting an unknown operation is a compile error. Running `node` directly strips types. Use a type checker in development and validate untrusted data at runtime.

## 3. Run twice

```bash
node try-voice.mts
HARNESS_SPI_BIND_VOICE_PROFILE_V0_1=executive-bluf node try-voice.mts
```

Expected output in the clean session follows.

```text
iso-24495-plain-english Before deployment, use the verification script.
executive-bluf BOTTOM LINE: Before deployment, use the verification script.
```

The second command supplies a process-local preference. Both calls use the same contract and the same request. The selected implementation stays outside the application code.

## 4. Decide what a failure means

If the user expects a rewrite, report the failure with a safe message. If rewriting is optional, the surrounding application could preserve the original and tell the user. When no provider qualifies, `voice.explain()` shows the reason for each skipped candidate. When a provider returns an error, inspect `response.error?.code` before deciding whether a retry is appropriate.

Use [the provider tutorial](provider.md) to implement the two required operations. A provider that implements only those two will correctly be excluded from this caller. See [the SDK reference](../reference/typescript-sdk.md) and [other call patterns](cookbook.md).
