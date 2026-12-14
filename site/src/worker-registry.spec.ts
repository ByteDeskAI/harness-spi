// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../worker/auth';
import registry from '../worker/index';
import { MAX_CONTRACT_BYTES } from '../worker/validation';
import {
  contractSlug,
  sha256Hex,
  type R2PutOptionsLike,
  type VectorizeIndexLike,
  type WorkerEnv,
} from '../worker/worker-types';
import { RegistryDb } from './worker-registry-db.spec-helper';

const publisher: auth.AuthResult = {
  ok: true, isAdmin: true, handle: 'editor', publisherId: null, tokenId: null,
  allowedPrefixes: ['*'], trust: 'official', scopes: ['*'],
};

interface CatalogEntry {
  readonly chunkId: string;
  readonly itemId: string;
  readonly kind: string;
  readonly title: string;
  readonly summary: string;
  readonly urlPath: string;
  readonly r2Key: string;
  readonly rawContent: string;
  readonly searchText: string;
  readonly revision?: string;
  readonly tags?: string[];
  readonly languages?: string[];
  readonly sourceDomain?: string;
  readonly features?: string[];
  readonly transports?: string[];
  readonly cardinality?: string;
  readonly embed?: boolean;
}

const id = 'calendar@1';
const contract = {
  id, name: 'Calendar', summary: 'Read scheduled calendar entries.',
  version: '1.0.0', cardinality: 'singleton', failMode: 'fail-open',
  operations: { list: { required: true, summary: 'List events' }, next: { required: false } },
};

const suite = {
  contract: id, version: contract.version,
  checks: [{ op: 'list', expectOk: true }, { op: 'unknown', expectOk: false, expectErrorCode: 'UNSUPPORTED_OP' }],
};

function entry(itemId = id, fields: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    itemId, chunkId: 'contract:' + itemId, kind: 'contract',
    title: 'Calendar', summary: contract.summary, searchText: 'Calendar calendar dates',
    urlPath: '/v0.1/contracts/' + contractSlug(itemId) + '.json',
    r2Key: 'contracts/' + itemId + '.json',
    rawContent: JSON.stringify({ ...contract, id: itemId }),
    ...fields,
  };
}

class Registry {
  readonly db = new RegistryDb();
  readonly blobs = new Map<string, string>();
  readonly metadata = new Map<string, R2PutOptionsLike | undefined>();
  readonly vectors = {
    query: vi.fn<VectorizeIndexLike['query']>().mockResolvedValue({ matches: [] }),
    upsert: vi.fn<VectorizeIndexLike['upsert']>().mockResolvedValue(undefined),
    deleteByIds: vi.fn<VectorizeIndexLike['deleteByIds']>(),
  };
  readonly env: WorkerEnv = {
    ASSETS: { fetch: async () => new Response('offline guide') },
    DB: this.db,
    ARTIFACTS: {
      get: async (key) => {
        const content = this.blobs.get(key);
        return content === undefined ? null : { text: async () => content };
      },
      put: async (key, content, options) => {
        if (typeof content !== 'string') throw new TypeError('Expected text registry content');
        this.blobs.set(key, content);
        this.metadata.set(key, options);
      },
      delete: async (keys) => {
        for (const key of [keys].flat()) this.blobs.delete(key);
      },
    },
    VECTORS: this.vectors,
    AI: { run: async () => ({ data: [[0.1, 0.8]] }) },
  };

  async request(path: string, status = 200, init?: RequestInit): Promise<Response> {
    const result = await registry.fetch(new Request('https://registry.example' + path, init), this.env);
    expect(result.status, path).toBe(status);
    return result;
  }

  async read(path: string, status = 200): Promise<unknown> {
    return (await this.request(path, status)).json();
  }

  async post(path: string, payload: object | string, status: number, headers?: HeadersInit): Promise<unknown> {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    return (await this.request(path, status, { method: 'POST', body, headers })).json();
  }

  async seed(...items: CatalogEntry[]): Promise<void> {
    expect(await this.post('/api/v0.1/admin/seed', { items }, 200)).toMatchObject({ ok: true, seededItems: items.length });
  }
}

let site: Registry;

beforeEach(() => {
  site = new Registry();
  vi.spyOn(auth, 'authenticatePublisher').mockResolvedValue(publisher);
  vi.spyOn(auth, 'contributionPublisher').mockResolvedValue(publisher);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  site.db.sql.close();
  vi.restoreAllMocks();
});

describe('Offline registry storage and routing', () => {
  it('rolls back an entire D1 batch if a duplicate revision cannot be inserted', async () => {
    const db = site.db;
    const insert = db.prepare('INSERT INTO rate_limits (rate_key, window_start) VALUES (?, ?)');
    expect(() => insert.bind({}, 1)).toThrow(TypeError);
    await expect(db.batch([insert.bind('first', 1), insert.bind('first', 2)])).rejects.toThrow(/UNIQUE/);
    const count = db.prepare('SELECT count(*) AS total FROM rate_limits');
    expect(await count.first<number>('total')).toBe(0);
    expect(await count.first<number>('absent')).toBeNull();
  });

  it('retries schema initialization after a failed batch', async () => {
    vi.spyOn(site.db, 'batch').mockRejectedValueOnce(new Error('migration unavailable'));
    expect(await site.read('/v0.1/feed.json', 500)).toMatchObject({ ok: false, error: 'migration unavailable' });
    expect(await site.read('/v0.1/feed.json')).toMatchObject({ ok: true, items: [] });
  });

  it('seeds the index, records metadata, and exposes the publication on the feed', async () => {
    await site.seed(entry());
    expect(site.metadata.get(entry().r2Key)?.customMetadata).toMatchObject({
      chunkId: 'contract:' + id, trust: 'official', revision: '1.0.0',
    });
    expect(await site.read('/v0.1/feed.json')).toMatchObject({
      items: [{ event_type: 'core.seeded', summary: 'Seeded 1 official core catalog artifacts (1 vectorized)' }],
    });
  });
});

describe('Registry discovery and metadata', () => {
  it('advertises capabilities and contribution methods only when configured', async () => {
    const path = '/.well-known/harness-spi.json';
    const empty = await site.read(path);
    expect(empty).toMatchObject({
      registryId: 'open-harness-spi', baseUrl: 'https://registry.example',
      counts: { providers: 0, federatedDomains: 0 }, capabilities: { ed25519Signing: false },
    });
    expect(empty).not.toHaveProperty('contributions');
    await site.seed(entry());
    site.env.CONTRIBUTION_NAMESPACE = '@demo/';
    site.env.CONTRIBUTION_REPOSITORY = 'demo/catalog';
    site.env.REGISTRY_ID = 'demo';
    site.env.REGISTRY_NAME = 'Demo';
    site.env.REGISTRY_BASE_URL = 'https://catalog.example';
    site.db.sql.exec('DROP TABLE provider_attestations');
    expect(await site.read(path)).toMatchObject({
      registryId: 'demo', name: 'Demo', baseUrl: 'https://catalog.example',
      counts: { providers: 0, contract: 1 },
      contributions: { namespace: '@demo/', methods: [{ repository: 'https://github.com/demo/catalog' }] },
    });
  });

  it('selects the published OpenAPI document over the generated fallback and revalidates its ETag', async () => {
    const path = '/openapi.json';
    expect(await site.read(path)).toMatchObject({ openapi: '3.1.0', servers: [{ url: 'https://registry.example' }] });
    site.blobs.set('openapi.json', '{"openapi":"3.1.1"}');
    const response = await site.request(path);
    expect(await response.json()).toEqual({ openapi: '3.1.1' });
    const etag = response.headers.get('etag');
    expect(etag).toBeTruthy();
    const cached = await site.request(path, 304, { headers: { 'if-none-match': etag ?? '' } });
    expect(await cached.text()).toBe('');
    expect((await site.request(path, 200, { method: 'HEAD' })).headers.get('etag')).toBe(etag);
    const preflight = await site.request(path, 204, { method: 'OPTIONS' });
    expect(preflight.headers.get('access-control-allow-methods')).toContain('GET');
  });

  it('forwards provider and publisher requests and reports unrecognized endpoints', async () => {
    const headers = { authorization: 'fixture' };
    const list = await site.request('/v0.1/providers/index.json', 200, { headers });
    expect(await list.json()).toMatchObject({ ok: true, count: 0 });
    vi.mocked(auth.authenticatePublisher).mockResolvedValueOnce({ ok: false, error: 'No publisher' });
    await site.request('/api/v0.1/providers', 200, { headers });
    await site.request('/api/v0.1/contracts/unknown/deprecate', 404);
    await site.request('/api/v0.1/contracts/unknown/1.0.0/yank', 404);
    await site.request('/api/v0.1/contracts/unknown', 401, { method: 'DELETE' });
    vi.spyOn(auth, 'handleAuthRoute').mockResolvedValueOnce(Response.json({ ok: true }));
    expect(await site.read('/api/v0.1/auth/tokens')).toEqual({ ok: true });
    expect(await site.read('/api/v0.1/auth/unknown', 404)).toMatchObject({ error: expect.stringContaining('Unknown SPI endpoint') });
  });

  it('hashes floating and immutable files, including the conformance suite, from the same content', async () => {
    const tck = entry(id, {
      kind: 'tck', chunkId: 'tck:' + id, urlPath: '/v0.1/tck/calendar@1.tck.json',
      r2Key: 'tck/calendar@1.json', rawContent: JSON.stringify(suite),
    });
    await site.seed(entry(), tck);
    const contractHash = await sha256Hex(entry().rawContent);
    const tckHash = await sha256Hex(tck.rawContent);
    expect(await site.read('/v0.1/integrity.json')).toMatchObject({
      count: 4, files: {
        [entry().urlPath]: contractHash, [tck.urlPath]: tckHash,
        '/v0.1/contracts/calendar@1/1.0.0/contract.json': contractHash,
        '/v0.1/contracts/calendar@1/1.0.0/tck.json': tckHash,
      },
    });
  });

  it('advertises and signs the manifest using a fresh in-memory test key', async () => {
    const key = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    if (!('privateKey' in key)) throw new Error('Expected a key pair');
    site.env.REGISTRY_SIGNING_PRIVATE_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', key.privateKey));
    site.env.REGISTRY_SIGNING_PUBLIC_JWK = JSON.stringify(await crypto.subtle.exportKey('jwk', key.publicKey));
    const manifest = await (await site.request('/v0.1/integrity.json')).text();
    const signed = await site.read('/v0.1/integrity.sig.json');
    expect(signed).toMatchObject({
      kid: 'registry-ed25519-1', payloadSha256: await sha256Hex(manifest), target: '/v0.1/integrity.json',
    });
    if (!signed || typeof signed !== 'object' || !('signature' in signed) || typeof signed.signature !== 'string') {
      throw new Error('Missing manifest signature');
    }
    const bytes = Uint8Array.from(atob(signed.signature.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
    expect(await crypto.subtle.verify('Ed25519', key.publicKey, bytes, new TextEncoder().encode(manifest))).toBe(true);
    const path = '/.well-known/harness-spi.json';
    expect(await site.read(path)).toMatchObject({ jwks: { keys: [{ kid: 'registry-ed25519-1' }] } });
    site.env.REGISTRY_SIGNING_KID = 'current';
    expect(await site.read(path)).toMatchObject({ jwks: { keys: [{ kid: 'current' }] } });
    expect(await site.read('/v0.1/integrity.sig.json')).toMatchObject({ kid: 'current' });
  });

  it('does not advertise unavailable signing material', async () => {
    await site.request('/v0.1/integrity.sig.json', 404);
    site.env.REGISTRY_SIGNING_PUBLIC_JWK = '{';
    site.env.REGISTRY_SIGNING_PRIVATE_JWK = '{';
    expect(await site.read('/.well-known/harness-spi.json')).not.toHaveProperty('jwks');
    expect(await site.read('/v0.1/integrity.sig.json', 404)).toMatchObject({ ok: false });
  });
});

describe('Search index and ranking', () => {
  const calendar = entry(id, {
    cardinality: 'singleton', transports: ['ipc'], languages: ['ts'], features: ['list'],
    tags: ['dates'], sourceDomain: 'calendar.example',
  });
  const alarm = entry('alarm@1');
  const clock = entry('clock@1', { title: 'Clock', searchText: 'Time', summary: 'Display time.' });

  it('computes document frequency per document and omits archived entries from each index', async () => {
    const path = '/v0.1/search-index.json';
    expect(await site.read(path)).toMatchObject({ docCount: 0, avgDocLen: 1 });
    await site.seed(calendar, alarm, clock);
    site.db.sql.exec("UPDATE catalog_items SET status = 'archived' WHERE item_id = 'alarm@1'");
    expect(await site.read(path)).toMatchObject({
      docCount: 2, avgDocLen: 2, docFreq: { calendar: 1, dates: 1, time: 1 },
      documents: [{ id, tokens: ['calendar', 'calendar', 'dates'] }, { id: 'clock@1', tokens: ['time'] }],
    });
    expect(await site.read('/v0.1/contracts/index.json')).toMatchObject({
      count: 2, items: [{ id, languages: ['ts'], tags: ['dates'] }, { id: 'clock@1' }],
    });
    expect(await site.read('/v0.1/chunks/index.json')).toMatchObject({
      count: 2, chunks: [{ chunkId: calendar.chunkId, tags: ['dates'] }, { chunkId: clock.chunkId }],
    });
  });

  it('applies SQL filters, secondary facets, offset and token budgets in browse mode', async () => {
    await site.seed(calendar, alarm, clock);
    const path = '/v0.1/search?';
    const facets = 'kind=contract&cardinality=singleton&trust=official&status=stable&namespace=core&sourceDomain=calendar.example';
    expect(await site.read(path + facets)).toMatchObject({ mode: 'facet-browse', results: [{ id }] });
    for (const facet of ['transport=ipc', 'lang=ts', 'feature=list', 'tag=dates']) {
      expect(await site.read(path + facet)).toMatchObject({ returned: 1, results: [{ id }] });
    }
    expect(await site.read(path + 'offset=1&limit=1')).toMatchObject({ nextOffset: 2, hasMore: true, results: [{ id }] });
    expect(await site.read(path + 'maxTokens=100')).toMatchObject({ totalMatches: 3, returned: 1, nextOffset: null });
  });

  it('combines term and semantic matches while filtering low-scored and stale results', async () => {
    await site.seed(calendar, alarm, clock);
    site.vectors.query.mockResolvedValue({
      matches: [
        { id: calendar.chunkId, score: 0.96 }, { id: clock.chunkId, score: 0.65 },
        { id: 'removed', score: 0.8 }, { id: alarm.chunkId, score: 0.3 },
      ],
    });
    const path = '/v0.1/search?q=calendar';
    expect(await site.read(path)).toMatchObject({
      mode: 'hybrid-rrf', returned: 3, results: [{ id }, { id: clock.itemId }, { id: alarm.itemId }],
    });
    expect(await site.read(path + '&lang=ts&kind=contract&cardinality=singleton&trust=official&status=stable'))
      .toMatchObject({ totalMatches: 1, results: [{ id }] });
    expect(site.vectors.query).toHaveBeenLastCalledWith([0.1, 0.8], expect.objectContaining({
      filter: { kind: 'contract', cardinality: 'singleton', trust: 'official', status: 'stable' },
    }));
    expect(await site.read(path + '&limit=1')).toMatchObject({ returned: 1, hasMore: true, nextOffset: 1 });
    expect(await site.read(path + '&maxTokens=100')).toMatchObject({ returned: 1 });
    expect(await site.read('/v0.1/search?q=x')).toMatchObject({ totalMatches: 2 });
  });

  it('serves lexical results when vector or embedding services are unavailable', async () => {
    await site.seed(calendar);
    site.vectors.query.mockRejectedValueOnce(new Error('busy'));
    const path = '/v0.1/search?q=dates';
    expect(await site.read(path)).toMatchObject({ mode: 'lexical-bm25', results: [{ id }] });
    vi.spyOn(site.env.AI, 'run').mockResolvedValueOnce({ data: [[]] }).mockRejectedValueOnce(new Error('offline'));
    expect(await site.read(path)).toMatchObject({ returned: 1 });
    expect(await site.read(path)).toMatchObject({ returned: 1 });
    site.db.sql.exec('DROP TABLE catalog_fts');
    site.vectors.query.mockResolvedValueOnce({ matches: [{ id: calendar.chunkId, score: 0.83 }] });
    expect(await site.read(path)).toMatchObject({ mode: 'hybrid-rrf', results: [{ id }] });
  });
});

describe('Role-specific construction bundles', () => {
  const path = '/v0.1/bundle?contract=' + id;

  it('distinguishes missing queries, unknown contracts and missing artifacts', async () => {
    expect(await site.read('/v0.1/bundle', 400)).toMatchObject({ error: expect.stringContaining('Missing required') });
    expect(await site.read(path, 404)).toMatchObject({ error: expect.stringContaining('Unknown contract') });
    await site.seed(entry());
    site.blobs.delete(entry().r2Key);
    expect(await site.read(path, 404)).toMatchObject({ error: 'Contract artifact missing in R2' });
  });

  it('uses the TCK corresponding to the pinned revision and loads an appropriate template and schemas', async () => {
    const tck = entry(id, {
      kind: 'tck', chunkId: 'tck:' + id, r2Key: 'suite.json', revision: contract.version,
      rawContent: JSON.stringify({ ...suite, requiredFeatures: ['list'] }),
    });
    await site.seed(entry(), tck);
    site.blobs.set('v0.1/templates/provider.json', '{"role":"provider"}');
    site.blobs.set('v0.1/schemas/wire-envelope.schema.json', '{"type":"object"}');
    site.blobs.set('v0.1/base-objects/wire-codec.json', '{"implementations":{"ts":{},"go":{}}}');
    expect(await site.read(path + '&version=1.0.0&lang=ts&transport=ipc')).toMatchObject({
      request: { role: 'provider', lang: 'ts', transport: 'ipc' },
      contract, template: { role: 'provider' }, schemas: { wireEnvelope: { type: 'object' } },
      baseObjects: { 'wire-codec': { languages: ['ts'] } },
      tckSummary: { contract: id, checks: 2, requiredFeatures: ['list'], tckUrl: '/v0.1/contracts/calendar@1/1.0.0/tck.json' },
    });
    expect(await site.read(path + '&lang=rust&transport=hybrid')).toMatchObject({
      baseObjects: { 'wire-codec': { implementations: { ts: {}, go: {} } } },
    });
  });

  it.each([
    ['consumer', 'singleton', 'singleton-consumer'],
    ['consumer', 'collection', 'collection-extension'],
    ['consumer', 'pipeline', 'pipeline-middleware'],
    ['extension-contributor', 'collection', 'collection-extension'],
    ['pipeline-guard', 'pipeline', 'pipeline-middleware'],
    ['provider', 'singleton', 'singleton-provider'],
  ] as const)('includes matching base objects for the %s role with %s cardinality', async (role, cardinality, expected) => {
    const bare = { id, cardinality, events: [{ type: 'changed' }] };
    await site.seed(entry(id, { rawContent: JSON.stringify(bare) }));
    site.blobs.set('v0.1/base-objects/' + expected + '.json', JSON.stringify({ id: expected }));
    site.blobs.set('v0.1/base-objects/event-pubsub.json', '{"id":"event-pubsub"}');
    site.blobs.set('v0.1/templates/provider.json', '{"role":"provider"}');
    site.blobs.set('v0.1/tck/calendar@1.tck.json', JSON.stringify({ contract: id }));
    expect(await site.read(path + '&role=' + role)).toMatchObject({
      baseObjects: { [expected]: { id: expected }, 'event-pubsub': { id: 'event-pubsub' } },
      template: { role: 'provider' },
      tckSummary: { checks: 0, requiredFeatures: [], tckUrl: '/v0.1/tck/calendar@1.tck.json' },
    });
  });

  it('hydrates an immutable archive without a D1 revision entry', async () => {
    site.blobs.set('contracts/calendar@1/1.0.0/contract.json', JSON.stringify(contract));
    expect(await site.read(path + '&version=1.0.0')).toMatchObject({
      contract, tckSummary: null, template: null, baseObjects: {},
    });
    site.blobs.set('contracts/calendar@1/1.0.0/tck.json', JSON.stringify(suite));
    expect(await site.read(path + '&version=1.0.0')).toMatchObject({ tckSummary: { checks: 2 } });
  });
});

describe('Revision and representation selection', () => {
  const path = '/v0.1/contracts/calendar@1';

  it('orders versions by SemVer, distinguishes stable from preview releases and reports absent suites', async () => {
    await site.request(path + '/versions.json', 404);
    await site.seed(entry(id, { revision: '1.1.0-beta' }));
    expect(await site.read(path + '/versions.json')).toMatchObject({ latest: '1.1.0-beta', latestStable: null });
    await site.seed(entry(), entry(id, {
      kind: 'tck', chunkId: 'tck:' + id, rawContent: JSON.stringify(suite), r2Key: 'tck.json',
    }));
    expect(await site.read(path + '/versions.json')).toMatchObject({
      latest: '1.1.0-beta', latestStable: '1.0.0',
      versions: [{ version: '1.1.0-beta', tckUrl: null }, { version: '1.0.0', tckUrl: path + '/1.0.0/tck.json' }],
    });
    expect(await site.read(path + '/1.0.0/tck.json')).toEqual(suite);
    site.db.sql.exec("UPDATE contract_revisions SET status='yanked' WHERE version='1.0.0'");
    const revision = await site.request(path + '/1.0.0/contract.json');
    expect(revision.headers.get('cache-control')).toContain('immutable');
    expect(revision.headers.get('x-contract-yanked')).toBe('true');
    expect(revision.headers.get('x-contract-version')).toBe('1.0.0');
    await site.request(path + '/2.0.0/contract.json', 404);
  });

  it('preserves the identity and protocol fields in JSON projections', async () => {
    const full = { ...contract, spiVersion: '0.2' };
    await site.seed(entry(id, { rawContent: JSON.stringify(full) }));
    const result = await site.request(path);
    expect(result.headers.get('x-contract-version')).toBe('1.0.0');
    expect(result.headers.get('x-contract-trust')).toBe('official');
    expect(await result.json()).toEqual(full);
    expect(await site.read(path + '?fields=name,missing')).toEqual({ id, name: contract.name, spiVersion: '0.2' });
    expect(await site.read(path + '?fields=,')).toEqual(full);
    const base = '/v0.1/base-objects/collection';
    site.blobs.set('v0.1/base-objects/collection.json', '{"implementations":{"js":1,"go":2}}');
    expect(await site.read(base + '?lang=JS,missing&fields=languages,implementations'))
      .toEqual({ languages: ['js'], implementations: { js: 1 } });
    await site.request('/v0.1/missing', 404);
  });

  it('renders required and optional operations, features and events or falls back to generic Markdown', async () => {
    const markdown = async (route: string): Promise<string> => {
      const response = await site.request(route, 200, { headers: { accept: 'text/markdown' } });
      expect(response.headers.get('content-type')).toContain('text/markdown');
      return response.text();
    };
    await site.seed(entry(id, { rawContent: JSON.stringify({
      ...contract, features: { required: ['list'], optional: ['watch'] },
      events: [{ type: 'changed', summary: 'Changed' }, { type: 'added' }],
    }) }));
    const doc = await markdown(path);
    for (const text of ['(required): List events', '(optional)', 'watch', 'calendar@1/added', 'Changed']) {
      expect(doc).toContain(text);
    }
    site.blobs.set(entry().r2Key, '{"id":"calendar@1","operations":{}}');
    expect(await markdown(path)).toContain('none');
    for (const property of ['title', 'name', 'id']) {
      site.blobs.set('v0.1/spec.json', JSON.stringify({ [property]: 'Test document' }));
      expect(await markdown('/v0.1/spec')).toContain('# Test document');
    }
    site.blobs.set('v0.1/spec.json', '{}');
    expect(await markdown('/v0.1/spec')).toContain('# /v0.1/spec');
  });

  it('serves plain text, markdown, and generated artifacts even if vector indexing fails', async () => {
    site.vectors.upsert.mockRejectedValueOnce(new Error('index offline'));
    const items = [
      entry('notes', { kind: 'pattern', urlPath: '/v0.1/spec.md', r2Key: 'notes.md', rawContent: '# Guide' }),
      entry('text', { kind: 'schema', urlPath: '/v0.1/spec.txt', r2Key: 'notes.txt', rawContent: 'Help', embed: false }),
    ];
    const rawBlobs = [{ r2Key: 'openapi.json', content: '{}' }, { r2Key: 'intro.md', content: '# Start' }];
    expect(await site.post('/api/v0.1/admin/seed', { items, rawBlobs }, 200)).toMatchObject({ seededItems: 2, vectorizedCount: 0 });
    expect(site.metadata.get('intro.md')?.httpMetadata?.contentType).toContain('text/markdown');
    expect(site.metadata.get('notes.txt')?.httpMetadata?.contentType).toContain('text/plain');
    expect(await (await site.request('/v0.1/spec.md')).text()).toBe('# Guide');
    expect(await (await site.request('/v0.1/spec.txt')).text()).toBe('Help');
    expect(await site.post('/api/v0.1/admin/seed', {}, 200)).toMatchObject({ seededItems: 0 });
  });
});

describe('Local publication and version selection', () => {
  const path = '/api/v0.1/publish';
  const contributor: auth.AuthResult = {
    ...publisher, isAdmin: false, allowedPrefixes: ['@demo/'], scopes: ['publish'], trust: 'community',
  };

  it('translates publisher and seed decisions into the appropriate response', async () => {
    const denied: auth.AuthResult = { ok: false, error: 'Publisher required' };
    vi.mocked(auth.authenticatePublisher).mockResolvedValueOnce(denied).mockResolvedValueOnce(contributor);
    expect(await site.post('/api/v0.1/admin/seed', {}, 401)).toMatchObject({ error: denied.error });
    expect(await site.post('/api/v0.1/admin/seed', {}, 401)).toMatchObject({ error: 'Admin token required' });
    vi.mocked(auth.contributionPublisher)
      .mockResolvedValueOnce(denied)
      .mockResolvedValueOnce({ ...contributor, scopes: [] })
      .mockResolvedValue(contributor);
    expect(await site.post(path, {}, 401)).toMatchObject({ error: denied.error });
    expect(await site.post(path, {}, 403)).toMatchObject({ error: expect.stringContaining('scope') });
    expect(await site.post(path, { contract, tck: suite }, 403)).toMatchObject({ error: expect.stringContaining('core contracts') });
    const otherId = '@other/calendar@1';
    expect(await site.post(path, { contract: { ...contract, id: otherId, status: 'experimental' } }, 403))
      .toMatchObject({ error: expect.stringContaining(otherId) });
    vi.spyOn(auth, 'checkRateLimit').mockResolvedValueOnce({ ok: false, remaining: 0, resetAt: 100 });
    expect(await site.post(path, {}, 429)).toMatchObject({ error: expect.stringContaining('rate limit') });
  });

  it('checks a reviewed contribution without publishing, then accepts a reviewed contract and TCK', async () => {
    site.env.CONTRIBUTION_NAMESPACE = '@demo/';
    const headers = { 'X-Registry-Workflow': 'fixture' };
    const scopedId = '@demo/calendar@1';
    const payload = {
      contract: { ...contract, id: scopedId },
      tck: { ...suite, contract: scopedId, summary: 'Check calendar behavior' },
    };
    vi.mocked(auth.contributionPublisher).mockResolvedValue({ ...contributor, handle: 'reviewed:community' });
    expect(await site.post(path + '?check=workflow', {}, 403)).toEqual({ ok: false });
    expect(await site.post(path + '?check=workflow', {}, 200, headers)).toEqual({
      ok: true, namespace: '@demo/', trust: 'community',
    });
    expect(await site.post(path, payload, 403)).toMatchObject({ error: expect.stringContaining('reviewed contract') });
    expect(site.blobs.size).toBe(0);
    expect(await site.post(path, payload, 201, headers)).toMatchObject({
      contract: scopedId, immutableUrl: '/v0.1/contracts/@demo__calendar@1/1.0.0/contract.json',
    });
  });

  it('rejects invalid documents before writing catalog or revision records', async () => {
    expect(await site.post(path, 'x'.repeat(2 * MAX_CONTRACT_BYTES + 1), 413)).toMatchObject({ ok: false });
    expect(await site.post(path, '{', 400)).toMatchObject({ error: 'Invalid JSON request body' });
    expect(await site.post(path, {}, 400)).toMatchObject({ error: 'Invalid or missing contract.id' });
    expect(await site.post(path, { contract: { id } }, 400)).toMatchObject({ error: 'Invalid SemVer contract.version' });
    expect(await site.post(path, { contract: { id, version: '2.0.0' } }, 400))
      .toMatchObject({ error: expect.stringContaining('does not match') });
    expect(await site.post(path, { contract }, 400)).toMatchObject({ error: 'Contract lint failed' });
    expect(site.blobs.size).toBe(0);
    expect(await site.read('/v0.1/feed.json')).toMatchObject({ items: [] });
  });

  it('archives a revision, enforces immutability and keeps the latest compatible release visible', async () => {
    const enhanced = {
      ...contract, supportedTransports: ['ipc'], tags: ['dates'], synonyms: ['agenda'],
      features: { required: ['list'], optional: ['watch'] },
    };
    const payload = { contract: enhanced, tck: suite };
    expect(await site.post(path, payload, 201)).toMatchObject({
      ok: true, promotedFloating: true, floatingVersion: '1.0.0', vectorized: true,
    });
    expect(await site.post(path, payload, 409)).toMatchObject({ error: expect.stringContaining('immutable') });
    const incompatible = { ...enhanced, cardinality: 'pipeline', version: '1.1.0' };
    expect(await site.post(path, { contract: incompatible, tck: { ...suite, version: '1.1.0' } }, 422))
      .toMatchObject({ error: expect.stringContaining('epoch to @2') });
    for (const version of ['1.2.0', '1.1.0']) {
      const next = { contract: { ...enhanced, version }, tck: { ...suite, version } };
      expect(await site.post(path, next, 201))
        .toMatchObject({ promotedFloating: version === '1.2.0', floatingVersion: '1.2.0' });
    }
    expect(await site.read('/v0.1/contracts/calendar@1.json')).toMatchObject({ version: '1.2.0' });
    expect(await site.read('/v0.1/contracts/calendar@1/1.1.0/contract.json')).toMatchObject({ version: '1.1.0' });
    expect(await site.read('/v0.1/tck/calendar@1.tck.json')).toMatchObject({ version: '1.2.0' });
  });

  it('supports experimental channels without a suite and recommends a minor epoch for incompatible changes', async () => {
    const preview = { ...contract, id: 'calendar@0.3', version: '0.3.1', status: 'experimental' };
    expect(await site.post(path, { contract: preview }, 201)).toMatchObject({ floatingVersion: '0.3.1' });
    const revised = { ...preview, version: '0.3.2', cardinality: 'collection' };
    expect(await site.post(path, { contract: revised }, 422)).toMatchObject({ error: expect.stringContaining('epoch to @0.4') });
    expect(await site.read('/v0.1/contracts/calendar@0.3/versions.json')).toMatchObject({
      versions: [{ tckUrl: null, status: 'experimental' }],
    });
  });
});

describe('Service and data fallbacks', () => {
  it('renders empty indexes when a storage binding omits its result collection', async () => {
    // Older bindings can omit empty result sets. Model that response at the D1 boundary.
    const original = site.db.prepare.bind(site.db);
    vi.spyOn(site.db, 'prepare').mockImplementation((query) => {
      const statement = original(query);
      if (query.startsWith('SELECT')) {
        vi.spyOn(statement, 'bind').mockReturnValue(statement);
        vi.spyOn(statement, 'all');
        vi.mocked(statement.all, { partial: true }).mockResolvedValue({ success: true });
        vi.spyOn(statement, 'first').mockResolvedValue(null);
      }
      return statement;
    });
    expect(await site.read('/.well-known/harness-spi.json')).toMatchObject({ counts: { providers: 0, federatedDomains: 0 } });
    expect(await site.read('/v0.1/feed.json')).toMatchObject({ items: [] });
    expect(await site.read('/v0.1/integrity.json')).toMatchObject({ count: 0, files: {} });
    expect(await site.read('/v0.1/search')).toMatchObject({ results: [] });
    expect(await site.read('/v0.1/search-index.json')).toMatchObject({ documents: [] });
    expect(await site.read('/v0.1/chunks/index.json')).toMatchObject({ chunks: [], count: 0 });
    expect(await site.read('/v0.1/contracts/index.json')).toMatchObject({ items: [], count: 0 });
    await site.request('/v0.1/contracts/calendar@1/versions.json', 404);
    site.vectors.query.mockResolvedValueOnce({ matches: [{ id: 'unavailable', score: 0.92 }] });
    expect(await site.read('/v0.1/search?q=dates')).toMatchObject({ results: [] });
    vi.mocked(site.vectors.query, { partial: true }).mockResolvedValueOnce({});
    expect(await site.read('/v0.1/search?q=dates')).toMatchObject({ results: [] });
    expect(await site.post('/api/v0.1/publish', { contract, tck: suite }, 201))
      .toMatchObject({ floatingVersion: '1.0.0' });
  });

  it('handles string-valued errors from registry services without losing lexical results', async () => {
    site.vectors.upsert.mockRejectedValueOnce('index unavailable');
    await site.seed(entry());
    const path = '/v0.1/search?q=dates';
    site.vectors.query.mockRejectedValueOnce('index unavailable');
    expect(await site.read(path)).toMatchObject({ results: [{ id }] });
    vi.spyOn(site.env.AI, 'run').mockRejectedValueOnce('no embedding');
    expect(await site.read(path)).toMatchObject({ results: [{ id }] });
    const original = site.db.prepare.bind(site.db);
    vi.spyOn(site.db, 'prepare').mockImplementationOnce(() => {
      throw 'no search data';
    }).mockImplementation(original);
    expect(await site.read(path)).toMatchObject({ results: [] });
    vi.spyOn(site.env.ARTIFACTS, 'get').mockRejectedValueOnce('unavailable');
    expect(await site.read('/openapi.json', 500)).toMatchObject({ error: 'unavailable' });
  });

  it('uses the published key ID, and omits a signature if the signer rejects the payload', async () => {
    site.env.REGISTRY_SIGNING_PUBLIC_JWK = JSON.stringify({ kid: 'published' });
    expect(await site.read('/.well-known/harness-spi.json')).toMatchObject({ jwks: { keys: [{ kid: 'published' }] } });
    site.env.REGISTRY_SIGNING_PRIVATE_JWK = '{}';
    vi.spyOn(crypto.subtle, 'importKey').mockRejectedValueOnce('unavailable');
    await site.request('/v0.1/integrity.sig.json', 404);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('unavailable'));
  });

  it('keeps entries with zero token estimates and filters out unrelated lexical hits', async () => {
    await site.seed(entry(), entry('alarm@1', { languages: ['ts'] }));
    site.db.sql.exec('UPDATE catalog_items SET estimated_tokens = 0');
    expect(await site.read('/v0.1/search?maxTokens=100')).toMatchObject({ returned: 2, estimatedTokensTotal: 0 });
    expect(await site.read('/v0.1/search?q=dates&lang=ts')).toMatchObject({
      results: [{ id: 'alarm@1' }], estimatedTokensTotal: 0,
    });
  });
});
