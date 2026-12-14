import assert from 'node:assert/strict';
import processes from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { PassThrough } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { ExecWorkerPool, type ExecInvokeOptions } from '../lib/exec-pool.mts';
import { invokeCli, closeMcpCliWorker, handleRpc } from '../lib/mcp.mts';
import { descriptor, sandbox } from './sandbox.mts';

class Child extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: string | null = null;
  kill(signal: string): void { this.signalCode = signal; }
  send(data: object): void { this.stdout.write(JSON.stringify(data) + '\n'); }
  respond(payload: object): void {
    const frame: unknown = JSON.parse(String(this.stdin.read()));
    assert.ok(frame && typeof frame === 'object' && 'id' in frame);
    this.send({ id: frame.id, ...payload });
  }
}
function children(t: TestContext, configure?: (child: Child) => void): Child[] {
  const all: Child[] = [];
  const stub = t.mock.method(processes, 'spawn', () => {
    const child = new Child();
    all.push(child);
    configure?.(child);
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => {
    closeMcpCliWorker();
    stub.mock.restore();
    syncBuiltinESMExports();
  });
  return all;
}

test('MCP executes CLI actions in-process without spawning child processes and surfaces bad inputs as tool errors', async t => {
  const { env, cwd: defaultCwd } = sandbox(t);
  const spawned = children(t);
  const cfg = await invokeCli(['config'], { env, cwd: defaultCwd, timeoutMs: 5000 });
  assert.equal(cfg.ok, true);
  assert.equal(spawned.length, 0);

  const help = await invokeCli(['help'], { env, cwd: defaultCwd });
  assert.equal(help.ok, true);
  assert.match(String(help.text), /harness-spi/);
  assert.equal(spawned.length, 0);

  const bad = await invokeCli(['nonexistent-command'], { env, cwd: defaultCwd });
  assert.equal(bad.ok, false);
  assert.match(String(bad.error), /Unknown command/);
  assert.equal(spawned.length, 0);

  const rpc = (name: string, args?: object) => handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: args } }, { env, defaultCwd });
  for (const [name, args] of [
    ['spi_invoke', { contract: 123, op: 'read', provider: true, workspace: false }],
    ['spi_compare_providers', { contract: 123, op: 'read', workspace: false }],
    ['spi_registry_build', { dir: defaultCwd, sign: true, sign_key: '/nonexistent/key.pem' }],
  ] as const) {
    const result = (await rpc(name, args))?.result;
    assert.equal(result?.isError, true, name);
  }
  assert.equal(spawned.length, 0);
  closeMcpCliWorker();
});

const opts: ExecInvokeOptions = { descriptor, config: { command: 'fixture', pool: true }, env: { EMPTY: undefined },
  envelope: { id: 'r', contract: descriptor.contract, spi: '0.2', op: 'read', params: {} }, timeoutMs: 3000, keepAliveMs: 3000 };

test('pool handles thrown and asynchronous pipe write errors on new and reused children', async t => {
  let failure: 'throw' | 'async' | undefined;
  const spawned = children(t, child => {
    t.mock.method(child.stdin, 'write', (_line: string, _encoding: string, done: (err: Error) => void) => {
      if (failure === 'throw') throw new Error('broken pipe');
      if (failure === 'async') queueMicrotask(() => done(new Error('broken pipe')));
      else queueMicrotask(() => child.send({ id: 'r', ok: true, result: 1 }));
      return true;
    });
    child.stdin.on('finish', () => {
      child.send({ id: 'r', ok: true, result: 2, meta: { source: 'retry' } });
      child.emit('close', 0);
    });
  });
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  for (const reason of ['throw', 'async'] as const) {
    failure = reason;
    assert.equal((await pool.invoke(opts)).error?.code, 'UNAVAILABLE');
    failure = undefined;
    assert.equal((await pool.invoke(opts)).result, 1);
    failure = reason;
    assert.equal((await pool.invoke(opts)).result, 2);
    assert.equal(spawned.at(-2)?.signalCode, 'SIGKILL');
  }
});

test('pool retires a dead handle and resubmits queued reads when a worker fails', async t => {
  const spawned = children(t);
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  const first = pool.invoke(opts);
  spawned[0]!.send({ ok: true, result: 1 });
  assert.equal((await first).result, 1);
  spawned[0]!.exitCode = 1;
  const second = pool.invoke(opts);
  spawned[1]!.send({ ok: true, result: 2 });
  assert.equal((await second).result, 2);
  const active = pool.invoke(opts);
  const queued = pool.invoke(opts);
  spawned[1]!.emit('error', new Error('fixture failed'));
  await Promise.resolve();
  for (const child of spawned.slice(2)) {
    child.send({ ok: true, result: 3 });
    child.emit('close', 0);
  }
  for (const outcome of await Promise.all([active, queued])) assert.equal(outcome.result, 3);
});

test('a dying child cannot strand queued frames or deliver a late reply to a new request', async t => {
  const spawned = children(t);
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  const first = pool.invoke(opts);
  const pending = [pool.invoke(opts), pool.invoke(opts)];
  const worker = spawned[0]!;
  worker.exitCode = 0;
  worker.send({ ok: true, result: 'original' });
  worker.send({ ok: true, result: 'late' });
  assert.equal((await first).result, 'original');
  assert.equal(spawned.length, 3);
  for (const child of spawned.slice(1)) {
    child.send({ ok: true, result: 'recovered' });
    child.emit('close', 0);
  }
  for (const result of await Promise.all(pending)) assert.equal(result.result, 'recovered');
});

test('changes to provider scripts drain in-flight calls and start fresh workers', async t => {
  const spawned = children(t);
  const { write } = sandbox(t);
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  const file = write('provider.mts', {});
  const config = { command: 'node', args: [file], pool: true };
  const first = pool.invoke({ ...opts, config });
  fs.utimesSync(file, 1, 1);
  const second = pool.invoke({ ...opts, config });
  assert.equal(spawned.length, 2);
  spawned[1]!.send({ ok: true, result: 'new' });
  spawned[0]!.send({ ok: true, result: 'old' });
  assert.equal((await second).result, 'new');
  assert.equal((await first).result, 'old');
  assert.equal(spawned[0]?.signalCode, 'SIGKILL');
});

test('pool recognizes interpreter conventions and bounds its classification cache', async t => {
  const { write } = sandbox(t);
  const pool = new ExecWorkerPool();
  t.after(() => pool.closeAll());
  children(t, child => {
    child.stdin.once('data', () => queueMicrotask(() => {
      child.send({ ok: true, result: 1 });
      child.emit('close', 0);
    }));
  });
  const path = write('sample.fixture', {});
  const py = write('sample.py', {});
  let oneShots = 0;
  for (const [command, file, content, fallback] of [
    ['python3', py, 'for line in sys.stdin: print(line)', false],
    ['python3', py, 'print(1)', true],
    ['python3', py, 'sys.stdin.buffer', false],
    ['node', path, 'process.stdin.on("data", read)', false],
    ['bun', path, 'readFileSync(0)', true],
    ['deno', path, 'readline', false],
    ['custom', path, '#!/usr/bin/env node\nreadFileSync(0)', true],
    ['custom', path, 'other', false],
    ['custom', path, '', false],
  ] as const) {
    fs.writeFileSync(file, content);
    const outcome = await pool.invoke({ ...opts, config: { command, args: ['--flag', file] } });
    assert.equal(outcome.result, 1);
    if (fallback) oneShots++;
    assert.equal(pool.getStats().totalOneShotFallbacks, oneShots, content);
  }
  for (let index = 0; index < 514; index++) {
    const config = { command: 'node', args: ['--eval', 'readFileSync(0); // fixture ' + index] };
    assert.equal((await pool.invoke({ ...opts, config })).result, 1);
  }
  assert.equal(pool.getStats().totalOneShotFallbacks, oneShots + 514);
});
