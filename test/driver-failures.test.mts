import assert from 'node:assert/strict';
import { once } from 'node:events';
import { utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { computeFileMtimeSignature, ExecWorkerPool, invokeExecOneShot, type ExecInvokeOptions } from '../lib/exec-pool.mts';
import { workspaceHash } from '../lib/paths.mts';
import { ExecTransport, IpcTransport, StateTransport, StaticTransport, TransportRegistry } from '../lib/transports.mts';
import type { IpcTransportConfig, StateTransportConfig } from '../lib/types.mts';
import { descriptor, sandbox } from './sandbox.mts';

const request = { descriptor, op: 'read', context: {}, params: {}, defaultTimeoutMs: 3000 };
const envelope = { id: 'r', contract: descriptor.contract, spi: '0.2', op: 'read', params: {} } as const;
const success = JSON.stringify({ ok: true, result: 42 });
function options(code: string, id = 'r'): ExecInvokeOptions {
  return { descriptor, envelope: { ...envelope, id }, config: { command: process.execPath, args: ['-e', code], pool: true },
    env: {}, timeoutMs: 3000, keepAliveMs: 4000 };
}

test('state and static drivers project discovery data, detail files and staleness', async t => {
  const { cwd, env, write } = sandbox(t);
  const base = { ...request, env, descriptor: { ...descriptor, contract: 'harness-discovery@1' } };
  const registryFile = write('registry.json', {});
  const config = { registryFile, workspacesDir: '~/workspaces', harnessesDir: '~/details', maxStalenessMs: 1000 };
  const state = new StateTransport();
  const fixed = new StaticTransport();
  const registry = TransportRegistry.createDefault().clone();
  for (const kind of ['state', 'static', 'ipc', 'exec']) assert.ok(registry.has(kind) && registry.kinds().includes(kind));
  const run = (op: string, params: object = {}, settings: StateTransportConfig = config) =>
    state.invoke({ ...base, config: settings, op, params: { ...params } });
  assert.ok(!state.checkHealth({ registryFile: '~/absent' }, env).ok);
  assert.ok(state.checkHealth({}, env).ok);
  assert.equal((await run('read', {}, {})).error?.code, 'UNAVAILABLE');
  assert.equal((await run('detect')).meta?.stale, false);
  const data = { harnesses: { a: { configDir: '~/config' }, b: {} }, detectedIds: ['a'], updatedAt: 'today' };
  write('registry.json', { ...data, read: 42 });
  utimesSync(registryFile, 1, 1);
  const params = { scope: 'project', repoRoot: cwd };
  const ws = 'workspaces/' + workspaceHash(cwd) + '.json';
  assert.equal((await run('detect', params)).meta?.stale, true);
  write(ws, { detectedIds: ['a', 'c'] });
  assert.partialDeepStrictEqual((await run('detect', params)).result, { detectedIds: ['a', 'c'] });
  write(ws, { detectedIds: ['c'], harnesses: { c: { root: '~' }, a: { extra: true } } });
  assert.partialDeepStrictEqual((await run('detect', params)).result, { harnesses: { a: { extra: true }, c: { root: cwd } } });
  assert.deepEqual((await run('resolve-homes')).result, { homes: { a: join(cwd, 'config') }, updatedAt: 'today' });
  assert.deepEqual((await run('get-harness')).result, { harness: null });
  assert.deepEqual((await run('get-harness', { id: 'b' }, { registryFile })).result, { harness: {} });
  write('details/b.json', { detail: true });
  assert.deepEqual((await run('get-harness', { id: 'b' })).result, { harness: { detail: true } });
  assert.equal((await run('read')).result, 42);
  assert.equal((await run('unknown')).error?.code, 'UNSUPPORTED_OP');
  writeFileSync(registryFile, '{');
  assert.equal((await run('detect')).error?.code, 'INTERNAL');
  for (const id of ['a', undefined]) {
    const response = await fixed.invoke({ ...base, config: { detect: data }, op: 'get-harness', params: { id } });
    assert.deepEqual(response.result, { harness: id ? { configDir: join(cwd, 'config') } : null });
  }
  const homes = await fixed.invoke({ ...base, config: { detect: data }, op: 'resolve-homes' });
  assert.deepEqual(homes.result, { homes: { a: join(cwd, 'config') }, updatedAt: 'today' });
});

test('one-shot execution reports empty output, invalid envelopes and process failures', async t => {
  const { cwd, env } = sandbox(t);
  const exec = new ExecTransport();
  const missing = { ...request, env, config: { command: '' } };
  assert.equal((await exec.invoke(missing)).error?.code, 'UNAVAILABLE');
  assert.equal((await exec.invokeOneShot(missing)).error?.code, 'UNAVAILABLE');
  assert.ok(!exec.checkHealth({ command: process.execPath, args: [join(cwd, 'absent')] }).ok);
  assert.equal(exec.checkHealth({ command: join(cwd, 'missing') }).status, 'stale');
  const good = options('console.log(' + JSON.stringify(success) + ')');
  assert.equal((await exec.invokeOneShot({ ...request, env, config: good.config })).result, 42);
  const cases = [
    ['', 'INTERNAL'], ['console.error("failure");process.exitCode=7', 'INTERNAL'],
    ['console.log("{")', 'SCHEMA_MISMATCH'], ['console.log("{}")', 'SCHEMA_MISMATCH'],
    ['console.log(JSON.stringify({ok:false}))', 'INTERNAL'],
  ] as const;
  for (const [code, expected] of cases) assert.equal((await invokeExecOneShot(options(code))).error?.code, expected);
  assert.equal((await invokeExecOneShot({ ...good, config: { command: join(cwd, 'absent') } })).error?.code, 'UNAVAILABLE');
  assert.equal((await invokeExecOneShot({ ...options('setTimeout(()=>{},5000)'), timeoutMs: 1 })).error?.code, 'TIMEOUT');
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  for (const value of [false, undefined]) {
    assert.equal((await pool.invoke({ ...good, config: { ...good.config, pool: value } })).result, 42);
  }
  assert.ok(pool.getStats().totalOneShotFallbacks >= 2);
  assert.equal(computeFileMtimeSignature('node', ['relative']), 'no-abs-files');
  assert.match(computeFileMtimeSignature('', [join(cwd, 'absent')]), /missing/);
});

test('workers drain trailing frames, ignore stale correlations and recover from invalid output', async t => {
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  const write = 'process.stdout.write(' + JSON.stringify(success) + ')';
  assert.equal((await pool.invoke(options(write))).result, 42);
  for (const invalid of ['{', '[]', 'null', '1']) {
    const result = await pool.invoke(options('console.log(' + JSON.stringify(invalid) + ')'));
    assert.equal(result.error?.code, 'SCHEMA_MISMATCH');
  }
  const streaming = options('process.stdin.on("data",()=>{console.log(JSON.stringify({id:"old",ok:true}));console.log('
    + JSON.stringify(success) + ')})');
  const first = await pool.invoke({ ...streaming, keepAliveMs: 20 });
  assert.equal(first.result, 42);
  await wait(120);
  assert.equal(pool.getStats().idleWorkers, 0);
  const eof = options('process.stdin.resume();process.stdin.once("end",()=>console.log(' + JSON.stringify(success) + '))');
  const automatic = { ...eof, config: { ...eof.config, pool: undefined } };
  assert.equal((await pool.invoke(automatic)).result, 42);
  assert.equal((await pool.invoke(automatic)).result, 42);
  const noisy = options('process.stderr.write("x".repeat(4096)+"tail")');
  const results = await Promise.all([pool.invoke(noisy), pool.invoke({ ...noisy, envelope: { ...envelope, id: 'other' } })]);
  for (const result of results) assert.match(String(result.error?.message), /tail/);
});

test('worker deadlines, failed starts and shutdown settle every queued request', async t => {
  const { cwd } = sandbox(t);
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  const blocked = options('process.stdin.on("data",()=>{})');
  const second = { ...blocked, envelope: { ...envelope, id: 'second' } };
  const active = pool.invoke(blocked);
  const queued = pool.invoke({ ...second, timeoutMs: 50 });
  assert.equal(pool.getStats().busyWorkers, 1);
  assert.equal(pool.getStats().pendingRequests, 2);
  assert.equal((await queued).error?.code, 'TIMEOUT');
  const next = pool.invoke(second);
  pool.closeAll();
  for (const outcome of await Promise.all([active, next])) assert.equal(outcome.error?.code, 'UNAVAILABLE');
  const missing = { command: join(cwd, 'missing'), pool: true };
  const failures = await Promise.all([pool.invoke({ ...blocked, config: missing }), pool.invoke({ ...second, config: missing })]);
  for (const outcome of failures) assert.ok(!outcome.ok);
});

test('HTTP and socket drivers reject unsupported endpoints and distinguish malformed and timed-out replies', async t => {
  const { env, cwd } = sandbox(t);
  const ipc = new IpcTransport();
  const invoke = (config: IpcTransportConfig) => ipc.invoke({ ...request, env, config });
  for (const config of [{ protocol: 'pipe' }, { protocol: 'http' }, { protocol: 'unix', sessionBound: true }] as const) {
    assert.equal((await invoke(config)).error?.code, 'INVALID_REQUEST');
  }
  for (const protocol of ['http', 'https'] as const) {
    assert.equal((await invoke({ protocol, endpoint: protocol + '://example.org' })).error?.code, 'PERMISSION_DENIED');
  }
  const server = http.createServer((req, res) => {
    req.resume();
    if (req.url === '/wait') return;
    if (req.url === '/broken') res.end('{');
    else if (req.url === '/error') res.end('{"ok":false,"error":{"code":"INVALID_PARAMS"}}');
    else if (req.url === '/empty') res.end('{}');
    else res.end(JSON.stringify({ ok: true, result: Boolean(req.headers.authorization) }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const endpoint = 'http://127.0.0.1:' + address.port;
  const config = { protocol: 'http', endpoint } as const;
  env.FIXTURE = 'synthetic';
  assert.equal((await invoke({ ...config, tokenEnv: 'FIXTURE' })).result, true);
  assert.equal((await invoke({ ...config, tokenFile: '~/absent' })).result, false);
  for (const [route, code] of [['wait', 'TIMEOUT'], ['broken', 'SCHEMA_MISMATCH'], ['empty', 'INTERNAL'], ['error', 'INVALID_PARAMS']]) {
    assert.equal((await invoke({ ...config, timeoutMs: 200, endpoint: endpoint + '/' + route })).error?.code, code);
  }
  const socketPath = join(cwd, 'ipc');
  let response = '';
  const socket = net.createServer(peer => {
    peer.on('error', () => peer.destroy());
    peer.on('data', () => { if (response) peer.end(response + '\n'); });
  });
  socket.listen(socketPath);
  await once(socket, 'listening');
  t.after(() => { socket.close(); });
  const pipe = { protocol: 'pipe', pipeName: socketPath, timeoutMs: 200 } as const;
  assert.equal((await invoke(pipe)).error?.code, 'TIMEOUT');
  response = '{';
  assert.equal((await invoke(pipe)).error?.code, 'SCHEMA_MISMATCH');
  response = '{}';
  assert.equal((await invoke(pipe)).error?.code, 'INTERNAL');
  response = success;
  assert.equal((await invoke(pipe)).result, 42);
});

test('MCP bridge extracts structured, encoded and plain-text responses', async t => {
  const { env } = sandbox(t);
  const ipc = new IpcTransport();
  const base = { protocol: 'mcp-bridge', opToolMap: { read: 'item' }, command: process.execPath } as const;
  const invoke = (config: IpcTransportConfig) => ipc.invoke({ ...request, config, env });
  assert.equal((await invoke({ protocol: 'mcp-bridge' })).error?.code, 'UNSUPPORTED_OP');
  assert.equal((await invoke({ ...base, command: '' })).error?.code, 'UNSUPPORTED_OP');
  for (const [result, expected] of [[{ structuredContent: 42 }, 42], [{ content: [{ text: '42' }] }, 42],
    [{ content: [{ text: 'ok' }] }, { text: 'ok' }]] as const) {
    const frame = JSON.stringify({ id: 2, result });
    const args = ['-e', 'console.log("noise");console.log(' + JSON.stringify(frame) + ')'];
    assert.deepEqual((await invoke({ ...base, args })).result, expected);
  }
  const args = ['-e', 'console.log(JSON.stringify({id:2,error:{message:"bad"}}))'];
  assert.equal((await invoke({ ...base, args })).error?.code, 'INTERNAL');
  assert.equal((await invoke({ ...base, args: ['-e', 'setTimeout(()=>{},5000)'], timeoutMs: 100 })).error?.code, 'TIMEOUT');
});
