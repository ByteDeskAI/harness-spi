import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import { buildStudio } from '../studio/build-studio.mts';
import { AntigravityMcpRefreshStrategy, StudioDevWatcher, parseWatchCliArgs,
  resolveAntigravityRefreshTarget, type StudioWatchEvent } from '../studio/watch-studio.mts';
import { sandbox } from './sandbox.mts';

test('watcher queues independent batches and recovers after a failed build or listener', { timeout: 10000 }, async t => {
  const { cwd, env } = sandbox(t);
  const builds: number[] = [];
  const watcher = new StudioDevWatcher({ rootDir: cwd, env, refreshOnUiBuild: true,
    builder: { async build() {
      if (builds.push(1) === 1) throw new Error('rebuild failed');
      return { ok: true, bytes: 100, outPath: 'bundle' };
    } },
    onEvent(event) { if (event.kind === 'ignore') throw new Error('observer failed'); },
  });
  await assert.rejects(watcher.handleChangeBatch(['other']), /observer failed/);
  const [first, next] = await Promise.all([watcher.handleChangeBatch(['studio/main.ts']),
    watcher.handleChangeBatch(['./studio/styles.css', 'studio\\styles.css'])]);
  assert.equal(first?.error, 'rebuild failed');
  assert.deepEqual(next?.changedPaths, ['studio/styles.css']);
  assert.ok(next?.refreshed?.skipped);

  // Drive file notifications explicitly. Some file systems coalesce concurrent writes.
  let notify: fs.WatchListener<string> | undefined;
  let closed = false;
  t.mock.method(fs, 'watch', (_path: string, listener: fs.WatchListener<string>) => {
    notify = listener;
    return { close() { closed = true; } };
  });
  const received = Promise.withResolvers<StudioWatchEvent>();
  const handle = new StudioDevWatcher({ rootDir: cwd, debounceMs: 15, env, onEvent: received.resolve }).start();
  t.after(() => handle.close());
  assert.deepEqual(handle.watchedPaths, [cwd]);
  assert.ok(notify);
  notify('rename', null);
  notify('change', 'unrelated');
  notify('change', 'package.json');
  notify('rename', 'package.json');
  const ev = await received.promise;
  assert.equal(ev.kind, 'server');
  assert.ok(ev.refreshed?.skipped);
  assert.deepEqual(ev.changedPaths, ['package.json']);
  assert.equal((await handle.flush(['unrelated'])).kind, 'ignore');
  notify('change', 'package.json');
  handle.close();
  assert.ok(closed);
});

test('Studio build writes a self-contained bundle and handles unavailable refresh targets', async t => {
  const { env } = sandbox(t);
  let html = '';
  const save = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (...args: Parameters<typeof save>) => {
    if (args[0] === resolve('assets/studio.html')) html = String(args[1]);
    else save(...args);
  });
  const build = await buildStudio({ env: { ...env, HARNESS_SPI_AUTO_REFRESH: '1' } });
  assert.equal(build.bytes, Buffer.byteLength(html));
  assert.match(html, /<script type="module">/);
  assert.ok(build.refreshed?.skipped);

  const read = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof read>) =>
    args[0] === resolve('package.json') ? '{}' : read(...args));
  await buildStudio({ refresh: false });
  assert.ok(html.includes(pkg.version), 'Studio retains the release version without package metadata');

  const target = { ANTIGRAVITY_CSRF_TOKEN: 'fixture', ANTIGRAVITY_LS_ADDRESS: ' ' };
  assert.equal(resolveAntigravityRefreshTarget('test', target)?.address, 'localhost:5387');
  const strategy = new AntigravityMcpRefreshStrategy(target);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('x'.repeat(300), { status: 500 }));
  assert.equal((await strategy.refresh()).reason, 'HTTP 500: ' + 'x'.repeat(200));
  fetch.mock.mockImplementation(async () => new Response('', { status: 503 }));
  assert.equal((await strategy.refresh()).reason, 'HTTP 503');
  fetch.mock.mockImplementation(async () => { throw new Error('unavailable'); });
  assert.equal((await strategy.refresh()).reason, 'unavailable');
});

test('watch CLI reports skipped refresh and closes on SIGTERM', { timeout: 10000 }, async t => {
  const { env } = sandbox(t);
  env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
  const path = join('studio', 'watch-studio.mts');
  assert.deepEqual(parseWatchCliArgs(['--server=', '--debounce=NaN', '--debounce=2', 'other']), parseWatchCliArgs([]));
  assert.match(execFileSync(process.execPath, [path, '--refresh-only'], { env, encoding: 'utf8' }), /"skipped": true/);
  // The CLI prints its startup message just before installing the shutdown handler.
  const ready = 'process.on("newListener", event => { if (event === "SIGTERM") queueMicrotask(() => process.send("ready")) })';
  const child = spawn(process.execPath, ['--import=data:text/javascript,' + encodeURIComponent(ready), path, '--no-initial-build'],
    { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const exited = once(child, 'close');
  assert.ok(child.stdout);
  const announced = once(child, 'message');
  const [line] = await once(child.stdout, 'data');
  assert.equal((await announced)[0], 'ready');
  assert.match(String(line), /"mode":"watch:studio"/);
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
});
