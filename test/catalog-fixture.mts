import type { BaseObjectArtifact } from '../lib/search-engine.mts';
import type { ContractSpecification, TckSuite } from '../lib/types.mts';

export const CONTRACTS: readonly Partial<ContractSpecification>[] = [
  { id: 'preview@1', version: '1.2.0-beta.1', name: 'Preview', events: [{ type: 'read' }] },
  { id: 'stable@1', version: '1.2.1', name: 'Stable' },
];
export const SCHEMAS = { example: { title: 'Example' } };
export const TCK_SUITES: { readonly [key: string]: TckSuite } = {
  'stable@1': { contract: 'stable@1', summary: 'Unversioned suite', checks: [] },
  'external@1': { contract: 'external@1', summary: 'Externally hosted contract', checks: [] },
};
export function buildBaseObjects(): BaseObjectArtifact[] {
  return [{ id: 'example', name: 'Example' }];
}
