---
type: Playbook
title: "Build and maintain the website"
description: "How the shared plugin website template, site-specific pages, documentation compiler and Worker deployment fit together."
status: stable
tags: [website, deployment, template, okf, testing]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-17T21:58:00Z"
stale_after: "2027-06-17T21:58:00Z"
---

## Build locally

Use Node 24 to match CI. From the repository root, install site dependencies with read access to the scoped packages in GitHub Packages. Keep the read token in the environment. The Vite server renders the guides and registry without connecting to a live Worker.

```bash
npm --prefix site ci
npm --prefix site run dev -- --host 127.0.0.1
```

## How a page reaches a reader

```text
plugin.site.json + release manifest → shared template → site pages
docs/ + read-only skill mounts     → OKF compiler    → guides, graph and text
catalog/src + bundled examples     → Vite adapters   → registry and playground
                                                       ↓
                                                site/dist assets
                                                       ↓
                                      Cloudflare Worker + Static Assets
```

The website uses a copy of the shared `plugin-site-template` inside `site/`. The template sets up the project. Package updates arrive through the local dependency workflow. They do not automatically replace repository-specific React pages, deployment scripts or workflows.

| Responsibility | Source |
| --- | --- |
| Fonts, color, spacing and theme | `@helms-ai/tokens` and `@helms-ai/ui` |
| Base layout, header, install console, releases and footer | `PluginSiteTemplate` and its components in `@helms-ai/ui` |
| Documentation viewer, graph, search scoring and compiler | `@helms-ai/docs`, with OKF validation |
| Navigation, product details, install targets, quickstart and release history | `site/plugin.site.json` |
| Documentation root, read-only mounts and deployment identity | `site/deploy.config.json` |
| Site routing and search extensions | `site/src/templates/GuideSite.tsx`, `Shell.tsx` and `site/src/organisms/GuideSearch.tsx` |
| Interactive examples and release-specific catalog | `site/src/App.tsx`, `site/scripts/guide.ts`, `site/src/atlas/` and the bundled voice examples |
| Worker entry point, bindings and asset routing | `site/wrangler.jsonc` and `site/worker/` |

The primary header spans the viewport. Desktop tools and the site identity sit one `--space-5` inset from the edges. Page content keeps its own maximum width. Narrow screens retain the compact spacing and second navigation row.

## Reuse the guide pattern

1. Start with the standard template, local workflows, deployment validator and repository hooks. Keep the base template working with the original manifest shape. The optional `guide.navigation` field selects extended navigation here.
2. Supply the template with a page renderer, navigation links and search entries. Keep domain data, diagrams, tools and example generators in the site adapter. Give each page an address that can be opened directly.
3. Source prose from that repository’s own OKF concepts and mounted components. Turn off the default directory for isolated guides. Include only approved examples at build time. Avoid runtime discovery of private registrations and publishing activity.
4. Promote reusable controls into the shared UI package and common page composition into the template. Update the scaffold copy along with the template. Compare the shared files in existing sites before adopting a template change.
5. Test both the default template and the extended guide, direct links, keyboard navigation, narrow screens and both themes. Check compiled text, search data and browser assets for unintended references. Update the [contract index](contracts-and-registry.md) when shipping new definitions.

## Update the shared design

The Helms design system reaches the site through three versioned packages. In `site/src/main.tsx`, load the local font sheet, tokens, UI styles, documentation styles and `styles/site.css` in that order. Keep the font license imports with the entry point. The build bundles Space Grotesk, Geist and Geist Mono for offline use. Theme colors, focus indicators, typography and motion come from the shared tokens. Keep product illustrations and page layout in `styles/guide.css` and `atlas/atlas.css`.

For a package release, check the proposed versions from the repository root with `npm --prefix site run sync:deps -- --dry-run`. A registry error stops the check before it writes manifests. For a local update, omit `--dry-run`, run `npm --prefix site install`, review the manifest and lockfile and run the checks below. Inspect both themes, keyboard focus, header wrapping and reduced motion.

For changes to the shared layout itself, run `npm run sync:design -- --check ../harness-spi/site` from a sibling checkout of the canonical template. It compares the shared styles, shell, guide renderer, search and design tests. Use `--write` on a clean site checkout to apply eligible updates and review the diff. Reconcile package ranges and the entry point separately. The site's own routing, content, registry and Worker stay local.

## Repository lifecycle checks

Run `npm run verify` from the root with Node 24 and Swift 6. It type-checks, builds the catalog and Studio, then runs the full root suite with coverage. To repeat the tests after building, run `npm run test:coverage`. The report at `.build/coverage/coverage-final.json` includes production files under `catalog/`, `examples/`, `lib/`, `scripts/`, `server/` and `studio/`, including files that no test loads.

Starting in Harness SPI 0.14.4, CI compares covered and total counts before rounding for the root suite. Lines, statements, functions and branches must each exceed 95%. Run `npm --prefix site test` separately to check the website and Worker against their 96% minimum for each measure.

Plugin Forge records repository identity, file hashes, ownership policy and migration history in `.forge/`. Review changes to these files alongside the files they describe. Investigate unexpected drift before refreshing a baseline.

With Git hooks installed, `.githooks/pre-commit` runs the standalone `scripts/check-lifecycle.mts` against staged version and adoption metadata before the existing documentation checks. Run `node scripts/check-lifecycle.mts` from the repository root to repeat that check without installing Forge.

The read-only `.github/workflows/forge-check.yml` runs Plugin Forge 0.14.0 on pull requests, on Mondays at 08:17 UTC and on manual dispatch. Review the job summary for drift and suggested fixes. Errors fail the check. Warnings remain visible. The workflow cannot apply changes or publish a release.

## Change and verify

Both `.rules/config.json` and `site/deploy.config.json` select the public `plugin-full` pack from [ryanhelms/rulebook-global-hub](https://github.com/ryanhelms/rulebook-global-hub). Review the commit and file hashes in `.rules/hub-lock.json` when refreshing the pack. Rulebook 0.8.0 imports `AGENTS.md` through `.claude/rules/rulebook-agent-instructions.md` so project instructions stay out of the plugin root.

Use relative Markdown links and refresh concept metadata, folder indexes and `docs/log.md` together. The [CLI](cli-and-mcp.md) and [MCP tool directory](mcp-tools.md) are checked against code. Run `node site/scripts/generate-reference.mts` to refresh the generated directory when tool schemas change. Review CLI changes separately.

```bash
node site/scripts/generate-reference.mts --check
node .rules/sync.mjs --check
npm --prefix site run validate:deploy
npm --prefix site run typecheck
npm --prefix site test
npm --prefix site run build
```

Review `site/dist/version.json`, `docs.json`, `docs-index.json`, `docs-data/` and both `llms` text files. Do not commit build outputs. The version resolver prefers the CI override, then the plugin manifest, site manifest and site package. Keep the website release aligned with the plugin.

## Deployment boundary

Use [Helms-AI/harness-spi](https://github.com/Helms-AI/harness-spi) as the repository in both `site/plugin.site.json` and `site/deploy.config.json`. The shared packages use the `@helms-ai` scope.

The local `deploy-site.yml` tests the Worker, builds the site and checks the docs on pull requests. A push or manual run on `main` passes the verified static files to a separate deployment job. That job checks the plugin name, version and commit before publishing the unified Worker and assets. Only the Wrangler step receives `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The optional catalog seeding step uses its own `REGISTRY_ADMIN_TOKEN` after a successful release.

For a public organization site, grant access to the two Actions secrets through GitHub’s selected repository list. The local setup check reads secret names, reports missing credentials and flags repository secrets that override organization credentials. It never writes credentials or dispatches workflows. Confirm the deployed version and commit over HTTPS after every release.

The registry’s D1, R2, Vectorize and AI bindings, migrations and scheduled synchronization are specific to this site. See [catalog operations](../workflows/operations.md) before changing any of them.

Keep the cron schedule before the asset path patterns in `site/wrangler.jsonc`. Older Forge validators can read the wildcard and part of the schedule as a single block comment, hiding the custom domain from their deployment check.

Use the repository-local configurator for an existing custom Worker. Confirm that the diff retains the Worker entry point, bindings, seed target and workflow steps. Replacing the whole directory from a static template could lose those extensions.

Helms AI Site Sync uses the `HELMS_SITE_APP_PRIVATE_KEY` Actions secret to request a token for this repository only. When adding a site, grant the repository access to both the app installation and the organization secret.

Dependabot checks the root package on npmjs.org and uses GitHub Packages for `/site` only. Grant this repository Read access in each package’s **Manage Actions access** settings. The site workflows and Dependabot use those grants without an additional package token.

The package sync job listens for `ryanhelms-package-published`, runs daily at 07:00 UTC and accepts manual runs on `main`. It queries GitHub Packages for the current versions and exits if the site is up to date. When a dependency changes, the job refreshes the site lockfile and verifies a clean install with lifecycle scripts disabled. Only `site/package.json` and `site/package-lock.json` may change. These files stay outside the vendored plugin, so a site dependency update keeps the plugin version.

The job opens or updates one PR on `chore/sync-ryanhelms-deps`. An identical update keeps the existing commit and its reviews. CI runs the tests and builds in separate jobs. The updater checks the PR's base and head, waits for the test, site build and Forge checks, and requests a normal squash merge when reviews and checks permit it. If a check fails or a reviewer requests changes, inspect the open PR. The next sync run can resume it.

After vendoring succeeds on a push to `main`, the pinned marketplace workflow verifies the version and source revision against a tagged marketplace release. It sends `harness-spi-published` to Architect and Registry with the full source commit and version. A site-only push that retains a previously published version sends no notification. Consumers also reconcile on their own schedules.

The static pages show the core catalog for the site build. The [HTTP service](http-api.md) can separately serve machine clients requesting published records. The browser guide, its search results and its full text are independent of those records.

## Replay SPI updates

In GitHub Actions, open [Replay SPI updates](https://github.com/Helms-AI/harness-spi/actions/workflows/replay-spi.yml), choose **Run workflow** on `main`, leave `dry_run` checked and run it. Unchecking the box skips both jobs. There is no publish mode.

The Architect and Registry jobs use snapshots of the consumers at 0.7.1 and 0.2.3. In disposable repositories, each job restores the embedded runtime to 0.16.0 and replays the 0.16.1 publication from marketplace tag `v2.9.3`. It compares the new lockfile with the original 0.16.1 pin, prepares a patch, runs the consumer tests and site build, stages the vendor files and repeats the update. The second pass must leave the release unchanged.

Look for two successful summaries showing local candidates Architect 0.7.2 and Registry 0.2.4. GitHub dispatch, PR state, reviews and check results are simulated. Git pushes and squash merges stay local. The run cannot confirm live App permissions, delivery or marketplace publishing. The replay uses locked npm inputs and exercises the embedded runtime change independently of npm releases.

When updating the scenario, review the consumer, notification, Forge and marketplace revisions in `.github/replay/prepare.sh` together with the old runtime, expected patch versions and named workflow steps in `.github/replay/run.sh`. The local API in `.github/replay/gh` rejects unrecognized calls.

## Check the marketplace boundary

The GitHub repository is [Helms-AI/marketplace](https://github.com/Helms-AI/marketplace). The registered catalog name remains `ryanhelms`. Keep these values aligned in the deployment config, site metadata and installer prompts.

In Claude Code, add the repository with `claude plugin marketplace add Helms-AI/marketplace` and install with `claude plugin install harness-spi@helms-ai`. In Codex, run `codex plugin marketplace add https://github.com/Helms-AI/marketplace` and enable `harness-spi@helms-ai` in `/plugins`.

The shared vendoring workflow uses `vendor.json` to copy files on plugin version changes. Website code and reference generators belong in `site/`, outside that list. A successful website deployment does not validate the published plugin.

Run `node --test test/packaging.test.mts` in the source checkout. This test copies only the selected files into a temporary directory, checks the manifest versions and simulates a marketplace rewrite of the npm package version. MCP `initialize` must report the release version from the shipped `plugin.json`. The test also lists MCP tools over standard I/O, runs the packaged CLI with `--help` and uses the public messaging client to send a question to an in-memory test provider. Check [startup troubleshooting](../workflows/troubleshooting.md) if the source checkout works but the staged copy fails.

## Test SPI delivery

Run [Probe SPI delivery](https://github.com/Helms-AI/harness-spi/actions/workflows/probe-spi.yml) on `main` in Harness SPI. It requests a separate App token with Contents write access for each consumer and sends one `harness-spi-probe` event to each. The run ID and attempt identify the pair of receipts.

Each job checks its token scope, then checks the public Actions history for a successful matching run on main. If a receipt is missing, inspect the consumer run before retrying. A rerun uses a new attempt number. This event cannot start a dependency update or publish a release. Use the separate replay workflow to exercise dependency changes in disposable checkouts.

Leave `test_pr_write` off for delivery alone. Enable it to test pull request access after both receipts succeed. A separate token per consumer adds Pull requests write access. The App creates a temporary branch with a marker file, opens a draft against main and edits its description. Pull request checks may run.

On exit the probe closes the draft without merging, deletes the branch and checks that main stayed at its original revision. Closed drafts remain visible. If cleanup fails or the runner stops abruptly, inspect the run summary and `chore/spi-probe-<run ID>-<attempt>` before removing leftovers. The probe refuses to delete a branch whose tip has changed.
