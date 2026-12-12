---
type: Guide
title: "How provider selection works"
description: "Trace the six selection tiers, filter candidates by capabilities and versions, and change a workspace preference safely."
status: stable
tags: [resolution, bindings, explain, priority, semver, fallback]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

A consumer declares a contract, version range and required features. A **binding** expresses a preference about the implementation. Use `explain` to see the plan before invoking an operation.

## Singleton precedence

| Tier | Input | Effect |
| --- | --- | --- |
| 1. Injected | `withInjectedProvider` on the client builder | Use the first range-compatible injected entry in supplied order |
| 2. Environment | `HARNESS_SPI_BIND_VOICE_PROFILE_V0_1` | Prefer the named eligible provider for this process |
| 3. Workspace | `.harness-spi.json` in the selected workspace | Try `bindings[contract].preferred` in order, or the single `provider` |
| 4. User | `bindings.json` under the SPI home | Use `contracts[contract].provider` if eligible |
| 5. Automatic | Registered descriptors | Sort by descending priority, descending contract version, then ascending provider ID |
| 6. Fallback | Consumer implementation | Use a supplied fallback, or report an unavailable provider |

Injection replaces descriptor resolution even if all injected entries fail their version check. It bypasses normal descriptor health and feature filters. Test doubles should model the required features explicitly.

For registered providers, the container rejects disabled entries, invalid channel versions, unsafe descriptor permissions where enforced, unhealthy transports, open circuits, range mismatches and missing features. Valid consumer, workspace and user ranges **all** constrain the version. A high priority cannot rescue an ineligible candidate.

## Read the trace

In the [isolated session](quickstart.md), try an intentionally stricter requirement. All bundled voice providers currently declare `0.1.0`.

```bash
node "$cli" explain voice-profile@0.1 --range '^0.1.1' --json
```

The command succeeds because it produced a report. Look for empty `winners`, `winningTier: "fallback"` and `version-mismatch` in `candidates`. In an application, use `port.explain()` so the trace includes the same required features and range as the real call.

## Override once, then test a shared preference

```bash
HARNESS_SPI_BIND_VOICE_PROFILE_V0_1=executive-bluf \
  node "$cli" explain voice-profile@0.1 --json
```

The winning tier is now `env`. The variable derives from the normalized uppercase contract stem and the compatibility channel, with punctuation converted to underscores.

Use a disposable workspace inside the temporary home for the next experiment.

```bash
node "$cli" bind voice-profile@0.1 executive-bluf \
  --scope workspace --workspace "$demo" --json
node "$cli" validate bindings "$demo/.harness-spi.json" \
  --scope workspace --json
node "$cli" explain voice-profile@0.1 --workspace "$demo" --json
node "$cli" bind voice-profile@0.1 auto \
  --scope workspace --workspace "$demo" --json
```

Expect `workspace` on the third command. The last command clears the provider preference. Workspace files should contain IDs and constraints. Keep executable paths and credentials out of them.

## Distinguish preferences from requirements

An unavailable preferred ID can yield to the next tier. If a specific implementation is mandatory, enforce that policy before dispatch and check the actual outcome. The `builtin` directive selects the fallback path. For a singleton, `disabled` returns an unavailable error. `fail-closed` prevents a fallback after a provider error, yet a configured fallback can still run when there is no winner.

For collections and pipelines, an environment list or binding `order` moves eligible entries to the front. Remaining eligible entries follow in automatic order. Use explicit exclusions to disable providers. An empty collection can succeed and an empty policy pipeline can allow a request. Review the [safety checklist](../workflows/security.md) and [practical recipes](../workflows/cookbook.md).
