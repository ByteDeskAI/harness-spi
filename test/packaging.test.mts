import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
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
