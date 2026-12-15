import assert from 'node:assert/strict';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildStaticRegistry, initRegistryScaffold, validateStaticRegistry } from '../lib/registry-builder.mts';
import { generateRegistryKeypair } from '../lib/signing.mts';
import { sha256Hex } from '../lib/paths.mts';
import { createFsCatalogStore, handleCatalogRequest } from '../server/handler.mts';
import { WritableFsCatalogStore } from '../server/writable-store.mts';
import { spec, sandbox, suite } from './sandbox.mts';

const id = '@demo/item@1';
const contract = { ...spec, id };
const record = { providerId: 'alpha', contractId: id, contractVersion: '1.0.0', pluginName: 'demo', pluginVersion: '1.0.0',
  tckPassed: true, tckChecksPassed: 4, tckChecksTotal: 4, publisherHandle: 'local', trust: 'official', summary: 'sample',
  repositoryUrl: 'https://example.org', marketplace: 'fixture', tckSha256: 'fixture', updatedAt: 'today' };

test('writable store keeps revisions immutable and retires the last floating version', t => {
  const { cwd: dataDir, write } = sandbox(t);
  const store = new WritableFsCatalogStore({ dataDir, adminToken: 'fixture', registryId: 'test',
    name: 'example', catalogVersion: '0.1.0', baseUrl: 'https://example.org' });
  const input = { handle: 'demo', allowedPrefixes: ['@demo/'] };
  assert.throws(() => store.addPublisher({ ...input, handle: ' ' }));
  assert.throws(() => store.addPublisher(input));
  for (const value of ['', 'unknown']) assert.ok(!store.authenticate(value).ok);
  store.addPublisher({ ...input, token: 'one' });
  store.addPublisher({ ...input, id: 'one', trust: 'verified', tokenSha256: sha256Hex('two') });
  store.addPublisher({ handle: 'other', allowedPrefixes: [], token: 'other' });
  const admin = store.authenticate('fixture');
  const publisher = store.authenticate('two');
  const other = store.authenticate('other');
  assert.ok(admin.ok && publisher.ok && other.ok);
  assert.equal(publisher.trust, 'verified');
  assert.ok(!store.authenticate('one').ok);
  assert.equal(store.readRaw('/publishers.json'), null);
  assert.equal(store.publishContract({}, publisher).status, 400);
  assert.equal(store.publishContract({ contract: spec }, publisher).status, 400);
  assert.equal(store.publishContract({ contract: { ...spec, id: 'core@1' } }, publisher).status, 403);
  assert.equal(store.publishContract({ contract }, other).status, 403);
  assert.equal(store.deprecateContract(id, {}, admin).status, 404);
  assert.equal(store.yankContractVersion(id, spec.version, {}, admin).status, 404);
  assert.equal(store.publishContract({ contract }, publisher).status, 201);
  assert.equal(store.publishContract({ contract }, publisher).status, 409);
  assert.equal(store.publishContract({ contract: { ...contract, version: '1.1.0', operations: { noop: {} } } }, publisher).status, 422);
  assert.equal(store.publishContract({ contract: { ...contract, id: 'beta@1', version: '1.0.0-beta.1', status: 'draft' } }, admin).status, 201);
  assert.equal(store.publishContract({ contract: { ...contract, id: 'other@1' } }, admin).status, 201);
  assert.equal(store.deprecateContract(id, {}, other).status, 403);
  assert.equal(store.deprecateContract(id, { replacementId: 'beta@1' }, publisher).status, 200);
  assert.equal(store.yankContractVersion(id, spec.version, {}, other).status, 403);
  assert.equal(store.yankContractVersion(id, '2.0.0', {}, admin).status, 404);
  assert.equal(store.yankContractVersion(id, spec.version, {}, admin).latest, null);
  assert.match(store.readRaw('/v0.1/contracts/@demo__item@1.json') ?? '', /yanked/);
  assert.equal(store.readJson('/absent'), null);
  writeFileSync(write('invalid.json', {}), '{');
  assert.equal(store.readJson('/invalid.json'), null);
  for (const invalid of [{}, { id: 'invalid' }, { id: 'demo', contract: id, contractVersion: 'wrong' }]) {
    assert.equal(store.registerProvider(invalid, admin).status, 400);
  }
  for (const entry of [record, { ...record, pluginName: 'updated' }, { id: 'zeta', contract: id }, { id: 'beta', contract: 'beta@1' }]) {
    assert.ok(store.registerProvider(entry, publisher).ok);
  }
  assert.equal(store.listProviders({ contract: id, trust: publisher.trust, providerId: 'alpha', tckPassed: true }).count, 1);
  assert.equal(store.listProviders({ providerId: 'absent' }).count, 0);
  assert.ok(store.getFeed().ok);
  write('publishers.json', { publishers: [{ handle: 'legacy', token_sha256: sha256Hex('legacy'), allowed_prefixes: [id] },
    { handle: 'empty', token_sha256: sha256Hex('empty') }, {}] });
  assert.ok(store.authenticate('legacy').ok && store.authenticate('empty').ok);
  write('publishers.json', {});
  assert.ok(!store.authenticate('unknown').ok);
});

test('catalog HTTP contract handles read-only methods, empty indexes, filtering and content negotiation', async t => {
  const { cwd, write } = sandbox(t);
  const writable = new WritableFsCatalogStore({ dataDir: cwd });
  const readOnly = createFsCatalogStore(cwd);
  const request = (path: string, method = 'GET', body?: string, markdown = false) => new Request('https://example.org' + path,
    { method, body, headers: { accept: markdown ? 'text/markdown' : 'application/json', authorization: 'Bearer fixture' } });
  const api = '/api/v0.1/';
  const read = (path: string, markdown = false) => handleCatalogRequest(request(path, 'GET', undefined, markdown), readOnly);
  const post = (path: string, body = '{') => handleCatalogRequest(request(api + path, 'POST', body), writable, { adminToken: 'fixture' });
  assert.equal((await handleCatalogRequest(request('/', 'OPTIONS'), readOnly)).status, 204);
  for (const method of ['PUT', 'POST']) assert.equal((await handleCatalogRequest(request('/', method), readOnly)).status, 405);
  for (const path of ['publish', 'providers']) assert.equal((await post(path)).status, 400);
  for (const path of ['missing', 'contracts/demo@1/deprecate', 'contracts/demo@1/1.0.0/yank']) assert.equal((await post(path)).status, 404);
  assert.equal((await post('providers', JSON.stringify(record))).status, 201);
  for (const suffix of ['', '?trust=official&providerId=alpha&tckPassed=true&contract=' + id, '?tckPassed=false']) {
    const body = await (await read(api + 'providers' + suffix)).text();
    assert.match(body, suffix.endsWith('false') ? /"count": 0/ : /"count": 1/);
  }
  const search = '/v0.1/search';
  const bundle = '/v0.1/bundle';
  rmSync(join(cwd, 'v0.1/search-index.json'), { force: true });
  assert.equal((await read(search)).status, 503);
  assert.equal((await read(bundle)).status, 400);
  assert.equal((await read(bundle + '?contract=unknown@1')).status, 404);
  assert.equal((await read('/missing')).status, 404);
  writeFileSync(write('invalid.json', {}), 'invalid');
  assert.equal(await (await read('/invalid?fields=id')).text(), 'invalid');
  assert.equal(readOnly.readJson('invalid.json'), null);
  const catalog = createFsCatalogStore(buildCatalog(join(cwd, 'official')).outDir);
  for (const suffix of ['', '?trust=official', '?status=missing', '?namespace=missing', '?sourceDomain=missing',
    '?q=demo&maxTokens=100&limit=3&tag=demo&kind=contract&cardinality=collection&lang=ts&transport=exec&feature=detect']) {
    for (const md of [true, false]) {
      const res = await handleCatalogRequest(request(search + suffix, 'GET', undefined, md), catalog);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', md ? /markdown/ : /json/);
    }
  }
  const md = await handleCatalogRequest(request(bundle + '?contract=harness-discovery@1&version=1.0.0', 'GET', undefined, true), catalog);
  assert.match(md.headers.get('content-type') ?? '', /markdown/);
});

test('registry builder validates contributors before generating static indexes', t => {
  const { cwd: dir, write } = sandbox(t);
  assert.throws(() => initRegistryScaffold({ dir, domain: 'bad' }), /domain/);
  write('contracts/one/contract.json', contract);
  write('contracts/two/contract.json', contract);
  write('contracts/bad/contract.json', {});
  writeFileSync(write('contracts/three/contract.json', {}), '{');
  write('contracts/four/contract.json', spec);
  writeFileSync(write('contracts/four/tck.json', {}), '{');
  const failure = buildStaticRegistry({ dir });
  assert.ok(!failure.ok && failure.errors.length >= 4);
  rmSync(join(dir, 'contracts'), { recursive: true });
  assert.ok(buildStaticRegistry({ dir }).ok);
  write('contracts/core/contract.json', { ...spec, id: 'example@1', features: {}, events: [{ type: 'changed' }] });
  write('contracts/domain/contract.json', { ...spec, id: 'demo.example/item@1', tags: [], status: 'draft' });
  write('contracts/one/contract.json', contract);
  write('contracts/one/tck.json', { ...suite, contract: id });
  write('contracts/two/contract.json', { ...contract, version: '1.1.0' });
  write('providers/list.json', [record, null, {}, { id: 'b', contract: id }]);
  write('providers/items.json', { items: [null, { id: 'z' }, { ...record, providerId: 'z' }] });
  write('providers/invalid.json', {});
  write('providers/skip.txt', {});
  writeFileSync(write('providers/empty.json', {}), '');
  const built = buildStaticRegistry({ dir, domain: 'demo.example', signingKey: generateRegistryKeypair('fixture') });
  assert.deepEqual(built.errors, []);
  assert.equal(built.providers, 3);
  assert.equal(built.versions, 4);
  const validation = validateStaticRegistry(built.outDir);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.signatureVerified, true);
});

test('registry validation diagnoses broken release files, references and signatures', t => {
  const { cwd, write } = sandbox(t);
  const wk = '.well-known/harness-spi.json';
  const integrity = 'v0.1/integrity.json';
  const sig = 'v0.1/integrity.sig.json';
  const index = 'v0.1/contracts/index.json';
  const tck = 'v0.1/tck/index.json';
  const providers = 'v0.1/providers/index.json';
  const search = 'v0.1/search-index.json';
  const report = (): string => validateStaticRegistry(cwd).errors.join('\n');
  for (const file of [wk, integrity, sig, index, tck, providers, search]) writeFileSync(write(file, {}), '{');
  assert.match(report(), /Invalid .*integrity.json/);
  assert.match(report(), /no jwks/);
  write(wk, { jwks: { keys: [{}] }, integrity: { manifestSha256: 'bad' } });
  rmSync(join(cwd, integrity));
  assert.match(report(), /Cannot verify/);
  for (const file of [integrity, index, tck, providers, search]) write(file, {});
  assert.match(report(), /missing files map/);
  assert.match(report(), /missing items/);
  assert.match(report(), /Invalid .*integrity.sig.json/);
  rmSync(join(cwd, sig));
  assert.ok(validateStaticRegistry(cwd).warnings.length);
  write(integrity, { files: { '/missing.json': 'bad' } });
  write(index, { items: [{}, { id: 'example@1' }, { id: 'other@1', versionsUrl: '/versions.json' }] });
  write('versions.json', { versions: [] });
  write(tck, { items: [{ url: '/missing.json' }] });
  const missing = report();
  for (const marker of ['missing on disk', 'Invalid contract id', 'Missing floating', 'Missing versions',
    'at least one version', 'Missing TCK']) assert.ok(missing.includes(marker), marker);
  write('v0.1/contracts/example@1.json', {});
  write('versions.json', { versions: [{ contractUrl: '/absent' }, { contractUrl: '/invalid', tckUrl: '/missing.json' },
    { contractUrl: '/invalid', tckUrl: '/suite' }] });
  write('invalid', {});
  write('suite', {});
  const broken = report();
  for (const marker of ['Missing immutable contract', 'Missing immutable TCK', 'Immutable TCK path', 'Floating contract path',
    'Invalid contract id']) assert.ok(broken.includes(marker), marker);
});

test('writable registry backfills earlier releases, updates floating revisions and rebuilds partial indexes', t => {
  const { cwd: dataDir, write } = sandbox(t);
  const options = { dataDir, adminToken: 'fixture' };
  const store = new WritableFsCatalogStore(options);
  const admin = store.authenticate('fixture');
  assert.ok(admin.ok);
  assert.equal(new WritableFsCatalogStore(options).getFeed().items.length, 0);
  const remove = (path: string): void => rmSync(join(dataDir, 'v0.1', path), { force: true });
  const providers = 'v0.1/providers/index.json';
  write(providers, {});
  write('v0.1/feed.json', {});
  write('publishers.json', { publishers: [{ handle: 'bad', tokenSha256: 'short' }, {}] });
  assert.ok(!store.authenticate('bad').ok);
  assert.deepEqual(store.getFeed().items, []);
  remove('contracts/index.json');
  remove('tck/index.json');
  assert.ok(store.registerProvider(record, admin).ok);
  assert.equal(store.listProviders().count, 1);
  const domain = 'sample.example/item@1';
  const minimal = { ...contract, id: domain, features: undefined, supportedTransports: undefined, tags: undefined,
    operations: { read: { required: true } } };
  remove('search-index.json');
  const published = store.publishContract({ contract: { ...minimal, version: '1.3.0' } }, admin);
  assert.equal(published.status, 201, JSON.stringify(published));
  write('v0.1/search-index.json', { documents: [{ chunkId: 'old' }] });
  assert.equal(store.publishContract({ contract: minimal }, admin).status, 201);
  const alias = '/v0.1/contracts/sample.example__item@1.json';
  assert.match(store.readRaw(alias)!, /1\.3\.0/);
  assert.equal(store.yankContractVersion(domain, '1.3.0', {}, admin).latest, '1.0.0');
  assert.match(store.readRaw(alias)!, /1\.0\.0/);
  remove('contracts/index.json');
  assert.ok(store.deprecateContract(domain, { reason: 'retired' }, admin).ok);
  assert.ok(store.deprecateContract(domain, { replacement: 'next@1' }, admin).ok);
  remove('contracts/index.json');
  assert.ok(store.yankContractVersion(domain, '1.0.0', {}, admin).ok);
  assert.equal(store.publishContract({ contract: { ...minimal, version: '1.4.0' } }, admin).status, 201);
  assert.match(store.readRaw(alias)!, /1\.4\.0/);
});

test('catalog GET and HEAD preserve media types, sparse directory defaults and floating bundle fallback', async t => {
  const { cwd, write } = sandbox(t);
  const stores = [createFsCatalogStore(cwd), new WritableFsCatalogStore({ dataDir: cwd })];
  for (const store of stores) {
    assert.equal(store.readRaw(''), null);
    assert.equal(store.readRaw('publishers.json'), null);
  }
  const store = stores[0]!;
  const response = (path: string, method = 'GET') =>
    handleCatalogRequest(new Request('https://example.org' + path, { method }), store);
  assert.equal((await response('/')).status, 200);
  assert.equal(await (await response('/', 'HEAD')).text(), '');
  writeFileSync(join(cwd, 'example.md'), 'sample');
  assert.match((await response('/example.md')).headers.get('content-type')!, /markdown/);
  write('v0.1/providers/index.json', {});
  assert.match(await (await response('/api/v0.1/providers')).text(), /"count": 0/);
  write('v0.1/contracts/sample@1.json', { ...spec, id: 'sample@1' });
  write('v0.1/tck/sample@1.tck.json', suite);
  assert.equal((await response('/v0.1/bundle?contract=sample@1&version=1.1.0')).status, 200);
  write('v0.1/search-index.json', { documents: [{ chunkId: 'demo', kind: 'contract', id: 'demo', facets: { trust: 'fixture' } }] });
  assert.match(await (await response('/v0.1/search?trust=fixture')).text(), /"estimatedTokensTotal": 0/);
});

test('a standalone registry keeps namespace provenance and skips archived releases for floating selection', t => {
  const { cwd, write } = sandbox(t);
  const base = { ...spec, events: undefined, supportedTransports: undefined, tags: undefined };
  write('contracts/archived/contract.json', { ...base, id: 'older@1', status: 'archived' });
  write('contracts/domain/contract.json', { ...base, id: 'sample.example/demo@1' });
  const built = buildStaticRegistry({ dir: cwd });
  assert.ok(built.ok, JSON.stringify(built.errors));
  const store = createFsCatalogStore(built.outDir);
  assert.match(store.readRaw('/v0.1/contracts/older@1/versions.json')!, /"latest": null/);
  assert.match(store.readRaw('/v0.1/search-index.json')!, /"sourceDomain": "sample.example"/);
});
