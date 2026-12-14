import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { sandbox } from './sandbox.mts';

test('compiler preserves prereleases and assigns suite versions for a minimal catalog', async t => {
  const { cwd } = sandbox(t);
  const sources = new Set(['./src/base-objects.mts', './src/contracts.mts', './src/schemas.mts', './src/tck.mts']);
  const hook = registerHooks({ resolve(name, context, next) {
    if (sources.has(name) && context.parentURL?.endsWith('/catalog/build-catalog.mts')) {
      return { url: new URL('./catalog-fixture.mts', import.meta.url).href, shortCircuit: true };
    }
    return next(name, context);
  } });
  const { buildCatalog } = await import('../catalog/build-catalog.mts').finally(() => hook.deregister());
  const result = buildCatalog(join(cwd, 'compiled'));
  const read = (path: string): string => readFileSync(join(result.outDir, 'v0.1', path), 'utf8');
  assert.equal(result.contracts, 2);
  assert.equal(result.schemas, 1);
  assert.equal(result.tckSuites, 2);
  const versions = read('contracts/preview@1/versions.json');
  assert.match(versions, /"latest": "1\.2\.0-beta\.1"/);
  for (const field of ['latestStable', 'tckUrl', 'tckSha256']) assert.ok(versions.includes('"' + field + '": null'));
  assert.match(read('tck/stable@1.tck.json'), /"version": "1.2.1"/);
  assert.match(read('tck/external@1.tck.json'), /"version": "1.0.0"/);
  assert.match(read('base-objects/index.json'), /"languages": \[\]/);
});
