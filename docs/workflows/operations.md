---
type: Playbook
title: "Operate a catalog and verify locks"
description: "Build a local mirror, configure scoped discovery, verify contract hashes and review self-hosting, migration and rollback."
status: stable
tags: [operations, lockfile, mirror, offline, self-host, registry, deployment]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-12T15:00:00Z"
stale_after: "2027-06-12T00:00:00Z"
---

Choose a read-only mirror when teams need the same definitions, a writable service for private publishing, or a hosted registry for shared discovery. A local container can invoke an already registered provider independently of these services.

## Inspect the active catalog

In the [quickstart shell](../getting-started/quickstart.md), verify the selected source before making changes.

```bash
node "$cli" config get --json
node "$cli" catalog discover --json
node "$cli" contract versions voice-profile@0.1 --json
```

Expect `env-local`, a `file:` source under `dist/catalog` and revision `0.1.0`. `HARNESS_SPI_CATALOG_DIR` selects a mirror directory. `HARNESS_SPI_CATALOG_URL` points to a discovery document. Explicit domain and namespace mappings can take precedence, so check the resolved URI. In a real deployment, guard the configuration file and review mapping changes.

| Catalog mode | Behavior |
| --- | --- |
| `http-with-cache` | Fetch and cache eligible documents. Revalidate with ETags when available |
| `http-only` | Avoid HTTP cache reuse |
| `local-only` | Use local files or previously cached documents. Missing copies can fail |

To rehearse offline operation, run `node "$cli" config mode local-only --json`, repeat discovery and restore `node "$cli" config mode http-with-cache --json`. The mode controls catalog reads. Isolate network access separately when a workload must stay offline.

## Pin and verify bytes

```bash
node "$cli" lock generate --contracts voice-profile@0.1.0 \
  --workspace "$demo" --json
node "$cli" lock verify --workspace "$demo" --json
```

Inspect `$demo/harness-spi.lock.json`. Each entry records a concrete version, resolved URI and contract SHA-256. Check for the TCK URL and digest as well. Expect `voice-profile@0.1` in `verified` with empty `mismatches` and `missing` arrays.

For a shared build, use stable locations available to every runner. Locks from this session contain absolute paths into the local checkout. Review lock changes before accepting new revisions. A mismatch calls for comparing the expected origin, file and release record before regeneration. Verify executable provenance separately.

## Serve a read-only mirror

```bash
node "$cli" serve --host 127.0.0.1 --port 14173 \
  --catalog-dir "$PWD/dist/catalog"
```

In another terminal, run `curl -fsS http://127.0.0.1:14173/.well-known/harness-spi.json`. Check the registry ID, catalog version and endpoint list. Press Ctrl+C in the serving terminal to stop it. The [publishing walkthrough](authoring-and-publishing.md) includes a separate writable rehearsal with an isolated data directory and credential.

## Build a domain catalog

The sample uses a reserved documentation domain and local files. Validate the **built output**.

```bash
node "$cli" registry init --domain example.org --dir "$demo/registry" --json
node "$cli" registry build "$demo/registry" --json
node "$cli" registry validate "$demo/registry/dist" --json
```

The sample creates `registry.json` and one example contract and TCK. Expect one contract and one version checked. An unsigned sample can pass file integrity checks with `signatureVerified: null`. For signed builds, use `registry build` with `--sign`, `--sign-key` and `--kid`, protect the private key and distribute trusted verification keys separately.

Test discovery using a domain mapping. Keep the temporary SPI home active for these configuration changes.

```bash
node "$cli" config catalog-add --id sample \
  --source "file://$demo/registry/dist/.well-known/harness-spi.json" \
  --domains example.org --priority 50 --json
node "$cli" contract resolve example.org/example@1 --json
node "$cli" config catalog-remove sample --json
```

Look for `locationKind: "local-domain-mirror"`. A deployment can similarly use `--scopes` to restrict an organization prefix and `--auth-token-env` to reference a credential by environment variable name.

## Hosted service checklist

| Area | Verify before rollout |
| --- | --- |
| Static catalog | Publish the generated directory with its hidden `.well-known` path, versioned files, integrity manifest, TCK and search index |
| Writable Node service | Use a separate persistent `--data-dir`, restrict writes with credentials, terminate TLS and test backups and restores. The Node service supports a subset of hosted routes |
| Cloudflare Worker | Review custom domain, `REGISTRY_BASE_URL` and every binding in `site/wrangler.jsonc`. Replace project resource identifiers with deployment-specific values |
| Storage | Back up D1 metadata and R2 artifacts together. Apply `site/migrations/` to the intended database. The repository's D1 name is `harness-spi-registry-db` |
| Search | Verify D1 lexical results first, then Vectorize indexing, embedding model compatibility and hybrid retrieval |
| Secrets and signatures | Keep administrator and signing credentials in the deployment secret store. Inspect `capabilities.ed25519Signing` and verify signatures against a trusted key |
| Seeding | Set `HARNESS_SPI_SEED_URL` explicitly and verify the target and version. `site/scripts/seed-registry.mjs` defaults to the public service and writes with `REGISTRY_ADMIN_TOKEN` |

For the companion website, run `npm --prefix site run validate:deploy` and `npm --prefix site run build` with site dependencies available. A successful static build validates a different layer from registry migrations and remote bindings. Verify discovery, contract and suite retrieval, search and a representative locked consumer in staging.

## Recovery and upgrade

Keep immutable revisions accessible during a rollback. Restore metadata and artifacts from a consistent snapshot, rebuild derived indexes and compare the restored digests with a known-good lock. Test conformance against the restored suite. Reapply publishing credentials only after verifying the target. For application upgrades, review the compatibility report, regenerate SDKs, run old and new consumer tests, then intentionally refresh the lock.

See [the HTTP API](../reference/http-api.md), [troubleshooting](troubleshooting.md), [security](security.md) and [contract lifecycle](authoring-and-publishing.md).
