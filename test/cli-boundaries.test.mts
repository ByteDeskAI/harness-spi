import assert from 'node:assert/strict';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { contractToEnvVar } from '../lib/paths.mts';
import { generateRegistryKeypair } from '../lib/signing.mts';
import { runCliAction as run } from '../lib/cli-core.mts';
import { executeCliArgv as cli } from '../scripts/harness-spi.mts';
import { sandbox, descriptor, spec, suite } from './sandbox.mts';

const script = resolve('scripts/harness-spi.mts');

test('CLI checks required arguments before performing actions', async t => {
  const ctx = sandbox(t, buildCatalog);
  ctx.env.HARNESS_SPI_REGISTRY_URL = 'http://127.0.0.1:1';
  const commands = [
    'schemas get', 'patterns get', 'templates get', 'base-objects get', 'contract resolve', 'contract get',
    'contract versions', 'contract init', 'contract lint', 'validate contract', 'contract validate', 'contract install-local',
    'contract diff', 'contract diff old', 'contract publish', 'contract deprecate', 'contract yank',
    'contract yank fixture@1', 'contract delete', 'registry init', 'validate descriptor', 'validate envelope',
    'auth register', 'auth domain-challenge', 'auth domain-verify', 'auth token-revoke', 'federate',
    'federate sync', 'federate unregister', 'construct plan', 'providers register', 'providers unregister',
    'providers unregister fixture@1', 'providers attest', 'providers attest --provider-id demo',
    'providers attest --provider-id demo --contract-id fixture@1', 'bind', 'invoke', 'invoke fixture@1',
    'compare', 'compare fixture@1', 'verify', 'events test', 'config catalog-add', 'config catalog-add --id demo',
    'config catalog-remove', 'config mode', 'codegen', 'codegen add-target', 'codegen verify-target',
  ];
  for (const cmd of commands) await assert.rejects(cli(cmd.split(' '), ctx), /missing|require|invalid/i, cmd);
  await assert.rejects(run('unknown.action', {}, ctx), /Unknown/);
  for (const cmd of ['events test fixture@1 --data {', 'invoke demo@1 read --params {', 'compare demo@1 read --mock-json {']) {
    await assert.rejects(cli(cmd.split(' '), ctx), /Invalid JSON/);
  }
  for (const cmd of [[], ['help'], ['--help'], ['-h']]) assert.equal((await cli(cmd)).kind, 'help');
  for (const cmd of ['catalog', 'schemas', 'patterns', 'templates', 'base-objects', 'providers', 'config', 'search policy guard']) {
    assert.ok((await cli(cmd.split(' '), ctx)).ok, cmd);
  }
  assert.equal((await cli(['semver'], ctx)).ok, false);
});

test('CLI contract target aliases and catalog settings', async t => {
  const ctx = sandbox(t, buildCatalog);
  const { cwd, write } = ctx;
  const file = write('contract.json', spec);
  write('tck.json', suite);
  const uri = pathToFileURL(file).href;
  write('versions.json', { versions: [spec.version] });
  const contract = spec.id;
  assert.ok((await run('contract.installLocal', { path: cwd }, ctx)).ok);
  for (const target of [{ uri }, { contract }]) {
    assert.ok((await run('contract.resolve', target, ctx)).ok);
    assert.ok((await run('contract.get', target, ctx)).ok);
    assert.ok((await run('contract.versions', target, ctx)).ok);
  }
  for (const target of [{ path: file }, { dir: cwd }, { contract }, { uri }]) {
    assert.ok((await run('contract.validate', target, ctx)).ok);
  }
  for (const target of [{ dir: cwd }, { target: contract }, { contractObj: spec }]) {
    assert.ok((await run('contract.lint', target, ctx)).ok);
  }
  assert.ok((await run('contract.diff', { oldPath: contract, newPath: uri }, ctx)).ok);
  await assert.rejects(run('contract.diff', { oldPath: contract, newPath: 'local/missing@1' }, ctx), /Failed to resolve/);
  assert.ok(!(await run('contract.publish', { path: cwd }, ctx)).ok);
  assert.ok((await run('contract.init', { contract: 'local/next@1' }, ctx)).ok);
  assert.ok((await run('construct.plan', { contract: 'harness-discovery@1' }, ctx)).ok);
  assert.ok((await run('codegen', { uri, package_name: 'demo', provider_id: 'example', plugin_name: 'fixture' }, ctx)).ok);
  assert.ok(!(await run('codegen', { contract: 'local/missing@1' }, ctx)).ok);
  assert.ok((await cli(['codegen', 'add-target', '--lang=demo'], ctx)).ok);
  assert.ok(!(await cli(['codegen', 'verify-target', '--lang=demo'], ctx)).ok);
  assert.ok((await cli(['codegen', 'add-target', 'another', '--out=tmp'], ctx)).ok);
  assert.ok(!(await cli(['codegen', 'verify-target', 'another', '--dir=tmp'], ctx)).ok);
  for (const mode of ['http-only', 'local-only']) assert.ok((await cli(['config', 'mode', '--mode=' + mode], ctx)).ok);
  for (const id of ['first', 'second', 'first']) {
    assert.ok((await cli(['config', 'catalog-add', '--id=' + id, '--source=' + uri], ctx)).ok);
  }
  assert.ok((await cli(['config', 'catalog-remove', '--id=second'], ctx)).ok);
  assert.ok((await cli(['config', 'catalog-remove', 'first'], ctx)).ok);
  assert.equal((await run('feed', {}, ctx)).source, 'catalog-fallback');
});

test('provider sync handles files, entrypoints, inferred transports and stale registrations', async t => {
  const ctx = sandbox(t);
  const { cwd, write } = ctx;
  const contract = spec.id;
  const data = { name: 'Example', priority: 4, stage: 1, enabled: true, features: ['read'],
    health: { mode: 'none' }, opRouting: { read: 'static' }, contractUri: pathToFileURL(write('contract.json', spec)).href };
  const base = write('provider.json', { ...descriptor, ...data, metadata: { key: 1 } });
  const manifest = { plugin: 'fixture', version: spec.version, spiVersion: '0.2' };
  assert.equal((await run('providers.syncPlugin', { dir: cwd }, ctx)).ok, false);
  const entry = { contract, id: 'base', descriptorFile: 'provider.json' };
  const file = write('capabilities.json', { ...manifest, provides: [entry, ...[
    { ...entry, ...data, contractVersion: spec.version, static: {}, state: {}, ipc: {}, exec: {} },
    { static: {} }, { exec: { command: process.execPath } }, { state: { registryFile: 'absent' } },
    { ipc: { protocol: 'unix', socketPath: '/missing' } }, { entrypoint: 'a.js' }, { entrypoint: 'a.cjs', args: ['one'] },
    { entrypoint: 'a.mjs', exec: { timeoutMs: 50 } }, { entrypoint: 'a.mts' }, { entrypoint: 'a.sh' },
    { entrypoint: 'a.py', args: ['one'] }, {}, { descriptorFile: 'missing' }, { descriptorFile: 'invalid.json' },
  ].map((item, index) => ({ ...item, contract, id: 'example' + index }))] });
  write('invalid.json', []);
  const preview = await run('providers.syncPlugin', { path: file, dry_run: true }, ctx);
  assert.equal(preview.errors.length, 2);
  assert.equal(preview.skipped.length, 1);
  assert.equal(preview.synced.length, 12);
  assert.equal(preview.synced[0]?.descriptor.name, data.name);
  write('capabilities.json', { ...manifest, provides: [entry, { ...descriptor, id: 'second' }] });
  assert.ok((await run('providers.syncPlugin', { workspaceRoot: cwd }, ctx)).ok);
  write('capabilities.json', { ...manifest, provides: [entry] });
  for (const dryRun of [true, false]) {
    const result = await run('providers.syncPlugin', { prune: true, dryRun }, ctx);
    assert.equal(result.pruned.length, 1);
  }
  write('capabilities.json', manifest);
  assert.ok((await run('providers.syncPlugin', {}, ctx)).ok);
  assert.ok((await run('validate.capabilities', { file }, ctx)).ok);
  assert.ok((await run('validate.capabilities', { dir: cwd }, ctx)).ok);
  assert.ok((await run('validate.capabilities', {}, ctx)).ok);
  assert.ok((await run('validate.plugin', { path: cwd, run_tck: true }, ctx)).ok);
  assert.ok((await run('validate.plugin', {}, ctx)).ok);
  assert.ok((await run('validate.descriptor', { path: base }, ctx)).ok);
  assert.equal((await run('validate.envelope', { path: base }, ctx)).ok, false);
});

test('CLI provider comparison, selection and fallback preserve actionable errors', async t => {
  const ctx = sandbox(t);
  const { cwd, write } = ctx;
  const contract = spec.id;
  const op = 'read';
  const params = { id: 'demo' };
  write('contract.json', spec);
  write('tck.json', suite);
  await run('contract.installLocal', { dir: cwd }, ctx);
  assert.equal((await run('compare', { contract, op }, ctx)).ok, false);
  assert.equal((await run('compare', { contract, op, providers: ['missing'] }, ctx)).ok, false);
  assert.equal((await run('invoke', { contract, op, provider: 'mock' }, ctx)).error?.code, 'INVALID_PARAMS');
  assert.equal((await run('invoke', { contract, op, mockResult: 77 }, ctx)).output, 77);
  assert.equal((await run('invoke', { contract, op, cardinality: 'collection' }, ctx)).transport, 'collection');
  assert.equal((await run('invoke', { contract, op, cardinality: 'pipeline' }, ctx)).transport, 'pipeline');
  const file = write('descriptor.json', { ...descriptor, static: { read: { old: 1, value: 1 } } });
  assert.ok((await cli(['providers', 'register', file], ctx)).ok);
  assert.ok((await cli(['providers', 'register', '--file', file], ctx)).ok);
  const alt = { ...descriptor, id: 'second', static: { read: { value: 2, added: 1 } } };
  assert.ok((await cli(['providers', 'register', '--json-input', JSON.stringify(alt)], ctx)).ok);
  const comparison = await run('compare', { contract, op, params, mockResult: 3 }, ctx);
  assert.equal(comparison.runs.length, 3);
  assert.equal(comparison.summary.identicalOutputs, false);
  const collection = await run('invoke', { contract, op, cardinality: 'collection' }, ctx);
  assert.match(String(collection.provider), /second/);
  assert.equal((await run('invoke', { contract, op, params, provider: 'missing' }, ctx)).ok, false);
  assert.equal((await run('invoke', { contract, op: 'absent', provider: 'demo' }, ctx)).ok, false);
  assert.ok((await run('bind', { contract, provider: 'demo' }, ctx)).ok);
  assert.ok((await run('bind', { contract, range: '^1' }, ctx)).ok);
  assert.ok((await run('explain', { contract, requiredFeatures: ['read'] }, ctx)).ok);
  assert.ok((await run('events.test', { contract }, ctx)).ok);
  assert.ok((await cli(['providers', 'unregister', contract, 'demo'], ctx)).ok);
  assert.ok((await cli(['providers', 'unregister', '--contract=' + contract, '--provider=second'], ctx)).ok);
});

test('doctor distinguishes stale provider files, permissions, cache and socket metadata', async t => {
  const ctx = sandbox(t);
  const { write } = ctx;
  const stale = write('home/contracts/local__sample@1/providers/demo.json', {
    ...descriptor, health: { mode: 'file-exists', path: join(ctx.cwd, 'absent') } });
  chmodSync(stale, 0o666);
  write('home/run/fixture.sock', {});
  write('home/run/other.txt', {});
  write('home/cache/catalog.json', {});
  const initial = await run('doctor', {}, ctx);
  assert.ok(initial.issues.length);
  assert.equal(initial.sockets.length, 1);
  assert.ok(existsSync(stale));
  const pruned = await run('doctor', { prune: true }, ctx);
  assert.ok(pruned.pruned.includes(stale));
  assert.ok(!existsSync(stale));
});

test('worker recovers from malformed frames and serves subsequent requests', t => {
  const { cwd, env } = sandbox(t);
  env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  const input = [' ', '{', '{}', JSON.stringify({ id: 42, argv: ['bad'], envDelta: { TEST: 1 } }),
    JSON.stringify({ id: 'help', argv: ['help'] }), JSON.stringify({ id: 'last', argv: ['config'], cwd, unsetEnv: ['TEST'] })].join('\n');
  const output = execFileSync(process.execPath, [script, 'worker-stdio'], { env, cwd, encoding: 'utf8', input, timeout: 8000 });
  const invalid = spawnSync(process.execPath, [script, 'semver'], { env, cwd, encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /"validVersion": false/);
  const frames = execFileSync(process.execPath, [script, 'mcp'], { env, cwd, encoding: 'utf8',
    input: ' \n{\n{"jsonrpc":"2.0","id":2,"method":"ping"}\n', timeout: 8000 });
  assert.match(frames, /-32700/);
  assert.match(frames, /"id":2,"result":{}/);
  assert.match(output, /Invalid worker-stdio JSON/);
  assert.match(output, /"id":"42","ok":false/);
  assert.match(output, /"id":"last","ok":true/);
  assert.match(execFileSync(process.execPath, [script, 'help'], { env, cwd, encoding: 'utf8' }), /harness-spi/);
});

test('serve announces a usable ephemeral loopback endpoint', async t => {
  const { cwd, env } = sandbox(t, buildCatalog);
  env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  // Exit via Node shutdown so the CLI can finish writing its profiles on SIGTERM.
  const shutdown = 'process.on("SIGTERM", () => process.exit(0))';
  const child = spawn(process.execPath, ['--import=data:text/javascript,' + encodeURIComponent(shutdown), script, 'serve', '--port=0', '--host=127.0.0.1', '--writable',
    '--data-dir=store', '--catalog-dir=' + env.HARNESS_SPI_CATALOG_DIR], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(child, 'close');
  try {
    const signal = AbortSignal.timeout(8000);
    const [chunk] = await once(child.stdout, 'data', { signal });
    assert.ok(Buffer.isBuffer(chunk));
    const url = chunk.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert.ok(url);
    const response = await fetch(url + '/.well-known/harness-spi.json', { signal });
    assert.ok(response.ok);
    await response.text();
  } finally {
    child.kill();
    await closed;
  }
});

test('CLI reads local schema files and validates optional registry settings', async t => {
  const ctx = sandbox(t);
  const { cwd, write } = ctx;
  const domain = 'demo.example';
  const file = write('sample/contract.json', spec);
  write('sample/tck.json', suite);
  assert.equal((await run('codegen', { contract: file, lang: 'ts' }, ctx)).ok, true);
  assert.equal((await run('codegen', { contract: cwd }, ctx)).ok, false);
  for (const flags of ['--cardinality=wrong', '--fail-mode=wrong']) {
    await assert.rejects(cli(['contract', 'init', 'local/new@1', flags], ctx), /Invalid/);
  }
  await assert.rejects(run('providers.register', {}, ctx), /Missing provider descriptor/);
  assert.ok((await run('registry.init', { domain }, ctx)).ok);
  assert.ok((await run('registry.build', { sign: true, out: 'first' }, ctx)).ok);
  assert.ok((await cli(['registry', 'build', '--dir=.', '--out=second', '--sign', '--kid=test'], ctx)).ok);
  write('signing.json', generateRegistryKeypair('temporary'));
  assert.ok((await cli(['registry', 'build', '--sign-key=signing.json', '--out=third'], ctx)).ok);
  assert.ok((await cli(['registry', 'validate', '--dir=third'], ctx)).ok);
  assert.ok(!(await run('registry.validate', {}, ctx)).ok);
  assert.ok(!(await cli(['validate', 'capabilities', '--file=missing.json'], ctx)).ok);
  assert.ok(!(await cli(['validate', 'plugin', '--dir=sample'], ctx)).ok);
});

test('CLI defaults stay within the workspace for local plans, omitted settings and unresolved contracts', async t => {
  const ctx = sandbox(t);
  const { write, cwd } = ctx;
  const contract = spec.id;
  const args = { contract, op: 'read', prefetchedContractSpec: null };
  assert.equal((await run('invoke', { ...args, lockfile_mode: 'warn' }, ctx)).ok, false);
  assert.equal((await run('invoke', { ...args, provider: 'inline-mock', mockResult: false }, ctx)).output, false);
  const pipeline = { ...args, cardinality: 'pipeline' };
  assert.ok((await run('invoke', { ...pipeline, policy: 'transform-chain' }, ctx)).ok);
  assert.ok((await run('bind', { contract, provider: 'disabled' }, ctx)).ok);
  ctx.env[contractToEnvVar(contract)] = 'disabled';
  assert.partialDeepStrictEqual(await run('invoke', pipeline, ctx), { provider: 'disabled' });
  for (const action of ['explain', 'bind'] as const) await assert.rejects(run(action, { contract: 'bad' }, ctx), /Invalid/);
  for (const flags of [{}, { run_composition: false }]) {
    assert.equal((await run('verify', { contract, ...flags }, ctx)).ok, false);
  }
  assert.ok((await run('semver.check', { version: spec.version }, ctx)).ok);
  const path = write('.harness-spi.json', { spiVersion: '0.2', bindings: {} });
  assert.ok((await run('validate.bindings', { path }, ctx)).ok);
  assert.ok((await cli(['lock', 'generate'], ctx)).ok);
  assert.ok(!(await cli(['validate', 'capabilities'], ctx)).ok);
  assert.ok(!(await cli(['validate', 'plugin'], ctx)).ok);
  assert.ok(!(await cli(['registry', 'validate'], ctx)).ok);
  assert.ok((await run('registry.build', {}, ctx)).ok);
  for (const opts of [{}, { out: 'custom' }]) {
    const result = await run('registry.exportWorker', opts, ctx);
    assert.ok(result.ok && 'outDir' in result && typeof result.outDir === 'string' && result.outDir.startsWith(cwd));
  }
  const added = await run('config.catalogAdd', { id: 'test', source: pathToFileURL(cwd).href }, ctx);
  assert.equal(added.config.catalogs?.[0]?.priority, 200);
  write('legacy.json', { transport: 'static' });
  write('capabilities.json', { spiVersion: '0.2', plugin: 'demo', version: spec.version, provides: [
    { contract, id: 'first', entrypoint: 'example.mjs' },
    { contract, id: 'second', static: { read: 1 }, health: { mode: 'none' } },
    { contract, id: 'third', descriptorFile: 'legacy.json', static: { read: 2 } },
  ] });
  const sync = await run('providers.syncPlugin', {}, ctx);
  assert.equal(sync.synced.length, 3, JSON.stringify(sync.errors));
});
