import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import pkg from '../package.json' with { type: 'json' };
import vendor from '../vendor.json' with { type: 'json' };

test('the vendored plugin starts its CLI and messaging client without the checkout', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spi-package-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cwd = path.join(dir, 'plugin');
  for (const entry of vendor.output) {
    assert.ok(!path.isAbsolute(entry) && !entry.split(/[\\/]/).includes('..'));
    const target = path.join(cwd, entry);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(path.join(import.meta.dirname, '..', entry), target, { recursive: true });
  }
  const env = { HOME: dir, HARNESS_SPI_HOME: path.join(dir, 'registry') };
  const run = (...args: string[]): string =>
    execFileSync(process.execPath, args, { cwd, env, encoding: 'utf8', timeout: 15_000 });

  assert.match(run('scripts/harness-spi.mts', '--help'), /harness-spi invoke /);
  const manifests = ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.antigravity-plugin/plugin.json', 'package.json', 'capabilities.json', 'plugin.json'];
  const releases = manifests.map(file => {
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(cwd, file), 'utf8'));
    assert.ok(manifest && typeof manifest === 'object' && 'version' in manifest && typeof manifest.version === 'string');
    return manifest.version;
  });
  assert.equal(new Set(releases).size, 1);
  // Marketplace packaging may rewrite a public npm package's version while
  // preserving the version shipped in the plugin manifests.
  const packageFile = path.join(cwd, 'package.json');
  const pkg: unknown = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
  assert.ok(pkg && typeof pkg === 'object' && 'version' in pkg);
  fs.writeFileSync(packageFile, JSON.stringify({ ...pkg, version: '0.0.0' }));
  const request = [{ jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion:'2025-11-25'} },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' }].map(entry => JSON.stringify(entry)).join('\n');
  const replies = execFileSync(process.execPath, ['scripts/harness-spi.mts', 'mcp'], {
    cwd, env, input: request + '\n', encoding: 'utf8', timeout: 15_000,
  });
  assert.match(replies, /"name":"spi_contract_get"/);
  assert.match(replies, /"name":"spi_tck_verify"/);
  assert.ok(replies.includes('"serverInfo":' + JSON.stringify({ name: 'harness-spi', version: releases[0] })));
  // Resolve the public package export from the copied package. The injected
  // transport keeps the smoke test offline and independent of local providers.
  const output = run('--input-type=module', '--eval', `
    import { HarnessSpiClient, MessagingPort } from 'harness-spi/client';
    const client = HarnessSpiClient.builder()
      .withInjectedProvider('agent-messaging@1', {
        id: 'fixture',
        contractVersion: '1.2.0',
        features: ['status', 'send', 'inbox', 'ack', 'conversations', 'cursor', 'dispositions'],
        invoke: op => ({ delivered: true, messageId: op }),
      })
      .build();
    const result = await new MessagingPort(client.container).ask({ to: 'fixture', body: 'Ready?' });
    console.log(result.result?.messageId);
  `);
  assert.equal(output.trim(), 'ask');
});

test('the runtime reports the release version when package metadata is incomplete or unreadable', () => {
  for (const manifest of ['{}', '{']) {
    const version = execFileSync(process.execPath, ['--input-type=module', '--eval', `
      import fs from 'node:fs';
      import { resolve } from 'node:path';
      const read = fs.readFileSync;
      fs.readFileSync = (file, ...args) =>
        file === resolve('package.json') ? process.argv[1] : read(file, ...args);
      const { PACKAGE_VERSION } = await import('./lib/paths.mts');
      process.stdout.write(PACKAGE_VERSION);
    `, manifest], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8' });
    assert.equal(version, pkg.version, manifest);
  }
});
