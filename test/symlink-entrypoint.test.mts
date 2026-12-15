import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { registerAllReferenceProviders } from '../examples/register-all.mts';
import { createReferenceVoiceProviders } from '../examples/voice-providers/register-all.mts';
import { requireTextParam } from '../examples/voice-providers/text-utils.mts';
import { isDirectEntrypoint } from '../lib/client.mts';
import { isDirectEntrypoint as isDirectEntrypointFromBase } from '../lib/provider-base.mts';
import { generateBuiltInContractsFile } from '../scripts/generate-contracts.mts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

const REFERENCE_PROVIDER_SCRIPTS: readonly { readonly contract: string; readonly id: string; readonly relPath: string }[] = [
  { contract: 'agent-invocation@0.1', id: 'local-cli-invoker', relPath: 'examples/agent-invocation-providers/local-cli-invoker.mts' },
  { contract: 'agent-messaging@1', id: 'xdg-maildir-spool', relPath: 'examples/agent-messaging-providers/xdg-maildir-spool.mts' },
  { contract: 'dlp-sanitizer@0.1', id: 'structured-pii-dlp', relPath: 'examples/dlp-providers/structured-pii-dlp.mts' },
  { contract: 'harness-catalog@1', id: 'community-ide-catalog', relPath: 'examples/harness-catalog-providers/community-ide-catalog.mts' },
  { contract: 'harness-discovery@1', id: 'live-path-probe', relPath: 'examples/harness-discovery-providers/live-path-probe.mts' },
  { contract: 'plugin-lifecycle@0.1', id: 'local-plugin-auditor', relPath: 'examples/plugin-lifecycle-providers/local-plugin-auditor.mts' },
  { contract: 'rulebook-engine@0.1', id: 'markdown-rules-inspector', relPath: 'examples/rulebook-engine-providers/markdown-rules-inspector.mts' },
  { contract: 'secret-provider@0.1', id: 'local-keychain-vault', relPath: 'examples/secret-providers/local-keychain-vault.mts' },
  { contract: 'voice-profile@0.1', id: 'asd-ste100', relPath: 'examples/voice-providers/asd-ste100.mts' },
  { contract: 'voice-profile@0.1', id: 'executive-bluf', relPath: 'examples/voice-providers/executive-bluf.mts' },
  { contract: 'voice-profile@0.1', id: 'iso-24495-plain-english', relPath: 'examples/voice-providers/iso-24495-plain-english.mts' },
  { contract: 'voice-profile@0.1', id: 'w3c-coga-clear', relPath: 'examples/voice-providers/w3c-coga-clear.mts' },
];

test('isDirectEntrypoint matches direct and symlinked script paths and rejects mismatches', (t) => {
  assert.equal(isDirectEntrypoint, isDirectEntrypointFromBase);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-symlink-unit-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const realDir = path.join(tmp, 'real');
  const linkDir = path.join(tmp, 'link');
  fs.mkdirSync(realDir, { recursive: true });
  const scriptFile = path.join(realDir, 'provider.mts');
  const otherFile = path.join(realDir, 'other.mts');
  fs.writeFileSync(scriptFile, '// provider\n', 'utf8');
  fs.writeFileSync(otherFile, '// other\n', 'utf8');
  fs.symlinkSync(realDir, linkDir, 'dir');

  const moduleUrl = pathToFileURL(fs.realpathSync(scriptFile)).href;
  const linkedScript = path.join(linkDir, 'provider.mts');

  assert.equal(isDirectEntrypoint(moduleUrl, scriptFile), true);
  assert.equal(isDirectEntrypoint(moduleUrl, linkedScript), true);
  assert.equal(isDirectEntrypoint(scriptFile, linkedScript), true);
  assert.equal(isDirectEntrypoint(moduleUrl, otherFile), false);
  assert.equal(isDirectEntrypoint(moduleUrl, ''), false);
  assert.equal(isDirectEntrypoint('file://invalid%ZZurl', scriptFile), false);
  assert.equal(isDirectEntrypoint(path.join(tmp, 'missing-a.mts'), path.join(tmp, 'missing-a.mts')), true);
  assert.equal(isDirectEntrypoint(path.join(tmp, 'missing-a.mts'), path.join(tmp, 'missing-b.mts')), false);
});

test('all 12 reference providers and registration scripts execute cleanly through a symlinked repo path', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-symlink-exec-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const linkedRepo = path.join(tmp, 'repo-symlink');
  fs.symlinkSync(REPO_ROOT, linkedRepo, 'dir');

  for (const spec of REFERENCE_PROVIDER_SCRIPTS) {
    const symlinkScript = path.join(linkedRepo, spec.relPath);
    const req = JSON.stringify({
      spi: '0.2',
      id: `ping-${spec.id}`,
      contract: spec.contract,
      op: 'spi.ping',
      params: {},
    });
    const run = spawnSync(process.execPath, [symlinkScript], {
      input: `${req}\n`,
      encoding: 'utf8',
      timeout: 10_000,
    });
    assert.equal(run.status, 0, `${spec.id} exited ${String(run.status)}: ${run.stderr}`);
    const line = run.stdout.trim();
    assert.ok(line.length > 0, `${spec.id} exited with empty stdout when invoked via symlink ${symlinkScript}`);
    const resp = JSON.parse(line) as { readonly ok?: boolean; readonly provider?: string };
    assert.equal(resp.ok, true, `${spec.id} spi.ping failed: ${line}`);
    assert.equal(resp.provider, spec.id);
  }

  const spiHomeAll = path.join(tmp, 'spi-all');
  const regAll = spawnSync(process.execPath, [path.join(linkedRepo, 'examples/register-all.mts')], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, HOME: tmp, HARNESS_SPI_HOME: spiHomeAll },
  });
  assert.equal(regAll.status, 0, regAll.stderr);
  assert.ok(regAll.stdout.trim().length > 0, 'examples/register-all.mts exited with empty stdout via symlink');
  const regAllJson = JSON.parse(regAll.stdout) as { readonly ok?: boolean; readonly count?: number };
  assert.equal(regAllJson.ok, true);
  assert.equal(regAllJson.count, 12);

  const spiHomeVoice = path.join(tmp, 'spi-voice');
  const regVoice = spawnSync(process.execPath, [path.join(linkedRepo, 'examples/voice-providers/register-all.mts')], {
    encoding: 'utf8',
    timeout: 15_000,
    env: { ...process.env, HOME: tmp, HARNESS_SPI_HOME: spiHomeVoice },
  });
  assert.equal(regVoice.status, 0, regVoice.stderr);
  assert.ok(regVoice.stdout.trim().length > 0, 'examples/voice-providers/register-all.mts exited with empty stdout via symlink');
  const regVoiceJson = JSON.parse(regVoice.stdout) as { readonly ok?: boolean; readonly registered?: readonly unknown[] };
  assert.equal(regVoiceJson.ok, true);
  assert.equal(regVoiceJson.registered?.length, 4);
});

test('all 4 voice-profile@0.1 reference providers return INVALID_PARAMS when text is missing', async () => {
  assert.throws(() => requireTextParam(null), /Param "text" must be a string/);
  assert.throws(() => requireTextParam(undefined), /Param "text" must be a string/);
  assert.equal(requireTextParam({ text: '  hello   world  ' }), 'hello world');
  for (const voice of createReferenceVoiceProviders()) {
    for (const op of ['transform-text', 'audit-text'] as const) {
      const resp = await voice.handleEnvelope({
        spi: '0.2',
        id: `missing-text-${voice.id}-${op}`,
        contract: 'voice-profile@0.1',
        op,
        params: {},
      });
      assert.equal(resp.ok, false, `${voice.id}.${op} should reject missing text`);
      assert.equal(resp.error?.code, 'INVALID_PARAMS');
    }
  }
});

test('registerAllReferenceProviders supports isolated env and generateBuiltInContractsFile writes cleanly', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-reg-gen-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const env: NodeJS.ProcessEnv = { ...process.env, HOME: tmp, HARNESS_SPI_HOME: path.join(tmp, 'spi') };
  const all = registerAllReferenceProviders({ env });
  assert.equal(all.length, 12);
  const noVoice = registerAllReferenceProviders({ env, includeVoice: false });
  assert.equal(noVoice.length, 8);

  const outFile = path.join(tmp, 'generated-contracts.mts');
  const gen = generateBuiltInContractsFile(outFile);
  assert.equal(gen.ok, true);
  assert.equal(gen.outPath, outFile);
  assert.ok(gen.contracts >= 12);
  assert.ok(fs.existsSync(outFile));

  const linkedRepo = path.join(tmp, 'repo-link');
  fs.symlinkSync(REPO_ROOT, linkedRepo, 'dir');
  const cliRun = spawnSync(process.execPath, [path.join(linkedRepo, 'scripts/generate-contracts.mts')], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(cliRun.status, 0, cliRun.stderr);
  assert.ok(cliRun.stdout.trim().length > 0, 'scripts/generate-contracts.mts should run via symlink');
});

test('defineProvider + runMain(import.meta.url) handles --descriptor, --register, --unregister, and stdio through a symlinked path', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-runmain-symlink-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const realDir = path.join(tmp, 'real');
  const linkDir = path.join(tmp, 'link');
  fs.mkdirSync(realDir, { recursive: true });
  const scriptFile = path.join(realDir, 'demo-provider.mts');
  const providerBaseUrl = new URL('../lib/provider-base.mts', import.meta.url).href;
  fs.writeFileSync(
    scriptFile,
    [
      `import { defineProvider } from ${JSON.stringify(providerBaseUrl)};`,
      `const provider = defineProvider({`,
      `  contract: 'voice-profile@0.1',`,
      `  contractVersion: '0.1.0',`,
      `  id: 'symlink-demo-voice',`,
      `  moduleUrl: import.meta.url,`,
      `  handlers: {`,
      `    'get-profile': () => ({ profileId: 'symlink-demo-voice', name: 'Demo', standard: 'Demo', tone: 'direct', pace: 'brisk', readingGradeTarget: 8, maxSentenceWords: 18, activeVoiceRequired: true, jargonPolicy: 'plain-everyday', formattingRules: [], principles: [] }),`,
      `  },`,
      `});`,
      `await provider.runMain(import.meta.url);`,
      ``,
    ].join('\n'),
    'utf8',
  );
  fs.symlinkSync(realDir, linkDir, 'dir');

  const linkedScript = path.join(linkDir, 'demo-provider.mts');
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: tmp, HARNESS_SPI_HOME: path.join(tmp, 'spi') };

  const descRun = spawnSync(process.execPath, [linkedScript, '--descriptor'], { encoding: 'utf8', env, timeout: 10_000 });
  assert.equal(descRun.status, 0, descRun.stderr);
  const desc = JSON.parse(descRun.stdout) as { readonly id?: string };
  assert.equal(desc.id, 'symlink-demo-voice');

  const regRun = spawnSync(process.execPath, [linkedScript, '--register'], { encoding: 'utf8', env, timeout: 10_000 });
  assert.equal(regRun.status, 0, regRun.stderr);
  const reg = JSON.parse(regRun.stdout) as { readonly ok?: boolean };
  assert.equal(reg.ok, true);

  const stdioRun = spawnSync(process.execPath, [linkedScript], {
    input: `${JSON.stringify({ spi: '0.2', id: 'p1', contract: 'voice-profile@0.1', op: 'spi.ping', params: {} })}\n`,
    encoding: 'utf8',
    env,
    timeout: 10_000,
  });
  assert.equal(stdioRun.status, 0, stdioRun.stderr);
  const ping = JSON.parse(stdioRun.stdout.trim()) as { readonly ok?: boolean };
  assert.equal(ping.ok, true);

  const unregRun = spawnSync(process.execPath, [linkedScript, '--unregister'], { encoding: 'utf8', env, timeout: 10_000 });
  assert.equal(unregRun.status, 0, unregRun.stderr);
  const unreg = JSON.parse(unregRun.stdout) as { readonly ok?: boolean };
  assert.equal(unreg.ok, true);
});
