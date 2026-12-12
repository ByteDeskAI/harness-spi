---
type: Guide
title: "Run your first local call"
description: "Register the bundled voice examples, compare two rewrites of the same sentence and run a conformance suite in a temporary SPI home."
status: stable
tags: [quickstart, voice-profile, cli, tck]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Use the examples that ship with Harness SPI. You need Git, Bash, Node.js 22.18 or later and npm. The CLI runs from the source checkout with the Node standard library. No registry account or external provider installation is required.

## 1. Prepare a clean checkout

Run these commands in a directory where `harness-spi` does not already exist. If you already have a fresh checkout, start at `npm run build:catalog` from its root. This command rebuilds `dist/catalog`.

```bash
git clone https://github.com/ryanhelms/harness-spi.git
cd harness-spi
npm run build:catalog
```

## 2. Start an isolated session

Run the rest in the **same Bash session**. The temporary directory holds the example registrations and bindings. The local catalog provides contract definitions and tests. The subshell lets you restore your original environment when you finish.

```bash
bash
```

Once the Bash prompt appears, run this block.

```bash
demo=$(mktemp -d) || exit 1
readonly demo
trap 'rm -rf "$demo"' EXIT
export HARNESS_SPI_HOME="$demo"
export HARNESS_SPI_CATALOG_DIR="$PWD/dist/catalog"
unset HARNESS_SPI_BIND_VOICE_PROFILE_V0_1
cli=scripts/harness-spi.mts
node examples/voice-providers/register-all.mts
node "$cli" explain voice-profile@0.1 --json
```

Expect four registrations. Find `winningTier: "auto-priority"` and `winners[0].id` equal to `iso-24495-plain-english`. The highest eligible priority is 120. The [resolution guide](resolution.md) explains how to change the winner.

## 3. Compare two implementations

```bash
node "$cli" compare voice-profile@0.1 transform-text \
  --providers iso-24495-plain-english,executive-bluf \
  --params '{"text":"Prior to deployment, utilize the verification script."}' \
  --json
```

Read `runs[].output.transformedText`. Both runs should report `ok: true` and `schemaValid: true`.

| Bundled example | Returned text |
| --- | --- |
| `iso-24495-plain-english` | Before deployment, use the verification script. |
| `executive-bluf` | BOTTOM LINE: Before deployment, use the verification script. |

The different outputs satisfy the same contract. `compare` leaves bindings intact and **executes each implementation**. Only compare operations you intend to run multiple times.

## 4. Verify a provider

```bash
node "$cli" verify voice-profile@0.1 executive-bluf --json
```

Check `contractVersion` and `tckVersion`. Both should read `0.1.0`. For this example the Technology Compatibility Kit (TCK) runs nine checks, including required features, optional operations and the response to an unknown operation. Expect nine passes and zero skips or failures.

## 5. Continue or clean up

Keep this shell open for [the consumer example](../workflows/consumer.md), [a minimal provider](../workflows/provider.md) or [SDK generation](../workflows/codegen.md). If you need help, check [troubleshooting](../workflows/troubleshooting.md).

When finished, type `exit` **inside the Bash subshell**. The exit trap removes the temporary SPI home. The checkout, generated catalog and files you create in the checkout remain.
