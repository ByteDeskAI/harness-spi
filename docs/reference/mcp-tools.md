---
type: Reference
title: MCP tools and resources
description: "Methods, visibility, required arguments, enums, defaults and result handling for the Harness SPI Model Context Protocol server."
status: stable
tags: [reference, mcp, studio, tools, schemas, resources, json-rpc]
generated:
  by: "process:generate-reference"
  at: "2026-12-13T08:30:00Z"
stale_after: "2027-06-13T00:00:00Z"
---

Use the Model Context Protocol (MCP) server when a host needs to discover contracts, call the local runtime or display [Studio](../workflows/studio.md). The tool directory below comes from the same `tools/list` response a host receives.

## Connect over standard I/O

From a source checkout, run `node scripts/harness-spi.mts mcp`. A host launching from another directory needs the absolute path to the script. The host writes one JSON-RPC 2.0 object per line. Match replies by `id`. Messages without an ID receive no response.

Send each request after the previous reply. The initialized notification needs no reply.

```jsonl
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"example","version":"1.0.0"}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"spi_semver_check","arguments":{"version":"0.1.0","channel":"voice-profile@0.1","range":"^0.1.0"}}}
```

The server accepts protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26` and `2024-11-05`. It proposes the first for an unknown version. Check the negotiated value before continuing. The `ping` method returns an empty result object.

The last response includes these fields, with additional metadata omitted.

```json
{
  "id": 3,
  "result": {
    "structuredContent": {
      "ok": true,
      "satisfies": true,
      "channelMatch": true
    }
  }
}
```

To check a contract without executing an implementation, request a small projection. Read the result from `result.structuredContent.contract` and the resolved location from `result.structuredContent.meta.resolvedUri`.

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"spi_contract_get","arguments":{"contract":"voice-profile@0.1","fields":"id,version,cardinality"}}}
```

## Read resources

Use `resources/list` for direct resources and `resources/templates/list` for URI templates. Replace `{id}` with the catalog ID and send `resources/read`. Read the value from `result.contents[0].text`. Parse JSON only for the JSON resources.

```json
{"jsonrpc":"2.0","id":5,"method":"resources/read","params":{"uri":"spi://catalog/contracts/voice-profile@0.1"}}
```

- `ui://harness-spi/studio.html` serves [Studio](../workflows/studio.md) as `text/html;profile=mcp-app`. Build missing assets with `npm run build:studio`.
- `spi://catalog/discovery` returns configured catalog information.
- `spi://registry/providers` returns local registration details. Treat this as private machine data.
- `spi://catalog/contracts/{id}`, `spi://catalog/base-objects/{id}` and `spi://catalog/schemas/{id}` return contract, base object and schema documents through the CLI.

## Handle errors and side effects

First check for JSON-RPC `error`. Codes include `-32700` for malformed JSON, `-32600` for an invalid request, `-32601` for an unknown method, `-32602` for an unknown tool and `-32002` for an unknown resource. For tool calls, check `result.isError`, then inspect `result.structuredContent`. The text fallback is `result.content[0].text`. A successful outer call can wrap a failed nested operation. For example, inspect `structuredContent.tck.ok` on verification.

Tool arguments use snake case. Validate them against `tools/list` in the host before dispatch. The dispatcher forwards arguments to handlers without a general schema-validation pass. The app-only marker is visibility metadata. Enforce authorization independently. Confirm the workspace and registry before allowing writes. Never send publisher credentials through model prompts or log authentication results.

Tools and JSON resources call the [CLI](cli-and-mcp.md) through a reusable child process. Setting `HARNESS_SPI_MCP_WORKER=0` chooses one-shot execution. A CLI invocation defaults to a 30-second timeout. Before retrying a timed-out write, check whether the side effect has already occurred. The [HTTP API compatibility notes](http-api.md) also apply to the MCP tools for authentication and domain challenges.

## Tool directory

The server lists **60 tools**. There are 57 model-facing tools and 3 app-only tools. A Studio link means the tool advertises a UI resource. Every arguments object disallows additional properties. Pass `{}` when there are no arguments.

## Discovery and inspection

### spi_open_studio

**Model · Studio link** · Open Studio. The default tab is `explorer`. The result includes `catalog`, `providers`, `explain` and the focused contract.

- **Optional** — `tab` (`explorer` / `graph` / `playground` / `constructor` / `tck`), `contract` (string), `workspace` (string)

### spi_catalog_discover

**Model · Studio link** · Read the configured catalogs and their integrity status under `catalog`.

No arguments.

### spi_search

**Model · Studio link** · Find matching artifacts under `search`. Use `q` for text and combine it with facets.

- **Optional** — `q` (string), `kind` (`contract` / `base-object` / `pattern` / `schema` / `tck` / `template`), `cardinality` (`singleton` / `collection` / `pipeline` / `pubsub`), `transport` (`static` / `state` / `exec` / `ipc` / `hybrid` / `injected`), `lang` (`esm` / `ts` / `python` / `go` / `bash` / `json`), `feature` (string), `tag` (string), `trust` (`official` / `verified` / `community` / `local`), `status` (`stable` / `experimental` / `deprecated`), `namespace` (`core` / `org` / `domain` / `local`), `source_domain` (string), `offset` (integer), `max_tokens` (integer), `limit` (integer)

### spi_contract_resolve

**Model** · Resolve the contract, versions and conformance suite URIs for a reference.

- **Required** — `contract` (string)
- **Optional** — `version` (string), `range` (string)

### spi_contract_get

**Model · Studio link** · Read a contract. Use a comma-separated field list for a smaller result.

- **Required** — `contract` (string)
- **Optional** — `version` (string), `range` (string), `fields` (string)

### spi_contract_versions

**Model** · Inspect available immutable revisions and their publication status.

- **Required** — `contract` (string)

### spi_schemas_list

**Model** · List the canonical JSON Schemas.

No arguments.

### spi_schemas_get

**Model** · Read one schema, such as `wire-envelope`.

- **Required** — `id` (string)

### spi_patterns_list

**Model** · List the supported integration patterns.

No arguments.

### spi_patterns_get

**Model** · Inspect a pattern, such as `pipeline-middleware`.

- **Required** — `id` (string)

### spi_templates_list

**Model** · List construction templates.

No arguments.

### spi_templates_get

**Model** · Inspect a template by catalog ID.

- **Required** — `id` (string)

### spi_base_objects_list

**Model** · List reusable building blocks.

No arguments.

### spi_base_objects

**Model** · Retrieve one base object, optionally limiting languages or fields.

- **Required** — `id` (string)
- **Optional** — `lang` (string), `fields` (string)

## Authoring and generation

### spi_construct_plan

**Model · Studio link** · Preview a construction plan. Defaults to provider, ESM and exec. Use `python` for planning.

- **Required** — `contract` (string)
- **Optional** — `version` (string), `role` (`provider` / `consumer` / `extension-contributor` / `pipeline-guard`), `plugin_name` (string), `provider_id` (string), `lang` (`esm` / `ts` / `python` / `go` / `bash` / `json`), `transport` (`static` / `state` / `exec` / `ipc` / `hybrid`), `features` (string array)

### spi_codegen

**Model** · Write generated SDK and test files to a dedicated directory. Defaults to TypeScript. Use `py` for Python or `spi: false` to omit SPI integration files.

- **Required** — `contract` (string), `out` (string)
- **Optional** — `lang` (`ts` / `py` / `go` / `swift` / `bridge`), `version` (string), `range` (string), `package_name` (string), `provider_id` (string), `plugin_name` (string), `transport` (`exec` / `static` / `state` / `ipc` / `hybrid`), `spi` (boolean)

### spi_contract_init

**Model** · Write a draft contract, companion tests and README under the target directory.

- **Required** — `contract` (string)
- **Optional** — `version` (string), `name` (string), `cardinality` (`singleton` / `collection` / `pipeline`), `fail_mode` (`fail-open` / `fail-closed`), `summary` (string), `dir` (string)

### spi_contract_lint

**Model** · Check a draft for namespace, revision, schema and test coverage issues.

- **Required** — `path` (string)

### spi_contract_install_local

**Model** · Copy a local draft into user or workspace storage.

- **Required** — `dir` (string)
- **Optional** — `scope` (`user` / `workspace`), `workspace` (string)

### spi_contract_diff

**Model** · Compare a baseline against a candidate and review breaking changes before publishing.

- **Required** — `old_path` (string), `new_path` (string)

## Validation and reproducibility

### spi_contract_validate

**Model** · Validate a contract and its companion test suite.

- **Required** — `target` (string)
- **Optional** — `version` (string)

### spi_validate_descriptor

**Model** · Provide a file or an inline descriptor. Contract checking defaults to enabled.

- **Optional** — `file` (string), `descriptor` (object), `check_contract` (boolean)

### spi_validate_capabilities

**Model** · Check a directory or capabilities manifest against the referenced contracts.

- **Required** — `path` (string)
- **Optional** — `check_contracts` (boolean)

### spi_validate_envelope

**Model** · Provide a file or an inline envelope. Include the contract and operation for response validation.

- **Optional** — `file` (string), `envelope` (object), `kind` (`auto` / `request` / `response` / `event`), `contract` (string), `op` (string)

### spi_validate_bindings

**Model** · Check user or workspace bindings and version ranges.

- **Optional** — `file` (string), `scope` (`auto` / `user` / `workspace`), `workspace` (string)

### spi_validate_plugin

**Model** · Inspect a project. Enabling `run_tck` executes providers.

- **Required** — `dir` (string)
- **Optional** — `run_tck` (boolean)

### spi_semver_check

**Model** · Check version syntax. Inspect `satisfies` and `channelMatch` separately.

- **Required** — `version` (string)
- **Optional** — `range` (string), `channel` (string), `compare_to` (string), `ref` (string), `include_prerelease` (boolean)

### spi_lock_generate

**Model** · Write the workspace lockfile with contract and available suite digests.

- **Optional** — `contracts` (string array), `include_providers` (boolean), `workspace` (string)

### spi_lock_verify

**Model** · Compare the lockfile with resolved contract and suite bytes.

- **Optional** — `workspace` (string)

## Local runtime

### spi_providers_list

**Model · Studio link** · Inspect local registrations and health under `providers`.

- **Optional** — `contract` (string), `workspace` (string)

### spi_plugin_sync

**Model** · Synchronize runnable manifest entries. Set `dry_run` before using `prune`.

- **Optional** — `dir` (string), `prune` (boolean), `dry_run` (boolean)

### spi_explain

**Model · Studio link** · Inspect selection and rejection reasons under `explain`.

- **Optional** — `contract` (string), `contract_range` (string), `include_prerelease` (boolean), `cardinality` (`singleton` / `collection` / `pipeline`), `lockfile_mode` (`off` / `warn` / `strict`), `lockfile_path` (string), `workspace` (string)

### spi_bind

**Model** · Change user or workspace bindings. Use provider `auto` to unpin.

- **Required** — `contract` (string)
- **Optional** — `provider` (string), `contract_range` (string), `order` (string array), `disabled` (string array), `scope` (`user` / `workspace`), `workspace` (string)

### spi_invoke

**Model · Studio link** · Run an operation. Inspect `invocation.ok`, `invocation.output` and `invocation.validation`. Use provider `inline-mock` with `mock_result` for a fixture.

- **Required** — `contract` (string), `op` (string)
- **Optional** — `provider` (string), `params` (object), `mock_result` (JSON value), `cardinality` (`singleton` / `collection` / `pipeline`), `contract_range` (string), `policy` (string), `fail_mode` (`fail-open` / `fail-closed`), `validate_output` (boolean), `lockfile_mode` (`off` / `warn` / `strict`), `lockfile_path` (string), `workspace` (string)

### spi_compare_providers

**Model · Studio link** · Run candidates concurrently and read `comparison.runs`. Omit the list only when all registered implementations are safe to call.

- **Required** — `contract` (string), `op` (string)
- **Optional** — `providers` (string array), `params` (object), `mock_result` (JSON value), `contract_range` (string), `validate_output` (boolean), `workspace` (string)

### spi_tck_verify

**Model · Studio link** · Run a suite against a registration or descriptor. Check `tck.ok` and the suite revision, since a missing pinned suite can fall back to a floating one.

- **Required** — `contract` (string)
- **Optional** — `provider` (string), `contract_version` (string), `descriptor_path` (string), `strict_negative` (boolean), `run_composition` (boolean), `workspace` (string)

### spi_doctor

**Model** · Inspect local health and permissions. Pruning removes stale registrations.

- **Optional** — `prune` (boolean)

### spi_config_get

**Model** · Read the effective configuration and configuration file path.

No arguments.

### spi_config_catalog_add

**Model** · Register an HTTPS or file catalog. Name the environment variable that contains its token.

- **Required** — `id` (string), `source` (string)
- **Optional** — `priority` (integer), `domains` (string array), `scopes` (string array), `auth_token_env` (string)

### spi_config_cache_clear

**Model** · Remove locally cached catalog artifacts.

No arguments.

## Registry and publishing

### spi_registry_init

**Model** · Scaffold a registry source tree for a domain.

- **Required** — `domain` (string)
- **Optional** — `dir` (string), `registry_id` (string), `name` (string), `base_url` (string)

### spi_registry_build

**Model** · Compile a registry and optionally sign its integrity manifest.

- **Optional** — `dir` (string), `out` (string), `domain` (string), `sign` (boolean), `sign_key` (string)

### spi_registry_validate

**Model** · Check a built registry and verify integrity metadata.

- **Required** — `dir` (string)

### spi_registry_export_worker

**Model** · Write the files for a self-hosted Worker.

- **Required** — `out` (string)
- **Optional** — `domain` (string), `registry_id` (string), `name` (string), `base_url` (string)

### spi_auth_register

**Model** · Register a publisher and optionally save credentials. Prefer an environment variable over passing sensitive values in tool arguments.

- **Required** — `handle` (string)
- **Optional** — `github_token_env` (string), `oidc_jwt` (string), `registry` (string), `no_save` (boolean)

### spi_auth_domain_challenge

**Model** · Request a domain ownership challenge.

- **Required** — `domain` (string)
- **Optional** — `method` (`well-known` / `dns-txt`), `registry` (string)

### spi_auth_domain_verify

**Model** · Check the challenge after publishing its proof.

- **Required** — `domain` (string)
- **Optional** — `challenge_id` (string), `method` (`well-known` / `dns-txt`), `registry` (string)

### spi_auth_tokens

**Model** · Manage scoped tokens. Revocation requires `token_id`. Keep returned credentials out of transcripts.

- **Required** — `action` (`list` / `create` / `revoke`)
- **Optional** — `label` (string), `scopes` (string array), `expires_in_days` (integer), `token_id` (string), `registry` (string)

### spi_contract_publish

**Model** · Publish a revision to a writable registry. Specify the intended registry explicitly.

- **Required** — `dir` (string)
- **Optional** — `registry` (string), `token_env` (string)

### spi_contract_deprecate

**Model** · Mark a channel deprecated and optionally suggest a replacement.

- **Required** — `contract` (string), `reason` (string)
- **Optional** — `replacement` (string), `registry` (string), `token_env` (string)

### spi_contract_yank

**Model** · Withdraw an exact revision from normal selection.

- **Required** — `contract` (string), `version` (string)
- **Optional** — `reason` (string), `registry` (string), `token_env` (string)

### spi_providers_directory

**Model** · Query publisher claims. This returns directory metadata, separate from local health.

- **Optional** — `contract` (string), `trust` (string), `provider_id` (string), `tck_passed` (boolean), `registry` (string)

### spi_providers_attest

**Model** · Submit a publisher claim. Supply the implementation name and version for the Worker. The CLI defaults to a pass even when this tool receives false. Only use this tool for passing results.

- **Required** — `provider_id` (string), `contract_id` (string), `contract_version` (string)
- **Optional** — `plugin_name` (string), `plugin_version` (string), `repository_url` (string), `marketplace` (string), `tck_passed` (boolean), `checks_passed` (integer), `checks_total` (integer), `tck_sha256` (string), `summary` (string), `registry` (string), `token_env` (string)

### spi_federate_register

**Model** · Register an HTTPS discovery document with a registry.

- **Required** — `url` (string)
- **Optional** — `registry` (string)

### spi_federate_sync

**Model** · Request a fresh index of a registered domain.

- **Required** — `domain` (string)
- **Optional** — `registry` (string), `token_env` (string)

### spi_federate_unregister

**Model** · Remove a domain and its cached entries from the registry.

- **Required** — `domain` (string)
- **Optional** — `registry` (string), `token_env` (string)

### spi_feed

**Model** · Read registry change events.

- **Optional** — `registry` (string)

## Studio application calls

### spi_app_state

**App only** · Refresh the catalog, local providers and resolution trace.

- **Optional** — `contract` (string)

### spi_app_save_binding

**App only** · Persist a binding from the Studio interface.

- **Required** — `contract` (string)
- **Optional** — `provider` (string), `contract_range` (string), `order` (string array), `disabled` (string array), `scope` (`user` / `workspace`)

### spi_app_event_test

**App only** · Dispatch a synthetic event to local listeners.

- **Required** — `contract` (string)
- **Optional** — `type` (string), `subject` (string)
