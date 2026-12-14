import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../worker/index';
import { authenticatePublisher, checkRateLimit, handleAuthRoute } from '../worker/auth';
import { handleLifecycleRoute } from '../worker/lifecycle';
import {
  MAX_CONTRACT_BYTES,
  checkBreakingChangesDeep,
  lintContractServer,
  selectLatestFloatingVersion,
} from '../worker/validation';
import {
  type AuthContext,
  type CatalogItemRow,
  type ContractRevisionRow,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type ProviderAttestationRow,
  type R2BucketLike,
  type R2ObjectBodyLike,
  type VectorizeIndexLike,
  type WorkerEnv,
  sha256Hex,
} from '../worker/worker-types';

interface MockPublisherRecord {
  id: string;
  handle: string;
  token_sha256: string;
  allowed_prefixes_json: string;
  trust: string;
  created_at: string;
}

interface MockPublisherTokenRecord {
  id: string;
  publisher_id: string;
  label: string;
  token_sha256: string;
  scopes_json: string;
  expires_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

interface MockChallengeRecord {
  id: string;
  publisher_id: string;
  challenge_type: string;
  target: string;
  challenge_token: string;
  status: string;
  expires_at: string;
  verified_at: string | null;
  created_at: string;
}

interface MockDeprecationRecord {
  contract_id: string;
  reason: string;
  replacement_id: string | null;
  actor: string;
  deprecated_at: string;
}

interface MockYankedRecord {
  contract_id: string;
  version: string;
  reason: string;
  actor: string;
  yanked_at: string;
}

interface MockRateLimitRecord {
  rate_key: string;
  window_start: number;
  req_count: number;
}

interface MockChangelogRecord {
  id: string;
  event_type: string;
  contract_id: string | null;
  version: string | null;
  trust: string | null;
  summary: string;
  actor: string | null;
  created_at: string;
}

interface MockDbState {
  publishers: MockPublisherRecord[];
  publisherTokens: MockPublisherTokenRecord[];
  publisherChallenges: MockChallengeRecord[];
  providerAttestations: ProviderAttestationRow[];
  contractDeprecations: MockDeprecationRecord[];
  yankedRevisions: MockYankedRecord[];
  rateLimits: MockRateLimitRecord[];
  catalogItems: CatalogItemRow[];
  catalogFtsChunks: Set<string>;
  contractRevisions: ContractRevisionRow[];
  changelogEvents: MockChangelogRecord[];
}

function createMockDb(): { db: D1DatabaseLike; state: MockDbState } {
  const state: MockDbState = {
    publishers: [],
    publisherTokens: [],
    publisherChallenges: [],
    providerAttestations: [],
    contractDeprecations: [],
    yankedRevisions: [],
    rateLimits: [],
    catalogItems: [],
    catalogFtsChunks: new Set<string>(),
    contractRevisions: [],
    changelogEvents: [],
  };

  const execute = (sqlRaw: string, args: unknown[]): { rows: Record<string, unknown>[] } => {
    const sql = sqlRaw.replace(/\s+/g, ' ').trim();

    if (sql.startsWith('SELECT window_start, req_count FROM rate_limits WHERE rate_key = ?')) {
      const key = String(args[0]);
      const found = state.rateLimits.find((r) => r.rate_key === key);
      return { rows: found ? [{ window_start: found.window_start, req_count: found.req_count }] : [] };
    }
    if (sql.startsWith('INSERT INTO rate_limits')) {
      const key = String(args[0]);
      const win = Number(args[1]);
      const existing = state.rateLimits.find((r) => r.rate_key === key);
      if (existing) {
        existing.window_start = win;
        existing.req_count = 1;
      } else {
        state.rateLimits.push({ rate_key: key, window_start: win, req_count: 1 });
      }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE rate_limits SET req_count = ? WHERE rate_key = ?')) {
      const count = Number(args[0]);
      const key = String(args[1]);
      const existing = state.rateLimits.find((r) => r.rate_key === key);
      if (existing) existing.req_count = count;
      return { rows: [] };
    }

    if (sql.includes('FROM publisher_tokens pt JOIN publishers p')) {
      const hash = String(args[0]);
      const tok = state.publisherTokens.find((t) => t.token_sha256 === hash);
      if (!tok) return { rows: [] };
      const pub = state.publishers.find((p) => p.id === tok.publisher_id);
      if (!pub) return { rows: [] };
      return {
        rows: [
          {
            token_id: tok.id,
            publisher_id: tok.publisher_id,
            scopes_json: tok.scopes_json,
            expires_at: tok.expires_at,
            revoked_at: tok.revoked_at,
            handle: pub.handle,
            allowed_prefixes_json: pub.allowed_prefixes_json,
            trust: pub.trust,
          },
        ],
      };
    }

    if (sql.startsWith('SELECT id, handle, allowed_prefixes_json, trust FROM publishers WHERE token_sha256 = ?')) {
      const hash = String(args[0]);
      const pub = state.publishers.find((p) => p.token_sha256 === hash);
      return { rows: pub ? [{ ...pub }] : [] };
    }
    if (sql.startsWith('SELECT id, handle, allowed_prefixes_json, trust FROM publishers WHERE handle = ?')) {
      const handle = String(args[0]);
      const pub = state.publishers.find((p) => p.handle === handle);
      return { rows: pub ? [{ ...pub }] : [] };
    }
    if (sql.startsWith('SELECT id, handle, allowed_prefixes_json, trust FROM publishers WHERE id = ?')) {
      const id = String(args[0]);
      const pub = state.publishers.find((p) => p.id === id);
      return { rows: pub ? [{ ...pub }] : [] };
    }
    if (sql.startsWith('INSERT INTO publishers')) {
      state.publishers.push({
        id: String(args[0]),
        handle: String(args[1]),
        token_sha256: String(args[2]),
        allowed_prefixes_json: String(args[3]),
        trust: String(args[4]),
        created_at: String(args[5]),
      });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE publishers SET allowed_prefixes_json = ?, trust = ? WHERE id = ?')) {
      const pub = state.publishers.find((p) => p.id === String(args[2]));
      if (pub) {
        pub.allowed_prefixes_json = String(args[0]);
        pub.trust = String(args[1]);
      }
      return { rows: [] };
    }

    if (sql.startsWith('INSERT INTO publisher_tokens')) {
      state.publisherTokens.push({
        id: String(args[0]),
        publisher_id: String(args[1]),
        label: String(args[2]),
        token_sha256: String(args[3]),
        scopes_json: String(args[4]),
        expires_at: args[5] === null ? null : String(args[5]),
        revoked_at: null,
        created_at: String(args[6]),
      });
      return { rows: [] };
    }
    if (sql.startsWith('SELECT id, label, scopes_json, expires_at, revoked_at, created_at FROM publisher_tokens')) {
      const pubId = String(args[0]);
      const rows = state.publisherTokens
        .filter((t) => t.publisher_id === pubId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((t) => ({ ...t }));
      return { rows };
    }
    if (sql.startsWith('SELECT id, publisher_id, revoked_at FROM publisher_tokens WHERE id = ?')) {
      const id = String(args[0]);
      const found = state.publisherTokens.find((t) => t.id === id);
      return {
        rows: found ? [{ id: found.id, publisher_id: found.publisher_id, revoked_at: found.revoked_at }] : [],
      };
    }
    if (sql.startsWith('UPDATE publisher_tokens SET revoked_at = ? WHERE id = ?')) {
      const found = state.publisherTokens.find((t) => t.id === String(args[1]));
      if (found) found.revoked_at = String(args[0]);
      return { rows: [] };
    }

    if (sql.startsWith('INSERT INTO publisher_challenges')) {
      state.publisherChallenges.push({
        id: String(args[0]),
        publisher_id: String(args[1]),
        challenge_type: String(args[2]),
        target: String(args[3]),
        challenge_token: String(args[4]),
        status: 'pending',
        expires_at: String(args[5]),
        verified_at: null,
        created_at: String(args[6]),
      });
      return { rows: [] };
    }
    if (sql.startsWith('SELECT * FROM publisher_challenges WHERE id = ? AND publisher_id = ?')) {
      const found = state.publisherChallenges.find(
        (c) => c.id === String(args[0]) && c.publisher_id === String(args[1]),
      );
      return { rows: found ? [{ ...found }] : [] };
    }
    if (sql.startsWith("SELECT * FROM publisher_challenges WHERE target = ? AND publisher_id = ? AND status = 'pending'")) {
      const found = [...state.publisherChallenges]
        .filter((c) => c.target === String(args[0]) && c.publisher_id === String(args[1]) && c.status === 'pending')
        .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      return { rows: found ? [{ ...found }] : [] };
    }
    if (sql.startsWith("UPDATE publisher_challenges SET status = 'expired' WHERE id = ?")) {
      const found = state.publisherChallenges.find((c) => c.id === String(args[0]));
      if (found) found.status = 'expired';
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE publisher_challenges SET status = 'verified', verified_at = ? WHERE id = ?")) {
      const found = state.publisherChallenges.find((c) => c.id === String(args[1]));
      if (found) {
        found.status = 'verified';
        found.verified_at = String(args[0]);
      }
      return { rows: [] };
    }

    if (sql.startsWith("SELECT chunk_id, r2_key FROM catalog_items WHERE kind = 'contract' AND item_id = ?")) {
      const item = state.catalogItems.find((c) => c.kind === 'contract' && c.item_id === String(args[0]));
      return { rows: item ? [{ chunk_id: item.chunk_id, r2_key: item.r2_key }] : [] };
    }
    if (sql.startsWith("SELECT chunk_id FROM catalog_items WHERE kind = 'contract' AND item_id = ?")) {
      const item = state.catalogItems.find((c) => c.kind === 'contract' && c.item_id === String(args[0]));
      return { rows: item ? [{ chunk_id: item.chunk_id }] : [] };
    }
    if (sql.startsWith("UPDATE catalog_items SET status = 'deprecated', updated_at = ? WHERE kind = 'contract' AND item_id = ?")) {
      for (const item of state.catalogItems) {
        if (item.kind === 'contract' && item.item_id === String(args[1])) {
          item.status = 'deprecated';
          item.updated_at = String(args[0]);
        }
      }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE catalog_items SET revision = ?, status = ?, sha256 = ?, updated_at = ?')) {
      for (const item of state.catalogItems) {
        if (item.kind === 'contract' && item.item_id === String(args[4])) {
          item.revision = String(args[0]);
          item.status = String(args[1]);
          item.sha256 = String(args[2]);
          item.updated_at = String(args[3]);
        }
      }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE catalog_items SET revision = ?, status = ?, sha256 = COALESCE')) {
      for (const item of state.catalogItems) {
        if (item.kind === 'tck' && item.item_id === String(args[4])) {
          item.revision = String(args[0]);
          item.status = String(args[1]);
          if (args[2] !== null && args[2] !== undefined) item.sha256 = String(args[2]);
          item.updated_at = String(args[3]);
        }
      }
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE catalog_items SET status = 'yanked', updated_at = ? WHERE item_id = ?")) {
      for (const item of state.catalogItems) {
        if (item.item_id === String(args[1]) && (item.kind === 'contract' || item.kind === 'tck')) {
          item.status = 'yanked';
          item.updated_at = String(args[0]);
        }
      }
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE catalog_items SET status = 'archived', updated_at = ? WHERE item_id = ?")) {
      for (const item of state.catalogItems) {
        if (item.item_id === String(args[1]) && (item.kind === 'contract' || item.kind === 'tck')) {
          item.status = 'archived';
          item.updated_at = String(args[0]);
        }
      }
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM catalog_fts WHERE chunk_id IN (?, ?)')) {
      state.catalogFtsChunks.delete(String(args[0]));
      state.catalogFtsChunks.delete(String(args[1]));
      return { rows: [] };
    }

    if (sql.startsWith('INSERT INTO contract_deprecations')) {
      const contractId = String(args[0]);
      const existing = state.contractDeprecations.find((d) => d.contract_id === contractId);
      const next: MockDeprecationRecord = {
        contract_id: contractId,
        reason: String(args[1]),
        replacement_id: args[2] === null ? null : String(args[2]),
        actor: String(args[3]),
        deprecated_at: String(args[4]),
      };
      if (existing) Object.assign(existing, next);
      else state.contractDeprecations.push(next);
      return { rows: [] };
    }

    if (sql.startsWith('SELECT * FROM contract_revisions WHERE contract_id = ? AND version = ?')) {
      const found = state.contractRevisions.find(
        (r) => r.contract_id === String(args[0]) && r.version === String(args[1]),
      );
      return { rows: found ? [{ ...found }] : [] };
    }
    if (sql.startsWith('SELECT * FROM contract_revisions WHERE contract_id = ?')) {
      return {
        rows: state.contractRevisions.filter((r) => r.contract_id === String(args[0])).map((r) => ({ ...r })),
      };
    }
    if (sql.startsWith('INSERT INTO yanked_revisions')) {
      const existing = state.yankedRevisions.find(
        (y) => y.contract_id === String(args[0]) && y.version === String(args[1]),
      );
      const next: MockYankedRecord = {
        contract_id: String(args[0]),
        version: String(args[1]),
        reason: String(args[2]),
        actor: String(args[3]),
        yanked_at: String(args[4]),
      };
      if (existing) Object.assign(existing, next);
      else state.yankedRevisions.push(next);
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE contract_revisions SET status = 'yanked' WHERE contract_id = ? AND version = ?")) {
      const found = state.contractRevisions.find(
        (r) => r.contract_id === String(args[0]) && r.version === String(args[1]),
      );
      if (found) found.status = 'yanked';
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE contract_revisions SET status = 'archived' WHERE contract_id = ?")) {
      for (const r of state.contractRevisions) {
        if (r.contract_id === String(args[0])) r.status = 'archived';
      }
      return { rows: [] };
    }

    if (sql.startsWith('SELECT id, publisher_handle FROM provider_attestations')) {
      const found = state.providerAttestations.find(
        (p) =>
          p.provider_id === String(args[0]) &&
          p.contract_id === String(args[1]) &&
          p.contract_version === String(args[2]) &&
          p.plugin_version === String(args[3]),
      );
      return { rows: found ? [{ id: found.id, publisher_handle: found.publisher_handle }] : [] };
    }
    if (sql.startsWith('INSERT INTO provider_attestations')) {
      const next: ProviderAttestationRow = {
        id: String(args[0]),
        provider_id: String(args[1]),
        contract_id: String(args[2]),
        contract_version: String(args[3]),
        plugin_name: String(args[4]),
        plugin_version: String(args[5]),
        repository_url: args[6] === null ? null : String(args[6]),
        marketplace: args[7] === null ? null : String(args[7]),
        tck_passed: Number(args[8]),
        tck_checks_passed: Number(args[9]),
        tck_checks_total: Number(args[10]),
        tck_sha256: args[11] === null ? null : String(args[11]),
        publisher_handle: args[12] === null ? null : String(args[12]),
        trust: String(args[13]),
        summary: args[14] === null ? null : String(args[14]),
        created_at: String(args[15]),
        updated_at: String(args[16]),
      };
      const existing = state.providerAttestations.find(
        (p) =>
          p.provider_id === next.provider_id &&
          p.contract_id === next.contract_id &&
          p.contract_version === next.contract_version &&
          p.plugin_version === next.plugin_version,
      );
      if (existing) {
        existing.plugin_name = next.plugin_name;
        existing.repository_url = next.repository_url;
        existing.marketplace = next.marketplace;
        existing.tck_passed = next.tck_passed;
        existing.tck_checks_passed = next.tck_checks_passed;
        existing.tck_checks_total = next.tck_checks_total;
        existing.tck_sha256 = next.tck_sha256;
        existing.publisher_handle = next.publisher_handle;
        existing.trust = next.trust;
        existing.summary = next.summary;
        existing.updated_at = next.updated_at;
      } else {
        state.providerAttestations.push(next);
      }
      return { rows: [] };
    }
    if (sql.startsWith('SELECT * FROM provider_attestations')) {
      let rows = [...state.providerAttestations];
      let argIdx = 0;
      if (sql.includes('contract_id = ?')) {
        const val = String(args[argIdx++]);
        rows = rows.filter((r) => r.contract_id === val);
      }
      if (sql.includes('trust = ?')) {
        const val = String(args[argIdx++]);
        rows = rows.filter((r) => r.trust === val);
      }
      if (sql.includes('provider_id = ?')) {
        const val = String(args[argIdx++]);
        rows = rows.filter((r) => r.provider_id === val);
      }
      if (sql.includes('tck_passed = 1')) {
        rows = rows.filter((r) => r.tck_passed === 1);
      } else if (sql.includes('tck_passed = 0')) {
        rows = rows.filter((r) => r.tck_passed === 0);
      }
      rows.sort((a, b) => b.tck_passed - a.tck_passed || b.updated_at.localeCompare(a.updated_at));
      return { rows: rows.map((r) => ({ ...r })) };
    }

    if (sql.startsWith('INSERT INTO changelog_events')) {
      state.changelogEvents.push({
        id: String(args[0]),
        event_type: String(args[1]),
        contract_id: args[2] === null ? null : String(args[2]),
        version: args[3] === null ? null : String(args[3]),
        trust: args[4] === null ? null : String(args[4]),
        summary: String(args[5]),
        actor: args[6] === null ? null : String(args[6]),
        created_at: String(args[7]),
      });
      return { rows: [] };
    }

    if (/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS /.test(sql)) return { rows: [] };
    if (sql.startsWith('SELECT kind, COUNT(*) AS cnt FROM catalog_items')) return { rows: [] };
    if (sql.startsWith('SELECT COUNT(*) AS cnt FROM federated_domains')) return { rows: [{ cnt: 0 }] };
    throw new Error(`Unhandled mock SQL query: ${sql}`);
  };

  class MockStmt implements D1PreparedStatementLike {
    private readonly sql: string;
    private readonly args: unknown[];

    constructor(sql: string, args: unknown[] = []) {
      this.sql = sql;
      this.args = args;
    }

    bind(...values: unknown[]): D1PreparedStatementLike {
      return new MockStmt(this.sql, values);
    }

    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const res = execute(this.sql, this.args);
      const row = res.rows[0];
      if (!row) return null;
      if (colName) return (row[colName] as T) ?? null;
      return row as T;
    }

    async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
      const res = execute(this.sql, this.args);
      return { results: res.rows as T[], success: true };
    }

    async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
      const res = execute(this.sql, this.args);
      return { results: res.rows as T[], success: true };
    }
  }

  const db: D1DatabaseLike = {
    prepare(query: string): D1PreparedStatementLike {
      return new MockStmt(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatementLike[]): Promise<D1ResultLike<T>[]> {
      const out: D1ResultLike<T>[] = [];
      for (const stmt of statements) {
        out.push(await stmt.run<T>());
      }
      return out;
    },
  };

  return { db, state };
}

function createMockEnv(): {
  env: WorkerEnv;
  state: MockDbState;
  r2: Map<string, string>;
  deletedVectorIds: string[];
} {
  const { db, state } = createMockDb();
  const r2 = new Map<string, string>();
  const deletedVectorIds: string[] = [];

  const artifacts: R2BucketLike = {
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const val = r2.get(key);
      if (val === undefined) return null;
      return {
        async text(): Promise<string> {
          return val;
        },
      };
    },
    async put(key: string, value: string | ArrayBuffer | ArrayBufferView | ReadableStream<Uint8Array> | Blob | null): Promise<void> {
      r2.set(key, typeof value === 'string' ? value : String(value));
    },
    async delete(keys: string | string[]): Promise<void> {
      for (const k of Array.isArray(keys) ? keys : [keys]) {
        r2.delete(k);
      }
    },
  };

  const vectors: VectorizeIndexLike = {
    async query() {
      return { matches: [] };
    },
    async upsert() {
      return {};
    },
    async deleteByIds(ids: string[]) {
      deletedVectorIds.push(...ids);
      return { ids };
    },
  };

  const env: WorkerEnv = {
    ASSETS: {
      async fetch() {
        return new Response('ok');
      },
    },
    DB: db,
    ARTIFACTS: artifacts,
    VECTORS: vectors,
    AI: {
      async run() {
        return { data: [] };
      },
    },
    REGISTRY_ADMIN_TOKEN: 'super-secret-admin-token',
    REGISTRY_BASE_URL: 'https://harness-spi.helms.ai',
  };

  return { env, state, r2, deletedVectorIds };
}

describe('Static guide routing', () => {
  it.each(['a', 'b', 'c'])('passes range requests for film %s to static assets without querying the registry', async (key) => {
    const { env } = createMockEnv();
    const request = new Request('https://harness-spi.helms.ai/identity/console/' + key + '.mp4', {
      headers: { Range: 'bytes=0-3' },
    });
    const partial = new Response(new Uint8Array([0, 0, 0, 32]), {
      status: 206,
      headers: { 'Content-Type': 'video/mp4', 'Content-Range': 'bytes 0-3/128' },
    });
    const assets = vi.spyOn(env.ASSETS, 'fetch').mockResolvedValueOnce(partial);
    const db = vi.spyOn(env.DB, 'prepare');
    const response = await worker.fetch(request, env);
    expect(assets).toHaveBeenCalledWith(request);
    expect(response).toBe(partial);
    expect(response.headers.get('Content-Range')).toBe('bytes 0-3/128');
    expect(db).not.toHaveBeenCalled();
  });

  it.each(['/llms.txt', '/llms-full.txt', '/registry', '/docs.json', '/identity/stories/motion.js', '/identity/stories/a.webp'])('keeps %s independent of live records', async (path) => {
    const { env } = createMockEnv();
    const assets = vi.spyOn(env.ASSETS, 'fetch');
    const db = vi.spyOn(env.DB, 'prepare');
    const request = new Request('https://harness-spi.helms.ai' + path);
    const response = await worker.fetch(request, env);
    expect(await response.text()).toBe('ok');
    expect(assets).toHaveBeenCalledWith(request);
    expect(db).not.toHaveBeenCalled();
  });
});

function toBase64Url(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

describe('worker validation: lintContractServer, checkBreakingChangesDeep, selectLatestFloatingVersion', () => {
  const baseContract = (): Record<string, unknown> => ({
    id: '@acme/widget@1',
    name: 'Widget Provider',
    version: '1.0.0',
    status: 'stable',
    cardinality: 'singleton',
    failMode: 'fail-open',
    summary: 'Widget provider contract for testing validation and diffing.',
    models: {
      FilterInput: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          format: { type: 'string', enum: ['json', 'yaml'] },
        },
      },
      VerdictEnum: {
        kind: 'closed-enum',
        type: 'string',
        enum: ['ok', 'warn'],
      },
    },
    $defs: {
      TagList: {
        type: 'array',
        items: { type: 'string' },
      },
    },
    operations: {
      inspect: {
        required: true,
        inputSchema: {
          type: 'object',
          required: ['filter'],
          properties: {
            filter: { $ref: '#/models/FilterInput' },
            tags: { $ref: '#/$defs/TagList' },
          },
        },
        outputSchema: {
          type: 'object',
          required: ['verdict'],
          properties: {
            verdict: { $ref: '#/models/VerdictEnum' },
          },
        },
      },
    },
    events: [
      {
        type: 'widget.updated',
        payload: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string' } },
        },
      },
    ],
  });

  const baseTck = (): Record<string, unknown> => ({
    contract: '@acme/widget@1',
    version: '1.0.0',
    checks: [
      { id: 'inspect-ok', op: 'inspect', expectOk: true },
      { id: 'unknown-op', op: '__nonexistent__', expectOk: false, expectErrorCode: 'UNSUPPORTED_OP' },
    ],
  });

  it('validates a compliant stable contract with models, $defs, and companion TCK', () => {
    const res = lintContractServer(baseContract(), baseTck());
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rejects broken refs, empty enums, missing stable TCK, and oversized contracts', () => {
    const bad = baseContract();
    (bad.models as Record<string, unknown>).EmptyEnum = { kind: 'closed-enum', type: 'string', enum: [] };
    ((bad.operations as Record<string, Record<string, unknown>>).inspect!.inputSchema as Record<string, Record<string, unknown>>).properties!.missing = {
      $ref: '#/models/DoesNotExist',
    };
    const res1 = lintContractServer(bad, null);
    expect(res1.ok).toBe(false);
    expect(res1.errors.some((e) => e.includes('EmptyEnum'))).toBe(true);
    expect(res1.errors.some((e) => e.includes('DoesNotExist'))).toBe(true);
    expect(res1.errors.some((e) => e.includes('Stable contracts require a companion TCK'))).toBe(true);

    const badTck = { contract: '@acme/widget@1', version: '1.0.1', checks: [{ id: 'x', op: 'other', expectOk: true }] };
    const res2 = lintContractServer(baseContract(), badTck);
    expect(res2.ok).toBe(false);
    expect(res2.errors.some((e) => e.includes('TCK version'))).toBe(true);
    expect(res2.errors.some((e) => e.includes('Required operation "inspect"'))).toBe(true);
    expect(res2.errors.some((e) => e.includes('UNSUPPORTED_OP'))).toBe(true);

    const huge = baseContract();
    huge.description = 'x'.repeat(MAX_CONTRACT_BYTES + 100);
    const res3 = lintContractServer(huge, baseTck());
    expect(res3.ok).toBe(false);
    expect(res3.errors.some((e) => e.includes('exceeds maximum'))).toBe(true);
  });

  it('detects deep recursive breaking changes across $ref, enums, additionalProperties, outputs, events, and cycles', () => {
    const oldC = baseContract();
    const newC = baseContract();

    // Input regressions via $ref: add nested required field, remove enum value, tighten additionalProperties
    const newFilter = (newC.models as Record<string, Record<string, unknown>>).FilterInput!;
    (newFilter.required as string[]).push('tenantId');
    ((newFilter.properties as Record<string, Record<string, unknown>>).format!).enum = ['json'];
    newFilter.additionalProperties = false;

    // Output regression via closed-enum $ref: unexpected output variant added
    ((newC.models as Record<string, Record<string, unknown>>).VerdictEnum!).enum = ['ok', 'warn', 'fail'];

    // Event payload regression: removed required field
    ((newC.events as Array<Record<string, Record<string, unknown>>>)[0]!.payload!).required = [];

    const breaking = checkBreakingChangesDeep(oldC, newC);
    expect(breaking.some((b) => b.includes('tenantId'))).toBe(true);
    expect(breaking.some((b) => b.includes('removed input enum value'))).toBe(true);
    expect(breaking.some((b) => b.includes('additionalProperties tightened'))).toBe(true);
    expect(breaking.some((b) => b.includes('added unexpected output enum value'))).toBe(true);
    expect(breaking.some((b) => b.includes('events.widget.updated.payload') && b.includes('removed required output field'))).toBe(true);

    // Cyclic $ref models should not infinite-loop
    const cyclicOld: Record<string, unknown> = {
      cardinality: 'singleton',
      failMode: 'fail-open',
      models: {
        Node: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string' }, child: { $ref: '#/models/Node' } },
        },
      },
      operations: {
        walk: {
          required: true,
          inputSchema: { $ref: '#/models/Node' },
          outputSchema: { $ref: '#/models/Node' },
        },
      },
    };
    const cyclicNew = JSON.parse(JSON.stringify(cyclicOld)) as Record<string, unknown>;
    expect(checkBreakingChangesDeep(cyclicOld, cyclicNew)).toEqual([]);
  });

  it('selectLatestFloatingVersion skips yanked/archived and prefers highest stable over prereleases and backports', () => {
    expect(
      selectLatestFloatingVersion([
        { version: '1.0.2', status: 'stable' },
        { version: '1.2.0', status: 'stable' },
        { version: '1.3.0-alpha.1', status: 'experimental' },
        { version: '1.2.5', status: 'yanked' },
      ]),
    ).toBe('1.2.0');

    expect(
      selectLatestFloatingVersion([
        { version: '1.3.0-alpha.1', status: 'experimental' },
        { version: '1.3.0-beta.2', status: 'experimental' },
      ]),
    ).toBe('1.3.0-beta.2');

    expect(
      selectLatestFloatingVersion([
        { version: '1.0.0', status: 'yanked' },
        { version: '1.0.1', status: 'archived' },
      ]),
    ).toBeNull();
  });
});

describe('worker auth: GitHub PAT, OIDC RS256, tokens, rate limit, and domain verification', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers via GitHub PAT, enforces handle match, and supports scoped token create/list/revoke', async () => {
    const { env } = createMockEnv();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === 'https://api.github.com/user') {
        return new Response(JSON.stringify({ login: 'octocat' }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const mismatchResp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle: 'someone-else', githubToken: 'ghp_123' }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/register'),
    );
    expect(mismatchResp?.status).toBe(403);

    const regResp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle: '@octocat', githubToken: 'ghp_123', label: 'ci-primary' }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/register'),
    );
    expect(regResp?.status).toBe(201);
    const regJson = (await regResp!.json()) as { token: string; tokenId: string; allowedPrefixes: string[] };
    expect(regJson.token.startsWith('hspi_')).toBe(true);
    expect(regJson.allowedPrefixes).toContain('@octocat/');

    const authOk = await authenticatePublisher(
      new Request('https://registry.test/api/v0.1/publish', {
        headers: { authorization: `Bearer ${regJson.token}` },
      }),
      env,
    );
    expect(authOk.ok).toBe(true);
    if (authOk.ok) {
      expect(authOk.handle).toBe('octocat');
      expect(authOk.allowedPrefixes).toContain('@octocat/');
    }

    // Mint a narrowed token
    const mintResp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/tokens', {
        method: 'POST',
        headers: { authorization: `Bearer ${regJson.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'publish-only', scopes: ['publish'], expiresInDays: 7 }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/tokens'),
    );
    expect(mintResp?.status).toBe(201);
    const mintJson = (await mintResp!.json()) as { token: string; tokenId: string; scopes: string[] };
    expect(mintJson.scopes).toEqual(['publish']);

    // Narrowed token cannot mint a token with unheld 'yank' scope
    const escalateResp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/tokens', {
        method: 'POST',
        headers: { authorization: `Bearer ${mintJson.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'bad', scopes: ['yank'] }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/tokens'),
    );
    expect(escalateResp?.status).toBe(403);

    // List tokens (never leaks token_sha256)
    const listResp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/tokens', {
        method: 'GET',
        headers: { authorization: `Bearer ${regJson.token}` },
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/tokens'),
    );
    expect(listResp?.status).toBe(200);
    const listJson = (await listResp!.json()) as { tokens: Array<{ id: string; active: boolean }> };
    expect(listJson.tokens.length).toBe(2);

    // Revoke narrowed token and confirm auth rejects it
    const delResp = await handleAuthRoute(
      new Request(`https://registry.test/api/v0.1/auth/tokens/${mintJson.tokenId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${regJson.token}` },
      }),
      env,
      new URL(`https://registry.test/api/v0.1/auth/tokens/${mintJson.tokenId}`),
    );
    expect(delResp?.status).toBe(200);

    const revokedAuth = await authenticatePublisher(
      new Request('https://registry.test/api/v0.1/publish', {
        headers: { authorization: `Bearer ${mintJson.token}` },
      }),
      env,
    );
    expect(revokedAuth.ok).toBe(false);
  });

  it('verifies GitHub Actions OIDC JWT with WebCrypto RS256 against JWKS', async () => {
    const { env } = createMockEnv();
    const keypair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    if (!('publicKey' in keypair)) throw new Error('Expected an RSA key pair');
    const pubJwk = (await crypto.subtle.exportKey('jwk', keypair.publicKey)) as JsonWebKey & { kid?: string };
    const kid = 'gh-actions-key-1';

    const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));
    const payload = toBase64Url(
      JSON.stringify({
        iss: 'https://token.actions.githubusercontent.com',
        aud: 'https://harness-spi.helms.ai',
        exp: Math.floor(Date.now() / 1000) + 300,
        repository_owner: 'acme-labs',
        repository: 'acme-labs/spi-contracts',
      }),
    );
    const sigBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keypair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`),
    );
    const oidcJwt = `${header}.${payload}.${toBase64Url(new Uint8Array(sigBuf))}`;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === 'https://token.actions.githubusercontent.com/.well-known/jwks') {
        return new Response(JSON.stringify({ keys: [{ ...pubJwk, kid, kty: 'RSA', alg: 'RS256', use: 'sig' }] }), {
          status: 200,
        });
      }
      return new Response('not found', { status: 404 });
    });

    const resp = await handleAuthRoute(
      new Request('https://harness-spi.helms.ai/api/v0.1/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ oidcToken: oidcJwt }),
      }),
      env,
      new URL('https://harness-spi.helms.ai/api/v0.1/auth/register'),
    );
    expect(resp?.status).toBe(201);
    const json = (await resp!.json()) as { handle: string; token: string; allowedPrefixes: string[] };
    expect(json.handle).toBe('acme-labs');
    expect(json.token.startsWith('hspi_')).toBe(true);
    expect(json.allowedPrefixes).toContain('@acme-labs/');
  });

  it('limits reviewed publishing to the configured repository, event, ref, audience and workflow', async () => {
    const { env } = createMockEnv();
    const keypair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
    if (!('publicKey' in keypair)) throw new Error('Expected an RSA key pair');
    const pubJwk = (await crypto.subtle.exportKey('jwk', keypair.publicKey)) as JsonWebKey & { kid?: string };
    const kid = 'gh-actions-key-1';

    const header = toBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid }));

    const host = 'https://harness-spi.helms.ai';
    const repo = 'Helms-AI/harness-spi-community';
    const config = { ...env, REGISTRY_BASE_URL: host, CONTRIBUTION_REPOSITORY: repo,
      CONTRIBUTION_REPOSITORY_ID: '123', CONTRIBUTION_NAMESPACE: '@helms-ai/community-' };
    const manifest = await worker.fetch(new Request(host + '/.well-known/harness-spi.json'), config);
    expect(await manifest.json()).toMatchObject({ contributions: { namespace: config.CONTRIBUTION_NAMESPACE } });
    const claims = { iss: 'https://token.actions.githubusercontent.com', aud: host + '/community',
      exp: Math.floor(Date.now() / 1000) + 300, repository_owner: 'Helms-AI', repository: repo,
      repository_id: '123', ref: 'refs/heads/main', event_name: 'push',
      workflow_ref: repo + '/.github/workflows/publish.yml@refs/heads/main' };
    const sign = async (override: Partial<typeof claims>): Promise<Request> => {
      const data = header + '.' + toBase64Url(JSON.stringify({ ...claims, ...override }));
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keypair.privateKey, new TextEncoder().encode(data));
      return new Request(host + '/api/v0.1/publish?check=workflow', { method: 'POST',
        headers: { 'X-Registry-Workflow': data + '.' + toBase64Url(new Uint8Array(signature)) } });
    };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ keys: [{ ...pubJwk, kid }] }));
    const check = await worker.fetch(await sign({}), config);
    expect(await check.json()).toMatchObject({ ok: true, trust: 'community', namespace: config.CONTRIBUTION_NAMESPACE });
    for (const change of [{ repository_id: '321' }, { event_name: 'pull_request' }, { ref: 'refs/heads/test' },
      { workflow_ref: 'other' }, { aud: host }, { repository: 'Other/clone' }]) {
      expect((await worker.fetch(await sign(change), config)).status).toBe(401);
    }
    const signed = await sign({});
    const publish = new Request(host + '/api/v0.1/publish', { headers: signed.headers, method: 'POST',
      body: JSON.stringify({ contract: { id: '@helms-ai/community-demo@1' } }) });
    expect((await worker.fetch(publish, config)).status).toBe(403);
  });

  it('verifies domain ownership via well-known and dns-txt and enforces rate limits', async () => {
    const { env, state } = createMockEnv();
    const rawToken = 'hspi_test_domain_owner';
    const tokenHash = await sha256Hex(rawToken);
    state.publishers.push({
      id: 'pub-1',
      handle: 'acme',
      token_sha256: 'unused',
      allowed_prefixes_json: JSON.stringify(['@acme/']),
      trust: 'community',
      created_at: new Date().toISOString(),
    });
    state.publisherTokens.push({
      id: 'tok-1',
      publisher_id: 'pub-1',
      label: 'default',
      token_sha256: tokenHash,
      scopes_json: JSON.stringify(['publish', 'domain']),
      expires_at: null,
      revoked_at: null,
      created_at: new Date().toISOString(),
    });

    // Well-known challenge
    const ch1Resp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/domain/challenge', {
        method: 'POST',
        headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ domain: 'acme.dev', method: 'well-known' }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/domain/challenge'),
    );
    expect(ch1Resp?.status).toBe(201);
    const ch1 = (await ch1Resp!.json()) as { challengeId: string; token: string };

    // DNS TXT challenge
    const ch2Resp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/domain/challenge', {
        method: 'POST',
        headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ domain: 'corp.acme.dev', method: 'dns-txt' }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/domain/challenge'),
    );
    expect(ch2Resp?.status).toBe(201);
    const ch2 = (await ch2Resp!.json()) as { challengeId: string; token: string };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr === 'https://acme.dev/.well-known/harness-spi-verify.txt') {
        return new Response(`${ch1.token}\n`, { status: 200 });
      }
      if (urlStr === 'https://cloudflare-dns.com/dns-query?name=_harness-spi.corp.acme.dev&type=TXT') {
        return new Response(JSON.stringify({ Answer: [{ type: 16, data: `"${ch2.token}"` }] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const v1Resp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/domain/verify', {
        method: 'POST',
        headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ challengeId: ch1.challengeId }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/domain/verify'),
    );
    expect(v1Resp?.status).toBe(200);
    const v1 = (await v1Resp!.json()) as { trust: string; allowedPrefixes: string[] };
    expect(v1.trust).toBe('verified');
    expect(v1.allowedPrefixes).toContain('acme.dev/');

    const v2Resp = await handleAuthRoute(
      new Request('https://registry.test/api/v0.1/auth/domain/verify', {
        method: 'POST',
        headers: { authorization: `Bearer ${rawToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ challengeId: ch2.challengeId }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/auth/domain/verify'),
    );
    expect(v2Resp?.status).toBe(200);
    const v2 = (await v2Resp!.json()) as { allowedPrefixes: string[] };
    expect(v2.allowedPrefixes).toContain('corp.acme.dev/');

    // Rate limit enforcement
    expect((await checkRateLimit(env, 'rl-test', 2, 60)).ok).toBe(true);
    expect((await checkRateLimit(env, 'rl-test', 2, 60)).ok).toBe(true);
    expect((await checkRateLimit(env, 'rl-test', 2, 60)).ok).toBe(false);
  });
});

describe('worker lifecycle: deprecate, yank, archive/delete, and provider attestations', () => {
  it('deprecates, yanks with floating latest recomputation, archives with vector deletion, and manages providers', async () => {
    const { env, state, r2, deletedVectorIds } = createMockEnv();
    const contractId = '@acme/widget@1';
    const slug = '@acme__widget@1';

    state.catalogItems.push({
      chunk_id: `contract:${contractId}`,
      kind: 'contract',
      item_id: contractId,
      namespace: 'org',
      owner: '@acme',
      revision: '1.2.0',
      status: 'stable',
      trust: 'community',
      cardinality: 'singleton',
      fail_mode: 'fail-open',
      title: 'Widget',
      summary: 'Widget contract',
      url_path: `/v0.1/contracts/${slug}.json`,
      r2_key: `v0.1/contracts/${slug}.json`,
      sha256: 'sha-120',
      estimated_tokens: 100,
      transports_json: '["exec"]',
      languages_json: '[]',
      features_json: '[]',
      tags_json: '[]',
      synonyms_json: '[]',
      search_text: 'widget',
      source_domain: null,
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    state.catalogFtsChunks.add(`contract:${contractId}`);

    const c110 = JSON.stringify({ id: contractId, version: '1.1.0', name: 'Widget' });
    const c120 = JSON.stringify({ id: contractId, version: '1.2.0', name: 'Widget' });
    const c130Pre = JSON.stringify({ id: contractId, version: '1.3.0-rc.1', name: 'Widget' });
    r2.set(`contracts/${slug}/1.1.0/contract.json`, c110);
    r2.set(`contracts/${slug}/1.2.0/contract.json`, c120);
    r2.set(`contracts/${slug}/1.3.0-rc.1/contract.json`, c130Pre);
    r2.set(`v0.1/contracts/${slug}.json`, c120);

    state.contractRevisions.push(
      {
        contract_id: contractId,
        version: '1.1.0',
        r2_contract_key: `contracts/${slug}/1.1.0/contract.json`,
        r2_tck_key: null,
        contract_sha256: await sha256Hex(c110),
        tck_sha256: null,
        publisher: 'acme',
        trust: 'community',
        status: 'stable',
        published_at: '2026-12-01T00:00:00.000Z',
      },
      {
        contract_id: contractId,
        version: '1.2.0',
        r2_contract_key: `contracts/${slug}/1.2.0/contract.json`,
        r2_tck_key: null,
        contract_sha256: await sha256Hex(c120),
        tck_sha256: null,
        publisher: 'acme',
        trust: 'community',
        status: 'stable',
        published_at: '2026-12-02T00:00:00.000Z',
      },
      {
        contract_id: contractId,
        version: '1.3.0-rc.1',
        r2_contract_key: `contracts/${slug}/1.3.0-rc.1/contract.json`,
        r2_tck_key: null,
        contract_sha256: await sha256Hex(c130Pre),
        tck_sha256: null,
        publisher: 'acme',
        trust: 'community',
        status: 'experimental',
        published_at: '2026-12-03T00:00:00.000Z',
      },
    );

    const authCtx: AuthContext = {
      isAdmin: false,
      publisherId: 'pub-acme',
      handle: 'acme',
      allowedPrefixes: ['@acme/'],
      trust: 'community',
      scopes: ['publish', 'deprecate', 'yank', 'delete', 'provider'],
      tokenId: 'tok-acme',
    };

    // 1. Yank 1.2.0 -> floating latest should roll back to 1.1.0 (not 1.3.0-rc.1!)
    const yankResp = await handleLifecycleRoute(
      new Request(`https://registry.test/api/v0.1/contracts/${encodeURIComponent(slug)}/1.2.0/yank`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Regression in 1.2.0' }),
      }),
      env,
      new URL(`https://registry.test/api/v0.1/contracts/${encodeURIComponent(slug)}/1.2.0/yank`),
      authCtx,
    );
    expect(yankResp?.status).toBe(200);
    const yankJson = (await yankResp!.json()) as { floatingLatest: string | null };
    expect(yankJson.floatingLatest).toBe('1.1.0');
    expect(state.catalogItems[0]?.revision).toBe('1.1.0');
    expect(JSON.parse(r2.get(`v0.1/contracts/${slug}.json`)!).version).toBe('1.1.0');

    // 2. Deprecate contract
    const depResp = await handleLifecycleRoute(
      new Request(`https://registry.test/api/v0.1/contracts/${encodeURIComponent(slug)}/deprecate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Superseded by @acme/widget@2', replacementId: '@acme/widget@2' }),
      }),
      env,
      new URL(`https://registry.test/api/v0.1/contracts/${encodeURIComponent(slug)}/deprecate`),
      authCtx,
    );
    expect(depResp?.status).toBe(200);
    expect(state.catalogItems[0]?.status).toBe('deprecated');
    expect(state.contractDeprecations[0]?.replacement_id).toBe('@acme/widget@2');

    // 3. Provider attestation POST + GET filtering
    const provPost = await handleLifecycleRoute(
      new Request('https://registry.test/api/v0.1/providers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: 'acme-widget-impl',
          contractId,
          contractVersion: '1.1.0',
          pluginName: 'acme-widget-plugin',
          pluginVersion: '0.4.0',
          repositoryUrl: 'https://github.com/acme/widget-plugin',
          marketplace: 'acme/marketplace',
          tckPassed: true,
          tckChecksPassed: 8,
          tckChecksTotal: 8,
          summary: 'Verified widget provider',
        }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/providers'),
      authCtx,
    );
    expect(provPost?.status).toBe(201);

    // Another publisher cannot hijack the same attestation
    const hijackResp = await handleLifecycleRoute(
      new Request('https://registry.test/api/v0.1/providers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          providerId: 'acme-widget-impl',
          contractId,
          contractVersion: '1.1.0',
          pluginName: 'acme-widget-plugin',
          pluginVersion: '0.4.0',
          tckPassed: false,
        }),
      }),
      env,
      new URL('https://registry.test/api/v0.1/providers'),
      { ...authCtx, handle: 'other-user', allowedPrefixes: ['@other-user/'] },
    );
    expect(hijackResp?.status).toBe(403);

    const provList = await handleLifecycleRoute(
      new Request(`https://registry.test/v0.1/providers/index.json?contract=${encodeURIComponent(contractId)}&tckPassed=true`),
      env,
      new URL(`https://registry.test/v0.1/providers/index.json?contract=${encodeURIComponent(contractId)}&tckPassed=true`),
      null,
    );
    expect(provList?.status).toBe(200);
    const provListJson = (await provList!.json()) as { count: number; items: Array<{ providerId: string; tckPassed: boolean }> };
    expect(provListJson.count).toBe(1);
    expect(provListJson.items[0]?.providerId).toBe('acme-widget-impl');
    expect(provListJson.items[0]?.tckPassed).toBe(true);

    // 4. DELETE /api/v0.1/contracts/:slug archives in D1, removes FTS and deletes Vectorize IDs
    const delResp = await handleLifecycleRoute(
      new Request(`https://registry.test/api/v0.1/contracts/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
      env,
      new URL(`https://registry.test/api/v0.1/contracts/${encodeURIComponent(slug)}`),
      authCtx,
    );
    expect(delResp?.status).toBe(200);
    expect(state.catalogItems[0]?.status).toBe('archived');
    expect(state.catalogFtsChunks.has(`contract:${contractId}`)).toBe(false);
    expect(deletedVectorIds).toEqual([`contract:${contractId}`, `tck:${contractId}`]);
  });
});

type PublisherMethod = 'GET' | 'POST' | 'DELETE' | 'PUT';

interface PublisherForm {
  readonly path: string;
  readonly method?: PublisherMethod;
  readonly body?: string;
  readonly identity?: string;
}

async function submitPublisherForm(env: WorkerEnv, form: PublisherForm): Promise<Response> {
  const url = new URL('/api/v0.1/auth/' + form.path, 'https://registry.test');
  const headers = new Headers({ 'content-type': 'application/json' });
  if (form.identity) headers.set('authorization', 'Bearer ' + form.identity);
  const request = new Request(url, {
    method: form.method ?? 'POST', headers,
    ...(form.body === undefined ? {} : { body: form.body }),
  });
  const response = await handleAuthRoute(request, env, url);
  if (!response) throw new Error('Missing form handler for ' + form.path);
  return response;
}

interface PublisherFixture {
  readonly env: WorkerEnv;
  readonly state: MockDbState;
  readonly identity: string;
}

async function publisherFixture(): Promise<PublisherFixture> {
  const { env, state } = createMockEnv();
  const identity = 'publisher-fixture';
  state.publishers.push({
    id: 'p1', handle: 'studio', token_sha256: await sha256Hex(identity),
    trust: '', allowed_prefixes_json: '["@studio/"]', created_at: new Date().toISOString(),
  });
  return { env, state, identity };
}

describe('Registry publisher forms', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(['register', 'domain/challenge', 'domain/verify', 'tokens'])(
    'returns a form error for incomplete JSON in %s', async (path) => {
      const { env, identity } = await publisherFixture();
      const response = await submitPublisherForm(env, { path, body: '{', identity });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, error: 'Invalid JSON body' });
    },
  );

  it.each(['domain/challenge', 'domain/verify', 'tokens'])(
    'asks signed-out visitors to sign in for %s', async (path) => {
      const { env } = createMockEnv();
      const response = await submitPublisherForm(env, { path });
      expect(response.status).toBe(401);
    },
  );

  it('updates one publisher profile without losing its existing namespaces', async () => {
    const { env, state } = createMockEnv();
    const identity = env.REGISTRY_ADMIN_TOKEN!;
    const registration = { path: 'register', identity };
    expect((await submitPublisherForm(env, { ...registration, body: '{}' })).status).toBe(400);
    const first = await submitPublisherForm(env, {
      ...registration, body: JSON.stringify({ handle: 'Studio', allowedPrefixes: ['extras/'], trust: 'verified' }),
    });
    expect(first.status).toBe(201);
    const next = await submitPublisherForm(env, { ...registration, body: JSON.stringify({ handle: '@studio' }) });
    expect(await next.json()).toMatchObject({ handle: 'studio', trust: 'verified', allowedPrefixes: ['@studio/', 'extras/'] });
    expect(state.publishers).toHaveLength(1);
    expect(state.changelogEvents).toHaveLength(1);
  });

  it.each([
    [{ handle: 'invalid name' }, 400],
    [{ handle: 'studio' }, 401],
    [{ githubToken: 'form-fixture' }, 400],
  ] as const)('validates registration input %j before contacting the directory', async (form, status) => {
    const { env } = createMockEnv();
    const remote = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('No directory configured'));
    const result = await submitPublisherForm(env, { path: 'register', body: JSON.stringify(form) });
    expect(result.status).toBe(status);
    expect(remote).not.toHaveBeenCalled();
  });

  it.each([503, 200])('handles an unavailable or incomplete profile response (%i)', async (status) => {
    const { env, state } = createMockEnv();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({}, { status }));
    const response = await submitPublisherForm(env, {
      path: 'register', body: JSON.stringify({ handle: 'studio', githubToken: 'form-fixture' }),
    });
    expect(response.status).toBe(401);
    expect(state.publishers).toHaveLength(0);
  });

  it('shows a blank state for an administrator without a selected publisher', async () => {
    const { env } = createMockEnv();
    const identity = env.REGISTRY_ADMIN_TOKEN!;
    const response = await submitPublisherForm(env, { path: 'tokens', identity, method: 'GET' });
    expect(await response.json()).toEqual({ ok: true, tokens: [] });
    for (const path of ['tokens', 'domain/challenge', 'domain/verify']) {
      expect((await submitPublisherForm(env, { path, identity })).status).toBe(403);
    }
  });

  it('uses defaults for the create form and keeps an expired item visible but inactive', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { env, identity, state } = await publisherFixture();
    const created = await submitPublisherForm(env, {
      path: 'tokens', identity, body: JSON.stringify({ expiresInDays: 1, scopes: [''] }),
    });
    expect(await created.json()).toMatchObject({ label: 'scoped', scopes: ['publish'] });
    vi.setSystemTime(Date.now() + 2 * 86_400_000);
    const list = await submitPublisherForm(env, {
      path: 'tokens?publisherId=p1', identity: env.REGISTRY_ADMIN_TOKEN!, method: 'GET',
    });
    expect(await list.json()).toMatchObject({ tokens: [{ label: 'scoped', active: false }] });
    expect(state.publisherTokens).toHaveLength(1);
  });

  it('supports both list and detail actions and keeps the original retirement date', async () => {
    const { env, identity, state } = await publisherFixture();
    await submitPublisherForm(env, { path: 'tokens', identity, body: '{}' });
    const row = state.publisherTokens[0]!;
    const deletion = { method: 'DELETE', identity, path: 'tokens' } as const;
    for (const field of ['id', 'tokenId']) {
      const response = await submitPublisherForm(env, { ...deletion, body: JSON.stringify({ [field]: row.id }) });
      expect(await response.json()).toMatchObject({ ok: true, revoked: true, tokenId: row.id });
    }
    const original = row.revoked_at;
    expect(original).toBeTruthy();
    const again = await submitPublisherForm(env, { ...deletion, path: 'tokens?id=' + row.id });
    expect(again.status).toBe(200);
    expect(row.revoked_at).toBe(original);
    expect((await submitPublisherForm(env, deletion)).status).toBe(400);
    expect((await submitPublisherForm(env, { ...deletion, body: '{}' })).status).toBe(400);
    expect((await submitPublisherForm(env, { ...deletion, path: 'tokens/removed' })).status).toBe(404);
    expect((await submitPublisherForm(env, { path: 'tokens', identity, method: 'PUT' })).status).toBe(405);
  });

  it('reports incomplete domain forms and missing or expired confirmations', async () => {
    const { env, identity, state } = await publisherFixture();
    const challenge = { path: 'domain/challenge', identity };
    const verify = { path: 'domain/verify', identity };
    const domain = 'studio.example';
    for (const data of [{}, { domain, method: 'email' }]) {
      expect((await submitPublisherForm(env, { ...challenge, body: JSON.stringify(data) })).status).toBe(400);
    }
    expect((await submitPublisherForm(env, { ...verify, body: '{}' })).status).toBe(400);
    const body = JSON.stringify({ domain });
    expect((await submitPublisherForm(env, { ...verify, body })).status).toBe(404);
    const created = await submitPublisherForm(env, { ...challenge, body });
    expect(await created.json()).toMatchObject({ ok: true, domain });
    const record = state.publisherChallenges[0]!;
    expect(record.challenge_type).toBe('well-known');
    record.expires_at = new Date(0).toISOString();
    expect((await submitPublisherForm(env, { ...verify, body })).status).toBe(410);
    expect(record.status).toBe('expired');
  });

  it.each(['well-known', 'dns-txt'])('keeps the %s confirmation pending until the directory responds', async (method) => {
    const { env, identity, state } = await publisherFixture();
    const domain = 'studio.example';
    await submitPublisherForm(env, { path: 'domain/challenge', identity, body: JSON.stringify({ domain, challengeType: method }) });
    const record = state.publisherChallenges[0]!;
    const verify = { path: 'domain/verify', identity, body: JSON.stringify({ challengeId: record.id }) };
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    fetchMock.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(new Response(null, { status: 503 }));
    for (let attempt = 0; attempt < 2; ++attempt) {
      expect((await submitPublisherForm(env, verify)).status).toBe(422);
      expect(record.status).toBe('pending');
    }
    if (method === 'dns-txt') {
      for (const data of [{}, { Answer: [{ type: 16 }, { data: 'unrelated' }] }]) {
        fetchMock.mockResolvedValueOnce(Response.json(data));
        expect((await submitPublisherForm(env, verify)).status).toBe(422);
      }
      fetchMock.mockResolvedValueOnce(Response.json({ Answer: [{ data: record.challenge_token }] }));
    } else {
      fetchMock.mockResolvedValueOnce(new Response(record.challenge_token));
    }
    expect((await submitPublisherForm(env, verify)).status).toBe(200);
    const repeated = await submitPublisherForm(env, verify);
    expect(await repeated.json()).toMatchObject({ alreadyVerified: true, domain });
  });
});
