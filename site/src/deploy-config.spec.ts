import type { RulebookSubscription } from '../scripts/configure-deploy.mjs';
import { createHash } from 'node:crypto';
import project from '../../.rules/config.json';
import lock from '../../.rules/hub-lock.json';
import projections from '../../.rules/.manifest.json';
import vendor from '../../vendor.json';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { configureDeploy, renderDependabotConfig } from '../scripts/configure-deploy.mjs';
import { setupGithubDeploy } from '../scripts/setup-github-deploy.mjs';
import { parseDependabotSecretRefs, validateDeployConfig } from '../scripts/validate-deploy-config.mjs';
import deploySettings from '../deploy.config.json';

const workerFiles = [
  'site/deploy.config.json', 'site/wrangler.jsonc', 'site/plugin.site.json', 'site/package.json', 'site/.npmrc',
  'site/index.html', '.github/workflows/deploy-site.yml', '.github/workflows/sync-ryanhelms-deps.yml',
  '.github/dependabot.yml', 'package.json', '.claude-plugin/plugin.json',
] as const;

interface WorkerFixture {
  readonly siteDir: string;
  readonly read: (relative: typeof workerFiles[number]) => string;
  readonly snapshot: () => string[];
}

function withWorkerFixture(check: (fixture: WorkerFixture) => void): void {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-worker-config-'));
  try {
    for (const relative of workerFiles) {
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.resolve(process.cwd(), '..', relative), target);
    }
    const siteDir = path.join(root, 'site');
    const read: WorkerFixture['read'] = relative => fs.readFileSync(path.join(root, relative), 'utf8');
    check({ siteDir, read, snapshot: () => workerFiles.map(read) });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe('Local deployment configuration and validation', () => {
  const hub = 'rulebook-global-hub';
  const remote = 'https://github.com/ryanhelms/rulebook-global-hub.git';
  const packs = ['plugin-full'];
  const subscription: RulebookSubscription = { hub, remote, packs, checkInCi: true };

  it('locks only public plugin-full sources and excludes project instructions from the plugin', () => {
    expect(deploySettings.rulebook).toEqual(subscription);
    expect(project.hubs).toEqual([{ name: hub, remote, packs, enabled: true, include: [], exclude: [] }]);
    expect(lock.resolvedOrder).toEqual([hub]);
    expect(Object.keys(lock.hubs)).toEqual([hub]);
    expect(lock.hubs[hub]).toMatchObject({ remote, packs, parents: [], commit: expect.stringMatching(/^[a-f0-9]{40}$/) });
    const rules = path.resolve(process.cwd(), '..', '.rules');
    const files = fs.readdirSync(path.join(rules, 'hub'), { recursive: true, withFileTypes: true })
      .filter((entry) => !entry.isDirectory())
      .map((entry) => path.relative(rules, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'));
    expect(files).toContain(`hub/${hub}/policies/git-guardrails.json`);
    expect(files).toContain(`hub/${hub}/global/core.md`);
    expect(files.sort()).toEqual(Object.keys(lock.files).sort());
    for (const [file, source] of Object.entries(lock.files)) {
      expect(source.hub).toBe(hub);
      expect(source.viaHubs).toEqual([]);
      expect(source.source).toMatch(/^(rules\/(global|stacks|workflows)\/[\w-]+\.md|policies\/git-guardrails\.json)$/);
      expect(file).toBe(`hub/${hub}/${source.source.replace(/^rules\//, '')}`);
      expect(createHash('sha256').update(fs.readFileSync(path.join(rules, file))).digest('hex')).toBe(source.sha256);
    }
    const projectOnly = ['.rules', ...projections.files.map((file) => file.split('/')[0])];
    for (const output of vendor.output) {
      expect(projectOnly).not.toContain(path.normalize(output).split(path.sep)[0]);
    }
  });

  it('defaults new sites to the public subscription and preserves explicit pack choices', () => {
    const siteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-rulebook-'));
    try {
      const options = { siteDir, pluginName: 'demo', repository: 'https://github.com/Helms-AI/demo', dryRun: true };
      expect(configureDeploy(options).config.rulebook).toEqual(subscription);
      const custom = { ...subscription, packs: ['base'], checkInCi: false };
      fs.writeFileSync(path.join(siteDir, 'deploy.config.json'), JSON.stringify({ rulebook: custom }));
      expect(configureDeploy(options).config.rulebook).toEqual(custom);
    } finally {
      fs.rmSync(siteDir, { recursive: true, force: true });
    }
  });

  it('publishes only on main and keeps catalog seeding separate from Cloudflare credentials', () => {
    withWorkerFixture(({ read }) => {
      const workflow = read('.github/workflows/deploy-site.yml');
      const [build, deployment] = workflow.split('\n  deploy:\n');
      expect(build).not.toMatch(/secrets\.|CLOUDFLARE|REGISTRY_ADMIN_TOKEN/);
      expect(build).toContain('NODE_AUTH_TOKEN: ${{ github.token }}');
      expect(deployment).toContain("if: github.event_name != 'pull_request' && github.ref == 'refs/heads/main'");
      const [install, release] = deployment?.split('- name: Deploy unified Registry Worker') ?? [];
      expect(install).not.toMatch(/secrets\./);
      expect(install).toContain('actions/download-artifact@v4');
      const [publish, seed] = release?.split('- name: Seed official core catalog') ?? [];
      expect(publish).toContain('secrets.CLOUDFLARE_API_TOKEN');
      expect(publish).toContain('secrets.CLOUDFLARE_ACCOUNT_ID');
      expect(publish).not.toContain('secrets.REGISTRY_ADMIN_TOKEN');
      expect(seed).toContain('secrets.REGISTRY_ADMIN_TOKEN');
      expect(seed).not.toContain('CLOUDFLARE');
    });
  });

  it('preserves a configured Worker, docs, seeding, dependency automation and site metadata on rerun', () => {
    withWorkerFixture(({ siteDir, read, snapshot }) => {
      const before = snapshot();
      expect(read('site/wrangler.jsonc')).toContain('"run_worker_first"');
      expect(read('.github/workflows/deploy-site.yml')).toContain('seed-registry.mjs');
      const sync = read('.github/workflows/sync-ryanhelms-deps.yml');
      expect(sync).toContain(`SYNC_DIRS: "${deploySettings.orgDeps.dirs.join(',')}"`);
      expect(sync).toContain(`COMMIT_MODE: "${deploySettings.orgDeps.commitMode}"`);
      expect(sync).toContain('steps.verify.outcome');
      const result = configureDeploy({ siteDir });
      expect(result.ok).toBe(true);
      expect(result.config.orgDeps).toEqual(deploySettings.orgDeps);
      expect(result.filesUpdated).toEqual([]);
      expect(snapshot()).toEqual(before);
    });
  });

  it('only edits requested Worker settings and preserves custom workflow steps', () => {
    withWorkerFixture(({ siteDir, read, snapshot }) => {
      // An intentionally empty mount list must survive auto-detection on subsequent runs.
      fs.mkdirSync(path.resolve(siteDir, '..', 'skills'));
      const docs = { ...deploySettings.docs, mounts: [], ignorePaths: ['fixtures'] };
      fs.writeFileSync(path.join(siteDir, 'deploy.config.json'), JSON.stringify({ ...deploySettings, docs }));
      const before = snapshot();
      const opts = {
        siteDir, workerName: 'test-site', customDomain: 'docs.example.org',
        orgDepDirs: ['.', 'site'], commitMode: 'pr',
      };
      const preview = configureDeploy({ ...opts, dryRun: true });
      expect(preview.config.cloudflare.customDomain).toBe(opts.customDomain);
      expect(snapshot()).toEqual(before);
      const worker = read('site/wrangler.jsonc');
      const deploy = read('.github/workflows/deploy-site.yml');
      const sync = read('.github/workflows/sync-ryanhelms-deps.yml');
      const result = configureDeploy(opts);
      expect(result.ok).toBe(true);
      expect(result.config).toMatchObject({ docs, orgDeps: { dirs: opts.orgDepDirs, commitMode: opts.commitMode } });
      const { customDomain, workerName } = deploySettings.cloudflare;
      expect(read('site/wrangler.jsonc')).toEqual(worker
        .replace(`"name": "${workerName}"`, `"name": "${opts.workerName}"`)
        .replace(`"pattern": "${customDomain}"`, `"pattern": "${opts.customDomain}"`)
        .replace(`https://${customDomain}`, `https://${opts.customDomain}`));
      expect(read('.github/workflows/deploy-site.yml')).toEqual(
        deploy.replace(`https://${customDomain}`, `https://${opts.customDomain}`));
      expect(read('.github/workflows/sync-ryanhelms-deps.yml')).toEqual(sync
        .replace('SYNC_DIRS: "site"', 'SYNC_DIRS: ".,site"')
        .replace('COMMIT_MODE: "direct"', 'COMMIT_MODE: "pr"'));
      expect(configureDeploy({ siteDir }).filesUpdated).toEqual([]);
    });
  });

  it('stops before partial writes if a custom Worker route cannot be updated safely', () => {
    withWorkerFixture(({ siteDir, read, snapshot }) => {
      fs.writeFileSync(path.join(siteDir, 'wrangler.jsonc'), read('site/wrangler.jsonc')
        .replace('"pattern":', '"renamed":'));
      const before = snapshot();
      expect(() => configureDeploy({ siteDir, customDomain: 'docs.example.org' })).toThrow(/Cannot safely update/);
      expect(snapshot()).toEqual(before);
    });
  });

  it('blocks unconfigured templated placeholders unless --allow-template is set', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-unconfigured-'));
    try {
      for (const f of ['wrangler.jsonc', 'plugin.site.json', 'package.json', '.npmrc', 'index.html']) {
        fs.copyFileSync(path.join(process.cwd(), f), path.join(tmp, f));
      }
      fs.writeFileSync(
        path.join(tmp, 'deploy.config.json'),
        JSON.stringify(
          {
            configured: false,
            pluginName: '__PLUGIN_NAME__',
            repository: 'https://github.com/ryanhelms/__PLUGIN_NAME__',
            marketplace: 'ryanhelms/marketplace',
            cloudflare: { workerName: '__WORKER_NAME__', customDomain: '' },
          },
          null,
          2,
        ),
      );
      fs.mkdirSync(path.join(tmp, '.github', 'workflows'), { recursive: true });
      fs.writeFileSync(path.join(tmp, '.github', 'workflows', 'deploy-site.yml'), 'name: deploy-site\n');

      const strict = validateDeployConfig({ siteDir: tmp, allowTemplate: false, skipRulebook: true });
      expect(strict.ok).toBe(false);
      expect(strict.needsConfiguration).toBe(true);

      const allowed = validateDeployConfig({ siteDir: tmp, allowTemplate: true, skipRulebook: true });
      expect(allowed.ok).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('validates the current site directory cleanly', () => {
    const deployCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'deploy.config.json'), 'utf8'));
    const res = validateDeployConfig({
      siteDir: process.cwd(),
      allowTemplate: deployCfg.configured !== true,
      skipRulebook: true,
    });
    expect(res.ok).toBe(true);
    expect(res).not.toHaveProperty('vault');
  });

  it('configures templated files to repo-specific values, writes native GitHub settings, and passes strict validation', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-template-cfg-'));
    try {
      for (const f of ['deploy.config.json', 'wrangler.jsonc', 'plugin.site.json', 'package.json', '.npmrc', 'index.html']) {
        fs.copyFileSync(path.join(process.cwd(), f), path.join(tmp, f));
      }
      const res = configureDeploy({
        siteDir: tmp,
        repoRoot: tmp,
        pluginName: 'my-cool-plugin',
        repository: 'https://github.com/ryanhelms/my-cool-plugin',
        customDomain: 'my-cool-plugin.helms.ai',
      });
      expect(res.ok).toBe(true);
      expect(res.config.configured).toBe(true);
      expect(res.config.cloudflare.workerName).toBe('my-cool-plugin-site');
      expect(res.config.cloudflare.customDomain).toBe('my-cool-plugin.helms.ai');
      expect(res.config).not.toHaveProperty('vault');
      expect(res.config.rulebook).toEqual(subscription);
      expect(res.config.requiredSecrets).toEqual(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']);

      const dependabotRefs = parseDependabotSecretRefs(path.join(tmp, '.github', 'dependabot.yml'));
      expect(dependabotRefs).toEqual([]);

      const validated = validateDeployConfig({ siteDir: tmp, allowTemplate: false, skipRulebook: true });
      expect(validated.ok).toBe(true);
      expect(validated.needsUserAction).toBe(false);

      const plan = setupGithubDeploy({ siteDir: tmp, dryRun: true });
      expect(plan.ok).toBe(true);
      expect(plan.mode).toBe('github');
      expect(plan.settingsUrl).toBe('https://github.com/ryanhelms/my-cool-plugin/settings/secrets/actions');
      const retiredOption = { siteDir: tmp, mode: 'dispatch' };
      expect(() => setupGithubDeploy(retiredOption)).toThrow('read-only');
      expect(plan.repoSlug).toBe('ryanhelms/my-cool-plugin');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('recognizes Rulebook v3 multi-hub hubs[] config without warnings and warns on legacy v2 config', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'site-rulebook-v3-'));
    try {
      for (const f of ['deploy.config.json', 'wrangler.jsonc', 'plugin.site.json', 'package.json', '.npmrc', 'index.html']) {
        fs.copyFileSync(path.join(process.cwd(), f), path.join(tmp, f));
      }
      configureDeploy({
        siteDir: tmp,
        repoRoot: tmp,
        pluginName: 'v3-hub-demo',
        repository: 'https://github.com/ryanhelms/v3-hub-demo',
        customDomain: 'v3-hub-demo.helms.ai',
      });
      fs.mkdirSync(path.join(tmp, '.rules'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, '.rules', 'config.json'),
        JSON.stringify(
          {
            version: 3,
            initialized: true,
            scope: 'project',
            harnesses: ['claude', 'codex', 'antigravity'],
            hubs: [
              { enabled: true, name: 'org-base-hub', packs: ['base'], include: [], exclude: [] },
              { enabled: true, name: 'rulebook-global-hub', packs: ['plugin-full'], include: [], exclude: [] },
            ],
          },
          null,
          2,
        ),
      );

      const v3 = validateDeployConfig({ siteDir: tmp, allowTemplate: false, skipRulebook: false });
      expect(v3.ok).toBe(true);
      expect(v3.warnings.filter((w) => /Rulebook/i.test(w))).toEqual([]);

      fs.writeFileSync(
        path.join(tmp, '.rules', 'config.json'),
        JSON.stringify(
          {
            version: 2,
            initialized: true,
            scope: 'project',
            hub: { enabled: true, name: 'rulebook-global-hub', packs: ['plugin-full'] },
          },
          null,
          2,
        ),
      );
      const v2 = validateDeployConfig({ siteDir: tmp, allowTemplate: false, skipRulebook: false });
      expect(v2.ok).toBe(true);
      expect(v2.warnings.some((w) => /legacy v1\/v2/i.test(w))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('Dependabot registry scope', () => {
  it('keeps ordinary root updates independent of a nested site', () => {
    const cfg = renderDependabotConfig({ sitePath: '/site/' });
    expect(cfg).toContain('directory: /\n    schedule:');
    expect(cfg).toContain('directory: /site\n    schedule:');
    expect(renderDependabotConfig()).toContain('directory: /\n    schedule:');
    expect(renderDependabotConfig({ githubPackageDirs: [] })).not.toContain('registries:');
  });

  it('keeps weekly UI package checks without an explicit registry credential', () => {
    const repoRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dependabot-scope-'));
    try {
      const siteDir = path.join(repoRoot, 'site');
      fs.mkdirSync(siteDir);
      for (const file of ['deploy.config.json', 'wrangler.jsonc', 'plugin.site.json', 'package.json', '.npmrc', 'index.html']) {
        fs.copyFileSync(path.join(process.cwd(), file), path.join(siteDir, file));
      }
      fs.writeFileSync(path.join(repoRoot, 'package.json'), '{}');
      fs.writeFileSync(path.join(repoRoot, '.npmrc'), 'registry=https://registry.npmjs.org/\n');
      fs.mkdirSync(path.join(repoRoot, 'ui'));
      fs.writeFileSync(path.join(repoRoot, 'ui', 'package.json'), '{}');
      fs.copyFileSync(path.join(siteDir, '.npmrc'), path.join(repoRoot, 'ui', '.npmrc'));
      const options = { siteDir, repoRoot, pluginName: 'demo', repository: 'https://github.com/Helms-AI/demo' };
      const configPath = path.join(repoRoot, '.github', 'dependabot.yml');
      configureDeploy(options);
      const cfg = fs.readFileSync(configPath, 'utf8');
      expect(cfg).toContain('directory: /\n    schedule:');
      expect(cfg).toContain('directory: /site\n    schedule:');
      expect(cfg).not.toMatch(/registries:|secrets\./);
      expect(cfg).toContain('directory: /ui\n    schedule:');

      fs.copyFileSync(path.join(siteDir, '.npmrc'), path.join(repoRoot, '.npmrc'));
      configureDeploy(options);
      expect(fs.readFileSync(configPath, 'utf8')).toContain('directory: /\n    schedule:');
    } finally {
      fs.rmSync(repoRoot, { recursive: true, force: true });
    }
  });
});
