import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { runCliAction } from '../lib/cli-core.mts';
import { SpiContainer, clearContainerCache, registerProvider } from '../lib/container.mts';
import { generateLockfile, verifyLockfile } from '../lib/lockfile.mts';
import { PACKAGE_VERSION, hashFileSha256 } from '../lib/paths.mts';
import { SpiTckRunner, evaluateTckAssertions } from '../lib/tck.mts';
import type { ContractSpecification, TckSuite } from '../lib/types.mts';
import { startCatalogServer } from '../server/node-server.mts';
import { synthesizeOperationOutput, synthesizeOperationParams } from '../studio/schema-sample.ts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function makeTempEnv(): { readonly dir: string; readonly env: NodeJS.ProcessEnv } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-spi-v013-'));
  return {
    dir,
    env: {
      ...process.env,
      HOME: dir,
      HARNESS_SPI_HOME: path.join(dir, '.config', 'harness-spi'),
    },
  };
}

test('evaluateTckAssertions enforces equals, pattern, string lengths, array bounds, and numeric bounds', () => {
  const payload = {
    status: 'ready',
    code: 'KV_001',
    items: ['a', 'b'],
    count: 5,
    empty: null,
  };

  assert.deepEqual(
    evaluateTckAssertions(payload, [
      { path: 'status', type: 'string', equals: 'ready', minLength: 3, maxLength: 10 },
      { path: 'code', pattern: '^KV_[0-9]{3}$' },
      { path: 'items', type: 'array', minItems: 1, maxItems: 3 },
      { path: 'count', type: 'integer', minimum: 1, maximum: 10 },
      { path: 'empty', type: 'null' },
    ]),
    [],
  );

  const failures = evaluateTckAssertions(payload, [
    { path: 'status', equals: 'failed' },
    { path: 'code', pattern: '^ERR_' },
    { path: 'status', minLength: 10 },
    { path: 'status', maxLength: 2 },
    { path: 'items', minItems: 5 },
    { path: 'items', maxItems: 1 },
    { path: 'count', minimum: 10 },
    { path: 'count', maximum: 2 },
    { path: 'status', type: 'null' },
  ]);
  assert.equal(failures.length, 9, `Expected 9 assertion failures, got: ${failures.join(' | ')}`);
});

test('SpiTckRunner executes negative[] checks (mandatory, optional, strictNegative, retryable) and compositionChecks[]', async () => {
  const { dir, env } = makeTempEnv();
  try {
    const contractDir = path.join(dir, 'custom-contract');
    fs.mkdirSync(contractDir, { recursive: true });
    const contract: ContractSpecification = {
      id: 'local/guard-demo@1',
      name: 'Local Guard Demo',
      version: '1.0.0',
      spiVersion: '0.2',
      cardinality: 'pipeline',
      failMode: 'fail-closed',
      summary: 'Test contract verifying negative checks and pipeline composition checks.',
      features: { required: ['check'] },
      errors: [{ code: 'INVALID_PARAMS', summary: 'Missing command', retryable: false }],
      operations: {
        check: {
          required: true,
          summary: 'Evaluate command',
          inputSchema: { type: 'object', required: ['command'], properties: { command: { type: 'string' } } },
          outputSchema: {
            type: 'object',
            required: ['decision'],
            properties: { decision: { type: 'string', enum: ['allow', 'ask', 'deny'] } },
          },
        },
      },
    };
    const suite: TckSuite = {
      spiVersion: '0.2',
      contract: 'local/guard-demo@1',
      version: '1.0.0',
      summary: 'Guard Demo TCK',
      requiredFeatures: ['check'],
      checks: [
        {
          id: 'check-allow',
          title: 'Safe command returns allow',
          op: 'check',
          params: { command: 'git status' },
          expectOk: true,
          assertions: [{ path: 'decision', equals: 'allow' }],
        },
      ],
      negative: [
        {
          id: 'missing-command',
          title: 'Missing command rejects with non-retryable INVALID_PARAMS',
          op: 'check',
          params: {},
          expectErrorCode: 'INVALID_PARAMS',
          expectRetryable: false,
        },
        {
          id: 'optional-empty-command',
          title: 'Optional rejection of empty command',
          op: 'check',
          optional: true,
          params: { command: '' },
          expectErrorCode: 'INVALID_PARAMS',
        },
      ],
      compositionChecks: [
        {
          id: 'guard-fail-fast',
          title: 'Short-circuits on upstream deny',
          kind: 'pipeline-fail-fast-deny',
          op: 'check',
          params: { command: 'rm -rf /' },
        },
        {
          id: 'guard-fail-closed',
          title: 'Fails closed on crashing stage',
          kind: 'pipeline-fail-closed',
          op: 'check',
          params: { command: 'git status' },
        },
      ],
    };
    const contractFile = path.join(contractDir, 'contract.json');
    fs.writeFileSync(contractFile, JSON.stringify(contract, null, 2));
    fs.writeFileSync(path.join(contractDir, 'tck.json'), JSON.stringify(suite, null, 2));

    const providerScript = path.join(dir, 'guard-provider.mjs');
    fs.writeFileSync(
      providerScript,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const req = JSON.parse(line);
  if (req.op !== 'check') {
    process.stdout.write(JSON.stringify({ spi: '0.2', id: req.id, ok: false, provider: 'demo-guard', error: { code: 'UNSUPPORTED_OP', message: 'unsupported', retryable: false } }) + '\\n');
    return;
  }
  if (typeof req.params?.command !== 'string') {
    process.stdout.write(JSON.stringify({ spi: '0.2', id: req.id, ok: false, provider: 'demo-guard', error: { code: 'INVALID_PARAMS', message: 'missing command', retryable: false } }) + '\\n');
    return;
  }
  process.stdout.write(JSON.stringify({ spi: '0.2', id: req.id, ok: true, provider: 'demo-guard', result: { decision: 'allow' } }) + '\\n');
});
`,
      { mode: 0o700 },
    );

    registerProvider(
      {
        spiVersion: '0.2',
        contract: 'local/guard-demo@1',
        contractVersion: '1.0.0',
        contractUri: `file://${contractFile}`,
        id: 'demo-guard',
        features: ['check'],
        transport: 'exec',
        exec: { command: process.execPath, args: [providerScript] },
      },
      { env },
    );

    const runner = new SpiTckRunner({ env, workspaceRoot: dir });
    const report = await runner.verify({ contractId: 'local/guard-demo@1', providerId: 'demo-guard' });
    assert.equal(report.ok, true, JSON.stringify(report.checks, null, 2));
    const negMand = report.checks?.find((c) => c.id === 'negative:missing-command');
    assert.equal(negMand?.category, 'negative');
    assert.equal(negMand?.passed, true);
    assert.equal(negMand?.skipped, false);

    const negOpt = report.checks?.find((c) => c.id === 'negative:optional-empty-command');
    assert.equal(negOpt?.category, 'negative');
    assert.equal(negOpt?.skipped, true);

    const compFailFast = report.checks?.find((c) => c.id === 'guard-fail-fast');
    const compFailClosed = report.checks?.find((c) => c.id === 'guard-fail-closed');
    assert.equal(compFailFast?.category, 'composition');
    assert.equal(compFailFast?.passed, true);
    assert.equal(compFailClosed?.category, 'composition');
    assert.equal(compFailClosed?.passed, true);

    // Under strictNegative, optional negative checks must fail when not rejected by provider
    const strictReport = await runner.verify({
      contractId: 'local/guard-demo@1',
      providerId: 'demo-guard',
      strictNegative: true,
    });
    assert.equal(strictReport.ok, false);
    const strictOpt = strictReport.checks?.find((c) => c.id === 'negative:optional-empty-command');
    assert.equal(strictOpt?.passed, false);
    assert.equal(strictOpt?.skipped, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SpiContainer runtime lockfile enforcement validates contractVersion and provider entrypoint SHA-256 in warn and strict modes', async () => {
  const { dir, env } = makeTempEnv();
  const catalogDir = path.join(dir, 'catalog');
  buildCatalog(catalogDir);
  const srv = await startCatalogServer({ catalogDir, host: '127.0.0.1', port: 0 });
  const testEnv: NodeJS.ProcessEnv = { ...env, HARNESS_SPI_CATALOG_URL: srv.wellKnownUrl };

  try {
    const providerScript = path.join(dir, 'voice-exec.mjs');
    fs.writeFileSync(
      providerScript,
      `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  const req = JSON.parse(line);
  process.stdout.write(JSON.stringify({ spi: '0.2', id: req.id, ok: true, provider: 'locked-voice', result: { profileId: 'locked' } }) + '\\n');
});
`,
      { mode: 0o700 },
    );

    registerProvider(
      {
        spiVersion: '0.2',
        contract: 'voice-profile@0.1',
        contractVersion: '0.1.0',
        id: 'locked-voice',
        features: ['get-profile'],
        transport: 'exec',
        exec: { command: process.execPath, args: [providerScript] },
      },
      { env: testEnv },
    );

    // Generate lockfile including provider entrypoint SHA-256
    const gen = await generateLockfile({
      workspaceRoot: dir,
      contracts: ['voice-profile@0.1'],
      includeProviders: true,
      env: testEnv,
    });
    assert.equal(gen.ok, true);
    if (!gen.ok) return;
    const pinnedSha = gen.lockfile.contracts['voice-profile@0.1']?.providers?.['locked-voice']?.entrypointSha256;
    assert.equal(pinnedSha, hashFileSha256(providerScript));

    const verOk = await verifyLockfile({ workspaceRoot: dir, env: testEnv });
    assert.equal(verOk.ok, true);

    // Strict mode allows the matching locked provider
    const strictContainer = new SpiContainer({ env: testEnv, workspaceRoot: dir, lockfileMode: 'strict' });
    const explainOk = strictContainer.explain('voice-profile@0.1');
    assert.equal(explainOk.lockfileMode, 'strict');
    assert.equal(explainOk.winners.length, 1);
    assert.equal(explainOk.winners[0]?.id, 'locked-voice');
    assert.equal(explainOk.lockfileWarnings, undefined);

    // Tamper with the provider entrypoint script on disk
    fs.appendFileSync(providerScript, '\n// tampered\n', 'utf8');
    clearContainerCache();

    // verifyLockfile detects provider entrypoint mismatch
    const verBad = await verifyLockfile({ workspaceRoot: dir, env: testEnv });
    assert.equal(verBad.ok, false);
    assert.ok(verBad.mismatches.some((m) => m.artifact === 'provider'));

    // Warn mode keeps provider eligible but surfaces lockfileWarnings
    const warnExplain = await runCliAction(
      'explain',
      { contract: 'voice-profile@0.1', lockfileMode: 'warn', workspace: dir },
      { env: testEnv, cwd: dir },
    );
    assert.equal('winners' in warnExplain && warnExplain.winners.length, 1);
    assert.ok('lockfileWarnings' in warnExplain && warnExplain.lockfileWarnings?.some((w) => w.reason === 'lockfile-entrypoint-mismatch'));

    // Strict mode blocks the tampered provider (falls back / zero winners)
    const strictExplain = strictContainer.explain('voice-profile@0.1');
    assert.equal(strictExplain.winners.length, 0);
    assert.equal(strictExplain.winningTier, 'fallback');
    assert.ok(strictExplain.candidates.some((c) => c.reason === 'lockfile-violation'));

    // Missing lockfile under strict mode also fails closed
    const emptyWs = path.join(dir, 'unlocked-ws');
    fs.mkdirSync(emptyWs, { recursive: true });
    const missingStrict = new SpiContainer({ env: testEnv, workspaceRoot: emptyWs, lockfileMode: 'strict' });
    const missingExplain = missingStrict.explain('voice-profile@0.1');
    assert.equal(missingExplain.winners.length, 0);
    assert.ok(missingExplain.lockfileWarnings?.some((w) => w.reason === 'missing-lockfile'));
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Studio schema-sample synthesizer generates valid params and outputs for arbitrary contracts and studio.html matches package version', () => {
  const communityContract: ContractSpecification = {
    id: '@helms-ai/community-kv-store@1',
    name: 'Community KV Store',
    version: '1.0.0',
    cardinality: 'singleton',
    failMode: 'fail-open',
    summary: 'Key-value storage contract.',
    models: {
      KvMeta: {
        type: 'object',
        required: ['namespace', 'ttlSeconds'],
        properties: {
          namespace: { type: 'string' },
          ttlSeconds: { type: 'integer', minimum: 60 },
        },
      },
    },
    operations: {
      set: {
        required: true,
        inputSchema: {
          type: 'object',
          required: ['key', 'value', 'meta'],
          properties: {
            key: { type: 'string', minLength: 3 },
            value: { type: 'string' },
            mode: { type: 'string', enum: ['upsert', 'create-only'] },
            meta: { $ref: '#/models/KvMeta' },
          },
        },
        outputSchema: {
          type: 'object',
          required: ['stored', 'tags'],
          properties: {
            stored: { type: 'boolean' },
            tags: { type: 'array', items: { type: 'string' } },
          },
        },
      },
    },
  };

  const params = synthesizeOperationParams(communityContract, 'set');
  assert.equal(params.key, 'sample-key');
  assert.equal(params.mode, 'upsert');
  assert.deepEqual(params.meta, { namespace: 'default', ttlSeconds: 60 });

  const output = synthesizeOperationOutput(communityContract, 'set');
  assert.equal(output.stored, true);
  assert.ok(Array.isArray(output.tags) && output.tags.length === 1);

  const studioHtml = fs.readFileSync(path.join(REPO_ROOT, 'assets', 'studio.html'), 'utf8');
  assert.ok(
    studioHtml.includes(PACKAGE_VERSION),
    `Expected assets/studio.html to embed package version ${PACKAGE_VERSION}`,
  );
});
