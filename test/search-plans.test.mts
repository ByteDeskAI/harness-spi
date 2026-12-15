import assert from 'node:assert/strict';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { test } from 'node:test';
import { planPluginConstruction } from '../lib/construct.mts';
import { buildConstructionBundle, filterBaseObjectLang, mergeSearchResults, projectFields,
  renderArtifactAsMarkdown, searchCatalogIndex } from '../lib/search-engine.mts';
import { sandbox, spec } from './sandbox.mts';

test('sparse search indexes retain stable ties, apply filters and respect token budgets', () => {
  const doc = { id: 'a', title: 'First', url: 'a', kind: 'fixture', chunkId: '', summary: '', estimatedTokens: 120 };
  const documents = [doc, { ...doc, id: 'b', tokens: ['demo'] }, { ...doc, id: 'c', estimatedTokens: 0 }];
  const ranked = searchCatalogIndex({ documents }, { q: 'demo' });
  assert.deepEqual(ranked.results.map(r => r.id), ['b']);
  const all = searchCatalogIndex({ documents });
  assert.equal(all.results.length, 3);
  assert.deepEqual(mergeSearchResults([all], { maxTokens: 120 }).results.map(r => r.id), ['a', 'c']);
  for (const filter of ['transport', 'feature', 'tag', 'status', 'trust', 'namespace', 'sourceDomain', 'lang', 'kind']) {
    assert.equal(mergeSearchResults([all], { [filter]: 'absent' }).returned, 0, filter);
  }
  const [first] = all.results;
  assert.ok(first);
  const other = { ...first, title: 'Replica' };
  const merged = mergeSearchResults([all, { ok: true, results: [other] }]);
  assert.equal(merged.results[0]?.title, 'First');
  assert.equal(mergeSearchResults([all, { ok: true, results: [{ ...other, score: 100 }] }]).results[0]?.title, 'Replica');
  assert.match(mergeSearchResults([{ ok: false, results: [] }]).error!, /all catalogs/);
  assert.equal(mergeSearchResults([{ ok: false, results: [], error: 'offline' }]).error, 'offline');
});

test('markdown and language projection keep optional metadata readable', () => {
  const artifact = { id: 'sample', name: 'Sample', implementations: {
    esm: { code: 'void 0', filename: 'a.mjs' }, mts: { code: 'export {}', filename: 'b.mts' },
    go: { code: 'package main', filename: 'c.go' },
  } };
  assert.equal(filterBaseObjectLang(artifact, ', '), artifact);
  assert.equal(projectFields(artifact, ', '), artifact);
  const rendered = renderArtifactAsMarkdown('/v0.1/base-objects/sample.json', artifact);
  for (const lang of ['js', 'ts', 'go']) assert.ok(rendered.includes('```' + lang + '\n'));
  const minimal = renderArtifactAsMarkdown('/v0.1/contracts/a.json', {
    id: 'test', operations: { op: {} }, events: [{ type: 'read' }],
  });
  assert.match(minimal, /none/);
  assert.match(minimal, /optional/);
  assert.match(minimal, /test\/read/);
  assert.equal(renderArtifactAsMarkdown('', false), 'false');
  assert.equal(renderArtifactAsMarkdown('', 'ready'), 'ready');
});

test('bundles select role-specific dependencies and tolerate missing optional catalog files', () => {
  for (const [role, cardinality, id] of [
    ['consumer', 'collection', 'collection-extension'], ['consumer', 'singleton', 'singleton-consumer'],
    ['consumer', 'pipeline', 'pipeline-middleware'], ['extension-contributor', 'collection', 'collection-extension'],
    ['pipeline-guard', 'pipeline', 'pipeline-middleware'], ['provider', 'singleton', 'wire-codec'],
  ] as const) {
    const bundle = buildConstructionBundle(path => path.includes('/contracts/') ? { ...spec, cardinality }
      : path.endsWith('/' + id + '.json') ? { id, name: id } : null, { contractId: spec.id, role, transport: 'hybrid' });
    assert.ok(bundle.ok);
    assert.equal(bundle.baseObjects[id]?.name, id);
    assert.equal(bundle.tckSummary, null);
  }
});

test('planner hydrates consumers, transport settings and provider feature overrides from local contracts', async t => {
  const ctx = sandbox(t, buildCatalog);
  const contractId = 'harness-discovery@1';
  assert.equal((await planPluginConstruction({ ...ctx, contractId: 'absent@1' })).ok, false);
  for (const [lang, command] of [['python', 'python3'], ['bash', 'bash'], ['other', 'node']] as const) {
    const res = await planPluginConstruction({ ...ctx, contractId, lang, features: ['detect'], pluginName: 'sample' });
    assert.ok(res.ok, JSON.stringify(res));
    assert.equal(res.plan.sampleDescriptor?.exec?.command, command);
    assert.deepEqual(res.plan.features, ['detect']);
  }
  for (const transport of ['static', 'state', 'ipc'] as const) {
    const res = await planPluginConstruction({ ...ctx, contractId: 'policy-guard@1', role: 'pipeline-guard', transport });
    assert.ok(res.ok);
    assert.ok(res.plan.sampleDescriptor?.[transport]);
  }
  for (const id of [contractId, 'agent-messaging@1', 'policy-guard@1']) {
    const res = await planPluginConstruction({ ...ctx, contractId: id, role: 'consumer' });
    assert.ok(res.ok);
    assert.equal(res.plan.providerId, null);
    assert.equal(res.plan.capabilities.consumes?.[0]?.contract, id);
    assert.match(res.plan.verifyCommand, /explain/);
  }
});
