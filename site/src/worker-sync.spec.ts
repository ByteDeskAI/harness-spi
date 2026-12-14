// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/index';
import {
  handleFederationRoute, syncFederatedDomain,
  type FederationCatalogUpsertInput, type FederationDatabase, type FederationDeps,
  type FederationDomainRecord, type FederationEnv, type FederationPreparedStatement, type SyncDomainResult,
} from '../worker/federation';
import { CONTRACT_ID_RE, classifyNamespace, contractSlug, sha256Hex, type WorkerEnv } from '../worker/worker-types';
import type { SafeFetchResult } from '../worker/ssrf';
import { RegistryDb } from './worker-registry-db.spec-helper';

const domain = 'publishing.example.org';
const origin = 'https://' + domain;
const discovery = '/.well-known/harness-spi.json';
const wellKnownUrl = origin + discovery;
const api = 'https://catalog.example.org/api/v0.1/federate';
const index = '/v0.1/contracts/index.json';
const id = domain + '/formatter@1';
const contractPath = '/v0.1/contracts/' + contractSlug(id);
const tckPath = '/v0.1/tck/' + contractSlug(id) + '.tck.json';
const contract = {
  id, version: '1.2.0', name: 'Formatter', summary: 'Format release notes.',
  cardinality: 'singleton', failMode: 'fail-open', status: 'stable',
  tags: ['release'], synonyms: ['format'], supportedTransports: ['static'],
  features: { required: ['text'], optional: ['markdown'] }, operations: { format: { required: true } },
};
const suite = {
  contract: id, version: contract.version,
  checks: [{ op: 'format' }, { op: 'unsupported', expectOk: false, expectErrorCode: 'UNSUPPORTED_OP' }],
};
const row: FederationDomainRecord = {
  domain, well_known_url: wellKnownUrl, status: 'active', verified: 1, contract_count: 1,
  registry_id: null, catalog_version: null, last_etag: null, last_synced_at: null,
  last_error: null, created_at: '2026-12-01T00:00:00Z',
};
const publisher = { ok: true, handle: 'publisher', trust: 'verified', isAdmin: false } as const;

// Use the actual registry migrations. Every network response, bucket and vector
// operation belongs to this fixture, including requests from the scheduled job.
class RegistryFixture {
  readonly db = new RegistryDb();
  readonly documents = new Map<string, SafeFetchResult>();
  readonly bucket = new Map<string, string>();
  readonly catalog = new Map<string, FederationCatalogUpsertInput>();
  readonly removeObjects = vi.fn(async (keys: string | string[]): Promise<void> => {
    for (const key of [keys].flat()) this.bucket.delete(key);
  });
  readonly removeVectors = vi.fn(async (_ids: string[]): Promise<void> => {});
  readonly env: WorkerEnv = {
    DB: this.db,
    ARTIFACTS: {
      get: async (key) => {
        const body = this.bucket.get(key);
        return body === undefined ? null : { text: async () => body };
      },
      put: async (key, body) => {
        if (typeof body !== 'string') throw new TypeError('Expected a JSON artifact');
        this.bucket.set(key, body);
      },
      delete: this.removeObjects,
    },
    VECTORS: { query: async () => ({ matches: [] }), upsert: async () => {}, deleteByIds: this.removeVectors },
    AI: { run: async () => ({ data: [[1, 2]] }) },
    ASSETS: { fetch: async () => { throw new Error('Unexpected static asset request'); } },
  };
  readonly deps: FederationDeps = {
    safeFetch: async (url) => this.lookup(url),
    classifyNamespace, CONTRACT_ID_RE, contractSlug, sha256Hex,
    lintContract: () => ({ ok: true, errors: [] }),
    checkBreakingChanges: () => [],
    checkRateLimit: async () => ({ ok: true }),
    authenticatePublisher: async () => ({ ...publisher, scopes: [domain + '/'] }),
    upsertCatalogItem: async (_, item) => {
      this.catalog.set(item.chunkId, item);
      this.bucket.set(item.r2Key, item.rawContent);
      return { sha256: await sha256Hex(item.rawContent), vectorized: false };
    },
  };

  constructor() {
    this.db.sql.prepare('INSERT INTO federated_domains (domain, well_known_url, created_at) VALUES (?, ?, ?)')
      .run(domain, wellKnownUrl, row.created_at);
    this.serve(discovery, { baseUrl: origin });
    this.serve(index, { items: [{ id }] });
    this.serve(contractPath + '.json', contract);
    this.serve(tckPath, suite);
    const fetchDocument: typeof fetch = async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      const reply = this.lookup(url);
      return new Response(reply.status === 304 ? null : reply.text, { status: reply.status, headers: reply.headers });
    };
    vi.stubGlobal('fetch', fetchDocument);
  }

  private lookup(url: string): SafeFetchResult {
    return this.documents.get(url) ?? { ok: false, status: 404, headers: {}, text: '', url };
  }

  serve(path: string, payload: object | string, status = 200, error?: string): void {
    const url = origin + path;
    this.documents.set(url, {
      url, status, headers: { etag: 'release-1' }, ok: status === 200 || status === 304,
      text: typeof payload === 'string' ? payload : JSON.stringify(payload),
      ...(error ? { error } : {}),
    });
  }

  sync(overrides: Partial<FederationDeps> = {}, env: FederationEnv = this.env): Promise<SyncDomainResult> {
    return syncFederatedDomain(env, row, { ...this.deps, ...overrides });
  }

  async route(method: string, suffix: string, body?: string, overrides: Partial<FederationDeps> = {},
    env: FederationEnv = this.env, headers: Record<string, string> = {}): Promise<Response> {
    const url = new URL(api + suffix);
    const request = new Request(url, { method, headers, ...(body === undefined ? {} : { body }) });
    const response = await handleFederationRoute(request, env, url, { ...this.deps, ...overrides });
    if (!response) throw new Error('Unmatched path ' + url.pathname);
    return response;
  }

  // Model a D1 response with the optional results property absent.
  withoutLists(): FederationEnv {
    const DB: FederationDatabase = {
      prepare: (query) => {
        const stmt = this.db.prepare(query);
        const adapter: FederationPreparedStatement = {
          bind: (...values) => {
            const bound = stmt.bind(...values);
            return { ...adapter, first: bound.first.bind(bound), run: bound.run.bind(bound) };
          },
          first: stmt.first.bind(stmt), run: stmt.run.bind(stmt), all: async () => ({}),
        };
        return adapter;
      },
    };
    return { ...this.env, DB };
  }
}

let f: RegistryFixture;
beforeEach(() => { f = new RegistryFixture(); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  f.db.sql.close();
});

describe('registry synchronization and recovery', () => {
  it('refreshes only active registries, isolates an outage and reuses the archived contract on manual sync', async () => {
    const more = f.db.sql.prepare('INSERT INTO federated_domains (domain, well_known_url, status, created_at) VALUES (?, ?, ?, ?)');
    more.run('quiet.example.org', 'https://quiet.example.org' + discovery, 'paused', row.created_at);
    more.run('empty.example.org', 'https://empty.example.org' + discovery, 'active', row.created_at);
    const pending: Promise<unknown>[] = [];
    const context: ExecutionContext = {
      waitUntil: (work) => { pending.push(work); },
      props: {}, passThroughOnException: vi.fn(), abort: vi.fn(),
      mapVirtualHost: () => { throw new Error('Unexpected virtual host'); },
      get exports(): never { throw new Error('Unexpected loopback'); },
      get tracing(): never { throw new Error('Unexpected tracing'); },
    };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await worker.scheduled({ scheduledTime: Date.now(), cron: '0 * * * *', noRetry: vi.fn() }, f.env, context);
    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"total":2,"okCount":1'));
    expect(f.db.sql.prepare('SELECT domain, last_error FROM federated_domains ORDER BY domain').all()).toEqual([
      { domain: 'empty.example.org', last_error: expect.stringContaining('HTTP 404') },
      { domain, last_error: null },
      { domain: 'quiet.example.org', last_error: null },
    ]);
    expect(f.db.sql.prepare('SELECT kind FROM catalog_items ORDER BY kind').all()).toEqual([{ kind: 'contract' }, { kind: 'tck' }]);
    const synced = await worker.fetch(new Request(api + '/' + domain + '/sync', { method: 'POST' }), f.env);
    expect(await synced.json()).toMatchObject({ contracts: 1, revisionsSynced: 1, skipped: 0 });
    expect(f.db.sql.prepare('SELECT version FROM contract_revisions').all()).toEqual([{ version: '1.2.0' }]);
    const omitted = await worker.fetch(new Request(api + '/' + domain, { method: 'DELETE' }), f.env);
    expect(omitted.status).toBe(401);
    const unhandled = await worker.fetch(new Request(api + '/unknown/operation'), f.env);
    expect(unhandled.status).toBe(404);
  });

  it.each([
    [discovery, 'unfinished', 200, 'Invalid JSON in'],
    [discovery, '', 503, 'HTTP 503 fetching'],
    ['/checksums', '', 502, 'HTTP 502 fetching integrity manifest'],
    ['/checksums', '{}', 200, 'Invalid integrity manifest format'],
    ['/checksums', '{"files":"incomplete"}', 200, 'Invalid integrity manifest format'],
    [index, '', 503, 'HTTP 503 fetching contracts index'],
    [index, '{}', 200, 'Invalid contracts index JSON'],
    [index, 'unfinished', 200, 'Invalid contracts index JSON'],
  ] as const)('records %s failure (%s, %i) before changing the archive', async (path, text, status, error) => {
    f.serve(discovery, { integrity: { manifestUrl: '/checksums' } });
    f.serve('/checksums', { files: {} });
    f.serve(path, text, status);
    const result = await f.sync();
    expect(result).toMatchObject({ ok: false, contracts: 0, error: expect.stringContaining(error) });
    expect(f.db.sql.prepare('SELECT last_error FROM federated_domains').get()).toEqual({ last_error: result.error });
    expect(f.db.sql.prepare('SELECT * FROM changelog_events').all()).toEqual([]);
  });

  it.each([
    [{ integrity: { manifestUrl: 'https://mirror.example.org/release' } }, 'Integrity manifestUrl'],
    [{ endpoints: { contracts: 'https://mirror.example.org/index' } }, 'Contracts endpoint'],
  ] as const)('reports incompatible registry locations in %o', async (manifest, expected) => {
    f.serve(discovery, manifest);
    expect(await f.sync()).toMatchObject({ ok: false, error: expect.stringContaining(expected) });
  });

  it('retains a short error in the registry and returns the full diagnostic to the caller', async () => {
    const reason = 'Feed unavailable. '.repeat(25);
    const result = await f.sync({ safeFetch: () => Promise.reject(reason) });
    expect(result.error).toBe(reason);
    expect(f.db.sql.prepare('SELECT last_error FROM federated_domains').get()).toEqual({ last_error: reason.slice(0, 300) });
  });

  it('keeps valid relative paths and reports damaged or missing contract records individually', async () => {
    f.serve(index, { items: [
      {}, { id: 'missing-version' }, { id, url: 'https://mirror.example.org/notes' },
      { id, url: '/unavailable' }, { id, url: '/empty' }, { id, url: '/other' }, { id, url: 'notes.json' },
    ] });
    f.serve('/empty', 'not JSON');
    f.serve('/other', { id: 'different' });
    f.serve('/notes.json', { id });
    const result = await f.sync();
    expect(result).toMatchObject({ contracts: 1, skipped: 6 });
    expect(result.warnings).toEqual([
      expect.stringContaining('invalid contract ID ""'), expect.stringContaining('missing-version'),
      expect.stringContaining('cross-origin contract'), expect.stringContaining('404'),
      expect.stringContaining('Invalid JSON'), expect.stringContaining('Mismatched contract.id'),
    ]);
    expect(f.catalog.get('contract:' + id)).toMatchObject({
      title: id + ' (' + id + ')', revision: '1.0.0', features: [], tags: [], synonyms: [],
    });
  });

  it('keeps the last usable contract and suite when the new version fails lint', async () => {
    const failed = (): ReturnType<FederationDeps['lintContract']> => ({ ok: false, errors: ['Missing summary'] });
    expect(await f.sync({ lintContract: failed })).toMatchObject({ skipped: 1, pruned: 0 });
    const seeded = await worker.fetch(new Request(api + '/' + domain + '/sync', { method: 'POST' }), f.env);
    expect(await seeded.json()).toMatchObject({ contracts: 1 });
    expect(await f.sync({ lintContract: failed })).toMatchObject({ contracts: 0, skipped: 1, pruned: 0 });
    expect(f.db.sql.prepare('SELECT kind FROM catalog_items ORDER BY kind').all()).toEqual([{ kind: 'contract' }, { kind: 'tck' }]);
    f.serve(index, { items: [] });
    f.removeVectors.mockRejectedValueOnce(new Error('Vector service unavailable'));
    expect(await f.sync()).toMatchObject({ ok: true, contracts: 0, pruned: 2 });
    expect(f.db.sql.prepare('SELECT * FROM catalog_fts').all()).toEqual([]);
  });
});

describe('version archives and provider lists', () => {
  it('saves usable historical versions, keeps the current suite and reports partial failures', async () => {
    f.serve(contractPath + '/versions.json', { versions: [
      {}, { version: ' ' }, { version: '1.0.0', contractUrl: 'https://mirror.example.org/archive' },
      { version: '1.0.1' }, { version: '1.0.2', contractUrl: '/stale', contractSha256: 'stale' },
      { version: '1.0.3', contractUrl: '/unfinished' },
      { version: '1.0.4', contractUrl: '/legacy', tckUrl: 'https://mirror.example.org/tck' },
      { version: '1.0.5', contractUrl: '/legacy', tckUrl: '/unfinished' },
      { version: '1.0.6', contractUrl: '/legacy', tckUrl: '/legacy-suite', tckSha256: 'stale' },
      { version: '1.1.0', contractUrl: '/legacy', tckUrl: '/legacy-suite' },
      { version: contract.version },
    ] });
    f.serve('/stale', { id });
    f.serve('/unfinished', '{');
    f.serve('/legacy', { id, version: '1.1.0' });
    f.serve('/legacy-suite', { contract: id, version: '1.1.0' });
    const result = await f.sync();
    expect(result).toMatchObject({ ok: true, contracts: 1, revisionsSynced: 5 });
    expect(result.warnings.map(line => line.split(' for ')[0])).toEqual([
      'Skipped cross-origin revision URL', 'Failed fetching revision ' + id + '@1.0.1: 404',
      'SHA-256 mismatch', 'Invalid JSON', 'Skipped cross-origin TCK URL', 'Failed or invalid TCK', 'Failed or invalid TCK',
    ]);
    const versions = f.db.sql.prepare('SELECT version, tck_sha256 FROM contract_revisions ORDER BY version').all();
    expect(versions.map(entry => entry.version)).toEqual(['1.0.4', '1.0.5', '1.0.6', '1.1.0', '1.2.0']);
    expect(versions[4]?.tck_sha256).toBe(await sha256Hex(JSON.stringify(suite)));
    expect(f.catalog.get('tck:' + id)).toMatchObject({ revision: contract.version, summary: 'TCK conformance suite for ' + id });
    expect(f.catalog.get('contract:' + id)).toMatchObject({
      features: ['text', 'markdown'], synonyms: ['format'], searchText: expect.stringContaining('release format format'),
    });
  });

  it('uses the first archived suite for lint when a floating version has no suite', async () => {
    f.documents.delete(origin + tckPath);
    f.serve(contractPath + '/versions.json', { versions: [
      { version: '1.1.0', contractUrl: '/prior', tckUrl: '/checks' }, { version: '1.2.0' },
    ] });
    f.serve('/prior', { id, version: '1.1.0' });
    f.serve('/checks', { summary: 'Historical checks' });
    const lint = vi.fn(f.deps.lintContract);
    expect(await f.sync({ lintContract: lint })).toMatchObject({ revisionsSynced: 2, warnings: [] });
    expect(lint).toHaveBeenCalledWith(contract, { summary: 'Historical checks' });
    expect(f.catalog.get('tck:' + id)?.revision).toBe('1.1.0');
  });

  it('normalizes provider field conventions, defaults and check counts', async () => {
    f.serve(discovery, { endpoints: { providers: '/providers' } });
    f.serve('/providers', { providers: [
      {}, { providerId: 'draft' }, { providerId: 'invalid', contract: 'unknown' },
      { provider_id: 'press', contract_id: id, contract_version: '1.2.0', plugin_name: 'Press',
        plugin_version: '2.0.0', tck_passed: 1, tck_checks_total: 5, tck_checks_passed: 5, tck_sha256: 'current' },
      { id: 'legacy', contract: id, name: 'Legacy', version: '1.0.1' },
      { providerId: 'plain', contractId: id },
    ] });
    const result = await f.sync();
    expect(result.providersSynced).toBe(3);
    expect(result.warnings).toEqual(['unknown', 'draft', 'invalid'].map(name => 'Skipped invalid provider entry (' + name + ')'));
    const providers = f.db.sql.prepare(
      'SELECT plugin_name, plugin_version, contract_version, tck_passed, tck_checks_passed FROM provider_attestations ORDER BY provider_id',
    ).all();
    expect(providers).toEqual([
      { plugin_name: 'Legacy', plugin_version: '1.0.0', contract_version: '1.0.1', tck_passed: 0, tck_checks_passed: 0 },
      { plugin_name: 'plain', plugin_version: '1.0.0', contract_version: '1.0.0', tck_passed: 0, tck_checks_passed: 0 },
      { plugin_name: 'Press', plugin_version: '2.0.0', contract_version: '1.2.0', tck_passed: 1, tck_checks_passed: 5 },
    ]);
  });

  it.each([
    ['https://mirror.example.org/providers', '{}', 200, 'Rejected cross-origin providers'],
    ['https://', '{}', 200, 'Rejected cross-origin providers'],
    ['/providers', 'missing', 404, 'Failed fetching providers'],
    ['/providers', 'incomplete', 200, 'Invalid JSON in providers index'],
    ['/providers', '{}', 200, ''],
  ] as const)('imports contracts independently of %s (%s)', async (endpoint, payload, status, warning) => {
    f.serve(discovery, { endpoints: { providers: endpoint } });
    f.serve('/providers', payload, status);
    const result = await f.sync();
    expect(result).toMatchObject({ ok: true, contracts: 1, providersSynced: 0 });
    expect(result.warnings).toEqual(warning ? [expect.stringContaining(warning)] : []);
  });
});

describe('registry lifecycle responses', () => {
  const registration = JSON.stringify({ wellKnownUrl });
  const target = '/' + domain;
  const syncPath = target + '/sync';

  it('supports a body-free status check and reports unrelated methods and paths', async () => {
    const head = await f.route('HEAD', '');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    for (const [method, path, status] of [
      ['PUT', '', 405], ['GET', target, 405], ['GET', syncPath, 405],
      ['POST', '/.../sync', 400], ['DELETE', '/...', 400],
    ] as const) {
      expect((await f.route(method, path)).status).toBe(status);
    }
    const url = new URL(api + '/catalog/list');
    expect(await handleFederationRoute(new Request(url), f.env, url, f.deps)).toBeNull();
  });

  it.each([
    ['{', 'Invalid JSON request body'],
    ['null', 'Missing wellKnownUrl'],
    ['{}', 'Missing wellKnownUrl'],
    ['{"wellKnownUrl":" "}', 'Missing wellKnownUrl'],
    [JSON.stringify({ wellKnownUrl: origin + '/index' }), 'URL path MUST be'],
  ] as const)('explains incomplete registration input %s', async (body, error) => {
    const response = await f.route('POST', '', body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false, error: expect.stringContaining(error) });
  });

  it.each([
    ['unavailable', 503, 502, 'HTTP 503 fetching'],
    ['not JSON', 200, 502, 'Manifest is not valid JSON'],
    ['{"baseUrl":"missing protocol"}', 200, 400, 'Invalid manifest baseUrl'],
  ] as const)('distinguishes unavailable and invalid manifests (%s)', async (text, status, expected, error) => {
    f.serve(discovery, text, status);
    const response = await f.route('POST', '', registration);
    expect(response.status).toBe(expected);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining(error) });
  });

  it.each([
    ['cf-connecting-ip', '192.0.2.5'],
    ['x-forwarded-for', '192.0.2.5, 192.0.2.6'],
  ] as const)('registers a publisher-owned feed via %s and reports exhausted sync allowance', async (key, address) => {
    f.serve(discovery, {});
    const checkRateLimit = vi.fn<FederationDeps['checkRateLimit']>()
      .mockResolvedValueOnce({}).mockResolvedValueOnce({ ok: false });
    const response = await f.route('POST', '', registration, { checkRateLimit }, f.env, { [key]: address });
    expect(await response.json()).toMatchObject({ ok: true, domain, contracts: 1 });
    expect(checkRateLimit).toHaveBeenCalledWith(f.env, 'fed-reg:192.0.2.5', 5, 3600);
    expect((await f.route('POST', syncPath, undefined, { checkRateLimit })).status).toBe(429);
  });

  it('distinguishes an unavailable registered source from an unknown one', async () => {
    f.serve(discovery, 'offline', 503, 'Unavailable');
    const response = await f.route('POST', syncPath);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false, error: 'Unavailable' });
    f.db.sql.exec('DELETE FROM federated_domains');
    expect((await f.route('POST', syncPath)).status).toBe(404);
    expect((await f.route('DELETE', target)).status).toBe(404);
  });

  it('reports a missing registration when the database does not persist the write', async () => {
    f.db.sql.exec('DELETE FROM federated_domains; CREATE TRIGGER ignore_write BEFORE INSERT ON federated_domains BEGIN SELECT RAISE(IGNORE); END');
    const response = await f.route('POST', '', registration);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ ok: false, error: 'Record missing after upsert' });
  });

  it('handles missing list results from an empty store', async () => {
    const env = f.withoutLists();
    const listing = await f.route('GET', '', undefined, {}, env);
    expect(await listing.json()).toEqual({ ok: true, domains: [] });
    f.serve(index, { items: [] });
    expect(await f.sync({}, env)).toMatchObject({ ok: true, pruned: 0 });
    const removed = await f.route('DELETE', target, undefined, {
      authenticatePublisher: async () => ({ ...publisher, isAdmin: true }),
    }, env);
    expect(await removed.json()).toMatchObject({ ok: true, deletedCatalogItems: 0, deletedRevisions: 0 });
  });

  it('deletes every archived contract and suite exactly once even when the catalog references the same objects', async () => {
    f.serve(contractPath + '/versions.json', { versions: [
      { version: '1.0.0', contractUrl: '/prior', tckUrl: '/prior-suite' }, { version: contract.version },
    ] });
    f.serve('/prior', { ...contract, version: '1.0.0' });
    f.serve('/prior-suite', { ...suite, version: '1.0.0' });
    const seeded = await worker.fetch(new Request(api + syncPath, { method: 'POST' }), f.env);
    expect(await seeded.json()).toMatchObject({ contracts: 1, revisionsSynced: 2 });
    const archived = [...f.bucket.keys()];
    expect(archived).toHaveLength(4);
    const response = await f.route('DELETE', target);
    expect(await response.json()).toMatchObject({ deletedCatalogItems: 2, deletedRevisions: 2 });
    expect(f.removeObjects).toHaveBeenCalledTimes(1);
    expect(f.removeObjects.mock.calls[0]?.[0]).toHaveLength(4);
    expect(f.removeObjects).toHaveBeenCalledWith(expect.arrayContaining(archived));
    expect(f.bucket.size).toBe(0);
  });

  it('removes the domain and its history even when optional indexes fail cleanup', async () => {
    const seeded = await worker.fetch(new Request(api + syncPath, { method: 'POST' }), f.env);
    expect(await seeded.json()).toMatchObject({ contracts: 1 });
    f.db.sql.exec('DROP TABLE provider_attestations; UPDATE contract_revisions SET r2_tck_key = NULL');
    f.removeObjects.mockRejectedValueOnce(new Error('Storage unavailable'));
    f.removeVectors.mockRejectedValueOnce(new Error('Vector service unavailable'));
    const unrelated = await f.route('DELETE', target, undefined, { authenticatePublisher: async () => publisher });
    expect(unrelated.status).toBe(403);
    const response = await f.route('DELETE', target, undefined, {
      authenticatePublisher: async () => ({ ...publisher, allowedPrefixes: ['*'] }),
    });
    expect(await response.json()).toEqual({ ok: true, domain, deletedCatalogItems: 2, deletedRevisions: 1 });
    expect(f.removeObjects).toHaveBeenCalledTimes(1);
    expect(f.removeVectors).toHaveBeenCalledTimes(1);
    expect(f.db.sql.prepare('SELECT * FROM federated_domains').all()).toEqual([]);
    expect(f.db.sql.prepare('SELECT * FROM contract_revisions').all()).toEqual([]);
  });
});
