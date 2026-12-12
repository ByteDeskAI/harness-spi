import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { CONTRACTS } from '../catalog/src/contracts.mts';
import { messagingV110 } from '../catalog/src/messaging-v110.mts';
import { HarnessSpiClient, MessagingPort, closeAllExecPools, defineProvider } from '../lib/client.mts';
import { registerProvider } from '../lib/container.mts';
import { diffContracts } from '../lib/contracts-lifecycle.mts';
import { isMessagingWrite, SessionBinding } from '../lib/invocation-policy.mts';
import { verifyMessagingExchange } from '../lib/tck.mts';
import type { AgentMessagingV1, ExecTransportConfig, WireRequestEnvelope } from '../lib/types.mts';

const contract = 'agent-messaging@1';
const features = ['status', 'send', 'inbox', 'ack', 'conversations', 'cursor', 'dispositions'];
const contractVersion = '1.2.0';

function sandbox(t: TestContext): string {
  const base = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'spi-test-'));
  t.after(() => {
    closeAllExecPools();
    fs.rmSync(base, { recursive: true, force: true });
  });
  return base;
}

function environment(base: string): NodeJS.ProcessEnv {
  return {
    HOME: base, HARNESS_SPI_HOME: base, HARNESS_SPI_SESSION_BINDING: crypto.randomBytes(32).toString('hex'),
  };
}

test('messaging minor revision preserves the immutable 1.1.0 contract and suite', t => {
  const dir = sandbox(t);
  buildCatalog(dir);
  const spec = CONTRACTS.find(item => item.id === contract);
  assert.ok(spec);
  const change = diffContracts(messagingV110, spec);
  assert.equal(change.requiredBump, 'minor');
  assert.equal(change.versionCompliant, true);
  const digest = (asset: string): string => crypto.createHash('sha256').update(
    fs.readFileSync(path.join(dir, 'v0.1', 'contracts', contract, '1.1.0', asset)),
  ).digest('hex');
  assert.equal(digest('contract.json'), '892cded51580ff1810028341ce65bf5a5e5239e6c83dfcfefbbd1e6d56f879e3');
  assert.equal(digest('tck.json'), 'ca13d0cad0c393321ccc6c13db232c057a1134f9f3cb729530d6915fe7fe84fd');
});

test('session bindings stay outside descriptors, subscriber environments and unknown mutations', t => {
  const env = environment(sandbox(t));
  const credential = env.HARNESS_SPI_SESSION_BINDING;
  assert.ok(credential);
  const exec = { command: process.execPath, env: { HARNESS_SPI_SESSION_BINDING: credential } };
  const descriptor = { id: 'check', contract, contractVersion, features, transport: 'hybrid', transports: { exec } };
  assert.throws(() => registerProvider(descriptor, { env }), /cannot be saved/);
  assert.throws(() => registerProvider({
    ...descriptor, transport: 'exec', transports: undefined, exec: { ...exec, env: { ALIAS: credential } },
  }, { env }), /cannot be saved/);
  const client = new HarnessSpiClient({ env });
  client.events.subscribe(contract, {
    id: 'safe-delivery',
    delivery: {
      transport: 'exec', command: process.execPath,
      args: ['-e', 'console.log(process.env.HARNESS_SPI_SESSION_BINDING ? "present" : "absent")'],
    },
  });
  const receipt = client.events.publish(contract, 'message.received', { id: 'm', from: 'a' }, { sync: true });
  assert.equal(receipt.dispatched[0]?.stdout, 'absent');
  assert.equal(isMessagingWrite(contract, 'future-operation'), true);
  assert.equal(isMessagingWrite(contract, 'outstanding'), false);
});

test('HMAC scopes contract, operation, time, nonce, and exact params to one session and one use', () => {
  const env = environment('');
  const key = env.HARNESS_SPI_SESSION_BINDING;
  const binding = SessionBinding.from(env);
  assert.ok(binding && key);
  const traceId = Date.now() + '_' + crypto.randomBytes(16).toString('hex');
  const params = { to: 'receiver', body: 'Proof check' };
  const proof = crypto.createHmac('sha256', key).update([contract, 'send', traceId, JSON.stringify(params)].join('\n')).digest('hex');
  const request: WireRequestEnvelope = {
    spi: '0.2', id: 'request', contract, op: 'send', params, context: { traceId, sessionBinding: proof },
  };
  assert.equal(binding.verify({ ...request, params: { ...params, to: 'wrong' } }, contract)?.code, 'SESSION_MISMATCH');
  assert.equal(binding.verify({ ...request, op: 'ask' }, contract)?.code, 'SESSION_MISMATCH');
  assert.equal(binding.verify(request, contract), null);
  assert.equal(binding.verify(request, contract)?.code, 'PERMISSION_DENIED');
  assert.equal(SessionBinding.from(environment(''))?.verify(request, contract)?.code, 'SESSION_MISMATCH');
  assert.equal(SessionBinding.from({ HARNESS_SPI_SESSION_BINDING: 'invalid' }), null);
});

test('session proof matches Go JSON escapes without changing message content', () => {
  const env = environment('');
  const binding = SessionBinding.from(env);
  const key = env.HARNESS_SPI_SESSION_BINDING;
  assert.ok(binding && key);
  const traceId = Date.now() + '_' + crypto.randomBytes(16).toString('hex');
  const params = { body: 'A & B < C > D \u2028\u2029', to: 'beta' };
  const goParams = '{"body":"A \\u0026 B \\u003c C \\u003e D \\u2028\\u2029","to":"beta"}';
  const expected = crypto.createHmac('sha256', key).update([contract, 'send', traceId, goParams].join('\n')).digest('hex');
  const request: WireRequestEnvelope = {
    spi: '0.2', id: 'question', contract, op: 'send', params, context: { traceId, sessionBinding: expected },
  };
  assert.equal(binding.sign(request), expected);
  assert.equal(binding.verify(request, contract), null);
  assert.equal(request.params.body, params.body);
});

test('one descriptor routes distinct sessions, checkpoints and sanitized local events', async t => {
  const base = sandbox(t);
  const socket = path.join(base, 'bus.sock');
  const [a, b] = [environment(base), environment(base)];
  const provider = (identity: string) => defineProvider<AgentMessagingV1>({
    id: 'messaging', contract, contractVersion, features,
    handlers: {
      status: () => ({ connected: true, identity }),
      inbox: ({ cursor }) => ({
        messages: [{ id: 'real', from: 'sender', to: identity, body: 'Authoritative content' }],
        nextCursor: cursor + '-next',
      }),
      ask: ({ body }) => ({ delivered: true, messageId: identity + ':' + body }),
    },
  });
  const first = provider('alpha');
  const second = provider('beta');
  const alpha = await first.serveUnixSocket(socket, { env: a });
  const beta = await second.serveUnixSocket(socket, { env: b });
  try {
    assert.notEqual(alpha.socketPath, beta.socketPath);
    const reg = registerProvider(first.buildHybridUnixDescriptor(socket), { env: a });
    assert.equal(JSON.stringify(reg.descriptor).includes(a.HARNESS_SPI_SESSION_BINDING ?? ''), false);
    const client = new HarnessSpiClient({ env: a });
    const sender = new MessagingPort(client.container);
    const receiver = new MessagingPort(new HarnessSpiClient({ env: b }).container);
    const question = { to: 'target', body: 'Ready?' };
    const outcomes = await Promise.all([sender.ask(question), receiver.ask(question)]);
    assert.deepEqual(outcomes.map(out => out.result?.messageId), ['alpha:Ready?', 'beta:Ready?']);
    await assert.rejects(verifyMessagingExchange({ sender, recipient: receiver, to: 'other' }), /distinct connected/);
    const event = {
      specversion: '1.0', type: 'message.received', source: 'local', contract, id: 'notice',
      data: { id: 'hint', from: 'sender', room: 'team', body: 'Unverified', cursor: 'discard' },
    };
    const dispatch = sender.notify(event, client.events);
    assert.deepEqual(dispatch.event.data, { id: 'hint', from: 'sender', room: 'team' });
    const page = await sender.onMessageReceived(event, { cursor: 'checkpoint' });
    assert.equal(page.result?.nextCursor, 'checkpoint-next');
    assert.equal(page.result?.messages[0]?.body, 'Authoritative content');
    assert.throws(() => sender.notify({ ...event, contract: 'wrong' }, client.events), /CloudEvent/);
    assert.throws(() => sender.notify({ ...event, data: { id: 'missing-sender' } }, client.events), /identifiers/);
    const wrong = new MessagingPort(new HarnessSpiClient({ env: environment(base) }).container);
    assert.equal((await wrong.ask(question)).ok, false);
  } finally {
    await Promise.all([alpha.close(), beta.close()]);
  }
});

function fallback(env: NodeJS.ProcessEnv, socketPath: string, sessionBound: boolean): MessagingPort {
  const exec: ExecTransportConfig = {
    command: process.execPath, pool: false,
    args: ['-e', `
      const request = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
      const delivered = !process.env.HARNESS_SPI_SESSION_BINDING;
      console.log(JSON.stringify({ spi: '0.2', id: request.id, provider: 'agent', ok: true, result: { delivered } }));
    `],
  };
  registerProvider({
    id: 'agent', contract, contractVersion, features, transport: 'hybrid',
    transports: { ipc: { protocol: 'unix', socketPath, sessionBound, timeoutMs: 500 }, exec },
  }, { env });
  return new MessagingPort(new HarnessSpiClient({ env }).container);
}

test('missing or legacy shared socket falls back before sending and never leaks the binding to exec', async t => {
  const base = sandbox(t);
  const env = environment(base);
  const pathName = path.join(base, 'socket');
  const question = { to: 'beta', body: 'Check fallback' };
  const legacy = net.createServer(conn => {
    conn.destroy();
    assert.fail('A legacy unbound socket must not be contacted');
  });
  await new Promise<void>(resolve => legacy.listen(pathName, resolve));
  try {
    const unbound = { ...env, HARNESS_SPI_SESSION_BINDING: undefined };
    for (const [vars, bound] of [[env, true], [unbound, true], [env, false]] as const) {
      const port = fallback(vars, pathName, bound);
      const out = await port.ask(question);
      assert.equal(out.transport, 'exec');
      assert.equal(out.result?.delivered, true);
    }
  } finally {
    await new Promise<void>(resolve => legacy.close(() => resolve()));
  }
});

test('losing the IPC response after a write never dispatches again through exec or a builtin fallback', async t => {
  const base = sandbox(t);
  const env = environment(base);
  const socket = path.join(base, 'socket');
  const binding = SessionBinding.from(env);
  assert.ok(binding);
  const port = fallback(env, socket, true);
  let count = 0;
  const server = net.createServer(conn => {
    conn.once('data', () => {
      count += 1;
      conn.destroy();
    });
  });
  await new Promise<void>(resolve => server.listen(binding.socketPath(socket), resolve));
  try {
    const out = await port.ask({ to: 'beta', body: 'Can you confirm?' });
    assert.equal(out.ok, false);
    assert.equal(out.error?.retryable, false);
    const client = new HarnessSpiClient({ env });
    const res = await client.container.invokeSingleton(contract, 'send', { to: 'beta', body: 'A second question' }, {
      fallback: () => { throw new Error('A lost response must never reach fallback'); },
    });
    assert.equal(res.ok, false);
    assert.equal(count, 2);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('an exec worker that exits after committing a write is never retried in one-shot mode', async t => {
  const base = sandbox(t);
  const env = environment(base);
  const calls = path.join(base, 'calls');
  const exec: ExecTransportConfig = {
    command: process.execPath, pool: true, timeoutMs: 2000,
    args: ['-e', `
      const lines = require('node:readline').createInterface({ input: process.stdin });
      lines.on('line', line => {
        const req = JSON.parse(line);
        if (req.op === 'send') {
          require('node:fs').appendFileSync(process.argv[1], 'sent');
          process.exit(0);
        }
        console.log(JSON.stringify({ spi: '0.2', id: req.id, provider: 'provider', ok: true, result: { connected: true } }));
      });
    `, calls],
  };
  registerProvider({ id: 'provider', contract, contractVersion, features, transport: 'exec', exec }, { env });
  const port = new MessagingPort(new HarnessSpiClient({ env }).container);
  assert.equal((await port.invoke('status', {})).ok, true);
  assert.equal((await port.send({ to: 'beta', body: 'Once' })).ok, false);
  assert.equal(fs.readFileSync(calls, 'utf8'), 'sent');
});

test('pooled workers isolate caller, workspace and session even when spawned environments match', async t => {
  const base = sandbox(t);
  const env = environment(base);
  const exec: ExecTransportConfig = {
    command: process.execPath, pool: true,
    args: ['-e', `
      const lines = require('node:readline').createInterface({ input: process.stdin });
      lines.on('line', line => {
        const req = JSON.parse(line);
        const identity = process.env.HARNESS_SPI_SESSION_BINDING ? 'leaked' : String(process.pid);
        console.log(JSON.stringify({ spi: '0.2', id: req.id, provider: 'provider', ok: true, result: { connected: true, identity } }));
      });
    `],
  };
  registerProvider({ id: 'provider', contract, contractVersion, features, transport: 'exec', exec }, { env });
  const worker = async (vars: NodeJS.ProcessEnv, caller: string, workspaceRoot: string): Promise<string> => {
    const client = new HarnessSpiClient({ env: vars, caller, workspaceRoot });
    const out = await new MessagingPort(client.container).invoke('status', {});
    const identity = out.result?.identity;
    assert.ok(identity && identity !== 'leaked');
    return identity;
  };
  const initial = await worker(env, 'caller', base);
  assert.equal(await worker(env, 'caller', base), initial);
  const ids = [
    initial,
    await worker(env, 'different', base),
    await worker(env, 'caller', path.join(base, 'workspace')),
    await worker(environment(base), 'caller', base),
  ];
  assert.equal(new Set(ids).size, ids.length);
});

test('messaging exec responses require exact request IDs in one-shot and pooled modes', async t => {
  const base = sandbox(t);
  const env = environment(base);
  for (const pool of [false, true]) {
    const exec: ExecTransportConfig = {
      command: process.execPath, pool,
      args: ['-e', `
        require('node:readline').createInterface({ input: process.stdin }).on('line', () => {
          console.log(JSON.stringify({ spi: '0.2', id: 'req', ok: true, provider: 'provider', result: { delivered: true } }));
        });
      `],
    };
    registerProvider({ id: 'provider', contract, contractVersion, features, transport: 'exec', exec }, { env });
    const port = new MessagingPort(new HarnessSpiClient({ env }).container);
    const out = await port.ask({ to: 'recipient', body: 'Ready?' });
    assert.equal(out.error?.code, 'SCHEMA_MISMATCH');
    assert.equal(out.error?.retryable, false);
  }
});
