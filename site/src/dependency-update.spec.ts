// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { reconcile, type UpdateContext } from '../scripts/dependency-update.mts';

const repository = 'Helms-AI/harness-spi';
const branch = 'chore/sync-ryanhelms-deps';
const ref = 'refs/heads/' + branch;
let root: string;
let cwd: string;
let base: string;
let calls: string[];
const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const remoteHead = (): string => git('ls-remote', 'origin', ref).split(/\s/)[0] ?? '';
const update = (version: string): void => {
  for (const name of ['package.json', 'package-lock.json']) writeFileSync(join(cwd, 'site', name), version);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'site-pr-'));
  cwd = join(root, 'repo');
  mkdirSync(join(cwd, 'site'), { recursive: true });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.com');
  git('config', 'commit.gpgsign', 'false');
  git('init', '--bare', join(root, 'remote.git'));
  git('remote', 'add', 'origin', join(root, 'remote.git'));
  update('1');
  git('add', 'site');
  git('commit', '-m', 'initial');
  git('push', 'origin', 'main');
  base = git('rev-parse', 'HEAD');
  update('2');
  calls = [];
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function fixture(previous = '', pending = 0): UpdateContext {
  let expectedHead: string | undefined;
  return {
    repository,
    git,
    summary: 'site update',
    pause: async () => {
      calls.push('wait');
    },
    gh: (...args) => {
      calls.push(args.join(' '));
      if (args[1] === 'list') return previous;
      if (args[1] === 'create') return 'https://github.com/' + repository + '/pull/5';
      if (args[1] === 'view')
        return JSON.stringify({
          state: 'OPEN',
          baseRefName: 'main',
          baseRefOid: base,
          headRefName: branch,
          headRefOid: (expectedHead ??= remoteHead()),
          headRepository: { nameWithOwner: repository },
          isCrossRepository: false,
          isDraft: false,
          mergeStateStatus: 'CLEAN',
          reviewDecision: '',
          reviewRequests: [],
          latestReviews: [],
          statusCheckRollup:
            pending-- > 0
              ? []
              : [
                  ['ci', 'test'],
                  ['Plugin Forge check', 'check'],
                  ['deploy-site', 'build'],
                ].map(([workflowName, name]) => ({
                  __typename: 'CheckRun',
                  name,
                  workflowName,
                  status: 'COMPLETED',
                  conclusion: 'SUCCESS',
                })),
        });
      if (args[1] === 'merge') return '';
      throw Error('Unexpected GitHub command');
    },
  };
}

it('opens one PR, waits for checks and merges only the tested head', async () => {
  await reconcile(fixture('', 1));
  expect(git('ls-remote', 'origin', 'refs/heads/main')).toContain(base);
  expect(calls.filter((s) => s.startsWith('pr create'))).toHaveLength(1);
  expect(calls).toContain('wait');
  expect(calls.at(-1)).toContain('--match-head-commit ' + remoteHead());
  expect(calls.at(-1)).not.toContain('--admin');
});

it('preserves the same head on replay and refreshes the one PR for a new version', async () => {
  await reconcile(fixture());
  const head = remoteHead();
  git('checkout', '--detach', base);
  update('2');
  calls = [];
  await reconcile(fixture('5 ' + head));
  expect(remoteHead()).toBe(head);
  expect(calls.some((s) => s.startsWith('pr create'))).toBe(false);
  update('3');
  await reconcile(fixture('5 ' + head));
  expect(remoteHead()).not.toBe(head);
  expect(calls.some((s) => s.startsWith('pr create'))).toBe(false);
  expect(git('show', remoteHead() + ':site/package-lock.json')).toBe('3');
});

it('refuses to replace another branch head or merge after a review block', async () => {
  await expect(reconcile(fixture('5 ' + 'a'.repeat(40)))).rejects.toThrow();
  expect(remoteHead()).toBe('');
  const context = fixture();
  await expect(
    reconcile({ ...context, gh: (...args) => (args[1] === 'view' ? '{}' : context.gh(...args)) }),
  ).rejects.toThrow();
  expect(calls.some((s) => s.startsWith('pr merge'))).toBe(false);
});

it('refuses an unrelated file on a pre-existing branch', async () => {
  writeFileSync(join(cwd, 'other'), 'work');
  git('add', 'other');
  git('commit', '-m', 'other');
  git('push', 'origin', 'HEAD:' + ref);
  const head = remoteHead();
  git('checkout', '--detach', base);
  await expect(reconcile(fixture('5 ' + head))).rejects.toThrow();
  expect(remoteHead()).toBe(head);
});

it('leaves an unowned branch alone and stops on missing checks', async () => {
  await expect(reconcile(fixture('', 41))).rejects.toThrow(/Timed out/);
  const head = remoteHead();
  git('checkout', '--detach', base);
  update('3');
  await expect(reconcile(fixture())).rejects.toThrow(/without its open PR/);
  expect(remoteHead()).toBe(head);
  expect(calls.some((s) => s.startsWith('pr merge'))).toBe(false);
});

it('rejects an unexpected staged file or an incomplete lock refresh before pushing', async () => {
  writeFileSync(join(cwd, 'unrelated'), 'unreleased work');
  git('add', 'unrelated');
  await expect(reconcile(fixture())).rejects.toThrow(/manifest and lockfile/);
  git('restore', '--staged', 'unrelated');
  writeFileSync(join(cwd, 'site/package-lock.json'), '1');
  await expect(reconcile(fixture())).rejects.toThrow(/manifest and lockfile/);
  expect(remoteHead()).toBe('');
});
