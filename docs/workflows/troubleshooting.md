---
type: Playbook
title: "Troubleshoot a failed call"
description: "Separate lookup, selection, transport, schema and conformance failures using a small set of diagnostic commands."
status: stable
tags: [troubleshooting, errors, doctor, explain, transport, tck]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T16:39:00Z"
stale_after: "2027-06-12T16:39:00Z"
---

Start by identifying the failing layer. A catalog can resolve a definition while the local provider list is empty. A provider can pass a health check and still reject an operation.

## Check the installed files

From the installed plugin directory or source checkout, run `node scripts/harness-spi.mts --help`. It should print command usage before you configure a catalog or register a provider.

Older marketplace copies can fail with `ERR_MODULE_NOT_FOUND` before the CLI handles a command. Check for the catalog and server modules listed in `vendor.json` in the source checkout. The CLI and [messaging client](../reference/typescript-sdk.md#session-messaging) need these imports even when using a remote catalog. If files are missing, update the installed plugin or use the source checkout. The website and marketplace have separate release workflows.

For a working local setup, follow the [source quickstart](../getting-started/quickstart.md) and [connect the host](studio.md) to the absolute path of that checkout's entry point. Changing the catalog URL cannot repair an import error.

## Gather a trace

Use the [quickstart shell](../getting-started/quickstart.md) to establish a working baseline. In another checkout, set `cli=scripts/harness-spi.mts` and run the same read-only inspection commands with the environment and working directory of the failing caller.

```bash
node "$cli" config get --json
node "$cli" catalog discover --json
node "$cli" providers list --contract voice-profile@0.1 --json
node "$cli" explain voice-profile@0.1 --json
node "$cli" doctor --json
```

Check `spiHome`, the catalog source, `workspaceRoot`, winning tier, candidate reasons and health. Remove private paths and credentials before sharing reports. Review issues before using `doctor --prune`, which can remove stale entries.

## Match the symptom

| Symptom | Next step |
| --- | --- |
| `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` | Run the checkout's `.mts` entry point with Node.js 22.18 or later. Compile or bundle raw dependencies for distribution |
| Module missing at startup | Check that the source checkout includes `server/`, `catalog/` and `lib/`, including generated contract types |
| Contract or suite unavailable | Confirm the actual resolved URI, local mirror root, catalog mode, domain mapping and exact revision |
| No registered provider | Check `HARNESS_SPI_HOME` in both the registering and calling processes. Repeat the registration step |
| Valid capabilities but nothing synced | Inspect `skipped` in the [manifest dry run](provider.md). Add a descriptor file, entry point or concrete transport settings |
| Unexpected winner | Compare environment, workspace and user preferences. Use `port.explain()` with the real feature requirements |
| `version-mismatch` | Inspect candidate details for the conflicting range. Check all binding scopes and the consumer |
| `missing-feature` or `UNSUPPORTED_OP` | Verify the exact operation spelling and advertised features. Require the optional feature on the consumer port |
| `invalid-permissions` | Inspect owner, symlinks and write permissions. Recreate the trusted descriptor using the provider's registration command |
| `stale` or degraded transport | Verify the snapshot path, socket and executable. Check each fallback route independently |
| `circuit-open` | Diagnose prior failures, then allow the cooldown to expire. The breaker has process-local state |
| `TIMEOUT` | Check startup and operation latency. Confirm a response is flushed for every request |
| `SCHEMA_MISMATCH` | Check stdout for extra logging, match request IDs and validate the result shape against the exact revision |
| `ok: true` with unusable output | Read `validation.checked`, `validation.input.ok` and `validation.output.ok` where applicable. Inspect errors or stages for aggregate calls |
| A TCK test was skipped | Check its `whenFeature` predicate and the descriptor's advertised features. Confirm `contractVersion` and `tckVersion` agree |

## Isolate version and worker issues

```bash
node "$cli" semver check 0.1.0 '^0.1.0' --channel voice-profile@0.1 --json
node "$cli" contract versions voice-profile@0.1 --json
```

Look for `satisfies: true` and `channelMatch: true`. Check the actual version list too. Semantic compatibility alone does not guarantee the revision exists.

For a **trusted, repeatable** operation, compare cold and pooled behavior. This invocation runs the bundled provider with exec pooling disabled for one process.

```bash
HARNESS_SPI_EXEC_POOL=0 node "$cli" invoke voice-profile@0.1 \
  get-profile --params '{}' --json
```

If only pooled execution fails, check for a provider that waits for standard input to close, writes multiple replies for one request or retains state between calls. For MCP worker isolation, start a test server with `HARNESS_SPI_MCP_WORKER=0`. This uses a separate CLI process per call.

## Escalate with reproducible evidence

Record the software and Node versions, contract ID and revision, operation, selected tier, transport, error code and minimal synthetic input. Include the smallest failing check and expected behavior. For integrity failures, preserve the original lock and response hashes. See [security](security.md), [resolution](../getting-started/resolution.md) and [catalog operations](operations.md).
