import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { SpiCatalogClient, resolveConfiguredCatalogs } from '../lib/catalog-client.mts';
import { fetchRegistryProviders, fetchRegistryFeed } from '../lib/contracts-lifecycle.mts';
import { planPluginConstruction } from '../lib/construct.mts';
import { sha256Hex } from '../lib/paths.mts';
import { generateRegistryKeypair, signPayload, verifyPayloadSignature } from '../lib/signing.mts';
import type { ContractUriResolution } from '../lib/types.mts';
import { resolveContractUri, fetchContractFromUri, type UriResolveContext, type RawUriFetchResult,
  ContractUriResolver, DomainUriHandler, RegistryUriHandler, LocalRegistryUriHandler,
  fetchJsonFromResolvedLocation as fetchJson, fetchVersionsFromUri, fetchTckFromUri } from '../lib/uri-resolver.mts';
import { sandbox, spec, suite } from './sandbox.mts';

const uri = (file: string): string => pathToFileURL(file).href;
const root = 'home/local-contracts/local__sample@1/';
const discovery = '/.well-known/harness-spi.json';
const directory = '/v0.1/providers/index.json';
const integrity = '/v0.1/integrity.json';
const demo = { providerId: 'demo', contractId: spec.id, contractVersion: spec.version, pluginName: 'fixture',
  pluginVersion: spec.version, repositoryUrl: 'https://example.org', marketplace: 'local', tckPassed: true,
  tckChecksPassed: 1, tckChecksTotal: 1, tckSha256: 'test', publisherHandle: 'local', trust: 'official', summary: 'sample',
  createdAt: 'yesterday', updatedAt: 'today' };
const records = [demo, { id: 'same', ...demo }, { ...demo, tckPassed: false }, { ...demo, providerId: 'more' },
  { ...demo, trust: 'private', providerId: 'private' }, { id: 'bare', contract: 'extra@1' }, {}, { id: 'no-contract' },
  { provider_id: 'legacy', contract_id: spec.id, contract_version: spec.version, plugin_name: 'old', plugin_version: '1.0.0',
    repository_url: 'https://example.org', tck_passed: true, tck_checks_passed: 2, tck_checks_total: 3,
    tck_sha256: 'old', publisher_handle: 'publisher', created_at: 'yesterday', updated_at: 'today' }];

async function listen(t: TestContext, handle: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
  const server = createServer(handle);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

test('local registry discovers versioned, flat, incomplete and duplicate drafts', async t => {
  const ctx = sandbox(t);
  const { env, cwd, write } = ctx;
  const resolver = new ContractUriResolver(ctx);
  for (const bad of ['', 'bad', 'file://bad-host/path', 'http://example.org/test', 'https://[']) {
    assert.equal(resolver.resolve(bad).ok, false);
    assert.equal((await resolver.fetchContract(bad)).ok, false);
    assert.equal((await resolver.fetchVersions(bad)).ok, false);
    assert.equal((await resolver.fetchTck(bad)).ok, false);
  }
  assert.equal(new ContractUriResolver({ handlers: [] }).resolve(spec.id).ok, false);
  for (const handler of [new LocalRegistryUriHandler(), new DomainUriHandler(), new RegistryUriHandler()]) {
    assert.equal(handler.resolve('bad', { env, cwd, version: null, range: null }).ok, false);
  }
  for (const raw of [null, 'not-a-url', 'ftp://example.org/', 'http://example.org/']) assert.ok(!(await fetchJson(raw)).ok);
  assert.equal(resolver.installLocal(cwd).ok, false);
  for (const invalid of [{}, { ...spec, version: 'bad' }, { ...spec, version: '2.0.0' }]) {
    assert.equal(resolver.installLocal(write('contract.json', invalid)).ok, false);
  }
  write(root + 'contract.json', spec);
  assert.equal((await fetchVersionsFromUri(spec.id, ctx)).versions?.length, 1);
  write(root + 'versions.json', { versions: ['1.0.0'] });
  writeFileSync(join(cwd, root, 'versions.json'), '{');
  write(root + '1.0.0/contract.json', spec);
  write(root + '1.0.0/tck.json', suite);
  write(root + '1.1.0/contract.json', { ...spec, version: '1.1.0' });
  write(root + '2.0.0/other.json', {});
  write(root + 'invalid/file', {});
  assert.equal((await resolver.fetchVersions(spec.id)).versions?.length, 2);
  assert.equal((await resolver.fetchContract(spec.id, { range: '^1' })).contract?.version, '1.1.0');
  assert.equal((await resolver.fetchContract(spec.id, { range: '^2' })).ok, false);
  assert.ok((await fetchTckFromUri('spi://' + spec.id, { ...ctx, version: spec.version })).ok);
  assert.ok(!(await resolver.fetchTck('local/missing@1', { version: spec.version })).ok);
  assert.deepEqual((await resolver.fetchContract(spec.id, { fields: 'name,absent' })).contract,
    { name: spec.name, id: spec.id, spiVersion: spec.spiVersion });
  rmSync(join(cwd, root, 'contract.json'));
  write('home/local-contracts/file', {});
  rmSync(join(cwd, root, '2.0.0'), { recursive: true });
  write('home/local-contracts/empty/file', {});
  write('home/local-contracts/bad/contract.json', {});
  write('home/local-contracts/bare/contract.json', { id: 'local/bare@1', name: 'Sample' });
  const client = new SpiCatalogClient(ctx);
  assert.ok((await client.searchFramework({ q: 'sample', trust: 'local', limit: 50 })).results.some(item => item.id === spec.id));
  write('contract.json', spec);
  assert.ok(resolver.installLocal(cwd, { scope: 'workspace', workspaceRoot: cwd, env }).ok);
  assert.ok(resolver.installLocal(cwd).ok);
  assert.ok((await resolver.fetchContract(spec.id)).ok);
});

test('catalog priority, scope specificity, aliases and domain overrides select authoritative locations', async t => {
  const { env, cwd, write } = sandbox(t);
  const plain = { HOME: cwd, HARNESS_SPI_HOME: env.HARNESS_SPI_HOME };
  const resolver = new ContractUriResolver({ cwd, env: plain });
  assert.ok(resolver.resolve('spi://core/harness-discovery@1').ok);
  assert.equal(resolveConfiguredCatalogs({ env: plain }).catalogs.length, 1);
  const id = 'demo.example/sample@1';
  const config = 'home/config.json';
  const source = uri(cwd + discovery);
  const file = write('v0.1/contracts/demo.example__sample@1.json', { ...spec, id });
  for (const option of [source, { source: uri(cwd), authTokenEnv: 'FIXTURE', verifyIntegrity: false }]) {
    write(config, { domainResolvers: { 'demo.example': option } });
    const resolved = resolver.resolve(id);
    assert.ok(resolved.ok && resolved.localContractPath === file);
    assert.equal((await resolver.fetchContract(id)).contract?.id, id);
    assert.ok(resolver.resolve(id, { version: spec.version, range: '^1' }).ok);
  }
  write(config, { catalogs: [{ enabled: false }, {}, { source, domains: ['demo.example'] }] });
  assert.ok((await resolver.fetchContract(id)).ok);
  for (const mapping of ['null', 'invalid', '{}']) assert.ok(resolver.resolve(id, { env: { ...plain, HARNESS_SPI_DOMAIN_MAP: mapping } }).ok);
  assert.ok(resolver.resolve(id, { env: { ...plain, HARNESS_SPI_DOMAIN_MAP: JSON.stringify({ 'demo.example': 'https://example.org' }) } }).ok);
  const scoped = 'sample@1';
  write(config, { catalogs: [
    { id: 'loose', source: uri(join(cwd, 'loose')), scopes: ['s*', 'unrelated', ''] },
    { id: 'exact', source, scopes: [scoped] },
    { id: 'same', source, scopes: [scoped] },
    { id: 'low', source: uri(join(cwd, 'low')), scopes: ['*'], priority: 1 },
    { id: 'first', source: uri(cwd) }, { id: 'second', source: uri(cwd) },
    { id: 'denied', source: 'http://example.org', priority: 1 },
  ] });
  const selected = resolver.resolve(scoped);
  assert.ok(selected.ok && selected.localContractPath?.startsWith(join(cwd, 'v0.1')));
  for (const response of [await resolver.fetchContract(scoped), await resolver.fetchTck(scoped), await resolver.fetchVersions(scoped)]) {
    assert.equal('code' in response && response.code, 'PERMISSION_DENIED');
  }
  write(config, { catalogs: [{ id: 'domain', source, domains: ['other.example'] }] });
  assert.ok(resolver.resolve(id).ok);
  assert.ok(resolver.resolve('https://example.org/v0.1/contracts/sample@1.json').ok);
});

test('local integrity manifests and immutable checksums detect missing, malformed and incorrect signatures', async t => {
  const { env, write } = sandbox(t);
  const filename = 'v0.1/contracts/sample@1/1.0.0/contract.json';
  const contract = write(filename, spec);
  const path = write('v0.1/integrity.json', { files: { ['/' + filename]: sha256Hex(readFileSync(contract)) } });
  const integrityUri = uri(path);
  const key = generateRegistryKeypair('fixture');
  const jwks = { keys: [key.publicJwk] };
  const wellKnownUri = uri(write(discovery, { jwks }));
  const payload = readFileSync(path, 'utf8');
  const signed = signPayload(payload, key.privateKeyPem, key.kid);
  assert.ok(verifyPayloadSignature(payload, signed, jwks).ok);
  for (const keys of [[], [{ ...key.publicJwk, kid: 'other' }], [{ ...key.publicJwk, x: '' }], [{ ...key.publicJwk, x: 'bad' }]]) {
    assert.ok(!verifyPayloadSignature(payload, signed, { keys }).ok);
  }
  for (const invalid of [{ kid: '' }, { signature: '' }, { signature: 'wrong' }, { curve: 'invalid' }]) {
    assert.equal(verifyPayloadSignature(payload, { ...signed, ...invalid }, jwks).ok, false);
  }
  const read = (): ReturnType<typeof fetchJson> => fetchJson(uri(contract), { env, integrityUri, wellKnownUri });
  const signature = write('v0.1/integrity.sig.json', signed);
  assert.ok((await read()).ok);
  for (const invalid of [{}, { ...signed, kid: 'other' }, { ...signed, payloadSha256: 'wrong' }, { sig: 'wrong' }]) {
    write('v0.1/integrity.sig.json', invalid);
    assert.equal((await read()).ok, false);
  }
  writeFileSync(signature, '{');
  assert.ok(!(await read()).ok);
  write('v0.1/integrity.sig.json', signed);
  write(discovery, { jwks: { keys: [{ kid: key.kid }] } });
  assert.ok(!(await read()).ok);
  rmSync(signature);
  writeFileSync(path, '{');
  assert.ok(!(await read()).ok);
  const versionsUri = uri(write('versions.json', { versions: [{ version: spec.version, contractSha256: 'bad', tckSha256: 'bad' }] }));
  for (const file of [contract, write('v0.1/contracts/sample@1/1.0.0/tck.json', suite)]) {
    assert.ok(!(await fetchJson(uri(file), { versionsUri, env })).ok);
  }
  writeFileSync(contract, '{');
  assert.equal((await fetchJson(uri(contract))).ok, false);
});

test('catalog client handles broken indexes and normalizes provider directory formats', async t => {
  const ctx = sandbox(t);
  const { cwd, env, write } = ctx;
  env.HARNESS_SPI_CATALOG_DIR = cwd;
  write(discovery, {});
  const client = new SpiCatalogClient(ctx);
  for (const res of [await client.getSchema(''), await client.getPattern(''), await client.getTemplate(''),
    await client.getBaseObject('absent'), await client.getConstructionBundle({ contractId: '' }),
    await client.getConstructionBundle({ contractId: 'absent@1' }), await client.searchFramework(), await client.listProviders(),
    await client.listIndexSection('absent')]) assert.ok(!res.ok);
  write(directory, { items: records });
  const listed = await client.listProviders();
  assert.ok(listed.ok);
  assert.equal(listed.items.find(item => item.providerId === 'legacy')?.tckChecksTotal, 3);
  const filtered = await client.listProviders({ contract: spec.id, trust: 'official' });
  assert.ok(filtered.ok && filtered.items.every(item => item.trust === 'official'));
  write(directory, {});
  assert.ok((await client.listProviders()).ok);
  const schema = '/v0.1/schemas/fixture.schema.json';
  const index = '/v0.1/search-index.json';
  for (const name of [directory, schema, index]) writeFileSync(write(name, {}), '{');
  assert.equal((await client.listProviders()).ok, false);
  assert.equal((await client.getSchema('fixture')).ok, false);
  assert.equal((await client.searchFramework()).ok, false);
  write(integrity, { files: { [directory]: 'bad', [schema]: 'bad', [index]: 'bad' } });
  const invalid = new SpiCatalogClient(ctx);
  for (const res of [await invalid.listProviders(), await invalid.getSchema('fixture'), await invalid.searchFramework()]) {
    assert.ok(!res.ok);
  }
  for (const source of ['invalid', 'ftp://example.org', 'http://example.org']) {
    delete env.HARNESS_SPI_CATALOG_DIR;
    env.HARNESS_SPI_CATALOG_URL = source;
    const client = new SpiCatalogClient(ctx);
    assert.equal((await client.discoverCatalogs()).ok, false);
  }
});

test('loopback catalog honors ETags, projection, offline mode and invalid integrity responses', async t => {
  const ctx = sandbox(t);
  const { env, write } = ctx;
  delete env.HARNESS_SPI_CATALOG_DIR;
  const routes = new Map<string, string>([[discovery, '{}'], ['/item', JSON.stringify(spec)],
    ['/v0.1/base-objects/fixture.json', '{"id":"fixture"}'], [directory, JSON.stringify({ items: records })]]);
  const hits: string[] = [];
  let offline = false;
  const origin = await listen(t, (req, res) => {
    if (offline) { req.socket.destroy(); return; }
    hits.push(String(req.url));
    const endpoint = new URL(String(req.url), 'http://localhost').pathname;
    const body = routes.get(endpoint);
    if (!body) { res.writeHead(404).end(); return; }
    const etag = '"' + sha256Hex(body) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return; }
    res.setHeader('etag', etag);
    res.end(body);
  });
  const source = origin + discovery;
  const config = { catalogs: [{ source, id: 'loopback', authTokenEnv: 'FIXTURE' }] };
  env.FIXTURE = 'synthetic';
  write('home/config.json', config);
  const url = origin + '/item';
  const options = { env, authTokenEnv: 'FIXTURE' };
  const client = new SpiCatalogClient(ctx);
  assert.ok((await client.listProviders()).ok);
  assert.ok((await client.listProviders()).ok);
  assert.ok((await client.getBaseObject('fixture', { lang: 'ts', fields: 'id' })).ok);
  assert.ok((await fetchJson(url, { ...options, query: { fields: 'id', empty: '', skip: null, none: undefined } })).ok);
  assert.ok(hits.includes('/item?fields=id'));
  assert.ok((await fetchJson(url, options)).ok);
  const cached = await fetchJson(url, options);
  assert.ok(cached.ok && cached.meta.fromCache);
  const resolver = client.uriResolver;
  assert.equal((await resolver.fetchVersions(url)).ok, false);
  assert.equal((await resolver.fetchTck(url)).ok, false);
  offline = true;
  const fallback = await fetchJson(url, options);
  assert.ok(fallback.ok && fallback.meta.offlineFallback);
  assert.equal((await fetchJson(origin + '/missing', options)).ok, false);
  assert.ok((await client.listProviders()).ok);
  assert.ok(!(await client.getSchema('absent')).ok);
  write('home/config.json', { ...config, catalogMode: 'local-only' });
  const local = new SpiCatalogClient(ctx);
  assert.ok((await local.listProviders()).ok);
  assert.ok(!(await local.getTemplate('missing')).ok);
  assert.ok((await fetchJson(url, options)).ok);
  assert.ok(!(await fetchJson(origin + '/new', options)).ok);
  offline = false;
  write('home/config.json', { ...config, catalogMode: 'http-only' });
  routes.set(integrity, '{');
  assert.ok(!(await fetchJson(url, options)).ok);
  routes.set(integrity, JSON.stringify({ files: { '/item': 'wrong', [directory]: 'wrong' } }));
  assert.ok(!(await fetchJson(url, options)).ok);
  assert.ok(!(await new SpiCatalogClient(ctx).listProviders()).ok);
  routes.set(discovery, '{"jwks":{"keys":[{}]}}');
  for (const response of ['{', '{}']) {
    routes.set('/v0.1/integrity.sig.json', response);
    assert.ok(!(await fetchJson(url, options)).ok);
  }
  routes.clear();
  routes.set('/v0.1/contracts/demo%401/versions.json', JSON.stringify({ versions: [{ version: spec.version, tckSha256: 'wrong' }] }));
  const immutable = '/v0.1/contracts/demo@1/1.0.0/tck.json';
  routes.set(immutable, JSON.stringify(suite));
  assert.ok(!(await fetchJson(origin + immutable, options)).ok);
});

test('registry provider filtering survives either API or static directory being absent', async t => {
  const { env } = sandbox(t);
  let api = false;
  const registryUrl = await listen(t, (req, res) => {
    const url = String(req.url);
    if (api ? url.startsWith('/api/') : url === directory) res.end(JSON.stringify({ providers: [...records, null] }));
    else res.writeHead(404).end();
  });
  const options = { registryUrl, env };
  const results = await fetchRegistryProviders({ ...options, providerId: 'demo', contract: spec.id, trust: 'official', tckPassed: true });
  assert.equal(results.count, 2);
  api = true;
  assert.ok((await fetchRegistryProviders(options)).count > 2);
  assert.equal((await fetchRegistryFeed(options)).source, 'catalog-fallback');
});

class FixtureRegistry extends RegistryUriHandler {
  empty = false;
  denial?: 'PERMISSION_DENIED' | 'INTEGRITY_MISMATCH';
  missingPin = false;
  override resolveCandidates(raw: string, ctx: UriResolveContext): ContractUriResolution[] {
    if (this.empty) return [];
    const locations = super.resolveCandidates(raw, ctx);
    return [...locations, { ok: false, error: 'unavailable' }];
  }
  override fetchJson(location: string, { resolved }: Parameters<NonNullable<RegistryUriHandler['fetchJson']>>[1]):
    RawUriFetchResult<unknown> {
    if (this.missingPin && resolved.requestedVersion) return { ok: false, error: 'missing pin' };
    if (this.denial) return { ok: false, error: 'rejected', code: this.denial };
    const data = location === resolved.resolvedVersionsUri ? { versions: [] } : suite;
    return { ok: true, data, meta: { source: 'fixture', fromCache: false, resolvedUri: location } };
  }
}

test('registry providers stop on a terminal response, including a floating TCK fallback', async t => {
  const ctx = sandbox(t);
  const handler = new FixtureRegistry();
  const resolver = new ContractUriResolver({ ...ctx, handlers: [handler] });
  const id = 'sample@1';
  handler.empty = true;
  assert.equal(resolver.resolve(id).ok, false);
  assert.equal((await resolver.fetchContract(id)).ok, false);
  assert.equal((await resolver.fetchTck(id)).ok, false);
  assert.equal((await resolver.fetchVersions(id)).ok, false);
  handler.empty = false;
  assert.match((await resolver.fetchContract(id, { range: '^1' })).error!, /none/);
  for (const denial of ['PERMISSION_DENIED', 'INTEGRITY_MISMATCH'] as const) {
    handler.denial = denial;
    assert.partialDeepStrictEqual(await resolver.fetchVersions(id), { ok: false, code: denial });
    assert.equal((await resolver.fetchTck(id)).code, denial);
    handler.missingPin = true;
    assert.equal((await resolver.fetchTck(id, { version: spec.version })).code, denial);
    handler.missingPin = false;
  }
  handler.denial = undefined;
  handler.missingPin = true;
  assert.ok((await resolver.fetchTck(id, { version: spec.version })).meta?.fallbackFloating);
  assert.equal((await resolver.fetchTck(id)).meta?.pinnedVersion, spec.version);
});

test('catalog configuration tolerates disabled sources, aliases and sparse discovery metadata', async t => {
  const ctx = sandbox(t);
  const { env, cwd, write } = ctx;
  const source = uri(write(discovery, {}));
  delete env.HARNESS_SPI_CATALOG_DIR;
  const first = { id: 'z', source };
  write('home/config.json', { catalogs: [{ enabled: false }, {}, first, first, { source, domains: ['demo.example'] },
    { source, scopes: ['demo@1'], id: 'a' }] });
  assert.equal(resolveConfiguredCatalogs({ env }).catalogs[0]?.id, 'a');
  const resolver = new ContractUriResolver(ctx);
  const found = resolver.resolve('demo@1');
  assert.ok(found.ok && found.candidateCatalogs?.length === 2);
  assert.ok(resolver.resolve('@demo/test@1').ok);
  write('home/config.json', { catalogs: [] });
  env.HARNESS_SPI_CATALOG_URL = source;
  assert.ok(resolver.resolve('demo@1').ok);
  const client = new SpiCatalogClient(ctx);
  assert.deepEqual((await client.discoverCatalogs()).contracts, []);
  for (const path of ['contracts', 'patterns', 'base-objects']) write('v0.1/' + path + '/index.json', {});
  assert.deepEqual((await client.discoverCatalogs()).baseObjects, []);
  assert.ok((await client.fetchJsonAcrossCatalogs('v0.1/contracts/index.json')).ok);
  write(root + 'contract.json', { id: spec.id, synonyms: ['draft'] });
  assert.ok((await client.searchFramework({ q: 'draft' })).results.some(item => item.id === spec.id));
  write(root + 'versions.json', {});
  const draft = { ...spec, version: '1.0.0-alpha' };
  assert.ok(resolver.installLocal(write('contract.json', draft)).ok);
  assert.equal((await resolver.fetchVersions(spec.id)).latestStable, null);
  write(root + 'versions.json', { versions: [draft.version] });
  assert.equal((await resolver.fetchContract(spec.id, { range: '=1.0.0-alpha' })).contract?.version, draft.version);
  const path = uri(join(cwd, 'contract.json'));
  assert.ok(resolveContractUri(path).ok);
  assert.ok((await fetchContractFromUri(path)).ok);
  assert.equal((await fetchVersionsFromUri('')).ok, false);
  assert.equal((await fetchTckFromUri('')).ok, false);
});

test('remote catalogs return partial search metadata and distinguish unavailable bundles from rejections', async t => {
  const { env, cwd, write } = sandbox(t);
  delete env.HARNESS_SPI_CATALOG_DIR;
  const id = 'sample@1';
  let bundle: object | null = { ok: false, error: 'no bundle' };
  const origin = await listen(t, (req, res) => {
    const path = decodeURIComponent(String(req.url).split('?')[0]!);
    if (path === '/v0.1/search') res.end(JSON.stringify({ ok: true, results: [] }));
    else if (path === '/v0.1/bundle' && bundle) res.end(JSON.stringify(bundle));
    else if (path.includes('/contracts/') && path.endsWith(id + '.json')) res.end(JSON.stringify({ ...spec, id }));
    else res.writeHead(404).end();
  });
  env.HARNESS_SPI_CATALOG_URL = origin + discovery;
  write('home/config.json', { catalogMode: 'http-only' });
  const client = new SpiCatalogClient({ env, cwd });
  assert.equal((await client.searchFramework()).results.length, 0);
  const failure = await client.getConstructionBundle({ contractId: id });
  assert.ok(!failure.ok && failure.error === 'no bundle', JSON.stringify(failure).slice(0, 140));
  bundle = { ok: true, contract: { name: 'Sample', cardinality: 'singleton', failMode: 'fail-open' } };
  const options = { contractId: id, env, cwd };
  const provider = await planPluginConstruction({ ...options, transport: 'static' });
  assert.ok(provider.ok && provider.source === 'http-bundle');
  assert.equal(provider.plan.contract, id);
  assert.equal(provider.plan.contractVersion, '1.0.0');
  assert.deepEqual(provider.plan.sampleDescriptor?.static, {});
  assert.deepEqual(provider.plan.features, []);
  assert.deepEqual(provider.plan.files, []);
  assert.deepEqual(provider.plan.baseObjects, []);
  const consumer = await planPluginConstruction({ ...options, role: 'consumer' });
  assert.ok(consumer.ok && consumer.plan.sampleDescriptor === null);
  const binding = consumer.plan.capabilities.consumes?.[0];
  assert.equal(binding?.contractRange, '^1.0.0');
  assert.deepEqual(binding?.requiredFeatures, []);
  assert.deepEqual(binding?.optionalFeatures, []);
  bundle = null;
  const fallback = await client.getConstructionBundle({ contractId: id });
  assert.ok(fallback.ok && fallback.meta?.source === 'uri-remote-bundle', JSON.stringify(fallback).slice(0, 140));
});

test('a mirror rejects mismatched content before returning a contract', async t => {
  const { env, write } = sandbox(t);
  const local = uri(write('v0.1/contracts/demo@1.json', spec));
  const integrityUri = uri(write('v0.1/integrity.json', { files: { '/v0.1/contracts/demo@1.json': 'mismatch' } }));
  const result = await fetchJson(local, { env, integrityUri });
  assert.ok(!result.ok && result.code === 'INTEGRITY_MISMATCH');
});
