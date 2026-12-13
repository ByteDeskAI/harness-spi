import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { observeChildren } from './observed-children.mts';
import {
  runCliAction,
  type CompareActionResult,
  type ProvidersListResult,
  type ProvidersSyncPluginResult,
  type SemverCheckResult,
} from '../lib/cli-core.mts';
import { listProviders, registerProvider } from '../lib/container.mts';
import { closeMcpCliWorker, handleRpc } from '../lib/mcp.mts';

async function callMcp<TResult = Record<string, unknown>>(
  name: string,
  args: Record<string, unknown>,
  ctx: { readonly defaultCwd: string; readonly env: NodeJS.ProcessEnv },
): Promise<TResult> {
  const resp = await handleRpc(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    ctx,
  );
  assert.ok(resp?.result?.structuredContent, JSON.stringify(resp));
  return resp.result.structuredContent as TResult;
}

test('MCP reuses one worker across six isolated calls and spawns a one-shot CLI when disabled', async (t) => {
  const children = observeChildren(t);
  const tmpA = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-worker-a-'));
  const tmpB = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-worker-b-'));
  const envA: NodeJS.ProcessEnv = { ...process.env, HOME: tmpA, HARNESS_SPI_HOME: path.join(tmpA, 'spi-home') };
  const envB: NodeJS.ProcessEnv = { ...process.env, HOME: tmpB, HARNESS_SPI_HOME: path.join(tmpB, 'spi-home') };

  try {
    registerProvider(
      {
        contract: 'harness-discovery@1',
        contractVersion: '1.0.0',
        id: 'only-in-home-a',
        features: ['detect', 'resolve-homes'],
        transport: 'static',
        static: { detect: { detectedIds: ['claude'], harnesses: {} } },
      },
      { env: envA },
    );

    registerProvider(
      {
        contract: 'harness-discovery@1',
        contractVersion: '1.0.0',
        id: 'only-in-home-b',
        features: ['detect', 'resolve-homes'],
        transport: 'static',
        static: { detect: { detectedIds: ['codex'], harnesses: {} } },
      },
      { env: envB },
    );

    // Warm up the worker-stdio subprocess with an initial call
    const warmup = await callMcp<SemverCheckResult>(
      'spi_semver_check',
      { version: '1.2.0', range: '^1.0.0', channel: 'harness-discovery@1' },
      { defaultCwd: tmpA, env: envA },
    );
    assert.equal(warmup.ok, true);
    assert.equal(warmup.satisfies, true);

    assert.equal(children.length, 1);
    const worker = children[0];
    assert.ok(worker);
    assert.equal(worker.spawnargs[2], 'worker-stdio');

    // Count NDJSON replies from the warmed process independently of the MCP results.
    let replies = 0;
    assert.ok(worker.stdout);
    worker.stdout.on('data', (chunk: Buffer) => {
      for (const byte of chunk) if (byte === 10) replies += 1;
    });

    // Alternating homes must use the same live worker without extra CLI launches.
    const started = performance.now();
    for (let i = 0; i < 3; i += 1) {
      const listA = await callMcp<{ readonly view: string; readonly providers: ProvidersListResult }>(
        'spi_providers_list',
        {},
        { defaultCwd: tmpA, env: envA },
      );
      assert.equal(listA.providers.ok, true);
      assert.deepEqual(
        listA.providers.providers.map((p) => p.id),
        ['only-in-home-a'],
      );

      const listB = await callMcp<{ readonly view: string; readonly providers: ProvidersListResult }>(
        'spi_providers_list',
        {},
        { defaultCwd: tmpB, env: envB },
      );
      assert.equal(listB.providers.ok, true);
      assert.deepEqual(
        listB.providers.providers.map((p) => p.id),
        ['only-in-home-b'],
      );
    }
    const elapsedMs = performance.now() - started;
    t.diagnostic(`Six warm MCP calls: ${elapsedMs.toFixed(1)}ms`);
    assert.equal(children.length, 1);
    assert.equal(replies, 6);
    assert.equal(worker.exitCode, null);
    assert.equal(worker.signalCode, null);

    // Verify one-shot fallback when HARNESS_SPI_MCP_WORKER === '0'
    const fallbackRes = await callMcp<SemverCheckResult>(
      'spi_semver_check',
      { version: '2.1.0', range: '^2.0.0', channel: 'policy-guard@2' },
      { defaultCwd: tmpA, env: { ...envA, HARNESS_SPI_MCP_WORKER: '0' } },
    );
    assert.equal(fallbackRes.ok, true);
    assert.equal(fallbackRes.satisfies, true);
    assert.equal(fallbackRes.channelMatch, true);
    assert.equal(children.length, 2);
    assert.equal(children[1]?.spawnargs[2], 'semver');
  } finally {
    closeMcpCliWorker();
    fs.rmSync(tmpA, { recursive: true, force: true });
    fs.rmSync(tmpB, { recursive: true, force: true });
  }
});

test('Compare overlaps all three exec providers and fetches the contract exactly once', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-cmp-par-'));
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: tmp, HARNESS_SPI_HOME: path.join(tmp, 'spi-home') };

  const providerIds = ['bench-alpha', 'bench-beta', 'bench-gamma'] as const;
  const waiting = new Map<string, http.ServerResponse>();
  let peakConcurrent = 0;
  let contractFetchHits = 0;
  const benchContract = {
    id: 'acme.com/latency-bench@1',
    name: 'Latency Benchmark Contract',
    version: '1.0.0',
    spiVersion: '0.2',
    status: 'stable',
    cardinality: 'singleton',
    failMode: 'fail-open',
    summary: 'Contract for verifying single-fetch validation and parallel compare fan-out.',
    supportedTransports: ['exec', 'static'],
    features: { required: ['compute'], optional: [] },
    operations: {
      compute: {
        required: true,
        summary: 'Compute doubled value after simulated work',
        inputSchema: {
          type: 'object',
          required: ['x'],
          properties: { x: { type: 'integer' } },
        },
        outputSchema: {
          type: 'object',
          required: ['worker', 'doubled'],
          properties: {
            worker: { type: 'string' },
            doubled: { type: 'integer' },
          },
        },
      },
    },
  };

  const srv = http.createServer((req, res) => {
    // Hold each provider at a barrier until all three requests overlap. A serial
    // or two-at-a-time implementation cannot release it before the exec deadline.
    const provider = providerIds.find(id => req.url === `/ready/${id}`);
    if (provider && !waiting.has(provider)) {
      waiting.set(provider, res);
      res.once('close', () => waiting.delete(provider));
      peakConcurrent = Math.max(peakConcurrent, waiting.size);
      if (waiting.size === providerIds.length) {
        for (const response of waiting.values()) response.end();
      }
      return;
    }
    if (req.url === '/contracts/latency-bench.json') {
      contractFetchHits += 1;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(benchContract));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ ok: false }));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const contractUrl = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/contracts/latency-bench.json`;

  try {
    // Start the simulated work only after every process has received its request.
    const providerScript = path.join(tmp, 'sleep-provider.mjs');
    fs.writeFileSync(
      providerScript,
      `import http from 'node:http';
import readline from 'node:readline';
const workerId = process.argv[2] || 'worker';
const readyUrl = process.argv[3];
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  if (!line.trim()) continue;
  const req = JSON.parse(line);
  await new Promise((resolve, reject) => {
    http.get(readyUrl, (response) => {
      response.resume();
      if (response.statusCode !== 200) reject(new Error('Unexpected provider at barrier'));
      response.once('end', resolve);
    }).once('error', reject);
  });
  await new Promise((r) => setTimeout(r, 120));
  const resp = {
    spi: '0.2',
    id: req.id,
    ok: true,
    provider: workerId,
    result: { worker: workerId, doubled: Number(req.params?.x ?? 0) * 2 },
  };
  process.stdout.write(JSON.stringify(resp) + '\\n');
  break;
}
`,
      'utf8',
    );

    for (const pid of providerIds) {
      registerProvider(
        {
          contract: 'acme.com/latency-bench@1',
          contractVersion: '1.0.0',
          contractUri: contractUrl,
          id: pid,
          features: ['compute'],
          transport: 'exec',
          exec: {
            command: process.execPath,
            args: [providerScript, pid, new URL(`/ready/${pid}`, contractUrl).href],
            timeoutMs: 5000,
          },
        },
        { env },
      );
    }

    const started = performance.now();
    const cmp: CompareActionResult = await runCliAction(
      'compare',
      {
        contract: contractUrl,
        op: 'compute',
        providers: [...providerIds],
        params: { x: 21 },
        validateOutput: true,
      },
      { env, cwd: tmp },
    );
    const elapsedMs = performance.now() - started;

    assert.equal(
      peakConcurrent,
      providerIds.length,
      `Peak concurrent providers: ${peakConcurrent}. Runs: ${JSON.stringify(cmp.runs)}`,
    );
    assert.equal(cmp.ok, true, JSON.stringify(cmp));
    assert.equal(cmp.runs.length, 3);
    assert.deepEqual(
      cmp.runs.map((r) => r.provider),
      ['bench-alpha', 'bench-beta', 'bench-gamma'],
    );
    assert.equal(cmp.baselineProvider, 'bench-alpha');
    assert.equal(cmp.summary.succeeded, 3);
    assert.equal(cmp.summary.allSchemaValid, true);
    for (const run of cmp.runs) {
      assert.equal(run.schemaValid, true);
      assert.deepEqual(run.output, { worker: run.provider, doubled: 42 });
    }

    t.diagnostic(`Three concurrent providers including startup: ${elapsedMs.toFixed(1)}ms`);
    assert.equal(
      contractFetchHits,
      1,
      `Expected counting Contract URI server to be hit exactly 1 time during compare, got ${contractFetchHits}`,
    );
  } finally {
    srv.closeAllConnections();
    await new Promise<void>((r) => srv.close(() => r()));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Declarative spi_plugin_sync: syncs multi-provider capabilities.json, skips informational entries, and prunes removed entries', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-plugin-sync-'));
  const pluginDir = path.join(tmp, 'sample-plugin');
  fs.mkdirSync(path.join(pluginDir, 'providers'), { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: tmp, HARNESS_SPI_HOME: path.join(tmp, 'spi-home') };
  const ctx = { defaultCwd: pluginDir, env };

  try {
    // 1. Create an entrypoint script and a descriptorFile inside the plugin directory
    const entryScript = path.join(pluginDir, 'providers', 'guard.mjs');
    fs.writeFileSync(entryScript, '// stub exec provider entrypoint\n', 'utf8');

    const descFile = path.join(pluginDir, 'providers', 'custom-context.descriptor.json');
    fs.writeFileSync(
      descFile,
      JSON.stringify({
        spiVersion: '0.2',
        contract: 'context-provider@1',
        contractVersion: '1.0.0',
        id: 'plugin-context-desc',
        transport: 'static',
        features: ['provide-context'],
        static: { 'provide-context': { items: [] } },
      }),
      'utf8',
    );

    // Register an unrelated manual provider to verify prune NEVER touches non-plugin providers
    registerProvider(
      {
        contract: 'harness-discovery@1',
        contractVersion: '1.0.0',
        id: 'manual-untouched',
        features: ['detect', 'resolve-homes'],
        transport: 'static',
        static: { detect: { detectedIds: [], harnesses: {} } },
      },
      { env },
    );

    // Write capabilities.json with 3 runnable providers + 1 informational-only entry
    const capPath = path.join(pluginDir, 'capabilities.json');
    fs.writeFileSync(
      capPath,
      JSON.stringify(
        {
          spiVersion: '0.2',
          plugin: 'acme-multi-plugin',
          version: '1.4.0',
          provides: [
            {
              contract: 'harness-discovery@1',
              contractVersion: '1.0.0',
              id: 'acme-static-discovery',
              priority: 150,
              features: ['detect', 'resolve-homes'],
              static: { detect: { detectedIds: ['claude'], harnesses: {} } },
            },
            {
              contract: 'policy-guard@1',
              contractVersion: '1.0.0',
              id: 'acme-exec-guard',
              priority: 200,
              stage: 'enforce',
              features: ['evaluate-command'],
              entrypoint: './providers/guard.mjs',
              args: ['--strict'],
            },
            {
              contract: 'context-provider@1',
              contractVersion: '1.0.0',
              id: 'plugin-context-desc',
              priority: 110,
              descriptorFile: './providers/custom-context.descriptor.json',
            },
            {
              contract: 'voice-profile@0.1',
              contractVersion: '0.1.0',
              id: 'informational-voice-only',
              features: ['directives'],
              transports: ['static'],
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    // Dry-run first: reports synced + skipped without registering files on disk
    const drySync = await callMcp<ProvidersSyncPluginResult>(
      'spi_plugin_sync',
      { dir: pluginDir, dry_run: true },
      ctx,
    );
    assert.equal(drySync.ok, true, JSON.stringify(drySync));
    assert.equal(drySync.dryRun, true);
    assert.equal(drySync.synced.length, 3);
    assert.deepEqual(drySync.skipped, ['voice-profile@0.1/informational-voice-only']);
    assert.equal(listProviders(null, { env }).length, 1); // still only manual-untouched

    // Real sync via MCP tool spi_plugin_sync
    const sync1 = await callMcp<ProvidersSyncPluginResult>('spi_plugin_sync', { dir: pluginDir }, ctx);
    assert.equal(sync1.ok, true, JSON.stringify(sync1));
    assert.equal(sync1.plugin, 'acme-multi-plugin');
    assert.equal(sync1.version, '1.4.0');
    assert.equal(sync1.synced.length, 3);
    assert.deepEqual(sync1.skipped, ['voice-profile@0.1/informational-voice-only']);
    assert.deepEqual(sync1.pruned, []);

    const execSynced = sync1.synced.find((s) => s.id === 'acme-exec-guard');
    assert.ok(execSynced);
    assert.equal(execSynced.transport, 'exec');
    assert.equal(execSynced.descriptor.exec?.command, process.execPath);
    assert.deepEqual(execSynced.descriptor.exec?.args, [entryScript, '--strict']);
    assert.deepEqual(execSynced.descriptor.health, { mode: 'file-exists', path: entryScript });
    assert.equal(execSynced.descriptor.metadata?.plugin, 'acme-multi-plugin');
    assert.equal(execSynced.descriptor.metadata?.syncedFromCapabilities, true);

    assert.equal(listProviders(null, { env }).length, 4);

    // Now remove 2 of the synced providers from capabilities.json and run spi_plugin_sync with prune: true
    fs.writeFileSync(
      capPath,
      JSON.stringify(
        {
          spiVersion: '0.2',
          plugin: 'acme-multi-plugin',
          version: '1.5.0',
          provides: [
            {
              contract: 'harness-discovery@1',
              contractVersion: '1.0.0',
              id: 'acme-static-discovery',
              priority: 150,
              features: ['detect', 'resolve-homes'],
              static: { detect: { detectedIds: ['claude', 'codex'], harnesses: {} } },
            },
          ],
        },
        null,
        2,
      ),
      'utf8',
    );

    const sync2 = await callMcp<ProvidersSyncPluginResult>(
      'spi_plugin_sync',
      { dir: pluginDir, prune: true },
      ctx,
    );
    assert.equal(sync2.ok, true, JSON.stringify(sync2));
    assert.equal(sync2.synced.length, 1);
    assert.deepEqual(
      [...sync2.pruned].sort(),
      ['context-provider@1/plugin-context-desc', 'policy-guard@1/acme-exec-guard'],
    );

    // Only manual-untouched + acme-static-discovery remain registered
    const remaining = listProviders(null, { env }).map((p) => `${p.contract}/${p.id}`).sort();
    assert.deepEqual(remaining, [
      'harness-discovery@1/acme-static-discovery',
      'harness-discovery@1/manual-untouched',
    ]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
