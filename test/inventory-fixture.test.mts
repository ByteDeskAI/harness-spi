import assert from 'node:assert/strict';
import processes from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { LocalKeychainVaultProvider } from '../examples/secret-providers/local-keychain-vault.mts';
import { sandbox } from './sandbox.mts';

test('reference inventory distinguishes locked, absent, empty and available items using a simulated OS', t => {
  const { cwd, write } = sandbox(t);
  const config = process.env.XDG_CONFIG_HOME;
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(original);
  let locked = false;
  const stub = t.mock.method(processes, 'spawnSync', (_command: string, args: string[]) => {
    if (args[0] === 'show-keychain-info') return locked ? { status: 1, stderr: 'locked' } : { status: 0 };
    if (args[2] === 'harness-spi.test.AVAILABLE') return { status: 0, stdout: 'example\n' };
    if (args[2] === 'harness-spi.default.BLANK') return { status: 0, stdout: '' };
    return { status: 1 };
  });
  syncBuiltinESMExports();
  t.after(() => {
    Object.defineProperty(process, 'platform', original);
    if (config === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = config;
    stub.mock.restore();
    syncBuiltinESMExports();
  });
  const exists = fs.existsSync;
  t.mock.method(fs, 'existsSync', (path: fs.PathLike) => path === '/usr/bin/security' || exists(path));
  process.env.XDG_CONFIG_HOME = cwd;
  const provider = new LocalKeychainVaultProvider();
  const index = write('harness-spi/local-keychain-index.json', {});
  assert.deepEqual(provider.listNames({}).names, []);
  fs.writeFileSync(index, '{');
  assert.deepEqual(provider.listNames({}).names, []);
  Object.defineProperty(process, 'platform', { value: 'linux' });
  assert.equal(provider.health({}).ok, true);
  assert.match(String(provider.health({ namespace: 'fixture' }).detail), /fixture/);
  assert.deepEqual(provider.resolveEnv({ names: ['ABSENT'] }).missingNames, ['ABSENT']);
  assert.equal(stub.mock.callCount(), 0);

  Object.defineProperty(process, 'platform', { value: 'darwin' });
  assert.equal(provider.health({}).status, 'healthy');
  locked = true;
  assert.equal(provider.health({}).status, 'locked');
  locked = false;
  const sample = { target: 'local', namespace: 'test', names: ['AVAILABLE', 'ABSENT', 'AVAILABLE'] };
  const resolved = provider.resolveEnv(sample);
  assert.deepEqual(resolved.env, { AVAILABLE: 'example' });
  assert.deepEqual(resolved.missingNames, ['ABSENT']);
  for (const dryRun of [false, true]) {
    assert.deepEqual(provider.provision({ ...sample, dryRun }).names, ['AVAILABLE']);
  }
  assert.throws(() => provider.provision({ target: 'local', names: ['BLANK'] }), /No requested/);
});
