---
description: "Build plugin sites without deployment credentials and release checked artifacts from main"
mode: glob
paths:
  - "**/wrangler.jsonc"
  - "**/deploy.config.json"
  - ".github/workflows/**"
overrides: "hub/plugin-site-rulebook-hub/workflows/cloudflare-static-deploy.md"
---

# Cloudflare Workers Static Assets

- Keep deployment, dependency sync, Dependabot and setup scripts in this repository. Configure the site with `configure-deploy` before the first release. Check the worker, routes and repository against `deploy.config.json`, `wrangler.jsonc` and `plugin.site.json`.
- Use the read-only GitHub setup check and verify the two Actions secrets by name. Resolve missing or shadowed credentials with the repository owner before deployment. Never copy secrets between repositories or dispatch a provisioning workflow.
- Grant package read access to the repository. Use `github.token` with `packages: read` for Actions and native GitHub Packages access for Dependabot.
- Run configuration, documentation, rulebook, type, test and build checks before publication. Preserve the unified Worker, registry bindings, migrations, scheduled synchronization and optional catalog seed. Keep REGISTRY_ADMIN_TOKEN confined to the seed step after Wrangler succeeds. Publish the verified artifact from a separate production job on `main` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` limited to the Wrangler step. Keep install, build and pull request jobs free of deployment credentials.
- Tag each deploy with the plugin version and short commit SHA. Verify the workflow result, HTTPS page and live `version.json` against the approved commit.
