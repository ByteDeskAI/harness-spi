import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { writeJsonAtomic } from '../lib/paths.mts';
import type { ContractSpecification } from '../lib/types.mts';

export const spec = {
  id: 'local/sample@1', name: 'Sample', version: '1.0.0', spiVersion: '0.2',
  cardinality: 'singleton', failMode: 'fail-open', summary: 'Test contract for local resolution',
  tags: ['local'], supportedTransports: ['static', 'exec'], features: { required: ['read'], optional: ['write'] },
  operations: { read: { required: true, feature: 'read', inputSchema: { type: 'object', required: ['id'],
    properties: { id: { type: 'string' } } }, outputSchema: { type: 'integer' } }, noop: {} },
  events: [{ type: 'sample.read', summary: 'Read', payload: { type: 'number' } }],
} as const satisfies ContractSpecification;
export const suite = { contract: spec.id, version: spec.version, spiVersion: '0.2',
  checks: [{ id: 'basic', op: 'read', title: 'read', params: { id: 'demo' }, expectOk: true },
    { id: 'unknown', op: 'unsupported', title: 'unknown', params: {}, expectOk: false, expectErrorCode: 'UNSUPPORTED_OP' }] };
export const descriptor = { contract: spec.id, contractVersion: spec.version, id: 'demo', spiVersion: '0.2',
  transport: 'static', static: { read: 42 }, features: ['read'] } as const;

interface Sandbox {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
  readonly write: (name: string, content: object) => string;
}
type CatalogBuilder = (outputDirectory: string) => void;

export function sandbox(t: TestContext, buildCatalog?: CatalogBuilder): Sandbox {
  const cwd = mkdtempSync(join(tmpdir(), 'spi-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const catalog = join(cwd, 'catalog');
  buildCatalog?.(catalog);
  const env = { HOME: cwd, HARNESS_SPI_HOME: join(cwd, 'home'), HARNESS_SPI_CATALOG_DIR: catalog };
  return { env, cwd, write: (name, content) => writeJsonAtomic(join(cwd, name), content) };
}
