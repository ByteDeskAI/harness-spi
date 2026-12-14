// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleLifecycleRoute } from '../worker/lifecycle';
import { RegistryDb } from './worker-registry-db.spec-helper';
import { checkBreakingChangesDeep, lintContractServer, selectLatestFloatingVersion } from '../worker/validation';
import {
  type AuthContext, type WorkerEnv, classifyNamespace, compareSemver, constantTimeEqual, contractSlug, contractVersionMatchesChannel,
  parseJsonArray, parseSemver, respondWithEtag,
} from '../worker/worker-types';

const id = '@studio/preview@1';
const contract = {
  id, version: '1.0.0', name: 'Preview', summary: 'Render a preview of a document.',
  cardinality: 'singleton', failMode: 'fail-closed', operations: { render: { required: true } },
};
const suite = {
  contract: id, version: contract.version,
  checks: [{ op: 'render' }, { op: 'other', expectOk: false, expectErrorCode: 'UNSUPPORTED_OP' }],
};

describe('registry metadata and compatibility channels', () => {
  it('maps core, organization and domain names without losing the release channel', () => {
    expect(classifyNamespace('preview@2')).toMatchObject({ tier: 'core', owner: null, major: 2, minor: null });
    expect(classifyNamespace(id)).toMatchObject({ tier: 'org', owner: '@studio', name: 'preview' });
    expect(contractSlug(id)).toBe('@studio__preview@1');
    const beta = 'example.org/preview@0.3';
    expect(classifyNamespace(beta)).toMatchObject({
      tier: 'domain', owner: 'example.org', epoch: '0.3', preReleaseChannel: true, major: 0, minor: 3,
    });
    expect(contractVersionMatchesChannel(beta, '0.3.4')).toBe(true);
    expect(contractVersionMatchesChannel(beta, '0.4.0')).toBe(false);
    expect(contractVersionMatchesChannel(beta, '1.3.0')).toBe(false);
    expect(contractVersionMatchesChannel(id, 'latest')).toBe(false);
  });

  it('orders prereleases by component, ignores builds, and skips unusable floating versions', () => {
    const ordered = [
      '1.0.0-1', '1.0.0-2', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.11',
      '1.0.0-beta', '1.0.0', '1.0.1', '1.1.0', '2.0.0',
    ];
    for (const [i, a] of ordered.entries()) {
      for (const [j, b] of ordered.entries()) {
        expect(Math.sign(compareSemver(a, b)), a + ' vs ' + b).toBe(Math.sign(i - j));
      }
    }
    expect(compareSemver('1.0.0+build', '1.0.0')).toBe(0);
    expect(parseSemver('')).toBeNull();
    expect(compareSemver('invalid', '1.0.0')).toBe(0);
    expect(compareSemver('1.0.0', 'invalid')).toBe(0);
    expect(selectLatestFloatingVersion([{ version: 'invalid' }, { version: '2.0.0', status: 'archived' }])).toBeNull();
    expect(selectLatestFloatingVersion(ordered.map((version) => ({ version })))).toBe('2.0.0');
  });

  it('normalizes lists from catalog rows and tolerates missing or damaged metadata', () => {
    expect(parseJsonArray('["ts", 5]')).toEqual(['ts', '5']);
    for (const raw of [null, undefined, '', 'oops', '{}']) expect(parseJsonArray(raw)).toEqual([]);
  });

  it('honors cache validators on successful reads, preserves errors and omits HEAD bodies', async () => {
    const url = 'https://registry.test/catalog';
    const original = await respondWithEtag(new Request(url), 'one', 'text/plain');
    const tag = original.headers.get('etag');
    if (!tag) throw new Error('Expected a response validator');
    expect(await original.text()).toBe('one');
    const req = new Request(url, { headers: { 'if-none-match': tag } });
    const same = await respondWithEtag(req, 'one', 'text/plain');
    expect(same.status).toBe(304);
    expect(await same.text()).toBe('');
    const changed = await respondWithEtag(req, 'two', 'text/plain');
    expect(changed.status).toBe(200);
    expect(await constantTimeEqual(tag, changed.headers.get('etag') ?? '')).toBe(false);
    const head = await respondWithEtag(new Request(url, { method: 'HEAD' }), 'one', 'text/plain');
    expect(await constantTimeEqual(tag, head.headers.get('etag') ?? '')).toBe(true);
    expect(await head.text()).toBe('');
    expect((await respondWithEtag(req, 'one', 'text/plain', 404)).status).toBe(404);
  });
});

describe('contract and conformance suite diagnostics', () => {
  it('reports missing metadata together and distinguishes invalid enums from missing values', () => {
    const absent = lintContractServer({}, {});
    expect(absent.errors).toEqual(expect.arrayContaining([
      expect.stringContaining('Invalid contract id ""'), expect.stringContaining('Invalid SemVer version ""'),
      expect.stringContaining('Missing non-empty'), expect.stringContaining('Missing descriptive'),
      expect.stringContaining('Invalid cardinality ""'), expect.stringContaining('Invalid failMode ""'),
      expect.stringContaining('at least one operation'), expect.stringContaining('TCK contract ""'),
      expect.stringContaining('TCK version ""'), expect.stringContaining('at least one check'),
    ]));
    const malformed = lintContractServer({
      ...contract, version: '2.0.0', cardinality: 'batch', failMode: 'continue',
      supportedTransports: 'ipc', models: [], operations: { render: 'yes' },
    }, { ...suite, contract: 'preview@1', checks: [null, {}] });
    expect(malformed.errors).toEqual(expect.arrayContaining([
      expect.stringContaining('compatibility-epoch'), expect.stringContaining('Invalid cardinality "batch"'),
      expect.stringContaining('Invalid failMode "continue"'), expect.stringContaining('must be an array'),
      expect.stringContaining('"models" must be an object map'), expect.stringContaining('operations.render'),
      expect.stringContaining('TCK contract "preview@1"'),
    ]));
    const fields: { [name: string]: string } = {};
    const arrayBody = Object.assign([], fields);
    expect(lintContractServer(arrayBody, null).errors).toEqual(['Contract JSON must be a non-null object.']);
    expect(lintContractServer(contract, arrayBody).errors).toEqual(['TCK suite must be a JSON object.']);
  });

  it('distinguishes draft warnings from stable release requirements', () => {
    const draft = { ...contract, status: 'draft', cardinality: 'pipeline', failMode: 'fail-open' };
    expect(lintContractServer(draft, null)).toEqual({
      ok: true, errors: [], warnings: [expect.stringContaining('Pipeline'), expect.stringContaining('tck.json')],
    });
    expect(lintContractServer(contract, null).errors).toEqual([expect.stringContaining('Stable contracts')]);
    expect(lintContractServer({ ...draft, failMode: 'fail-closed' }, suite).warnings).toEqual([]);
    const invalid = lintContractServer({ ...contract, supportedTransports: ['exec', 'stream', 2] }, suite);
    expect(invalid.errors).toEqual([expect.stringContaining('"stream"'), expect.stringContaining('"2"')]);
  });

  it('reports nested references and enums at their actual locations without repeating shared schemas', () => {
    const shared = { enumKind: 'open', enum: ['new'] };
    const result = lintContractServer({
      ...contract,
      models: { Preview: shared, Missing: null }, $defs: { Other: false, Status: shared },
      operations: { render: { required: true,
        inputSchema: { oneOf: [{ $ref: '#/models/Preview' }, { $ref: '#/other/Preview' }] },
        outputSchema: { additionalProperties: { items: { $ref: '#/$defs/' } } },
      } },
      events: [null, {}, { payload: 1 }, { payload: { allOf: [{ enumKind: 'closed', enum: [] }] } }],
      errors: [null, {}, { code: ' ' }, { code: 'BUSY', detailSchema: { anyOf: [{ kind: 'open-enum' }] } }],
    }, suite);
    expect(result.errors.map((error) => error.split(' ')[0])).toEqual([
      '$defs.Other', 'models.Missing', 'operations.render.inputSchema.oneOf[1]',
      'operations.render.outputSchema.additionalProperties.items', 'events[2].payload',
      'events[3].payload.allOf[0]', 'errors[0]', 'errors[1]', 'errors[2]', 'errors[3].detailSchema.anyOf[0]',
    ]);
  });
});

describe('compatibility of same-channel revisions', () => {
  it('identifies feature, operation, event and policy changes while preserving optional additions', () => {
    const changes = checkBreakingChangesDeep({
      ...contract, features: { required: ['common', 'old'] }, operations: { before: {}, render: null },
      events: [{ type: 'ready' }, { type: 'removed' }],
    }, {
      ...contract, cardinality: 'collection', failMode: 'fail-open', features: { required: ['common', 'new'] },
      operations: { ...contract.operations, optional: {}, required: { required: true } },
      events: [{ type: 'ready' }, { type: 'other' }],
    });
    expect(changes).toEqual([
      expect.stringContaining('Cardinality'), expect.stringContaining('failMode'),
      'Removed required feature "old"', 'Added required feature "new" on same major',
      'Removed operation "before"', 'Operation "render" changed from optional to required',
      'Added required operation "required" on same major', 'Removed event "removed"',
    ]);
    expect(checkBreakingChangesDeep({}, {})).toEqual([]);
  });

  it('permits broader inputs and narrower outputs, including integer subtypes', () => {
    const input = { type: ['string', 'integer'], enum: [1] };
    const output = { type: ['number', 'string'], enumKind: 'open', enum: [1, 'red'] };
    expect(checkBreakingChangesDeep(
      { operations: { render: { inputSchema: input, outputSchema: output } } },
      { operations: { render: {
        inputSchema: { type: ['string', 'number', 'null'] },
        outputSchema: { type: 'integer', enum: [1, 2] },
      } } },
    )).toEqual([]);
    expect(checkBreakingChangesDeep(
      { operations: { render: { inputSchema: output, outputSchema: input } } },
      { operations: { render: { inputSchema: input, outputSchema: output } } },
    )).toEqual([
      expect.stringContaining('input type narrowed'), expect.stringContaining('removed input enum'),
      expect.stringContaining('output type widened'), expect.stringContaining('unexpected output enum'),
    ]);
  });

  it('detects required inputs and removed outputs across missing or partial definitions', () => {
    const changes = checkBreakingChangesDeep(
      { operations: { newInput: {}, noOutput: { outputSchema: {} }, noInput: { inputSchema: {} } } },
      { operations: { newInput: { inputSchema: { required: ['file', false] }, outputSchema: {} }, noOutput: {}, noInput: {} } },
    );
    expect(changes).toEqual([
      'operations.newInput.inputSchema: added required input field "file"',
      'operations.noOutput.outputSchema: removed output schema',
    ]);
  });

  it('matches unions by equivalent alternatives and locates failures in nested lists and maps', () => {
    const text = { type: 'string' };
    const count = { type: 'integer' };
    const before = { oneOf: [text, count], anyOf: [count, text] };
    const after = { oneOf: [text], anyOf: [text, count] };
    const changes = checkBreakingChangesDeep(
      { operations: { render: { inputSchema: { items: before }, outputSchema: { additionalProperties: after } } } },
      { operations: { render: { inputSchema: { items: after }, outputSchema: { additionalProperties: before } } } },
    );
    expect(changes).toEqual([
      'operations.render.inputSchema.items.oneOf[1]: input union variant removed or narrowed',
      'operations.render.outputSchema.additionalProperties.oneOf[1]: output union variant added or widened',
    ]);
  });

  it('checks closed inputs and output guarantees when properties switch between references and inline forms', () => {
    const color = { $ref: '#/models/Color' };
    const oldInput = { properties: { shade: {}, size: {} }, additionalProperties: true };
    const newInput = { properties: { shade: color }, additionalProperties: false, required: ['shade'] };
    const changes = checkBreakingChangesDeep(
      { operations: { render: { inputSchema: oldInput, outputSchema: color } },
        models: { Color: { type: 'string', enum: ['blue'], required: ['shade'] } } },
      { operations: { render: { inputSchema: newInput, outputSchema: {} } },
        models: { Color: { enum: ['red'] } } },
    );
    expect(changes).toEqual([
      expect.stringContaining('added required input'), expect.stringContaining('additionalProperties tightened'),
      expect.stringContaining('added restrictive enum'), expect.stringContaining('removed input property'),
      expect.stringContaining('output type widened'), expect.stringContaining('removed enum constraint'),
      expect.stringContaining('removed required output'),
    ]);
  });

  it('finishes comparing model aliases and unresolved references', () => {
    const alias = { $ref: '#/$defs/Alias' };
    const recursive = { $ref: '#/models/Node' };
    const revision = {
      $defs: { Alias: alias }, models: { Node: { properties: { child: recursive } } },
      operations: {
        visit: { inputSchema: recursive, outputSchema: alias },
        inspect: { inputSchema: { $ref: '#/models/Missing' }, outputSchema: { $ref: 'external' } },
      },
    };
    expect(checkBreakingChangesDeep(revision, revision)).toEqual([]);
  });
});

const publisher: AuthContext = {
  isAdmin: false, handle: 'studio', allowedPrefixes: ['@studio/'], publisherId: 'publisher',
  trust: 'community', tokenId: null, scopes: ['deprecate', 'yank', 'delete', 'provider'],
};
const slug = contractSlug(id);
const resource = '/api/v0.1/contracts/' + slug;
const deprecate = resource + '/deprecate';
const yank = resource + '/1.0.0/yank';
const providers = '/api/v0.1/providers';
const attestation = {
  providerId: 'preview-renderer', contractId: id, contractVersion: contract.version,
  pluginName: 'preview', pluginVersion: '1.4.0',
};

interface LifecycleRequest {
  readonly method?: 'GET' | 'HEAD' | 'POST' | 'DELETE';
  readonly body?: object | string;
  readonly actor?: AuthContext | null;
}

describe('registry lifecycle with the migrated schema', () => {
  let db: RegistryDb;
  let env: WorkerEnv;
  let blobs: Map<string, string>;

  beforeEach(() => {
    db = new RegistryDb();
    blobs = new Map();
    const unused = async (): Promise<never> => { throw new Error('Unexpected service call'); };
    env = {
      DB: db, ASSETS: { fetch: unused }, AI: { run: unused },
      VECTORS: { upsert: unused, query: unused, deleteByIds: async () => undefined },
      ARTIFACTS: {
        get: async (key) => {
          const value = blobs.get(key);
          return value === undefined ? null : { text: async () => value };
        },
        put: async (key, value) => {
          if (typeof value !== 'string') throw new Error('Expected a string artifact');
          blobs.set(key, value);
        },
        delete: unused,
      },
    };
  });
  afterEach(() => db.sql.close());

  async function request(path: string, options: LifecycleRequest = {}): Promise<Response | null> {
    const { method = 'POST', actor = publisher, body } = options;
    const url = new URL(path, 'https://registry.test');
    const req = new Request(url, { method, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return handleLifecycleRoute(req, env, url, actor);
  }

  async function call(path: string, status: number, options?: LifecycleRequest): Promise<unknown> {
    const response = await request(path, options);
    if (!response) throw new Error('No matching route for ' + path);
    expect(response.status).toBe(status);
    return response.json();
  }

  function seedCatalog(): void {
    const insert = db.sql.prepare(
      'INSERT INTO catalog_items (chunk_id,kind,item_id,title,summary,url_path,r2_key,sha256,search_text,updated_at) ' +
      "VALUES (?,?,?,'Preview','Document preview','/preview',?,'initial','preview',CURRENT_TIMESTAMP)",
    );
    for (const kind of ['contract', 'tck']) insert.run(kind + ':' + id, kind, id, kind + '.json');
    db.sql.prepare(
      'INSERT INTO contract_revisions (contract_id,version,r2_contract_key,contract_sha256,publisher,published_at) ' +
      "VALUES (?,?,'current','initial','studio',CURRENT_TIMESTAMP)",
    ).run(id, contract.version);
  }

  it.each(['GET', 'POST', 'DELETE', 'HEAD'] as const)('leaves unknown %s routes to the next handler', async (method) => {
    expect(await request('/unrelated', { method })).toBeNull();
  });

  it.each([
    { path: deprecate, method: 'POST' }, { path: yank, method: 'POST' },
    { path: resource, method: 'DELETE' }, { path: providers, method: 'POST' },
  ] as const)('requires a publisher with permission for $path', async ({ path, method }) => {
    expect(await call(path, 401, { method, actor: null })).toMatchObject({ error: 'Authentication required' });
    expect(await call(path, 403, { method, actor: { ...publisher, scopes: [] } }))
      .toMatchObject({ error: expect.stringContaining('scope') });
    if (path !== providers) {
      expect(await call(path, 403, { method, actor: { ...publisher, allowedPrefixes: ['@other/'] } }))
        .toMatchObject({ error: expect.stringContaining('not authorized') });
      expect(await call(path.replace(slug, 'wrong'), 400, { method }))
        .toMatchObject({ error: expect.stringContaining('Invalid contract') });
      expect(await call(path, 404, { method, body: method === 'POST' ? { reason: 'No longer used' } : undefined }))
        .toMatchObject({ error: expect.stringContaining('not found') });
    }
  });

  it.each([deprecate, yank, providers])('reports malformed JSON for %s', async (path) => {
    expect(await call(path, 400, { body: '{' })).toEqual({ ok: false, error: 'Invalid JSON body' });
  });

  it.each([deprecate, yank])('requires a reason before recording %s', async (path) => {
    for (const body of [{}, { reason: '  ' }]) {
      expect(await call(path, 400, { body })).toMatchObject({ error: expect.stringContaining('reason') });
    }
  });

  it('records deprecation even if the floating copy is missing or unreadable', async () => {
    seedCatalog();
    const body = { reason: ' New format ', replacementId: 'unversioned' };
    expect(await call(deprecate, 400, { body })).toMatchObject({ error: expect.stringContaining('replacementId') });
    expect(await call(deprecate, 200, { body: { reason: body.reason } }))
      .toMatchObject({ status: 'deprecated', replacementId: null, reason: 'New format' });
    blobs.set('contract.json', 'not JSON');
    const replacementId = '@studio/preview@2';
    expect(await call(deprecate, 200, { body: { ...body, replacementId } }))
      .toMatchObject({ status: 'deprecated', replacementId });
    expect(db.sql.prepare('SELECT replacement_id, actor FROM contract_deprecations').all())
      .toEqual([{ replacement_id: replacementId, actor: 'studio' }]);
    expect(blobs.get('contract.json')).toBe('not JSON');
    blobs.set('contract.json', JSON.stringify(contract));
    await call(deprecate, 200, { body: { ...body, replacementId } });
    expect(blobs.get('contract.json')).toContain('"status": "deprecated"');
  });

  it('marks the contract and its test suite yanked when the last revision is withdrawn', async () => {
    seedCatalog();
    expect(await call(yank, 200, { body: { reason: 'Incomplete release' } }))
      .toMatchObject({ yankedVersion: contract.version, floatingLatest: null });
    expect(db.sql.prepare('SELECT kind FROM catalog_items WHERE status = ? ORDER BY kind').all('yanked'))
      .toEqual([{ kind: 'contract' }, { kind: 'tck' }]);
  });

  it.each(['complete', 'metadata only', 'no suite'])('rolls back to the last usable revision with %s', async (mode) => {
    seedCatalog();
    const previous = '1.0.0-beta.3';
    db.sql.prepare(
      'INSERT INTO contract_revisions (contract_id,version,r2_contract_key,r2_tck_key,contract_sha256,tck_sha256,' +
      "publisher,published_at,status) VALUES (?,?,'older',?,'old-contract','old-suite','studio',CURRENT_TIMESTAMP,'')",
    ).run(id, previous, mode === 'no suite' ? null : 'older-suite');
    if (mode === 'complete') {
      blobs.set('older', JSON.stringify({ ...contract, version: previous }));
      blobs.set('older-suite', JSON.stringify({ ...suite, version: previous }));
    }
    const body = { reason: 'Roll back incompatible change' };
    expect(await call(yank, 200, { body })).toMatchObject({ floatingLatest: previous });
    const entry = db.sql.prepare('SELECT revision, status, sha256 FROM catalog_items WHERE kind = ?');
    expect(entry.get('contract')).toMatchObject({ revision: previous, status: 'stable' });
    if (mode === 'no suite') {
      expect(entry.get('tck')).toMatchObject({ revision: contract.version, sha256: 'initial' });
    } else if (mode === 'metadata only') {
      expect(entry.get('contract')).toMatchObject({ sha256: 'old-contract' });
      expect(entry.get('tck')).toMatchObject({ sha256: 'old-suite', status: 'stable' });
    } else {
      expect(blobs.get('v0.1/contracts/' + slug + '.json')).toBe(blobs.get('older'));
      expect(blobs.get('v0.1/tck/' + slug + '.tck.json')).toBe(blobs.get('older-suite'));
      expect(entry.get('tck')).toMatchObject({ revision: previous, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    }
  });

  it.each([true, false])('archives both entries when vector cleanup succeeds or fails (%s)', async (available) => {
    seedCatalog();
    const keys: string[] = [];
    env.VECTORS.deleteByIds = async (batch) => {
      keys.push(...batch);
      if (!available) throw new Error('Vector store unavailable');
    };
    expect(await call(resource, 200, { method: 'DELETE' }))
      .toMatchObject({ contractId: id, status: 'archived', vectorsDeleted: available });
    expect(keys).toEqual(['contract:' + id, 'tck:' + id]);
    expect(db.sql.prepare('SELECT status FROM catalog_items').all())
      .toEqual([{ status: 'archived' }, { status: 'archived' }]);
    expect(db.sql.prepare('SELECT status FROM contract_revisions').get()).toMatchObject({ status: 'archived' });
  });

  it.each([
    [{ providerId: null }, 'providerId'], [{ contractId: null }, 'contractId'],
    [{ contractVersion: null }, 'contractVersion'], [{ contractVersion: '2.0.0' }, 'contractVersion'],
    [{ pluginName: null }, 'pluginName'], [{ pluginVersion: null }, 'pluginVersion'],
    [{ repositoryUrl: 'not a URL' }, 'Invalid repositoryUrl'],
    [{ repositoryUrl: 'http://example.org' }, 'must use https'],
  ] as const)('shows the specific field error for %j', async (patch, error) => {
    expect(await call(providers, 400, { body: { ...attestation, ...patch } }))
      .toMatchObject({ error: expect.stringContaining(error) });
    expect(db.sql.prepare('SELECT id FROM provider_attestations').all()).toEqual([]);
  });

  it('keeps the catalog unchanged when the publisher has exhausted its update allowance', async () => {
    db.sql.prepare('INSERT INTO rate_limits VALUES (?, ?, ?)').run('provider-attest:studio', Math.floor(Date.now() / 1000), 60);
    expect(await call(providers, 429, { body: attestation })).toMatchObject({ error: expect.stringContaining('Rate limit') });
    expect(db.sql.prepare('SELECT id FROM provider_attestations').all()).toEqual([]);
  });

  it('updates the same provider, filters the catalog and exposes a cacheable HEAD representation', async () => {
    expect(await call(providers, 201, { body: attestation })).toMatchObject({
      tckPassed: false, tckChecksPassed: 0, tckChecksTotal: 0, tckSha256: null, summary: '', marketplace: null,
    });
    expect(await call(providers, 403, { body: attestation, actor: { ...publisher, handle: 'other' } }))
      .toMatchObject({ error: expect.stringContaining('owned by') });
    const read = { method: 'GET' } as const;
    db.sql.exec('UPDATE provider_attestations SET publisher_handle = NULL, summary = NULL');
    expect(await call(providers + '?tckPassed=false', 200, read))
      .toMatchObject({ items: [{ publisherHandle: 'community', summary: '' }] });
    const body = {
      ...attestation, repositoryUrl: 'https://example.org/studio', marketplace: 'Gallery', summary: 'Ready',
      tckPassed: true, tckChecksPassed: 4, tckChecksTotal: 4, tckSha256: 'a'.repeat(64),
    };
    expect(await call(providers, 201, { body })).toMatchObject(body);
    const filter = new URLSearchParams({
      trust: publisher.trust, contract: id, providerId: body.providerId, tckPassed: '1',
    });
    expect(await call(providers + '?' + filter, 200, read))
      .toMatchObject({ count: 1, items: [{ ...body, publisherHandle: publisher.handle }] });
    expect(await call(providers + '?tckPassed=0', 200, read)).toMatchObject({ count: 0 });
    expect(await call(providers, 200, read)).toMatchObject({ count: 1 });
    const head = await request('/v0.1/providers/index.json', { method: 'HEAD' });
    expect(head?.headers.get('etag')).toBeTruthy();
    expect(await head?.text()).toBe('');
  });
});
