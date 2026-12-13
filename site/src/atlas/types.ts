import type { ContractOperationSpec, ContractSpecification, TckSuite } from '../../../lib/types.mts';
import type { TemplateSpec } from '../../../catalog/src/templates.mts';
import type { KernelTckDocument } from '../../../catalog/src/kernel-tck.mts';
import type { SampleParams } from './examples';

export const categories = {
  contracts: 'Contracts',
  'base-objects': 'Base objects',
  patterns: 'Patterns',
  templates: 'Templates',
  schemas: 'Schemas',
  tck: 'Test suites',
} as const;
export type Category = keyof typeof categories;

interface Entry<K extends Category> {
  readonly kind: K;
  readonly id: string;
  readonly name: string;
  readonly summary: string;
}

export interface Operation extends ContractOperationSpec {
  readonly id: string;
  readonly harnessPrompt: string;
  readonly params: SampleParams;
}

export interface Contract
  extends Entry<'contracts'>,
    Pick<
      ContractSpecification,
      | 'version'
      | 'spiVersion'
      | 'cardinality'
      | 'failMode'
      | 'pipelinePolicy'
      | 'features'
      | 'models'
      | 'events'
      | 'errors'
      | 'supportedTransports'
      | 'allowWorkspaceStatic'
      | 'stateProjection'
    > {
  readonly guide: string;
  readonly operations: readonly Operation[];
  readonly related: readonly string[];
}

export interface Pattern extends Entry<'patterns'> {
  readonly pitfalls: readonly string[];
  readonly recommendedBaseObjects: readonly string[];
  readonly languageAnalogue: string;
}

export interface BaseObject extends Entry<'base-objects'> {
  readonly pattern: string;
  readonly files: readonly FileEntry[];
}

interface FileEntry {
  readonly language: string;
  readonly filename: string;
}

export interface Schema extends Entry<'schemas'> {
  readonly fields: readonly string[];
  readonly json: string;
}

export interface Suite
  extends Entry<'tck'>,
    Pick<
      TckSuite,
      'version' | 'checks' | 'negative' | 'compositionChecks' | 'requiredFeatures' | 'validateOutputSchema'
    > {
  readonly type: 'contract';
  readonly fixtures: readonly string[];
}

export interface Kernel extends Entry<'tck'> {
  readonly type: 'kernel';
  readonly vectors: Omit<KernelTckDocument, 'summary' | 'spiVersion' | 'kernelTckVersion'>;
  readonly version: string;
}

export interface Template extends Entry<'templates'>, TemplateSpec {}

export type Artifact = Contract | Pattern | BaseObject | Template | Schema | Suite | Kernel;

export interface AtlasSearchEntry {
  readonly title: string;
  readonly detail: string;
  readonly href: string;
}

export function pathFor(item: Artifact, operation?: Operation): string {
  const root = item.kind === 'contracts' ? '/registry' : '/registry/' + item.kind;
  return root + '/' + item.id + (operation ? '/' + operation.id : '');
}
