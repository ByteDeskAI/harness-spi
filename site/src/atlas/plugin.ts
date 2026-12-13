import type { Plugin } from 'vite';
import { buildBaseObjects } from '../../../catalog/src/base-objects.mts';
import { CONTRACTS } from '../../../catalog/src/contracts.mts';
import { KERNEL_TCK } from '../../../catalog/src/kernel-tck.mts';
import { PATTERNS } from '../../../catalog/src/patterns.mts';
import { SCHEMAS } from '../../../catalog/src/schemas.mts';
import { TCK_SUITES } from '../../../catalog/src/tck.mts';
import { TEMPLATES } from '../../../catalog/src/templates.mts';
import type { BaseObjectArtifact } from '../../../lib/search-engine.mts';
import type { ContractSpecification, TckSuite } from '../../../lib/types.mts';
import { guides, type SampleParams } from './examples';
import {
  categories,
  pathFor,
  type Artifact,
  type AtlasSearchEntry,
  type BaseObject,
  type Contract,
  type Operation,
  type Suite,
} from './types';

function projectContract(spec: ContractSpecification): Contract {
  const guide = Object.entries(guides).find(([key]) => key === spec.id)?.[1];
  if (!guide) throw new Error('Missing contract guide for ' + spec.id);
  const inputs = Object.entries<SampleParams>(guide.inputs);
  const prompts = Object.entries<string>(guide.prompts);
  const operations = Object.entries(spec.operations).map(([id, op]): Operation => {
    const params = inputs.find(([key]) => key === id)?.[1];
    const harnessPrompt = prompts.find(([key]) => key === id)?.[1];
    if (!params || !harnessPrompt) throw new Error('Missing example for ' + spec.id + '/' + id);
    return {
      id,
      harnessPrompt,
      required: op.required,
      summary: op.summary,
      feature: op.feature,
      inputSchema: op.inputSchema,
      outputSchema: op.outputSchema,
      errors: op.errors,
      pipelinePolicy: op.pipelinePolicy,
      params,
    };
  });
  return {
    kind: 'contracts',
    id: spec.id,
    name: spec.name,
    version: spec.version,
    spiVersion: spec.spiVersion,
    summary: guide.summary,
    guide: guide.guide,
    operations,
    models: spec.models,
    features: spec.features,
    supportedTransports: spec.supportedTransports,
    cardinality: spec.cardinality,
    pipelinePolicy: spec.pipelinePolicy,
    failMode: spec.failMode,
    allowWorkspaceStatic: spec.allowWorkspaceStatic,
    events: spec.events,
    errors: spec.errors,
    stateProjection: spec.stateProjection,
    related: Array.isArray(spec.related)
      ? spec.related.filter((id): id is string => typeof id === 'string')
      : [],
  };
}

function projectSuite(contract: Contract, suite: TckSuite | undefined): Suite {
  if (!suite || suite.contract !== contract.id) throw new Error('Missing test suite for ' + contract.id);
  return {
    kind: 'tck',
    type: 'contract',
    id: contract.id,
    name: contract.name + ' TCK',
    version: suite.version,
    summary: 'Conformance checks and fixture names for ' + contract.id + '.',
    requiredFeatures: suite.requiredFeatures,
    validateOutputSchema: suite.validateOutputSchema,
    fixtures: (suite.fixtures ?? []).map((f) => f.id),
    checks: suite.checks,
    compositionChecks: suite.compositionChecks,
    negative: suite.negative,
  };
}

function projectBase(obj: BaseObjectArtifact): BaseObject {
  const pattern = typeof obj.pattern === 'string' ? obj.pattern : '';
  return {
    kind: 'base-objects',
    id: obj.id,
    name: obj.name,
    pattern,
    summary:
      obj.id === 'spi-kernel-polyglot'
        ? 'Standard library implementations for Python and Go, with a shell bridge to the CLI.'
        : obj.summary ?? obj.name,
    files: Object.entries(obj.implementations ?? {}).map(([language, file]) => ({
      language,
      filename: file.filename,
    })),
  };
}

function catalog(): readonly Artifact[] {
  const contracts = CONTRACTS.map(projectContract);
  const { semver, bindingResolution, ndjsonFraming, pipeline, collection } = KERNEL_TCK;
  return [
    ...contracts,
    ...buildBaseObjects().map(projectBase),
    ...PATTERNS.map(
      (p): Artifact => ({
        kind: 'patterns',
        id: p.id,
        name: p.name,
        languageAnalogue: p.languageAnalogue,
        recommendedBaseObjects: p.recommendedBaseObjects,
        pitfalls: p.aiHints.pitfalls,
        summary:
          p.id === 'hybrid-state-exec-ipc'
            ? 'Read frequently requested data from a state snapshot and route changes or live queries to a process or socket.'
            : p.summary,
      }),
    ),
    ...Object.values(TEMPLATES).map(
      (t): Artifact => ({
        kind: 'templates',
        id: t.id,
        name: t.name,
        summary: t.summary,
        files: t.files,
      }),
    ),
    ...Object.entries(SCHEMAS).map(
      ([id, schema]): Artifact => ({
        kind: 'schemas',
        id,
        name: schema.title,
        fields: schema.required ?? [],
        summary: 'JSON Schema for ' + schema.title + '.',
        json: JSON.stringify(schema, null, 2),
      }),
    ),
    ...contracts.map((c) => projectSuite(c, TCK_SUITES[c.id])),
    {
      kind: 'tck',
      type: 'kernel',
      id: 'kernel-tck',
      name: 'Portable kernel TCK',
      summary:
        'Golden test cases for version matching, binding precedence, wire framing, pipelines and collections.',
      version: KERNEL_TCK.kernelTckVersion,
      vectors: { semver, bindingResolution, ndjsonFraming, pipeline, collection },
    },
  ];
}

function indexItem(item: Artifact): readonly AtlasSearchEntry[] {
  return [
    {
      title: item.name,
      detail: categories[item.kind] + ' · ' + item.id + ' · ' + item.summary,
      href: pathFor(item),
    },
    ...(item.kind === 'contracts'
      ? item.operations.map((op) => ({
          title: op.id,
          detail: item.id + ' · ' + op.summary,
          href: pathFor(item, op),
        }))
      : []),
  ];
}

// Separate virtual modules keep the large payloads off the initial search path.
// Only explicitly selected fields from the checked-in core catalog reach the client.
export function atlasPlugin(): Plugin {
  const items = catalog();
  const modules = new Map([
    ['virtual:harness-spi/atlas', 'export const artifacts = ' + JSON.stringify(items)],
    [
      'virtual:harness-spi/search',
      'export const searchEntries = ' + JSON.stringify(items.flatMap(indexItem)),
    ],
  ]);
  return {
    name: 'harness-spi-core-atlas',
    resolveId(id) {
      if (modules.has(id)) return '\0' + id;
    },
    load(id) {
      if (id.startsWith('\0')) return modules.get(id.slice(1));
    },
  };
}
