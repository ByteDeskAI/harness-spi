---
type: Guide
title: "Build and verify a provider"
description: "Implement a voice provider with defineProvider, inspect and register its descriptor, verify required features and preview manifest synchronization."
status: stable
tags: [provider, defineprovider, typescript, exec, descriptor, tck]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Run these steps from the checkout root in the [quickstart shell](../getting-started/quickstart.md). This provider implements just the two required operations for `voice-profile@0.1`. It returns a profile and instructions based on that profile. It makes no model calls.

## 1. Inspect the implementation plan

```bash
node "$cli" construct plan --contract voice-profile@0.1 \
  --role provider --lang ts --transport exec --json
```

Read `plan.features` and `plan.files`. The plan describes the work. The following implementation uses the built-in TypeScript types directly.

## 2. Define handlers

Save this as `voice-provider.mts` next to `lib/`. The factory derives advertised features from the handlers and uses `moduleUrl` to build an executable descriptor. The profile is constant, so these handlers need no input.

```ts
import { defineProvider } from './lib/client.mts'
import type {
  VoiceProfileV01, VoiceProfileSpec, VoiceDirectivesResult,
} from './lib/generated-contracts.mts'

const profile: VoiceProfileSpec = {
  profileId: 'local-voice', standard: 'Local', name: 'Brief',
  tone: 'direct', pace: 'brisk', jargonPolicy: 'plain-everyday',
  readingGradeTarget: 8, maxSentenceWords: 18, activeVoiceRequired: true,
  formattingRules: ['Use short paragraphs.'],
  principles: ['Start with the action.'],
}

const provider = defineProvider<VoiceProfileV01>({
  contract: 'voice-profile@0.1', contractVersion: '0.1.0',
  id: profile.profileId, name: profile.name, moduleUrl: import.meta.url,
  handlers: {
    'get-profile': (): VoiceProfileSpec => profile,
    'render-directives': (): VoiceDirectivesResult => ({
      profileId: profile.profileId, standard: profile.standard,
      systemPrompt: 'Write direct instructions.',
      doRules: profile.principles, dontRules: ['Avoid jargon.'],
      checklist: profile.formattingRules,
    }),
  },
})

await provider.runMain(import.meta.url)
```

Without flags, `runMain` serves newline-delimited requests over stdio when launched directly. Importing this module from another file does not start the server. The base class returns `UNSUPPORTED_OP` for an unknown operation. In handlers with inputs, validate parameters received over the wire and use `SpiOperationError` for a structured failure.

## 3. Inspect, register and call

```bash
node voice-provider.mts --descriptor > "$demo/voice.json"
node "$cli" validate descriptor "$demo/voice.json" --json
node voice-provider.mts --register
node "$cli" invoke voice-profile@0.1 render-directives \
  --provider local-voice --params '{}' --json
```

Check the generated command and absolute script path before registering. Look for `local-voice` in `output.profileId` and “Write direct instructions.” in `output.systemPrompt`. Both validation checks should pass. The explicit provider applies to this invocation only.

## 4. Verify and unregister

```bash
node "$cli" verify voice-profile@0.1 local-voice --json
node voice-provider.mts --unregister
```

Expect **seven passed, two skipped and zero failed**. The optional rewrite and audit tests are skipped because the descriptor omits those features. Advertising a feature creates a corresponding obligation. Add the handler, re-register and repeat the tests when you expand support.

## 5. Preview manifest-based registration

For a project with several providers, `providers sync-plugin` can read a `capabilities.json` manifest. Try this disposable example after creating `voice.json` above.

```bash
cat > "$demo/capabilities.json" <<'JSON'
{
  "spiVersion": "0.2",
  "plugin": "local-voice",
  "version": "0.1.0",
  "provides": [{
    "contract": "voice-profile@0.1",
    "contractVersion": "0.1.0",
    "id": "local-voice",
    "features": ["get-profile", "render-directives"],
    "transports": ["exec"],
    "descriptorFile": "voice.json"
  }]
}
JSON
node "$cli" validate capabilities "$demo" --json
node "$cli" providers sync-plugin "$demo" --dry-run --json
```

Check `synced`, `skipped` and `errors`. A `transports` list describes capabilities. Synchronization needs a concrete `descriptorFile`, `entrypoint` or transport configuration. Review the dry run before applying changes. `--prune` can remove previous registrations.

## Beyond stdio

On a Unix host, starting `node voice-provider.mts --serve-unix --register` keeps the process running and registers a hybrid socket route with an exec fallback. Stop the process and unregister the descriptor when done. For projected state reads, see `HybridProviderBase` in the [SDK reference](../reference/typescript-sdk.md). Review [transport choices](../getting-started/architecture.md) and [security](security.md) before running provider code.
