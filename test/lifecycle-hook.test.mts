import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './sandbox.mts';

test('lifecycle gate reads the staged snapshot and the requested Git trees', t => {
  const { cwd, write } = sandbox(t);
  const env = { HOME: cwd, PATH: process.env.PATH, NODE_V8_COVERAGE: process.env.NODE_V8_COVERAGE };
  const git = (...args: string[]): string => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const check = (expected?: RegExp, input?: string, arg = '--pre-push'): void => {
    const child = spawnSync(process.execPath, [resolve('scripts/check-lifecycle.mts'), ...(input === undefined ? [] : [arg])],
      { input, cwd, env, encoding: 'utf8' });
    assert.equal(child.status, expected ? 1 : 0, child.stderr);
    if (expected) assert.match(child.stderr, expected);
  };
  const push = (expected?: RegExp): void => {
    git('add', '.');
    const id = git('write-tree');
    check(expected, 'local ' + id + ' remote old\nlocal ' + id + '\n');
  };
  git('init', '--quiet');
  check();
  push();
  check(undefined, 'deleted ' + '0'.repeat(40) + '\n');
  check(/Unexpected Git/, 'invalid');
  check(/Cannot inspect/, 'ref ' + '1'.repeat(40));
  check(/Expected no arguments/, '', 'bad');
  const file = write('package.json', {});
  for (const [value, error] of [['', /Cannot read/], [Buffer.from([255]), /UTF-8/], ['{', /Invalid JSON/],
    ['[]', /JSON object/], ['{"version":"bad"}', /missing version/]] as const) {
    writeFileSync(file, value);
    git('add', '.');
    check(error);
  }
  const manifest = { name: 'demo', version: '1.2.3' };
  write('package.json', manifest);
  const primary = write('.claude-plugin/plugin.json', manifest);
  git('add', '.');
  writeFileSync(primary, '{}');
  check();
  unlinkSync(primary);
  symlinkSync('../package.json', primary);
  git('add', '.');
  check(/linked/);
  unlinkSync(primary);
  write('.claude-plugin/plugin.json', manifest);
  for (const entry of [{ lockfileVersion: 2 }, { lockfileVersion: 3 }, { packages: {} }]) {
    write('package-lock.json', entry);
    push(/Invalid root package/);
  }
  write('package-lock.json', { ...manifest, packages: { '': { version: '2.0.0' } } });
  push(/Version mismatch/);
  write('package-lock.json', { ...manifest, packages: { '': manifest } });
  write('site/package-lock.json', { packages: { '': {} } });
  write('.codex-plugin/plugin.json', { ...manifest, name: 'other' });
  push(/identity/);
  write('.codex-plugin/plugin.json', manifest);
  for (const output of [[], ['file'], ['.claude-plugin', '.claude-plugin']]) {
    write('vendor.json', { output });
    push(/output list/);
  }
  write('vendor.json', { output: ['.claude-plugin', 'missing'] });
  push(/Missing or linked/);
  write('vendor.json', { output: ['.claude-plugin', 'package.json'] });
  push();
  write('vendor.json', { enabled: false });
  write('.forge/manifest.json', {});
  push(/adoption/);
  for (const name of ['manifest', 'baseline', 'migrations', 'policy']) {
    const path = '.forge/' + name + '.json';
    const original: unknown = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(original && typeof original === 'object' && !Array.isArray(original));
    write(path, original);
  }
  for (const name of ['claude', 'codex']) write('.' + name + '-plugin/plugin.json', { ...manifest, name: 'harness-spi' });
  push();
  const path = '.forge/baseline.json';
  write(path, { schemaVersion: 1, files: [] });
  push(/Incomplete adoption/);
  write(path, { schemaVersion: 1, files: [{ path: 'unmanaged', sha256: '0'.repeat(64), owner: 'plugin' }] });
  push(/baseline.json entry/);
});
