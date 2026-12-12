---
type: Guide
title: "Author, version and publish a contract"
description: "Start a contract draft, inspect its compatibility report, test a private publish on loopback and plan a release or federation."
status: stable
tags: [contract, authoring, publish, federation, lifecycle, semver]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T22:18:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Create a contract when callers need a distinct promise that no existing contract describes. If only the implementation is different, start with [a provider](provider.md). A useful contract documents success, failure, compatibility and how to verify each requirement.

## 1. Choose a namespace

| Form | Intended owner |
| --- | --- |
| `voice-profile@0.1` | Core maintainers |
| `@example/voice-draft@1` | A publisher authorized for that organization prefix |
| `example.org/voice-draft@1` | A domain owner with a catalog or verified prefix |
| `local/voice-draft@1` | Private local author, excluded from public publishing |

The example organization and domain are illustrative. Use the [temporary quickstart shell](../getting-started/quickstart.md) throughout. The exercise stays on your machine.

## 2. Scaffold a draft

```bash
node "$cli" contract init @example/voice-draft@1 \
  --cardinality singleton --dir "$demo/draft" --json
draft="$demo/draft/@example__voice-draft@1"
cp "$draft/contract.json" "$demo/baseline.json"
```

The generated folder contains `contract.json`, `tck.json` and a README. The folder name retains the leading `@` and replaces the slash with two underscores.

Start with the generated `query` operation. Before sharing a real contract, describe the operation's inputs, required fields, result schema, errors and side effects. Choose a cardinality and failure policy. Separate required features from optional capabilities. Include realistic test cases for valid requests, invalid parameters and unsupported operations. Add checks for each optional feature behind its feature predicate.

## 3. Validate and compare

```bash
node "$cli" contract lint "$draft" --json
node "$cli" contract validate "$draft" --json
node "$cli" contract diff "$demo/baseline.json" "$draft/contract.json" --json
node "$cli" contract install-local "$draft" --scope user --json
```

An unchanged baseline reports `requiredBump: "none"`. Edit the draft and rerun the checks. Review `breaking`, `minor`, `patch` and `versionCompliant`. Use the previous published definition as your baseline for a real release. A semantic change can break a caller even when the shape is unchanged. Test existing consumers as well as new providers.

Keep the contract and TCK versions aligned. For a breaking change on `@1`, move to a new major channel. Before 1.0.0 a breaking change needs a new minor channel. Keep the old channel available during migration. `install-local` writes a specification and suite to the temporary home. You still need to register a provider to invoke it.

## 4. Rehearse a publication locally

This optional exercise creates a disposable, writable registry on loopback. It requires an unused port 14174, curl and a clean copy of the draft. The subshell generates a temporary admin credential, checks the server process and stops it on exit. Keep the explicit local destination in place.

```bash
(
  set -eu
  export HARNESS_SPI_ADMIN_TOKEN
  HARNESS_SPI_ADMIN_TOKEN=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
  node "$cli" serve --writable --host 127.0.0.1 --port 14174 \
    --data-dir "$demo/writable" --admin-token-env HARNESS_SPI_ADMIN_TOKEN &
  server_pid=$!
  trap 'kill "$server_pid" 2>/dev/null || true' EXIT
  sleep 1
  kill -0 "$server_pid"
  curl -fsS http://127.0.0.1:14174/.well-known/harness-spi.json
  node "$cli" contract publish "$draft" \
    --registry http://127.0.0.1:14174 --token-env HARNESS_SPI_ADMIN_TOKEN --json
  curl -fsS http://127.0.0.1:14174/v0.1/contracts/index.json
)
```

The first successful publication returns status **201** with an immutable revision URL and a floating channel URL. Check the returned registry origin and hash. For a correction, publish a new revision. Preserve the existing bytes for consumers that pinned them.

## 5. Plan a shared release

1. Verify the target registry's HTTPS origin, identity and advertised capabilities. A discovery mirror in `HARNESS_SPI_CATALOG_DIR` does **not** direct publish requests. Always pass the intended `--registry`.
2. Establish ownership. An authorized publisher can use `auth register @my-org --github-token-env GITHUB_TOKEN --registry <origin>`. This sends the GitHub credential to the registry and can return a new bearer token. Use only a trusted service and a private terminal. The CLI saves credentials by default unless `--no-save` is set.
3. Use a scoped publishing credential. Review `auth token-list` and rotate with `auth token-create` and `auth token-revoke`. For domain ownership, follow the target's well-known file or DNS TXT challenge instructions.
4. Lint, validate, compare and run provider checks. Publish a reviewed directory with `contract publish <directory> --registry <origin> --token-env HARNESS_SPI_TOKEN`. Verify the immutable URL, digest and TCK before updating consumer locks.
5. To retire a channel, use `contract deprecate` with a reason and replacement. Reserve `contract yank` for a revision that should be withdrawn. Test the effect on pinned consumers before changing availability.

## Federation

A domain can host its definitions directly. Build and validate a catalog using [the operations guide](operations.md), serve it over HTTPS and review `/.well-known/harness-spi.json`. Use `federate register <well-known-URL> --registry <origin>` only when the domain and its metadata are intended to be shared. Check the index after `federate sync`. For a private deployment, configure a scoped catalog locally and omit federation.

See [the registry reference](../reference/contracts-and-registry.md), [HTTP routes and permissions](../reference/http-api.md) and [security checklist](security.md) for verification and trust decisions.

## Reviewed contributions

Check [contribution discovery](../reference/http-api.md#contribution-discovery) first. For the hosted registry, propose a contract such as `@helms-ai/community-example@1` and its TCK via a pull request to [the community repository](https://github.com/Helms-AI/harness-spi-community). Use a new version directory for every change. Do not include credentials, implementation code or private examples.

After review and merge, the main workflow authenticates with a short-lived GitHub identity scoped to the registry's community audience. The registry checks the repository ID, branch, workflow and event. It applies its normal lint, compatibility and immutability checks. Accepted versions retain community trust. Ordinary publisher tokens cannot write under this prefix.
