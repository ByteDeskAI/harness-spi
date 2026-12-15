import assert from 'node:assert/strict';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { chmodSync, existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { bindContract, checkDescriptorHealth, listProviders, readUserBindings, writeUserBindings, readWorkspaceBindings, registerProvider, unregisterProvider, SpiContainer } from '../lib/container.mts';
import { createSpiEvent, dispatchContractEvent, isEventSuppressed, SpiEventBus, subscriptionMatchesEvent } from '../lib/events.mts';
import { generateLockfile, verifyLockfile } from '../lib/lockfile.mts';
import { contractToEnvVar, contractSuppressionsDir, contractSubscriptionsDir,
  resolveProviderEntrypointFile, sha256Hex } from '../lib/paths.mts';
import { CircuitBreakerMiddleware, DlpRedactChainStrategy, FailFastDenyStrategy, FirstMatchStrategy,
  ParallelFailFastDenyStrategy, TransformChainStrategy, type PipelineExecutionContext } from '../lib/strategies.mts';
import { StaticTransport, TransportRegistry } from '../lib/transports.mts';
import type { ProviderDescriptor, ProviderEntry } from '../lib/types.mts';
import { ContractUriResolver } from '../lib/uri-resolver.mts';
import { deleteRegistryCredential, getRegistryCredential, resolveRegistryBearerToken, saveRegistryCredential } from '../lib/auth-store.mts';
import { runCliAction } from '../lib/cli-core.mts';
import { sandbox, descriptor, spec } from './sandbox.mts';

const contract = spec.id;
const key = contractToEnvVar(contract);

test('binding precedence, explicit order, disabled contracts and stale metadata', async t => {
  const { cwd: workspaceRoot, env, write } = sandbox(t);
  env.HARNESS_SPI_LOCKFILE_MODE = 'bad';
  const spi = new SpiContainer({ env, workspaceRoot });
  assert.equal(spi.lockfileMode, 'off');
  assert.throws(() => bindContract(contract, { env, scope: 'workspace' }));
  assert.throws(() => bindContract(contract, { env, contractRange: '?' }));
  assert.throws(() => spi.resolveCandidates(contract, { contractRange: '?' }));
  const path = write('.harness-spi.json', {});
  writeFileSync(path, '{');
  for (let i = 0; i < 2; i++) assert.equal(readWorkspaceBindings(workspaceRoot), null);
  const recommendations = [{ contract, provider: 'demo' }];
  write('.harness-spi.json', { recommendedProviders: recommendations });
  for (let i = 0; i < 2; i++) assert.deepEqual(readWorkspaceBindings(workspaceRoot)?.recommendedProviders, recommendations);
  const prefix = 'home/contracts/local__sample@1/providers/';
  for (const [id, fields] of Object.entries({ invalid: { contractVersion: 'wrong' }, mismatch: { contractVersion: '2.0.0' },
    off: { enabled: false }, absent: { features: [] }, demo: {}, second: { priority: 1 } })) {
    write(prefix + id + '.json', { ...descriptor, ...fields, id });
  }
  const reasons = spi.explain(contract, { requiredFeatures: ['read'] }).candidates.map(c => c.reason);
  for (const reason of ['invalid-contract-version', 'disabled-in-descriptor', 'missing-feature']) {
    assert.ok(reasons.includes(reason), JSON.stringify(reasons));
  }
  for (const provider of ['builtin', 'disabled']) {
    bindContract(contract, { env, provider });
    assert.equal(spi.explain(contract).winningTier, 'user-binding');
    bindContract(contract, { env, provider, scope: 'workspace', workspaceRoot, contractRange: '^1' });
    assert.equal(spi.explain(contract).winningTier, 'workspace');
    bindContract(contract, { env, provider: 'auto', scope: 'workspace', workspaceRoot, contractRange: 'auto' });
  }
  env[key] = 'disabled';
  assert.ok((await spi.invokeSingleton(contract, 'read', {})).disabled);
  assert.ok((await spi.invokeCollection(contract, 'read', {})).disabled);
  assert.ok((await spi.invokePipeline(contract, 'read', {})).disabled);
  env[key] = 'second, demo';
  assert.equal(spi.explain(contract, { cardinality: 'collection' }).winners[0]?.id, 'second');
  assert.equal(spi.explain(contract, { cardinality: 'pipeline' }).winningTier, 'env');
  const breaker = new CircuitBreakerMiddleware({ threshold: 1, cooldownMs: 0 });
  breaker.recordFailure(contract, 'demo');
  assert.equal(breaker.isOpen(contract, 'demo'), false);
});

test('hybrid dispatch uses viable routes and refreshes stale state', async t => {
  const { env, write } = sandbox(t);
  const spi = new SpiContainer({ env }).useTransport(new StaticTransport()).usePipelineStrategy(new FirstMatchStrategy());
  const file = write('state.json', { read: 1 });
  utimesSync(file, 1, 1);
  const base = { ...descriptor, transport: 'hybrid', transports: { state: { registryFile: file, maxStalenessMs: 2 },
    static: descriptor.static } } as const;
  const entry = (d: ProviderDescriptor, ok = true): ProviderEntry =>
    ({ contract, descriptor: d, id: d.id, file, permissions: { ok }, health: { ok: true, status: 'healthy' } });
  assert.equal((await spi.invokeDescriptor(entry(base), 'read', {})).result, 42);
  const reversed = { ...base, opRouting: { read: ['unregistered', 'ipc', 'state'] } } as const;
  assert.equal((await spi.invokeDescriptor(entry(reversed), 'read', {})).result, 1);
  const incomplete = { ...base, transports: {} };
  assert.ok(!(await spi.invokeDescriptor(entry(incomplete), 'read', {})).ok);
  assert.ok(!checkDescriptorHealth(incomplete, env).ok);
  assert.equal((await spi.invokeDescriptor(entry({ ...descriptor, transport: 'exec' }, false), 'read', {})).error?.code, 'PERMISSION_DENIED');
  assert.equal(checkDescriptorHealth({ ...descriptor, contract: 'agent-messaging@1', transport: 'ipc',
    ipc: { protocol: 'unix', socketPath: file } }, env).status, 'invalid');
  assert.throws(() => registerProvider({ ...descriptor, contractVersion: 'bad' }, { env }));
  assert.equal((await spi.invokePipeline(contract, 'read', {}, { policy: 'missing' })).error?.code, 'INVALID_REQUEST');
  const result = await spi.invokePipeline(contract, 'read', {}, { fallback: () => ({ payload: 2 }) });
  assert.equal(result.payload, 2);
  registerProvider({ ...descriptor, static: {} }, { env });
  const offline = new SpiContainer({ env, transports: new TransportRegistry() });
  for (let i = 0; i < 3; i++) {
    assert.equal((await spi.invokeSingleton(contract, 'missing', {})).error?.code, 'UNSUPPORTED_OP');
    assert.equal((await offline.invokeSingleton(contract, 'read', {})).error?.code, 'UNAVAILABLE');
  }
  assert.equal(spi.explain(contract).winners.length, 1);
  assert.ok(offline.explain(contract).candidates.some(c => c.reason === 'circuit-open'));
  offline.resetCircuits();
  assert.equal(offline.explain(contract).winners.length, 1);
});

test('pipeline strategies preserve fail mode and rank simultaneous decisions', async () => {
  const parallel = new ParallelFailFastDenyStrategy();
  const ctx: PipelineExecutionContext<{ decision?: string; reason?: string }> = {
    contract, tier: 'injected', op: 'read', params: {}, failMode: 'fail-open', candidates: [{ id: 'demo' }],
    runStage: async ({ id: provider }) => ({ ok: false, provider }),
  };
  assert.deepEqual((await parallel.execute({ ...ctx, candidates: [] })).stages, []);
  for (const strategy of [new DlpRedactChainStrategy(), new TransformChainStrategy()]) {
    assert.equal((await strategy.execute(ctx)).ok, true);
    assert.equal((await strategy.execute({ ...ctx, failMode: 'fail-closed' })).ok, false);
    const result = await strategy.execute({ ...ctx, params: { text: 'before', payload: {} },
      runStage: async () => ({ ok: true, provider: 'demo', result: { redactedText: 'after', redactedPayload: { sanitized: true },
        findings: ['example'], changed: true, clean: false } }) });
    assert.deepEqual(result.payload, { sanitized: true });
  }
  for (const strategy of [new FailFastDenyStrategy(), parallel]) {
    for (const decision of ['ask', 'prompt', 'forbidden', 'deny', 'allow', 'other', undefined]) {
      const result = await strategy.execute({ ...ctx, runStage: async () => ({ ok: true, provider: 'demo', result: { decision } }) });
      const expected = ['ask', 'prompt'].includes(decision ?? '') ? 'ask' : ['deny', 'forbidden'].includes(decision ?? '') ? 'deny' : 'allow';
      assert.partialDeepStrictEqual(result.verdict, { decision: expected });
    }
  }
  for (const sync of [true, false]) {
    const result = await parallel.execute({ ...ctx, failMode: sync ? 'fail-closed' : 'fail-open',
      runStage: () => { if (sync) throw new Error('offline'); return Promise.reject('offline'); } });
    assert.partialDeepStrictEqual(result.verdict, { decision: sync ? 'deny' : 'allow' });
  }
  const first = new FirstMatchStrategy();
  assert.equal((await first.execute(ctx)).handled, false);
  assert.equal((await first.execute({ ...ctx, runStage: async () => ({ ok: true, provider: 'demo', result: { handled: true } }) })).result, null);
});

test('CLI projects scan and redact results from a mixed set of pipeline stages', async t => {
  const ctx = sandbox(t);
  const contract = 'dlp-sanitizer@0.1';
  const scan = 'scan-payload';
  const redact = 'redact-payload';
  const findings = [null, { severity: 'unknown', ruleId: '', category: '', path: null, message: null, matchPreview: null },
    {}, { ruleId: 'demo', category: 'demo', path: 'x', matchPreview: 'a', severity: 'low', message: 'test' }];
  const invoke = (op: string, params: object, policy?: string) => runCliAction('invoke', { contract, op, params: { ...params },
    cardinality: 'pipeline', prefetchedContractSpec: null, policy, failMode: 'fail-open' }, ctx);
  for (const params of [{}, { payload: null, text: null }]) {
    assert.partialDeepStrictEqual((await invoke(redact, params)).output, { clean: true, changed: false });
  }
  registerProvider({ ...descriptor, contractVersion: '0.1.0', contract, static: {
    [scan]: { decision: 'ask', findings }, [redact]: { redactedText: 'safe', redactedPayload: {}, findings, changed: true },
  } }, ctx);
  assert.partialDeepStrictEqual((await invoke(scan, {})).output, { clean: false, findingCount: 3 });
  assert.partialDeepStrictEqual((await invoke(redact, { text: 'raw', payload: {} })).output, { redactedText: 'safe', findingCount: 3 });
  assert.partialDeepStrictEqual((await invoke(scan, {}, 'transform-chain')).output, { decision: 'allow' });
  assert.equal((await invoke(scan, {}, 'absent')).ok, false);
});

test('workspace locks reject invalid pins and expose each enforcement warning', async t => {
  const { env, cwd: workspaceRoot, write } = sandbox(t, buildCatalog);
  const options = { env, workspaceRoot };
  const path = 'harness-spi.lock.json';
  registerProvider(descriptor, { env });
  const spi = SpiContainer.builder().withEnv(env).withLockfileMode('warn').withLockfilePath(join(workspaceRoot, path)).build();
  const warning = (): string | undefined => spi.explain(contract).lockfileWarnings?.[0]?.reason;
  assert.equal(warning(), 'missing-lockfile');
  assert.equal((await verifyLockfile(options)).ok, false);
  write(path, { contracts: [] });
  assert.equal(warning(), 'invalid-lockfile');
  assert.equal(warning(), 'invalid-lockfile');
  assert.equal((await verifyLockfile(options)).ok, false);
  write(path, { contracts: {} });
  assert.equal(warning(), 'unlocked-contract');
  for (const [pin, reason] of [[{ resolvedVersion: '1.0.1' }, 'lockfile-version-mismatch'],
    [{ providers: { demo: { contractVersion: '1.0.2' } } }, 'lockfile-provider-version-mismatch'],
    [{ providers: { demo: { entrypointSha256: 'wrong' } } }, 'lockfile-entrypoint-missing']] as const) {
    write(path, { contracts: { [contract]: pin } });
    assert.equal(warning(), reason);
  }
  const file = write('contract.json', spec);
  const goodUri = pathToFileURL(file).href;
  const hash = sha256Hex(readFileSync(file));
  for (const bad of ['invalid', 'ftp://example.org', 'http://example.org', 'http://127.0.0.1:1',
    pathToFileURL(workspaceRoot).href, goodUri + '.missing']) {
    write(path, { contracts: { [contract]: { resolvedUri: bad, contractSha256: hash, tckUrl: bad, tckSha256: hash } } });
    const report = await verifyLockfile(options);
    assert.equal(report.missing.length + report.mismatches.length, 2);
  }
  write(path, { contracts: { [contract]: { resolvedUri: goodUri, contractSha256: hash, providers: { demo: { entrypointSha256: hash }, missing: {} } },
    'other@1': {}, 'empty@1': null } });
  const report = await verifyLockfile(options);
  assert.equal(report.missing.length, 3);
  assert.equal(report.mismatches[0]?.artifact, 'provider');
  assert.ok(!(await generateLockfile({ ...options, contracts: ['local/missing@1'] })).ok);
  const discovery = 'harness-discovery@1';
  write('.harness-spi.json', { bindings: { [discovery]: {} }, recommendedProviders: [
    { contract: discovery }, { contract: 'policy-guard@1', contractRange: '^1' }, { contract: 'voice-profile@0.1' }, {}] });
  assert.ok((await generateLockfile(options)).ok);
  assert.ok((await verifyLockfile(options)).ok);
  assert.equal(listProviders(contract, { env }).length, 1);
});

test('subscriptions apply selectors, cooldowns, permissions and expiring suppression', async t => {
  const { cwd, env, write } = sandbox(t);
  const bus = new SpiEventBus({ env });
  const delivery = { transport: 'exec', command: process.execPath, args: ['-e', 'process.stdin.resume()'] } as const;
  assert.throws(() => bus.subscribe(contract, { id: 'bad', delivery: { ...delivery, command: '' } }));
  assert.throws(() => createSpiEvent({ contract, type: ' ', source: 'fixture', data: {} }));
  const event = createSpiEvent({ contract, type: 'change', source: '', id: 'id', subject: cwd,
    time: '2026-01-01T00:00:00Z', data: { scope: 'project', harness: 'test' } });
  const filter = { scopes: ['project'], harnesses: ['test'] };
  bus.subscribe(contract, { id: 'first', delivery, filter, events: ['change'], cooldownMs: 60000 });
  const sub = bus.listSubscriptions(contract)[0];
  assert.ok(sub);
  const match = sub.subscription;
  assert.ok(subscriptionMatchesEvent(match, event));
  for (const patch of [{ enabled: false }, { events: ['other'] }, { filter: { scopes: ['global'] } }, { filter: { harnesses: ['other'] } }]) {
    assert.ok(!subscriptionMatchesEvent({ ...match, ...patch }, event));
  }
  assert.ok(subscriptionMatchesEvent({ ...match, filter: { scopes: ['global'], harnesses: ['other'] } }, { ...event, data: null }));
  const suppression = bus.suppress(contract, { owner: 'demo', subjects: [cwd, 'relative'], eventTypes: [event.type] });
  assert.ok(dispatchContractEvent(event, { env }).suppressed);
  assert.ok(!isEventSuppressed({ ...event, type: 'other' }, { env }));
  assert.ok(!isEventSuppressed({ ...event, subject: 'other' }, { env }));
  assert.ok(!isEventSuppressed(event, { env, now: suppression.suppression.expiresAt + 1 }));
  assert.ok(!existsSync(suppression.file));
  assert.ok(dispatchContractEvent(event, { env }).dispatched[0]?.ok);
  assert.equal(dispatchContractEvent(event, { env }).dispatched.length, 0);
  chmodSync(sub.file, 0o666);
  assert.ok(!dispatchContractEvent(event, { env, sync: true }).dispatched[0]?.ok);
  assert.ok(bus.unsubscribe(contract, 'first').ok);
  assert.ok(!bus.unsubscribe(contract, 'first').ok);
  bus.subscribe(contract, { id: 'missing', events: [], delivery: { transport: 'exec', command: join(cwd, 'absent') } });
  assert.ok(!dispatchContractEvent(event, { env, sync: true }).dispatched[0]?.ok);
  dispatchContractEvent(event, { env, ignoreCooldown: true });
  await settle();
  assert.match(readFileSync(join(cwd, 'home/logs/events.jsonl'), 'utf8'), /failed/);
  write('home/contracts/local__sample@1/suppressions/invalid.json', {});
  bus.suppress(contract, { owner: 'all', subjects: ['*'], eventTypes: [] });
  assert.ok(isEventSuppressed(event, { env }));
});

test('legacy workspace bindings, explicit collection ordering and injected providers retain precedence', async t => {
  const { cwd: workspaceRoot, env, write } = sandbox(t);
  write('home/bindings.json', {});
  for (let i = 0; i < 2; i++) assert.deepEqual(readUserBindings({ env }).contracts, {});
  assert.deepEqual(writeUserBindings({}, { env }).bindings.contracts, {});
  const spi = new SpiContainer({ env, workspaceRoot });
  const plain = new SpiContainer({ env, lockfileMode: 'warn' });
  assert.equal(plain.explain(contract).lockfileWarnings?.[0]?.reason, 'missing-lockfile');
  assert.equal(unregisterProvider(contract, 'unknown', { env }).ok, false);
  write('home/contracts/junk', {});
  write('home/contracts/local__sample@1/providers/extra', {});
  write('home/contracts/local__sample@1/providers/incomplete.json', {});
  write('home/contracts/local__sample@1/providers/wrong.json', { ...descriptor, contract: 'other@1' });
  write('home/contracts/local__sample@1/providers/old.json', { contract, id: 'old', transport: 'static', static: { read: 2 } });
  registerProvider(descriptor, { env });
  assert.equal(listProviders(null, { env }).length, 2);
  assert.equal((await runCliAction('providers.list', {}, { env, cwd: workspaceRoot })).providers.length, 2);
  const ordered = { cardinality: 'collection' } as const;
  const order = ['old', 'demo'];
  bindContract(contract, { order, env, mode: 'collection', contractRange: '', failMode: 'fail-open' });
  assert.equal(plain.explain(contract, ordered).winningTier, 'user-binding');
  assert.equal(plain.explain(contract, ordered).winners[0]?.id, 'old');
  write('.harness-spi.json', { bindings: { [contract]: { provider: 'demo', disabled: [], require: ['read'] } } });
  assert.equal(spi.explain(contract).winningTier, 'workspace');
  bindContract(contract, { workspaceRoot, scope: 'workspace', env, order, disabled: ['old'] });
  assert.equal(spi.explain(contract, ordered).winningTier, 'workspace');
  assert.deepEqual(spi.explain(contract, ordered).winners.map(w => w.id), ['demo']);
  spi.inject(contract, { id: '', invoke: async () => Promise.reject('fixture failed') });
  const injected = spi.explain(contract);
  assert.equal(injected.winningTier, 'injected');
  assert.equal(injected.winners[0]?.id, 'injected-0');
  assert.equal((await spi.invokeSingleton(contract, 'read', {})).error?.message, 'fixture failed');
  assert.equal((await spi.invokeCollection(contract, 'read', {})).errors[0]?.provider, 'injected-0');
  assert.equal(checkDescriptorHealth({ ...descriptor, transport: 'hybrid',
    transports: { custom: {}, exec: undefined } }, env).ok, true);
  assert.throws(() => registerProvider({ ...descriptor, transport: 'absent' }, { env }), /Invalid provider transport/);
});

test('pipeline verdicts order ask and deny stages with explicit reasons or justifications', async () => {
  for (const strategy of [new ParallelFailFastDenyStrategy(), new FailFastDenyStrategy()]) {
    for (const decision of ['ask', 'deny'] as const) {
      for (const source of ['reason', 'justification']) {
        const result = await strategy.execute({ contract, tier: 'injected', op: 'test', params: {}, failMode: 'fail-closed',
          candidates: [{ id: 'check' }], runStage: async () => ({ ok: true, provider: 'check',
            result: { decision, [source]: 'explanation', ruleId: 'rule' } }) });
        assert.partialDeepStrictEqual(result.verdict, { decision, ruleId: 'rule', reason: 'explanation' });
      }
    }
    const denied = await strategy.execute({ contract, tier: 'injected', op: 'test', params: {}, failMode: 'fail-closed',
      candidates: [{ id: 'check' }], runStage: async () => ({ ok: false, provider: 'check' }) });
    assert.partialDeepStrictEqual(denied.verdict, { decision: 'deny', failClosed: true });
  }
  const result = await new DlpRedactChainStrategy().execute({ contract, tier: 'injected', op: 'test', params: {},
    failMode: 'fail-open', candidates: [{ id: 'pass' }], runStage: async () => ({ ok: true, provider: 'pass', result: {} }) });
  assert.equal(result.ok, true);
});

test('events ignore sparse suppression and subscription metadata and apply defaults', t => {
  const { env } = sandbox(t);
  const bus = new SpiEventBus({ env });
  const event = createSpiEvent({ contract, type: 'sample.read', source: 'demo', data: null });
  assert.deepEqual(event.data, {});
  const sub = bus.subscribe(contract, { id: 'other', events: ['other'], debounceMs: 0, cooldownMs: 0,
    delivery: { transport: 'exec', command: process.execPath } });
  const sup = bus.suppress(contract, { owner: 'owner', ttlMs: 0 });
  assert.equal(sup.suppression.expiresAt - sup.suppression.createdAt, 3500);
  assert.ok(!isEventSuppressed(event, { env }));
  for (const dir of [contractSuppressionsDir(contract, env), contractSubscriptionsDir(contract, env)]) {
    writeFileSync(join(dir, 'extra'), '');
    writeFileSync(join(dir, 'invalid.json'), '{}');
  }
  writeFileSync(sup.file, JSON.stringify({ expiresAt: Date.now() + 60000 }));
  assert.ok(!isEventSuppressed(event, { env }));
  assert.equal(dispatchContractEvent(event, { env }).dispatched.length, 0);
  writeFileSync(sub.file, JSON.stringify({ id: 'other', contract, enabled: true,
    delivery: { transport: 'exec', command: '/bin/cat' } }));
  const delivery = dispatchContractEvent(event, { env, sync: true }).dispatched[0];
  assert.ok(delivery?.ok);
  assert.equal(delivery.stdout, JSON.stringify(event));
  assert.equal(dispatchContractEvent(event, { env }).dispatched.length, 0);
});

test('registry origin validation and removal keep unrelated fixture entries intact', t => {
  const { env } = sandbox(t);
  const a = 'https://first.invalid';
  const b = 'https://other.invalid';
  assert.throws(() => saveRegistryCredential(' ', { token: 'fake' }, env), /origin/i);
  assert.throws(() => saveRegistryCredential(a, { token: ' ' }, env), /empty/);
  assert.equal(getRegistryCredential('', env), null);
  assert.equal(deleteRegistryCredential('', env), false);
  saveRegistryCredential(a, { token: 'synthetic' }, env);
  saveRegistryCredential(b, { token: 'fixture' }, env);
  assert.equal(deleteRegistryCredential(a, env), true);
  assert.equal(resolveRegistryBearerToken({ registryOrigin: b, env }).source, 'credentials-store');
  assert.equal(resolveRegistryBearerToken({ registryOrigin: b, token: 'synthetic' }).source, 'explicit');
});

test('lock generation deduplicates explicit inputs and propagates integrity errors without writing a partial lock', async t => {
  const { cwd: workspaceRoot, env, write } = sandbox(t);
  const file = write('entry.mts', {});
  assert.equal(resolveProviderEntrypointFile({ ...descriptor, metadata: { entrypoint: file } }, env), file);
  assert.equal(resolveProviderEntrypointFile({ ...descriptor, metadata: { entrypoint: 'relative' } }, env), null);
  const opts = { workspaceRoot, env, contracts: [contract, '', contract, ' '], includeProviders: true };
  const proto = ContractUriResolver.prototype;
  const failure = { ok: false, code: 'INTEGRITY_MISMATCH' } as const;
  const loaded = { ok: true, contract: spec, meta: { resolvedUri: 'file:///fixture', source: 'fixture', fromCache: false } };
  let badRevision = true;
  const fetch = t.mock.method(proto, 'fetchContract', (_id: string, args: { version?: string }) =>
    Promise.resolve(badRevision && args.version ? failure : loaded));
  const tck = t.mock.method(proto, 'fetchTck', async () => failure);
  const revision = await generateLockfile(opts);
  assert.ok(!revision.ok && revision.error.includes('Integrity mismatch'));
  badRevision = false;
  const failedTck = await generateLockfile(opts);
  assert.ok(!failedTck.ok && failedTck.error.includes('TCK integrity mismatch'));
  assert.ok(!existsSync(join(workspaceRoot, 'harness-spi.lock.json')));
  tck.mock.mockImplementation(async () => ({ ok: true, suite: { contract, checks: [], summary: 'sample' } }));
  fetch.mock.mockImplementation(async () => ({ ok: true, contract: spec }));
  const result = await generateLockfile(opts);
  assert.ok(result.ok);
  assert.equal(Object.keys(result.lockfile.contracts).length, 1);
  write('home/config.json', { catalogMode: 'local-only' });
  write('harness-spi.lock.json', { contracts: { [contract]: { resolvedUri: 'https://fixture.invalid/contract',
    contractSha256: 'absent' } } });
  assert.equal((await verifyLockfile(opts)).missing.length, 1);
});
