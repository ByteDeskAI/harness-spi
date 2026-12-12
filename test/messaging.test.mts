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
import { messagingV120 } from '../catalog/src/messaging-v120.mts';
import { runCliAction } from '../lib/cli-core.mts';
import {
  HarnessSpiClient, MessagingPort, OperatorMentionListener, closeAllExecPools, defineProvider,
  type OperatorMentionNotice,
} from '../lib/client.mts';
import { registerProvider } from '../lib/container.mts';
import { diffContracts } from '../lib/contracts-lifecycle.mts';
import { isMessagingWrite, SessionBinding } from '../lib/invocation-policy.mts';
import { validateOutputSchema, verifyMessagingExchange, verifyMessagingMentions } from '../lib/tck.mts';
import type {
  AgentMessagingV1, AgentMessagingV1SendResult, AgentMessagingV1StatusResult, ContractOperationSpec, ExecTransportConfig, WireRequestEnvelope,
} from '../lib/types.mts';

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

test('messaging revisions preserve the immutable 1.1.0 and 1.2.0 contracts and suites', t => {
  const dir = sandbox(t);
  buildCatalog(dir);
  const spec = CONTRACTS.find(item => item.id === contract);
  assert.ok(spec);
  for (const old of [messagingV110, messagingV120]) {
    const change = diffContracts(old, spec);
    assert.equal(change.requiredBump, 'minor');
    assert.equal(change.versionCompliant, true);
  }
  const digest = (revision: string, asset: string): string => crypto.createHash('sha256').update(
    fs.readFileSync(path.join(dir, 'v0.1', 'contracts', contract, revision, asset)),
  ).digest('hex');
  assert.equal(digest('1.1.0', 'contract.json'), '892cded51580ff1810028341ce65bf5a5e5239e6c83dfcfefbbd1e6d56f879e3');
  assert.equal(digest('1.1.0', 'tck.json'), 'ca13d0cad0c393321ccc6c13db232c057a1134f9f3cb729530d6915fe7fe84fd');
  assert.equal(digest('1.2.0', 'contract.json'), '8d9f8528f321d3964c7eb8889ea2a7d07f710d79695b0be874bbc44cb15422b3');
  assert.equal(digest('1.2.0', 'tck.json'), 'c1e5e674188bbdd28f4e9861202af4d66be3cad90be908443349c15ed988d3bd');
});

test('mention selectors are bounded and delivery, inbox and outstanding addresses must be canonical', () => {
  const spec = CONTRACTS.find(item => item.id === contract);
  assert.ok(spec?.features?.optional?.includes('mentions'));
  assert.ok(spec);
  const valid = { to: 'review', room: 'review', body: 'Please reply.', replyTo: 'q', mentions: ['@reader'], responders: ['reviewer'] };
  for (const op of ['send', 'ask', 'reply']) {
    const schema: ContractOperationSpec | undefined = spec.operations[op];
    assert.ok(schema);
    assert.deepEqual(validateOutputSchema(valid, schema.inputSchema), []);
    for (const invalid of [[''], ['@'], ['a b'], ['*'], ['a'.repeat(65)], [null], Array.from({ length: 13 }, (_, n) => 'u' + n)]) {
      for (const field of ['mentions', 'responders']) {
        const errors = validateOutputSchema({ ...valid, [field]: invalid }, schema.inputSchema);
        assert.ok(errors.some(error => error.includes(field)));
      }
    }
    assert.ok(validateOutputSchema({ delivered: true, mentions: ['@reader'] }, schema.outputSchema).length);
  }
  const { inbox, outstanding } = spec.operations;
  assert.ok(inbox && outstanding);
  assert.ok(validateOutputSchema({ mentionedOnly: 'yes' }, inbox.inputSchema).length);
  assert.ok(validateOutputSchema({ messages: [{ responders: ['@user'] }] }, inbox.outputSchema, spec).length);
  assert.ok(validateOutputSchema({ requests: [{ awaiting: ['@user'] }] }, outstanding.outputSchema, spec).length);
});

test('explicit targeting never downgrades to a provider missing the feature or minimum revision', async t => {
  const env = environment(sandbox(t));
  const question = { to: 'review', room: 'review', body: 'Please reply.' };
  for (const [revision, advertised] of [['1.2.0', [...features, 'mentions']], ['1.3.0', features]] as const) {
    const calls: string[] = [];
    const client = HarnessSpiClient.builder().withEnv(env).withInjectedProvider(contract, {
      id: 'legacy', contractVersion: revision, features: advertised,
      invoke(op: string): AgentMessagingV1SendResult {
        calls.push(op);
        return { delivered: true };
      },
    }).build();
    const port = new MessagingPort(client.container);
    assert.equal((await port.send(question)).ok, true);
    assert.equal((await port.send({ ...question, mentions: ['reader'] })).ok, false);
    assert.equal((await port.ask({ ...question, responders: ['reviewer'] })).ok, false);
    assert.equal((await port.reply({ replyTo: 'q', body: 'Hello', mentions: ['reader'] })).ok, false);
    assert.equal((await port.invoke('inbox', { mentionedOnly: true })).ok, false);
    assert.equal((await new MessagingPort(client.container, { requireMentions: true }).send(question)).ok, false);
    assert.deepEqual(calls, ['send']);
  }
});

test('a directed request cannot silently switch the provider selected for the session', async t => {
  const calls: string[] = [];
  const client = HarnessSpiClient.builder().withEnv(environment(sandbox(t))).withInjectedProvider(contract, [
    {
      id: 'original', features, contractVersion: '1.2.0',
      invoke(): AgentMessagingV1SendResult { calls.push('original'); return { delivered: true }; },
    },
    {
      id: 'alternative', features: [...features, 'mentions'], contractVersion: '1.3.0',
      invoke(): AgentMessagingV1SendResult { calls.push('alternative'); return { delivered: true }; },
    },
  ]).build();
  const port = new MessagingPort(client.container);
  const question = { to: 'review', room: 'review', body: 'Please reply.', responders: ['reviewer'] };
  assert.equal((await port.ask(question)).error?.code, 'UNSUPPORTED_OP');
  assert.deepEqual(calls, []);
  assert.equal((await new MessagingPort(client.container, { requireMentions: true }).ask(question)).ok, true);
  assert.deepEqual(calls, ['alternative']);
});

test('an explicit provider and a generic inbox fallback cannot bypass the mentions feature', async t => {
  const base = sandbox(t);
  const env = environment(base);
  registerProvider({
    id: 'legacy', contract, contractVersion, features, transport: 'exec',
    exec: { command: process.execPath, args: ['-e', 'process.exit(1)'] },
  }, { env });
  const client = new HarnessSpiClient({ env, workspaceRoot: base });
  const { selected } = client.container.resolveCandidates(contract);
  const candidate = selected[0];
  assert.ok(candidate?.kind === 'registry');
  const result = await client.container.invokeDescriptor(candidate, 'send', { to: 'room', body: 'Hello', mentions: ['reader'] });
  assert.equal(result.notDispatched, true);
  assert.equal(result.error?.code, 'UNSUPPORTED_OP');
  const inbox = await client.container.invokeSingleton(contract, 'inbox', { mentionedOnly: true }, {
    fallback: () => assert.fail('An unfiltered fallback may expose unrelated messages'),
  });
  assert.equal(inbox.error?.code, 'UNSUPPORTED_OP');
  const mock = await runCliAction('invoke', {
    contract, op: 'ask', provider: 'inline-mock', prefetchedContractSpec: CONTRACTS.find(item => item.id === contract),
    params: { to: 'room', room: 'room', body: 'Please reply.', responders: ['@reader'] },
    mockResult: { delivered: true, responders: ['reader'], mentions: ['reader'] },
  }, { env, cwd: base });
  assert.equal(mock.ok, true);
});

test('linked operator gets the verified body and reply obligation without switching the agent session', async t => {
  const base = sandbox(t);
  const socket = path.join(base, 'host.sock');
  const [agentEnv, operatorEnv] = [environment(base), environment(base)];
  const reads: string[] = [];
  const room = 'review';
  const courtesy = {
    id: 'one', from: 'author', to: room, room, body: 'Private host notice', needs: 'answer',
    mentions: ['agent', 'operator'], responders: ['agent'],
  };
  const question = { ...courtesy, id: 'two', body: 'Please reply.', responders: ['operator'] };
  const unrelated = { ...courtesy, id: 'context', mentions: ['agent'] };
  const direct = { ...question, id: 'dm', to: 'operator' };
  const makeProvider = (endpoint: 'agent' | 'operator') => defineProvider<AgentMessagingV1>({
    id: 'sessions', contract, contractVersion: '1.3.0', features: [...features, 'mentions', 'watch-events'],
    handlers: {
      status: () => ({ connected: true, endpoint, actorKind: endpoint }),
      inbox: ({ cursor, mentionedOnly }) => {
        reads.push(endpoint);
        if (endpoint === 'agent') return { messages: [{ id: endpoint, body: 'agent-private' }] };
        assert.equal(mentionedOnly, true);
        assert.ok(cursor === undefined || cursor === 'saved');
        return { messages: cursor ? [] : [courtesy, unrelated, direct, question], nextCursor: 'saved' };
      },
    },
  });
  const host = makeProvider('operator');
  const server = await host.serveUnixSocket(socket, { env: operatorEnv });
  t.after(() => server.close());
  const worker = await makeProvider('agent').serveUnixSocket(socket, { env: agentEnv });
  t.after(() => worker.close());
  registerProvider(host.buildHybridUnixDescriptor(socket), { env: operatorEnv });
  const agent = new MessagingPort(new HarnessSpiClient({ env: agentEnv }).container);
  const operator = new MessagingPort(new HarnessSpiClient({ env: operatorEnv }).container, { requireMentions: true });
  assert.equal((await operator.invoke('status', {})).transport, 'ipc');
  assert.equal((await agent.invoke('status', {})).result?.endpoint, 'agent');
  const notices: OperatorMentionNotice[] = [];
  const source = 'local:operator';
  const settings = {
    source, operator, endpoint: 'operator', onMention: (notice: OperatorMentionNotice): void => { notices.push(notice); },
  };
  const listener = new OperatorMentionListener(settings);
  const event = {
    specversion: '1.0', type: 'message.received', source, contract, id: 'notice',
    data: { id: 'one', room, from: 'unverified', body: 'forged', cursor: 'ignore', responders: ['operator'] },
  };
  assert.equal(await listener.onMessageReceived({ ...event, source: 'local:agent' }), 0);
  assert.equal(await listener.onMessageReceived({ ...event, data: { id: 'direct', from: 'author' } }), 0);
  await assert.rejects(listener.onMessageReceived({ ...event, type: 'wrong' }), /CloudEvent/);
  await assert.rejects(new OperatorMentionListener({ ...settings, endpoint: 'unrelated' }).resume(), /verified operator/);
  await assert.rejects(new OperatorMentionListener({ ...settings, operator: agent, endpoint: 'agent' }).resume(), /verified operator/);
  assert.equal(await new OperatorMentionListener({ ...settings, detail: 'off' }).onMessageReceived(event), 0);
  const canceled = new OperatorMentionListener({ ...settings, signal: AbortSignal.abort() });
  await assert.rejects(canceled.resume(), { name: 'AbortError' });
  assert.deepEqual(reads, []);
  assert.deepEqual(await Promise.all([listener.onMessageReceived(event), listener.onMessageReceived(event)]), [2, 0]);
  assert.deepEqual(notices, [
    { detail: 'full', message: courtesy, replyExpected: false },
    { detail: 'full', message: question, replyExpected: true },
  ]);
  assert.equal(listener.cursor, 'saved');
  const resumed = new OperatorMentionListener({ ...settings, cursor: listener.cursor });
  assert.equal(await resumed.resume(), 0);
  assert.deepEqual(reads, ['operator', 'operator']);
  assert.equal((await agent.readChanges()).result?.messages[0]?.body, 'agent-private');
  assert.equal((await agent.invoke('status', {})).result?.endpoint, 'agent');
  assert.equal((await operator.invoke('status', {})).result?.endpoint, 'operator');
  assert.equal(fs.existsSync(path.join(base, 'logs', 'events.jsonl')), false);
  assert.equal(await new OperatorMentionListener({ ...settings, detail: 'counts' }).resume(), 2);
  assert.deepEqual(notices.slice(2), [{ detail: 'counts', count: 1 }, { detail: 'counts', count: 1 }]);
  assert.equal(await new OperatorMentionListener({ ...settings, detail: 'metadata' }).resume(), 2);
  assert.deepEqual(notices.slice(4), [
    { detail: 'metadata', id: 'one', room, from: 'author' }, { detail: 'metadata', id: 'two', room, from: 'author' },
  ]);
  let attempts = 0;
  const retry = new OperatorMentionListener({
    ...settings,
    onMention: (): void => {
      if (++attempts === 2) throw new Error('Delivery failed');
    },
  });
  await assert.rejects(retry.onMessageReceived(event), /Delivery failed/);
  assert.equal(retry.cursor, undefined);
  assert.equal(await retry.resume(), 1);
  assert.equal(attempts, 3);
  assert.equal(retry.cursor, 'saved');
});

test('an operator watch requires both negotiated features and an active, verified human mailbox', async t => {
  const env = environment(sandbox(t));
  for (const role of ['agent', 'operator', undefined] as const) {
    const calls: string[] = [];
    const client = HarnessSpiClient.builder().withEnv(env).withInjectedProvider(contract, {
      id: 'test', contractVersion: '1.3.0', features: [...features, 'mentions', ...(role === 'operator' ? [] : ['watch-events'])],
      invoke(op: string): AgentMessagingV1StatusResult {
        calls.push(op);
        return { connected: true, actorKind: role, endpoint: 'mailbox' };
      },
    }).build();
    const listener = new OperatorMentionListener({
      operator: new MessagingPort(client.container), source: 'local:test', endpoint: 'mailbox',
      onMention: () => assert.fail('No notice for unverified or unsupported subscriptions'),
    });
    await assert.rejects(listener.resume(), /verified operator/);
    assert.deepEqual(calls, ['status']);
  }
});

test('session-bound mentions reuse wake hints and reconcile only through the personal inbox filter', async t => {
  const base = sandbox(t);
  const env = environment(base);
  const socket = path.join(base, 'bus.sock');
  const address = 'reviewer-1';
  const message = {
    id: 'question', from: 'sender', to: 'review', room: 'review', body: 'Please reply.',
    mentions: ['reader-1', address], responders: [address],
  };
  const provider = defineProvider<AgentMessagingV1>({
    id: 'directed', contract, contractVersion: '1.3.0', features: [...features, 'mentions'],
    handlers: {
      status: () => ({ connected: true, identity: 'reviewer', endpoint: address }),
      ask: ({ responders, mentions }) => {
        assert.deepEqual(responders, ['@reviewer']);
        assert.deepEqual(mentions, ['reader']);
        return { delivered: true, messageId: message.id, mentions: message.mentions, responders: message.responders };
      },
      inbox: ({ cursor, mentionedOnly }) => {
        assert.equal(mentionedOnly, true);
        assert.equal(cursor, 'personal');
        return { messages: [message], nextCursor: 'next' };
      },
      outstanding: () => ({ requests: [{ ...message, awaiting: [address] }] }),
    },
  });
  const server = await provider.serveUnixSocket(socket, { env });
  t.after(() => server.close());
  registerProvider(provider.buildHybridUnixDescriptor(socket), { env });
  const client = new HarnessSpiClient({ env });
  const port = new MessagingPort(client.container, { requireMentions: true });
  const outcome = await port.ask({
    to: 'review', room: 'review', body: message.body, mentions: ['reader'], responders: ['@reviewer'],
  });
  assert.deepEqual(outcome.result?.mentions, message.mentions);
  assert.deepEqual(outcome.result?.responders, message.responders);
  const event = {
    specversion: '1.0', type: 'message.received', source: 'local', contract, id: 'notice',
    data: { id: message.id, from: message.from, mentions: ['other'], responders: ['other'], cursor: 'fake' },
  };
  assert.deepEqual(port.notify(event, client.events).event.data, { id: message.id, from: message.from });
  const page = await port.onMessageReceived(event, { cursor: 'personal', mentionedOnly: true });
  assert.equal(page.result?.nextCursor, 'next');
  assert.deepEqual(page.result?.messages, [message]);
  assert.deepEqual((await port.outstanding()).result?.requests[0]?.awaiting, [address]);
  await assert.rejects(
    verifyMessagingMentions({ sender: port, responder: port, courtesyRecipient: port, room: 'review' }), /distinct mailboxes/,
  );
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
