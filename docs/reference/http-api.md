---
type: Reference
title: Registry HTTP API
description: "Registry routes, query parameters, revisions, integrity checks, publisher permissions, error handling and differences between the edge Worker and local server."
status: stable
tags: [reference, http, registry, api, discovery, search, integrity, publishing]
generated:
  by: "process:harness-spi-reference"
  at: "2026-12-13T21:00:00Z"
stale_after: "2027-06-13T21:00:00Z"
---

The registry distributes **definitions and verification material**. To execute an operation, use the [CLI](cli-and-mcp.md), [TypeScript client](typescript-sdk.md) or [MCP server](mcp-tools.md) in the calling environment. A registry request does not run a local provider.

## Try a local catalog

From a fresh source checkout with Node.js 22.18 or newer, run the following in one terminal. The build replaces `dist/catalog`. The server defaults to read-only mode.

```bash
npm run build:catalog
node scripts/harness-spi.mts serve --host 127.0.0.1 --port 14173
```

In a second terminal, fetch the discovery document, a search result and a projected contract. Stop the local server with Ctrl+C when done.

```bash
base=http://127.0.0.1:14173
curl -fsS "$base/.well-known/harness-spi.json"
curl -fsS "$base/v0.1/search?q=voice&kind=contract&limit=3"
curl -fsS "$base/v0.1/contracts/voice-profile@0.1.json?fields=id,version,cardinality"
```

The search includes `voice-profile@0.1`. The last request returns the projected JSON object below. The `v0.1` URL prefix, `spiVersion`, contract channel and exact contract version each have a different purpose.

```json
{
  "id": "voice-profile@0.1",
  "spiVersion": "0.2",
  "version": "0.1.0",
  "cardinality": "singleton"
}
```

## Discover an API surface

For the hosted registry, start at [the discovery manifest](https://harness-spi.helms.ai/.well-known/harness-spi.json). Resolve relative artifact URLs against the chosen registry origin. Check the target before sending credentials. Read `endpoints`, `capabilities` and `integrity` on each deployment. The following tables describe the Harness SPI Worker. Self-hosted variants can implement fewer routes.

| Read route | Response |
| --- | --- |
| `GET /.well-known/harness-spi.json` | Registry identity, catalog and protocol versions, artifact endpoints and capabilities. |
| `GET /openapi.json` | A machine-readable selection of routes. Its coverage depends on the seeded document and can omit authenticated actions. |
| `GET /llms.txt` and `GET /llms-full.txt` | Website documentation index and full text for agents. Use the registry manifest for current API capabilities. |
| `GET /v0.1/spec.json` and `GET /v0.1/spec.md` | Specification artifacts when present in the catalog. |
| `GET /v0.1/{section}/index.json` | `count` and `items` for `contracts`, `base-objects`, `patterns`, `templates`, `schemas` and `tck`. Use each returned `url` verbatim. |
| `GET /v0.1/chunks/index.json` | `chunks` with URLs, digests, tags, trust and token estimates. |
| `GET /v0.1/feed.json` | Up to 50 recent registry change events, newest first. |

Use `HEAD` for artifact headers and `OPTIONS` for browser preflight. On the Worker, preflight returns 204. For cacheable representations retain the `ETag`, send it as `If-None-Match` on a later request and reuse the cached response on 304. Cache the JSON and Markdown variants separately.

## Find artifacts

`GET /v0.1/search` accepts the following query parameters.

| Parameter | Effect |
| --- | --- |
| `q` | Text query. Omitting it selects facet browsing. |
| `kind` | One of `contract`, `base-object`, `pattern`, `schema`, `template` or `tck`. |
| `cardinality`, `transport`, `lang` | Filter by integration model, transport and implementation language. |
| `feature`, `tag` | Match a single declared feature or tag. |
| `trust`, `status`, `namespace`, `sourceDomain` | Filter catalog origin and publication state. |
| `limit`, `offset` | Worker page size defaults to 10, bounded to 1–50. Offset starts at zero. |
| `maxTokens` | Estimated result budget with a minimum of 100. The first hit can exceed the budget. |

The response includes `results`, `returned`, `totalMatches`, `estimatedTokensTotal`, `hasMore` and `nextOffset`. When paging, preserve filters, advance to the returned offset and stop if it fails to advance. Deduplicate by `chunkId`. Omit the budget for exhaustive reads because budget filtering can skip hits within a page. The Worker's facet browse considers up to 200 database rows before filtering by language, feature, transport or tag. For a full inventory use section indexes.

The Worker reports `facet-browse`, `lexical-bm25` or `hybrid-rrf` in `mode`. Semantic ranking depends on the configured services. `GET /v0.1/search-index.json` returns a downloadable lexical index with `documents`, `docFreq`, `docCount` and `avgDocLen`. The local Node server performs lexical search, applies some facets after ranking and currently does not forward `offset`. Avoid relying on its search pagination.

## Retrieve definitions and revisions

In paths, `{slug}` is the contract channel with each slash replaced by a double underscore. For example, `@team/sample@1` becomes `@team__sample@1`. Query parameters take the actual ID, URL-encoded. The following paths are relative to `/v0.1/`.

| GET path | Meaning |
| --- | --- |
| `contracts/{slug}.json` | Floating contract. Read its `version` before comparing it with a previously cached revision. |
| `contracts/{slug}/versions.json` | Revision history including status, URLs and available SHA-256 digests. |
| `contracts/{slug}/{version}/contract.json` | Immutable definition for one exact SemVer revision. |
| `contracts/{slug}/{version}/tck.json` | Matching immutable Technology Compatibility Kit when one exists. |
| `tck/{slug}.tck.json` | Floating test suite. |
| `tck/kernel-tck.json` | Portable kernel conformance fixtures. |
| `base-objects/{id}.json` | Reusable integration code and guidance. Add `?lang=ts,go` to select implementations. |
| `patterns/{id}.json` and `templates/{id}.json` | Architecture and construction guidance. |
| `schemas/{id}.schema.json` | JSON Schema, for example `schemas/wire-envelope.schema.json`. |

On floating JSON artifact routes, `fields` selects comma-separated top-level keys. The Worker retains `id` and `spiVersion` when present. Use the `Accept: text/markdown` header alone for a readable rendering. Fetch the entire original JSON representation to verify a digest.

```bash
channel=voice-profile@0.1
curl -fsS "$base/v0.1/contracts/$channel/versions.json"
curl -fsS "$base/v0.1/contracts/$channel/0.1.0/contract.json"
curl -fsS "$base/v0.1/contracts/$channel/0.1.0/tck.json"
```

The immutable responses should agree on revision `0.1.0`. On the Worker, `versions` is sorted by descending SemVer. Check each record's `status` for contract maturity. Official revisions inherit the contract's declared status and default to `stable` when omitted. Refreshing the official catalog corrects previously mislabeled experimental revisions and preserves yanked and archived revision statuses. The `latestStable` field selects by SemVer prerelease syntax, so an experimental contract such as `plugin-lifecycle@0.2` can have a `latestStable` of `0.2.0`. The `latest` and `latestStable` values alone can include withdrawn or archived revisions. The immutable response can carry `x-contract-yanked: true`. Its long cache lifetime means previously cached bytes may outlive a change in status.

## Verify integrity

1. Fetch `GET /v0.1/integrity.json`. Read the SHA-256 digest for each artifact path under `files`.
2. Hash the full downloaded bytes, including any final newline. Compare with the manifest or a trusted lockfile. Never hash a projected or reserialized response.
3. If discovery advertises signing, fetch `GET /v0.1/integrity.sig.json`. Check `payloadSha256` against the exact manifest bytes and verify the Ed25519 signature with a trusted public key identified by `kid`. The endpoint can return 404 when signing is unconfigured.
4. Compare the contract and TCK versions, then run the suite against the implementation you intend to use. A matching digest tells you the artifact matches a reference. A successful test run and the identity of the signer are separate facts.

With the local server still running, compare both digests in the same terminal. The two lines should contain the same hexadecimal value. This checks consistency with the server's own manifest. To authenticate that manifest, establish trust in a signing key separately.

```bash
artifact=/v0.1/contracts/voice-profile@0.1/0.1.0/contract.json
curl -fsS "$base/v0.1/integrity.json" |
  node -e 'const data = require("node:fs").readFileSync(0, "utf8")
    const digest = JSON.parse(data)?.files?.[process.argv[1]]
    if (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest)) throw Error("Missing digest")
    console.log(digest)' "$artifact"
curl -fsS "$base$artifact" |
  node -e 'const bytes = require("node:fs").readFileSync(0)
    console.log(require("node:crypto").hash("sha256", bytes))'
```

The [CLI lock commands](cli-and-mcp.md) automate digest pinning and comparison. See [registry operations](../workflows/operations.md) for self-hosting.

## Fetch a construction bundle

`GET /v0.1/bundle` requires `contract`. Additional parameters include an exact `version`, `role` (default `provider`), `lang` (default `esm`) and `transport` (default `exec`).

```bash
curl -fsS "$base/v0.1/bundle?contract=voice-profile%400.1&role=consumer&lang=ts"
```

Expect `ok`, `request`, `contract`, `template`, `baseObjects`, `schemas` and `tckSummary`. A missing pinned document can fall back to the floating contract or suite. Check `contract.version` and `tckSummary.tckUrl`. For a reproducible build, use the revision list and immutable documents directly.

## Authenticate a publisher

Remote writes require the intended origin, publisher permission and a matching namespace. Use HTTPS, `Content-Type: application/json` and, for authenticated operations, `Authorization: Bearer <token>`. Keep secrets in a trusted server-side process. Never place them in a URL, browser bundle or model transcript.

The routes in the next table start with `/api/v0.1/auth`.

| Method and suffix | Request and result |
| --- | --- |
| `POST /register` | Send `handle` with `githubToken` or use `oidcToken` for a supported OIDC identity. Optional `label`, `scopes` and `expiresInDays` configure the token. An administrator can provision a handle with `allowedPrefixes` and `trust`. HTTP 201 includes `publisherId`, `tokenId`, `token` and granted scopes. |
| `POST /domain/challenge` | Requires `domain` scope. Send `domain` and `method` of `well-known` or `dns-txt`. The Worker accepts `challengeType` as an alias. Use the returned `token` and `instructions` before `expiresAt`, normally within 30 minutes. |
| `POST /domain/verify` | Requires `domain` scope. Send the `challengeId` or the domain to confirm proof. Inspect `verified`. |
| `GET /tokens` | List credential metadata for the publisher. An administrator can specify `publisherId`. |
| `POST /tokens` | Requires `tokens` scope. Send `label`, `scopes` and `expiresInDays`. HTTP 201 includes the new credential. Store it securely at creation time. |
| `DELETE /tokens/{id}` | Revoke a token with `tokens` scope. The Worker also accepts `DELETE /tokens?id={id}` or a JSON body with `tokenId` or `id`. |

The Worker recognizes `publish`, `deprecate`, `yank`, `delete`, `provider`, `domain` and `tokens`. Request only the scopes needed and check the actual grants.

**Client compatibility.** In this release, the CLI sends `oidcJwt` while the Worker expects `oidcToken`. Use the CLI's `--github-token-env` flow or a direct trusted HTTP client for OIDC. The CLI also expects `challengeToken` where the Worker returns `token`. Read domain challenge instructions directly from the HTTP response. For a newly minted credential, the Worker returns `tokenId` while the CLI creation path reads `id`. Use `auth token-list` to confirm the identifier.

## Publish and maintain contracts

These routes start with `/api/v0.1`. The [authoring guide](../workflows/authoring-and-publishing.md) covers the release workflow.

| Method and suffix | Request and effect |
| --- | --- |
| `POST /publish` | Requires `publish`. Send `contract` and an optional `tck` object. The Worker checks the channel, SemVer, namespace, lint rules and compatibility. Bare core names require administrator permission. |
| `POST /contracts/{slug}/deprecate` | Requires `deprecate`. Send a nonempty `reason` and optional `replacementId`. |
| `POST /contracts/{slug}/{version}/yank` | Requires `yank`. Send a `reason`. Withdraws the revision and recalculates the floating selection where possible. |
| `DELETE /contracts/{slug}` | Requires `delete`. Archives channel and revision records and removes them from discovery indexes. Previously published bytes can remain retrievable. |
| `POST /admin/seed` | Administrator only. Loads `items` and `rawBlobs` from a catalog build. Returns `seededItems` and `vectorizedCount`. This can replace existing material. Reserve it for controlled deployment. |

A successful publish returns 201, `sha256`, `immutableUrl`, `floatingUrl`, `promotedFloating` and `floatingVersion`. Confirm the returned selection instead of assuming every published revision becomes the default. The Worker limits the raw request to 524,288 bytes and the serialized contract to 262,144 bytes. Publication is limited to 30 requests per handle per hour.

## Attestations and federation

Directory routes describe registry metadata. A claim cannot establish local availability, executable identity or a fresh conformance result.

| Route | Behavior |
| --- | --- |
| `GET /v0.1/providers/index.json` or `GET /api/v0.1/providers` | Read `count` and `items`. Optional Worker filters are `contract`, `trust`, `providerId` and `tckPassed`. |
| `POST /api/v0.1/providers` | Requires `provider` scope. Supply `providerId`, `contractId`, `contractVersion`, `pluginName` and `pluginVersion`. Report `tckPassed` explicitly. Optional supporting fields include `tckChecksPassed`, `tckChecksTotal`, `tckSha256`, `repositoryUrl`, `marketplace` and `summary`. |
| `GET /api/v0.1/federate` | List registered domains and inspect synchronization status. |
| `POST /api/v0.1/federate` | Supply `wellKnownUrl` pointing to a public HTTPS discovery manifest. Its `baseUrl` should have the same origin. A mismatch requires an authorized domain publisher. Registration initiates synchronization. |
| `POST /api/v0.1/federate/{domain}/sync` | Request a refresh. Read the returned counts and warnings. |
| `DELETE /api/v0.1/federate/{domain}` | An authorized domain owner can remove the registration and its cached index entries. |

## Troubleshoot responses

Inspect the HTTP status, then parse the error object when available. A handler may return `error`, a list of `errors`, `warnings` or `breaking` details.

| Status | Next check |
| --- | --- |
| 400, 413 | Validate JSON, required fields, channel, revision and size. |
| 401, 403 | Verify origin, token, expiration, scopes and namespace ownership. |
| 404, 405 | Check route, method, slug, revision and deployment capabilities. |
| 409 | An immutable revision already exists. Compare the prior publication before choosing a new version. |
| 410, 422 | Check for an expired challenge, missing proof or a breaking contract change. |
| 429 | Back off. Check whether a previous write succeeded before retrying. |
| 500, 502, 503 | Inspect service health, upstream availability and catalog build status. |

The bundled Node server serves catalog files, lexical search, bundles and directory reads. Its optional writable mode supports publishing, deprecation, yanking and attestation. The Worker's identity, federation, archive and administrative routes require a matching deployment. Keep development writes on an explicitly configured disposable registry.

## Contribution discovery

Add this optional member to `registry.json` before building a static registry. The builder includes it in `/.well-known/harness-spi.json` and sets `capabilities.contributions` to true.

```json
{
  "contributions": {
    "protocolVersion": "1.0",
    "namespace": "@example/community-",
    "acceptedArtifacts": ["contract", "tck"],
    "methods": [{
      "type": "git-pull-request",
      "repository": "https://github.com/example/contracts",
      "branch": "main"
    }]
  }
}
```

The namespace is a literal contract ID prefix. A proposal adds the pair `contract.json` and `tck.json` under `contracts/<id>/<version>/`, replacing the slash in the ID with two underscores. Method discovery conveys no write permission. Verify the destination separately and review the exact files before submission. Missing or unsupported policy leaves existing read operations available. Static hosts supply their own [review and publication process](../workflows/authoring-and-publishing.md#reviewed-contributions).

On the hosted registry, the configured main workflow can POST to `/api/v0.1/publish?check=workflow` with a GitHub OIDC token in `X-Registry-Workflow` to verify its audience and identity without writing data. A successful response includes the allowed namespace and trust level. Only the regular publish route accepts the reviewed pair.
