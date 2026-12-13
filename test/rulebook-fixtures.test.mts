import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { CONTRACTS } from '../catalog/src/contracts.mts';
import { rulebookV010 } from '../catalog/src/rulebook-v010.mts';
import { TCK_SUITES } from '../catalog/src/tck.mts';
import vendor from '../vendor.json' with { type: 'json' };

const channel = 'rulebook-engine@0.1';
const revision = '0.1.1';

test('the current Rulebook examples distinguish remote subscriptions from rule provenance', () => {
  const suite = TCK_SUITES[channel];
  assert.ok(suite?.fixtures);
  assert.equal(suite.version, revision);
  const contract = CONTRACTS.find(item => item.id === channel);
  assert.deepEqual(contract, { ...rulebookV010, version: revision });

  const remote = 'https://github.com/ryanhelms/rulebook-global-hub.git';
  const source = 'rulebook-global-hub';
  const fixtures = new Map(suite.fixtures.map(fixture => [fixture.op, fixture]));
  assert.partialDeepStrictEqual(fixtures.get('status')?.result, { hubSource: remote });
  assert.partialDeepStrictEqual(fixtures.get('effective-rules')?.result, { rules: [{ scope: 'hub', source }] });
  assert.equal(fixtures.get('subscribe')?.params.source, remote);
  assert.partialDeepStrictEqual(fixtures.get('subscribe')?.result, { subscribed: true, source: remote });
  assert.partialDeepStrictEqual(fixtures.get('explain')?.result, { source });
  assert.ok(!vendor.output.includes('catalog/src/rulebook-v010.mts'));
});

test('the floating Rulebook suite matches the current pin and previous locks still verify', t => {
  const root = mkdtempSync(join(tmpdir(), 'spi-rulebook-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  buildCatalog(root);
  const base = join(root, 'v0.1', 'contracts', channel);
  const digest = (name: string): string => createHash('sha256').update(readFileSync(join(base, '0.1.0', name))).digest('hex');
  assert.equal(digest('contract.json'), 'e22d4622500d70f6947d36d303f849ba886eacb16baed29357923ac39233e023');
  assert.equal(digest('tck.json'), '9cad0fe70f12f815d3f8c4c5e3837b8881409eb1e93d6d9b4fec2f8756f2248f');
  const current = readFileSync(join(base, revision, 'tck.json'), 'utf8');
  assert.equal(current, readFileSync(join(root, 'v0.1', 'tck', channel + '.tck.json'), 'utf8'));
  assert.deepEqual(JSON.parse(current), TCK_SUITES[channel]);
});
