import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { lifecycle, lifecycleSuite } from '../catalog/src/lifecycle.mts';
import { validateOutputSchema } from '../lib/tck.mts';

test('lifecycle 0.2 preserves both immutable 0.1 pins', t => {
  const root = mkdtempSync(join(tmpdir(), 'spi-lifecycle-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  buildCatalog(root);
  const base = join(root, 'v0.1', 'contracts', 'plugin-lifecycle@0.1', '0.1.0');
  const hash = (file: string): string => createHash('sha256').update(readFileSync(join(base, file))).digest('hex');
  assert.equal(hash('contract.json'), 'b2a7a292de7a7f63311a0354f0051df23bbdf4496969d9cf7d5a92c7188ba26c');
  assert.equal(hash('tck.json'), 'd32daee8bf43891b96908e687a6e7bad92c1e96501cf93f0875c3f0bdaeffc77');
});

test('all lifecycle fixtures satisfy the request and result schemas', () => {
  const fixtures = new Map(lifecycleSuite.fixtures?.map(f => [f.op, f]));
  for (const [op, spec] of Object.entries(lifecycle.operations)) {
    const fixture = fixtures.get(op);
    assert.ok(fixture, op);
    assert.deepEqual(validateOutputSchema(fixture.params, spec.inputSchema), [], op);
    assert.deepEqual(validateOutputSchema(fixture.result, spec.outputSchema), [], op);
  }
});

test('apply requires an explicit approval and a plan digest, with stale inputs checked by providers', () => {
  const { inputSchema } = lifecycle.operations.apply;
  const request = { repoRoot: '.', intent: 'upgrade', planDigest: 'a'.repeat(64) };
  for (const invalid of [request, { ...request, approval: true }, { ...request, approval: 'apply', planDigest: 'x' },
    { ...request, approval: 'apply', force: true }]) {
    assert.ok(validateOutputSchema(invalid, inputSchema).length);
  }
  const stale = lifecycleSuite.negative?.find(check => check.expectErrorCode === 'STALE_PLAN');
  assert.equal(stale?.whenFeature, 'apply');
  assert.deepEqual(validateOutputSchema(stale?.params, inputSchema), []);
  assert.equal(lifecycle.failMode, 'fail-closed');
  assert.equal(lifecycle.allowWorkspaceStatic, false);
});

test('validation alone cannot stand in for publication evidence', () => {
  const { outputSchema } = lifecycle.operations['verify-release'];
  const result = { version: '1.0.0', revision: 'main' };
  for (const receipt of [{ ok: true }, { target: 'marketplace', status: 'verified' },
    { target: 'marketplace', status: 'validated', evidence: 'checkOnly' }]) {
    assert.ok(validateOutputSchema({ ...result, results: [receipt] }, outputSchema).length);
  }
});
