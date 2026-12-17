import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('replay is manual, read-only and cannot be switched to a live run', () => {
  const yaml = readFileSync('.github/workflows/replay-spi.yml', 'utf8');
  assert.match(yaml, /on:\n  workflow_dispatch:\n    inputs:\n      dry_run:/);
  assert.match(yaml, /if: .*inputs\.dry_run.*refs\/heads\/main/);
  assert.match(yaml, /permissions:\n  contents: read\n  packages: read/);
  assert.doesNotMatch(yaml, /: write|secrets\.|repository_dispatch:|workflow_call:|create-github-app-token|upload-artifact/);
  assert.match(yaml, /persist-credentials: false/);
  assert.match(yaml, /\[architect, registry\]/);
});

test('replay API denies unexpected calls, unverified merges, wrong heads and duplicate dispatches', t => {
  const dir = mkdtempSync(join(tmpdir(), 'replay-api-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const sha = 'a'.repeat(40);
  const repo = 'Helms-AI/harness-spi-registry';
  const call = (...args: string[]): number | null => spawnSync('bash', ['.github/replay/gh', ...args], {
    env: {PATH: process.env.PATH, REPLAY: dir, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, HEAD_SHA: sha},
  }).status;
  const dispatch = ['api', '-X', 'POST', 'repos/' + repo + '/dispatches', '-f', 'event_type=harness-spi-published',
    '-f', 'client_payload[version]=0.16.1', '-f', 'client_payload[revision]=' + sha];
  assert.notEqual(call('release', 'create', 'v1'), 0);
  assert.notEqual(call(...dispatch.slice(0, -1)), 0);
  assert.equal(call(...dispatch), 0);
  assert.notEqual(call(...dispatch), 0);
  const merge = ['pr', 'merge', '1', '--squash', '--match-head-commit'];
  assert.notEqual(call(...merge, sha), 0);
  writeFileSync(join(dir, 'passed'), sha + '\n');
  assert.notEqual(call(...merge, 'b'.repeat(40)), 0);
  assert.equal(call(...merge, sha), 0);
});

test('a simulated green PR requires the tested head on the local remote', t => {
  const dir = mkdtempSync(join(tmpdir(), 'replay-pr-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'passed'), 'a'.repeat(40));
  writeFileSync(join(dir, 'base'), 'b'.repeat(40));
  const view = spawnSync('bash', ['.github/replay/gh', 'pr', 'view', '1', '--json', 'state'], {
    env: {PATH: process.env.PATH, REPLAY: dir, GITHUB_REPOSITORY: 'Helms-AI/harness-spi-architect'},
  });
  assert.notEqual(view.status, 0);
});
