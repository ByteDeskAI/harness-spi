import assert from 'node:assert/strict';
import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as paths from '../lib/paths.mts';
import { liteSatisfiesSemver as matches, listLiteProviders, readLiteHarnessDiscovery, resolveLiteSingleton, resolveLiteSpiHome } from '../lib/lite.mts';
import { satisfiesSemver } from '../lib/semver.mts';
import { sandbox } from './sandbox.mts';

const contract = 'harness-discovery@1';
const prefix = 'home/contracts/' + contract + '/providers/';

test('lite and full semver evaluators agree on supported complete comparator tuples', () => {
  const versions = ['0.0.1', '0.2.4', '1.0.0-a', '1.0.0-a.1', '1.0.0-a.2', '1.0.0-a.b', '1.0.0-b', '1.0.0',
    '1.0.1', '1.1.0', '2.0.0'];
  for (const v of versions) {
    for (const bound of versions) {
      for (const op of ['>', '>=', '<', '<=', '=', '^', '~', '']) {
        const range = op + bound;
        assert.equal(matches(v, range), satisfiesSemver(v, range), v + ' ' + range);
      }
    }
  }
  assert.ok(matches('1.0.0', 'X x *'));
  assert.ok(matches('1.0.0', '|| 1.0.0'));
  assert.ok(matches('1.0.0', '*'));
  assert.ok(matches('1.0.0'));
  assert.ok(!matches('bad', '<1.0.0'));
  assert.ok(!matches('1.0.0', 'bad'));
});

test('SPI paths isolate registration, metadata, subscriptions and tilde expansion', t => {
  const { env, cwd, write } = sandbox(t);
  const resolver = new paths.SpiPathResolver(env);
  for (const source of [env, { XDG_CONFIG_HOME: cwd }, { HOME: cwd }, { USERPROFILE: cwd }, {}]) {
    assert.equal(resolveLiteSpiHome(source), paths.resolveSpiHome(source));
  }
  assert.equal(resolver.homeDir, cwd);
  assert.equal(resolver.spiHome, join(cwd, 'home'));
  assert.equal(resolver.contractDir(contract), join(resolver.spiHome, 'contracts', contract));
  assert.equal(resolver.providersDir(contract), join(resolver.contractDir(contract), 'providers'));
  assert.equal(resolver.subscriptionsDir(contract), join(resolver.contractDir(contract), 'subscriptions'));
  assert.equal(resolver.suppressionsDir(contract), join(resolver.contractDir(contract), 'suppressions'));
  assert.equal(resolver.expandTilde('~/dir'), join(cwd, 'dir'));
  assert.deepEqual([resolver.configPath, resolver.bindingsPath, resolver.cacheDir, resolver.runDir, resolver.logsDir,
    resolver.localContractsDir], ['config.json', 'bindings.json', 'cache', 'run', 'logs', 'local-contracts'].map(p => join(resolver.spiHome, p)));
  assert.throws(() => paths.assertValidContractId('bad'));
  assert.throws(() => paths.assertValidProviderId('!'));
  assert.equal(paths.readJsonSafe(undefined, 1), 1);
  assert.equal(paths.hashFileSha256(cwd), null);
  assert.equal(paths.hashFileSha256(resolver.configPath), null);
  assert.equal(paths.checkDescriptorPermissions(null).ok, false);
  const link = join(cwd, 'link');
  symlinkSync(write('target', {}), link);
  assert.equal(paths.checkDescriptorPermissions(link).ok, process.platform === 'win32');
});

test('lite selection reports each rejection before applying environment, workspace and user overrides', t => {
  const { env, cwd, write } = sandbox(t);
  assert.throws(() => listLiteProviders('', { env }));
  assert.equal(readLiteHarnessDiscovery({ env }).tier, 'fallback');
  const common = { contract, transport: 'static', features: ['detect'], static: { harnesses: { a: {} } } };
  for (const [id, options] of Object.entries({
    a: {}, b: {}, c: { contractVersion: '1.0.1' }, top: { priority: 1 },
    stale: { transport: 'state', state: { registryFile: '~/missing' } }, off: { enabled: false }, unsupported: { transport: 'exec' },
    mismatch: { contractVersion: '2.0.0' }, invalid: { contractVersion: 'bad' }, slow: { contractVersion: '1.2.0' },
    bare: { features: null }, blocked: {}, other: { contract: 'other@1' },
  })) write(prefix + id + '.json', { ...common, id, ...options });
  write(prefix + 'no-id.json', {});
  write(prefix + 'folder/file.txt', {});
  write(prefix + 'ignored.txt', {});
  writeFileSync(join(cwd, prefix, 'broken.json'), '{');
  const opts = { env, workspaceRoot: cwd, requiredFeatures: ['detect'], contractRange: '<1.2.0' };
  const auto = resolveLiteSingleton(contract, { ...opts, workspaceBinding: { disabled: ['blocked'] } });
  assert.equal(auto.directive, 'top');
  assert.equal(auto.candidates.filter(c => c.status === 'skipped').length, 8);
  assert.equal(resolveLiteSingleton(contract, { ...opts, workspaceBinding: { disabled: ['top'] } }).directive, 'c');
  assert.equal(resolveLiteSingleton(contract, { ...opts, workspaceBinding: { disabled: ['top', 'c'] } }).directive, 'a');
  const key = paths.contractToEnvVar(contract);
  for (const provider of ['builtin', 'disabled', 'a']) {
    write('home/bindings.json', { contracts: { [contract]: { provider, contractRange: '^1.0.0', disabled: ['b'] } } });
    assert.equal(resolveLiteSingleton(contract, { env }).tier, 'user-binding');
    write('.harness-spi.json', { bindings: { [contract]: { preferred: ['missing', provider] } } });
    assert.equal(resolveLiteSingleton(contract, opts).tier, 'workspace');
    assert.equal(resolveLiteSingleton(contract, { ...opts, env: { ...env, [key]: provider } }).tier, 'env');
  }
  write('home/bindings.json', { contracts: { [contract]: { provider: 'missing' } } });
  assert.equal(resolveLiteSingleton(contract, { env: { ...env, [key]: 'absent' } }).tier, 'auto-priority');
  const draft = 'demo@0.1';
  write('home/contracts/demo@0.1/providers/test.json', { ...common, contract: draft, id: 'demo' });
  assert.equal(resolveLiteSingleton(draft, { env }).provider?.contractVersion, '0.1.0');
});

test('discovery merges project state, expands nested paths and falls back to static data', t => {
  const { env, cwd, write } = sandbox(t);
  const provider = { contract, id: 'demo', features: ['detect'] };
  const state = { registryFile: '~/registry.json', workspacesDir: '~/workspaces' };
  const opts = { scope: 'project', repoRoot: cwd, env, workspaceBinding: { provider: 'demo' } } as const;
  const save = (data: object): string => write(prefix + 'demo.json', { ...provider, ...data });
  save({ transport: 'state', state: {} });
  assert.equal(readLiteHarnessDiscovery(opts).ok, false);
  save({ transport: 'hybrid', transports: { state, static: { detect: { detectedIds: ['b'], updatedAt: 'now' } } } });
  assert.deepEqual(readLiteHarnessDiscovery(opts).result, { detectedIds: ['b'], harnesses: {}, updatedAt: 'now' });
  write('registry.json', {});
  assert.deepEqual(readLiteHarnessDiscovery(opts).result, { detectedIds: [], harnesses: {}, updatedAt: null });
  write('registry.json', { detectedIds: ['a'], harnesses: { a: { dir: '~', list: [1, '~\\sub'] } }, updatedAt: 'today' });
  const file = 'workspaces/' + paths.workspaceHash(cwd) + '.json';
  write(file, { detectedIds: ['a', 'b'] });
  assert.deepEqual(readLiteHarnessDiscovery(opts).result?.detectedIds, ['a', 'b']);
  write(file, { detectedIds: ['a', 'b'], harnesses: { a: { label: 'label' }, b: { dir: '~/b' } } });
  assert.deepEqual(readLiteHarnessDiscovery(opts).result?.harnesses, {
    a: { dir: cwd, list: [1, join(cwd, 'sub')], label: 'label' }, b: { dir: join(cwd, 'b') },
  });
  save({ transport: 'static', static: { harnesses: { demo: {} } } });
  assert.deepEqual(readLiteHarnessDiscovery(opts).result?.detectedIds, ['demo']);
  save({ transport: 'static', static: {} });
  assert.deepEqual(readLiteHarnessDiscovery(opts).result?.detectedIds, []);
});

test('Windows configuration paths and permission semantics match in both resolvers', t => {
  const { cwd, write } = sandbox(t);
  const file = write('descriptor.json', {});
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  assert.ok(platform);
  t.after(() => Object.defineProperty(process, 'platform', platform));
  Object.defineProperty(process, 'platform', { value: 'win32' });
  const env = { LOCALAPPDATA: cwd };
  assert.equal(paths.resolveSpiHome(env), join(cwd, 'harness-spi'));
  assert.equal(resolveLiteSpiHome(env), paths.resolveSpiHome(env));
  assert.ok(paths.checkDescriptorPermissions(file).ok);
});
