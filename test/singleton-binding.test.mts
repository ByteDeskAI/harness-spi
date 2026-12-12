import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { HarnessSpiClient, SingletonBinding, SingletonPort, type SpiInvocationMiddleware } from '../lib/client.mts';
import { registerProvider, unregisterProvider } from '../lib/container.mts';
import type { HarnessDiscoveryV1, HarnessDiscoveryV1DetectParams, HarnessDiscoveryV1DetectResult } from '../lib/generated-contracts.mts';
import type { ProviderInvokeOutcome, SingletonInvocationResult } from '../lib/types.mts';
import type { InvocationMiddlewareContext } from '../lib/strategies.mts';

const contract = 'harness-discovery@1';

function isolatedClient(t: TestContext): HarnessSpiClient {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spi-binding-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return new HarnessSpiClient({
    env: { HOME: home, HARNESS_SPI_HOME: path.join(home, 'registry') },
    workspaceRoot: null,
  });
}

function registerDiscovery(env: NodeJS.ProcessEnv, home: string): void {
  registerProvider({
    contract,
    id: 'discovery',
    features: ['detect', 'resolve-homes'],
    transport: 'static',
    static: {
      detect: { detectedIds: ['example'], harnesses: {} },
      'resolve-homes': { homes: { example: home } },
    },
  }, { env });
}

function assertUnavailable(result: SingletonInvocationResult): void {
  assert.equal(result.ok, false);
  assert.equal(result.provider, null);
  assert.equal(result.error?.code, 'UNAVAILABLE');
}

test('a binding spans operations in one container and rejects a different descriptor with the same id', async t => {
  const client = isolatedClient(t);
  const binding = new SingletonBinding();
  const port = client.singleton(contract, { fallback: () => assert.fail('unexpected fallback') });
  assertUnavailable(await port.invoke('detect', {}, { binding }));
  registerDiscovery(client.env, 'first');
  assert.deepEqual((await port.invoke('detect', {}, { binding })).result?.detectedIds, ['example']);
  registerDiscovery(client.env, 'first');
  const homes = await client.singleton(contract).invoke('resolve-homes', {}, { binding });
  assert.equal(homes.result?.homes.example, 'first');
  const other = new HarnessSpiClient({ env: client.env, workspaceRoot: null });
  assertUnavailable(await other.singleton(contract).invoke('detect', {}, { binding }));
  registerDiscovery(client.env, 'second');
  assertUnavailable(await port.invoke('resolve-homes', {}, { binding }));
  assert.equal((await port.invoke('resolve-homes', {})).result?.homes.example, 'second');
  assert.ok(unregisterProvider(contract, 'discovery', { env: client.env }).ok);
  assertUnavailable(await port.invoke('resolve-homes', {}, { binding }));
});

class DiscoveryPort extends SingletonPort<HarnessDiscoveryV1> {
  detect(): Promise<SingletonInvocationResult<HarnessDiscoveryV1DetectResult>> {
    return this.invoke('detect', {});
  }
}

test('pinProvider protects subclass methods and cannot be reset or overridden by a per-call binding', async t => {
  const client = isolatedClient(t);
  const calls: string[] = [];
  const provider = {
    id: 'in-process',
    invoke(): HarnessDiscoveryV1DetectResult {
      calls.push('original');
      return { detectedIds: [], harnesses: {} };
    },
  };
  client.container.inject(contract, provider);
  const port = new DiscoveryPort(contract, client.container).pinProvider();
  assert.ok((await port.detect()).ok);
  provider.invoke = (): HarnessDiscoveryV1DetectResult => {
    calls.push('replacement');
    return { detectedIds: [], harnesses: {} };
  };
  assert.equal(port.pinProvider(), port);
  assertUnavailable(await port.detect());
  assertUnavailable(await port.invoke('detect', {}, { binding: new SingletonBinding() }));
  const next = new DiscoveryPort(contract, client.container).pinProvider();
  assert.ok((await next.detect()).ok);
  client.container.inject(contract, { ...provider });
  assertUnavailable(await next.detect());
  assert.deepEqual(calls, ['original', 'replacement']);
});

test('a changed session prevents dispatch and binding details stay local', async t => {
  const client = isolatedClient(t);
  client.env.HARNESS_SPI_SESSION_BINDING = randomBytes(32).toString('hex');
  const binding = new SingletonBinding();
  let calls = 0;
  client.container.inject(contract, {
    id: 'local',
    invoke(_op: string, params: HarnessDiscoveryV1DetectParams): HarnessDiscoveryV1DetectResult {
      calls += 1;
      assert.deepEqual(params, { scope: 'global' });
      return { detectedIds: [], harnesses: {} };
    },
  });
  const port = client.singleton(contract);
  assert.ok((await port.invoke('detect', { scope: 'global' }, { binding })).ok);
  assert.equal(JSON.stringify(binding), '{}');
  client.env.HARNESS_SPI_SESSION_BINDING = randomBytes(32).toString('hex');
  assertUnavailable(await port.invoke('detect', { scope: 'global' }, { binding }));
  assert.equal(calls, 1);
});

test('a session change in middleware stops a previously selected invocation before dispatch', async t => {
  const client = isolatedClient(t);
  const port = client.singleton(contract).pinProvider();
  let calls = 0;
  client.container.inject(contract, {
    id: 'discovery',
    invoke(): HarnessDiscoveryV1DetectResult {
      calls += 1;
      return { detectedIds: [], harnesses: {} };
    },
  });
  assert.ok((await port.invoke('detect', {})).ok);
  const middleware: SpiInvocationMiddleware = {
    name: 'rotate-session',
    async around<TResult>(
      _ctx: InvocationMiddlewareContext,
      next: () => Promise<ProviderInvokeOutcome<TResult>>,
    ): Promise<ProviderInvokeOutcome<TResult>> {
      await Promise.resolve();
      client.env.HARNESS_SPI_SESSION_BINDING = randomBytes(32).toString('hex');
      return next();
    },
  };
  client.container.useMiddleware(middleware);
  const result = await port.invoke('detect', {});
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'UNAVAILABLE');
  assert.equal(calls, 1);
});

test('a failing provider stays pinned on first use and only unbound calls may fall back', async t => {
  const { container } = isolatedClient(t);
  const fallback = (): HarnessDiscoveryV1DetectResult => ({ detectedIds: ['fallback'], harnesses: {} });
  const binding = new SingletonBinding();
  container.inject(contract, { id: 'offline', invoke: () => { throw new Error('offline'); } });
  const failed = await container.invokeSingleton(contract, 'detect', {}, { binding, fallback });
  assert.equal(failed.ok, false);
  assert.equal(failed.provider, 'offline');
  const ordinary = await container.invokeSingleton(contract, 'detect', {}, { fallback });
  assert.deepEqual(ordinary.result?.detectedIds, ['fallback']);
  container.inject(contract, { id: 'replacement', invoke: fallback });
  assertUnavailable(await container.invokeSingleton(contract, 'detect', {}, { binding, fallback }));
});
