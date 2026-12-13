---
type: Reference
title: CLI commands and MCP bridge
description: "Command syntax, flag meanings, environment variables, JSON examples, exit status and the boundary between the CLI and the Model Context Protocol server."
status: stable
tags: [reference, cli, mcp, validation, semver, tck, codegen, configuration]
generated:
  by: "process:harness-spi-reference"
  at: "2026-12-13T08:30:00Z"
stale_after: "2027-06-13T00:00:00Z"
---

The command line lets you inspect a contract, run local implementations, generate code and verify a workspace. The [MCP server](mcp-tools.md) translates tool calls into these same actions. Registry reads and writes use the [HTTP API](http-api.md).

## Run a command

Use Node.js 22.18 or newer from the root of a Harness SPI source checkout. Each command below follows `node scripts/harness-spi.mts`. In syntax summaries, angle brackets mark a value to supply and square brackets mark optional input. Use the [quickstart](../getting-started/quickstart.md) for a first run with the bundled examples.

```bash
node scripts/harness-spi.mts --help
node scripts/harness-spi.mts semver check 0.1.0 '^0.1.0' \
  --channel voice-profile@0.1 --json
```

This reports `validVersion`, `validRange`, `satisfies` and `channelMatch` as true. A syntactically valid version outside the range can still return `ok: true`. Check the individual decisions before accepting a revision.

- Put positional arguments first. The parser accepts `--key value` and `--key=value`. A bare flag can consume a following positional argument.
- Use presence flags without a value. Omit a flag to disable it. The string `false` is truthy for presence flags. Repeating a key keeps its last value.
- Quote ranges and JSON in the shell. Use one comma-separated value for lists. Unknown flags can be silently ignored.
- Actions print JSON to standard output by default. `--json` is accepted. Results with `ok: false` exit with status 1. Thrown errors also exit with 1 and print an error object to standard error. Inspect both streams.
- Use `help`, `-h` or `--help` alone for usage. Appending `--help` to a command can still execute it.

## Find a contract or artifact

For offline examples, build the catalog in a fresh checkout. The build replaces `dist/catalog`. Keep the same terminal for the remaining examples.

```bash
npm run build:catalog
export HARNESS_SPI_CATALOG_DIR="$PWD/dist/catalog"
demo=$(mktemp -d) || exit 1
export HARNESS_SPI_HOME="$demo"
cli=scripts/harness-spi.mts
node "$cli" search voice --kind contract --limit 3 --json
node "$cli" contract resolve voice-profile@0.1 --version 0.1.0
node "$cli" contract get voice-profile@0.1 --fields id,version,cardinality
```

The search returns a matching item in `results`. Resolution shows where the contract and test suite live. Retrieval returns `contract` and `meta`, including the source URI and digest. The contract projection in this example is shown below.

```json
{
  "id": "voice-profile@0.1",
  "spiVersion": "0.2",
  "version": "0.1.0",
  "cardinality": "singleton"
}
```

| Command | Input and effect |
| --- | --- |
| `catalog discover` | Read catalog metadata, available artifacts and integrity information. |
| `search [query]` | Supply text positionally or with `--q`. Omit text to browse by facet. |
| `schemas list` and `schemas get <id>` | Find the JSON Schema for a descriptor, binding, manifest or envelope. |
| `patterns list` and `patterns get <id>` | Read architectural guidance. |
| `templates list` and `templates get <id>` | Read role-specific construction templates. |
| `base-objects list` and `base-objects get <id>` | Inspect reusable code. Narrow the result with `--lang` and `--fields`. |
| `contract resolve <ref>` | Inspect authority and URI selection. Choose `--version` or `--range`. |
| `contract get <ref>` | Fetch the document, optionally using `--version`, `--range` or `--fields`. |
| `contract versions <ref>` | Inspect immutable revisions published for a channel. |
| `feed` | Fetch registry changes. Target a particular origin with `--registry`. |

Each artifact `get` also accepts `--id`. Contract lookup accepts `--contract` or `--uri` in place of the positional reference. References can name a channel, a revision, a supported SPI URI, an HTTPS document or a local file URI. See [contracts and registry](contracts-and-registry.md) for the distinction between channels and revisions.

Search accepts `--kind`, `--cardinality`, `--lang`, `--transport`, `--feature`, `--tag`, `--trust`, `--status`, `--namespace` and `--source-domain`. Use `--limit` for page size, `--offset` for position and `--max-tokens` for an estimated budget. Follow `nextOffset` while `hasMore` is true. For complete enumeration use the relevant index without a token budget.

## Test a call without installing a provider

This intentionally incomplete fixture demonstrates why execution and validation are separate checks.

```bash
node "$cli" invoke voice-profile@0.1 transform-text \
  --provider inline-mock \
  --params '{"text":"Use this."}' \
  --mock-json '{"transformedText":"Use this."}' --json
```

The injected operation succeeds. The response fails validation because `profileId`, `standard`, `originalText`, `appliedRules` and `metrics` are missing. The relevant fields are shown below.

```json
{
  "ok": true,
  "tier": "injected",
  "validation": {
    "checked": true,
    "input": { "ok": true },
    "output": { "ok": false }
  }
}
```

| Command | Options and result |
| --- | --- |
| `invoke <ref> <op>` | Supply `--params` as a JSON object. Choose `--provider auto`, a registered ID, or `inline-mock` with `--mock-json`. Optionally enforce `harness-spi.lock.json` via `--lockfile-mode off\|warn\|strict` and `--lockfile <file>`. Review `provider`, `tier`, `transport`, `output`, `error` and `validation`. |
| `compare <ref> <op>` | Use `--providers` for a comma-separated list, `--params` for shared JSON and `--mock-json` for a fixture. Omission of the list can execute every registered candidate. Inspect `runs` against `baselineProvider` and check `summary.failed`. |
| `verify <ref> [provider]` | Run the Technology Compatibility Kit (TCK), including `negative[]` error checks and `compositionChecks[]` (`pipeline-fail-fast-deny`, `pipeline-fail-closed`, `collection-isolation`). Supply `--descriptor` for a file or `--provider` for an ID. Pin with `--contract-version` or `--version`, enforce optional negative cases with `--strict-negative`, or skip composition checks with `--no-composition`. |
| `events test <contract>` | Supply `--type`, `--subject` and `--data` as appropriate. This dispatches to local subscriptions and can run handlers. |

All four accept `--contract` in place of the first positional argument. Invoke and compare accept `--op`, `--range` (also `--contract-range`), `--workspace` and `--no-validate-output`. Verify accepts `--workspace`. For automatic invocation, `--cardinality` selects `singleton`, `collection` or `pipeline`. Use `--policy` and `--fail-mode` for pipelines. An explicit provider runs that descriptor directly.

Invocation checks schemas **after execution** when the spec is available. Disabling validation skips both input and output checks. Merged collection outputs skip single-response validation. Compare runs candidates concurrently without persisting a binding. Each call can have side effects. Its top-level `ok` requires just one successful run, and `allSchemaValid` can include unchecked results. Require each expected `run.ok` and `run.schemaValid` to be true if conformance matters.

## Inspect local providers and routing

| Command | Purpose |
| --- | --- |
| `providers list [contract]` | Inspect registration, transport, permissions and health. Accepts `--contract` and `--workspace`. |
| `providers register --file <path>` | Write a local descriptor. A positional file or `--json-input` is also accepted. Review the descriptor and executable first. |
| `providers unregister <contract> <provider>` | Remove a registration. Named forms are `--contract` and `--provider`. |
| `providers sync-plugin [dir]` | Read `capabilities.json`. Supports `--dir`, `--path`, `--workspace`, `--dry-run` and `--prune`. Preview pruning before applying it. A list of supported transports alone cannot create a runnable descriptor. |
| `explain [contract]` | Review `traces` and skipped candidates. Supports `--contract`, `--range`, `--include-prerelease`, `--cardinality`, `--lockfile-mode off\|warn\|strict`, `--lockfile <file>` and `--workspace`. |
| `bind <contract> [provider]` | Save a provider ID or choose `builtin`, `disabled` or `auto`. Supports `--contract`, `--provider`, `--range`, `--order`, `--disabled`, `--mode`, `--fail-mode`, `--scope` and `--workspace`. |
| `doctor` | Inspect `issues`, `sockets` and cached catalogs. Warnings can coexist with `ok: true`. Adding `--prune` deletes descriptors reported as unhealthy. |

Both explain and bind accept `--contract-range` as an alias for `--range`. Use `--range auto` on bind to clear a range. For multiple providers, `--order` and `--disabled` take comma-separated IDs. Binding changes default to user scope, which also saves `--mode` for cardinality and `--fail-mode` for `fail-open` or `fail-closed`. For a repository specify `--scope workspace --workspace <dir>`. Workspace bindings save preferences, ranges, ordering and disabled IDs. Read [resolution](../getting-started/resolution.md) and [security](../workflows/security.md) before changing shared policy.

## Validate data and compatibility

| Command | Input |
| --- | --- |
| `contract validate <target>` or `validate contract <target>` | File, directory, ID or URI and optional `--version`. Named forms are `--target`, `--contract`, `--uri`, `--dir` or `--file`. |
| `validate descriptor [file]` | Use `--file` or `--json-input`. Use `--no-contract-check` only when skipping the contract cross-check is intentional. |
| `validate capabilities [path]` | Supply a file or directory via `--path`, `--dir` or `--file`. Defaults to the current directory. Supports `--no-contract-check`. |
| `validate envelope [file]` | Use `--file` or `--json-input`. Set `--kind` to `auto`, `request`, `response` or `event`. Pass `--contract` and `--op` to associate a response with its operation. |
| `validate bindings [file]` | Supports `--file`, `--scope` (auto, user, workspace) and `--workspace`. |
| `validate plugin [dir]` | Defaults to the current directory. Supports `--dir` and `--run-tck`. The latter executes live tests. |
| `semver check <version> [range]` | Supports `--version`, `--range`, `--channel`, `--compare-to`, `--ref` and `--include-prerelease`. Use `parsedRef` to inspect reference parsing. |

## Plan, generate and lock

```bash
node "$cli" construct plan --contract voice-profile@0.1 \
  --role consumer --lang ts --json
node "$cli" codegen voice-profile@0.1 --lang ts \
  --out "$HARNESS_SPI_HOME/sdk" --json
node "$cli" lock generate --contracts voice-profile@0.1.0 \
  --workspace "$HARNESS_SPI_HOME" --json
node "$cli" lock verify --workspace "$HARNESS_SPI_HOME" --json
```

The first command returns a plan. Code generation writes files and returns `files`, `outDir` and `diagnostics`. Verification should list `voice-profile@0.1` in `verified` with empty `missing` and `mismatches` arrays. A file-based lock can contain machine-specific absolute URIs. Use portable sources for a shared lockfile.

- `construct plan --contract <ref>` also accepts a positional reference. Choose `--role` from `provider`, `consumer`, `extension-contributor` or `pipeline-guard`. Options include `--version`, `--plugin-name`, `--provider-id`, `--lang`, `--transport` and `--features`. Defaults are provider, ESM and exec.
- `codegen <ref>` also accepts `--contract` or `--uri`. Select `--lang ts`, `py`, `go` or `bridge`. Options include `--out` (alias `--dir`), `--version`, `--range`, `--package-name`, `--provider-id`, `--plugin-name`, `--transport` and `--no-spi`. The final flag omits SPI integration files. Always choose a dedicated output directory because generation can replace files. See [language examples](../workflows/codegen.md).
- `codegen add-target <lang>` scaffolds a compiler target. `codegen verify-target <lang>` checks it. Both accept `--lang` and `--out` (alias `--dir`). Set the output explicitly to keep scaffolding out of the compiler source directory.
- `lock generate` reads workspace bindings and recommendations or takes explicit comma-separated `--contracts`. Supply a channel like `voice-profile@0.1` **or** a complete revision like `voice-profile@0.1.0`. Use only one version suffix. Pass `--include-providers` to also pin registered provider contract versions and local entrypoint SHA-256 digests.
- `lock verify` compares resolved bytes with the stored contract, optional TCK, and pinned provider entrypoint digests. Both lock commands take `--workspace` and `--file`. The default filename is `harness-spi.lock.json`. Set `HARNESS_SPI_LOCKFILE_MODE=warn|strict` or pass `--lockfile-mode` on `explain` and `invoke` to enforce lockfiles at runtime.

## Author, install and publish

| Command | Behavior and options |
| --- | --- |
| `contract init <id>` | Write a draft. Supports `--contract`, `--version`, `--name`, `--summary`, `--cardinality`, `--fail-mode` and `--dir`. |
| `contract lint <target>` | Inspect draft quality using a path or URI. Named forms are `--dir`, `--file` or `--target`. |
| `contract diff <old> <new>` | Inspect compatibility changes. Named forms are `--old` and `--new`. |
| `contract install-local <path>` | Install a draft from `--dir` or `--file`. Options include `--scope user` or `--scope workspace` and `--workspace`. |
| `contract publish <dir>` | Validate and submit a revision. Accepts `--dir`. |
| `contract deprecate <id>` | Record `--reason` and optional `--replacement`. Accepts `--contract`. |
| `contract yank <id> <version>` | Withdraw a revision. Accepts `--contract`, `--version` and `--reason`. |
| `contract delete <id>` | Archive a channel on the Worker. Accepts `--contract`. Check ownership, backups and downstream consumers first. Previously published bytes can remain retrievable. |

For remote contract mutations, authentication, federation and attestations, explicitly choose `--registry <origin>` and `--token-env <variable-name>`. The token variable defaults to `HARNESS_SPI_TOKEN`. When empty, the CLI can use credentials stored for the origin. Without an explicit target, registry selection can fall through `HARNESS_SPI_REGISTRY_URL` and `HARNESS_SPI_CATALOG_URL` to the public registry. **Setting a local catalog directory alone does not redirect writes.** See [publishing](../workflows/authoring-and-publishing.md) and the [HTTP reference](http-api.md).

## Registry, identity and federation

| Command | Options |
| --- | --- |
| `registry init --domain <domain>` | Scaffold a source directory. Specify `--dir` or supply the directory positionally. |
| `registry build [dir]` | Compile a source tree. Supports `--dir`, `--out`, `--sign`, `--sign-key` and `--kid`. With `--sign` alone, each run creates a fresh key. Use a protected signing key file for a stable identity. |
| `registry validate [dir]` | Verify the built directory. Accepts `--dir`. |
| `registry export-worker` | Write a Worker template into `--out` or a positional directory. |
| `auth register <@handle>` | Accepts `--handle`, `--github-token-env` (default `GITHUB_TOKEN`), `--oidc-jwt`, `--label` and `--no-save`. Prefer environment references. Inline secrets can appear in process lists. |
| `auth domain-challenge <domain>` | Request proof with `--method well-known` or `--method dns-txt`. Accepts `--domain`. |
| `auth domain-verify <domain>` | Confirm proof with `--domain`, `--challenge-id` and `--method` as needed. |
| `auth token-create` | Accepts `--label`, comma-separated `--scopes` and `--expires-in-days`. Treat output as secret. |
| `auth token-list` | List token metadata. |
| `auth token-revoke <id>` | Revoke a token using its ID. Supports `--id` and `--token-id`. |
| `federate register <url>` | Supply an HTTPS discovery URL, also accepted via `--url`. |
| `federate sync <domain>` | Request a fresh index. Accepts `--domain`. |
| `federate unregister <domain>` | Remove a domain and its indexed content. Accepts `--domain`. |
| `providers directory [contract]` | Query publisher claims using `--contract`, `--trust`, `--provider-id`, `--tck-passed` and `--registry`. |
| `providers attest` | Submit a claim with `--provider-id`, `--contract-id`, `--contract-version`, `--plugin-name` and `--plugin-version`. Include evidence only after a passing run. |

Registry initialization, build and export accept `--domain`, `--registry-id`, `--name` and `--base-url`. Build and export accept `--out-dir` as an alias for `--out`.

For Worker registration, use `--github-token-env`. The current CLI and Worker disagree on the OIDC field name and some domain challenge and token response fields. Consult the [HTTP compatibility notes](http-api.md) before automating those operations. Both registration and token creation can print secrets.

Attest also accepts the provider and contract as positional arguments, `--contract` and `--version` as aliases, plus `--repo` or `--repository-url`, `--marketplace`, `--tck-passed`, `--checks-passed`, `--checks-total`, `--tck-sha256` and `--summary`. In this CLI the TCK claim defaults to true. Supplying `--tck-passed=false` still produces a passing claim. Do not use this command for failed or unverified results.

## Settings and process modes

- `config get` prints the configuration and its location. `config mode <mode>` accepts `--mode` and the values `http-with-cache`, `http-only` or `local-only`.
- `config catalog-add --id <id> --source <uri>` also accepts positional ID and source. Additional options include `--priority` (default 200), `--domains`, `--scopes`, `--auth-token-env` and `--no-verify-integrity`. Keep verification enabled. `config catalog-remove <id>` accepts `--id`. `config cache-clear` deletes the artifact cache.
- `serve` starts the [local HTTP catalog](http-api.md) on `--host 127.0.0.1 --port 4173` by default. It accepts `--catalog-dir`, `--writable`, `--data-dir` and `--admin-token-env` (default `HARNESS_SPI_ADMIN_TOKEN`).
- `mcp` starts the [MCP server](mcp-tools.md). It runs CLI actions in a child process. JSON resources follow the same path, while Studio HTML is a bundled asset.
- `worker-stdio` accepts one internal request per line with `id`, `argv` and optional `cwd`, `envDelta` and `unsetEnv`. Replies carry the same `id`, `ok`, `exitCode` and a `result` or `error`. Keep this process local to a trusted caller.

```bash
printf '%s\n' '{"id":"s1","argv":["semver","check","0.1.0","^0.1.0"]}' \
  | node "$cli" worker-stdio
```

## Environment variables

| Variable | Effect |
| --- | --- |
| `HARNESS_SPI_HOME` | Override the configuration directory. Otherwise SPI uses `XDG_CONFIG_HOME/harness-spi`, then on Windows `LOCALAPPDATA/harness-spi`, then `~/.config/harness-spi`. |
| `HARNESS_SPI_CATALOG_DIR` | Select a built catalog root with a discovery manifest. |
| `HARNESS_SPI_CATALOG_URL` | Add a remote discovery URL. Plain HTTP is restricted to loopback catalogs. |
| `HARNESS_SPI_DOMAIN_MAP` | Supply JSON domain resolver overrides. |
| `HARNESS_SPI_SKIP_INTEGRITY` | A value of `1` disables some remote integrity checks. Leave unset for normal use. |
| `HARNESS_SPI_REGISTRY_URL` and `HARNESS_SPI_TOKEN` | Select a registry and supply its bearer token for authenticated actions. |
| `HARNESS_SPI_BIND_VOICE_PROFILE_V0_1` | Example override for `voice-profile@0.1`. SPI uppercases the normalized channel name and replaces epoch dots with underscores. |
| `HARNESS_SPI_EXEC_POOL` and `HARNESS_SPI_MCP_WORKER` | Set the respective value to `0` to disable process reuse for exec providers or the MCP CLI worker. |
| `HARNESS_SPI_STUDIO_HTML` | Override the Studio asset path with a trusted local file. |

The examples above leave the temporary home and generated SDK available for inspection. Close the test terminal or unset the overrides when finished. Review any files before sharing them, especially local paths, credentials and registration details.
