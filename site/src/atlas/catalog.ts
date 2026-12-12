import { artifacts } from 'virtual:harness-spi/atlas';
import {
  categories,
  pathFor,
  type Artifact,
  type Category,
  type Contract,
  type Operation,
  type Suite,
} from './types';

export const contracts = artifacts.filter((item): item is Contract => item.kind === 'contracts');
export const operationCount = contracts.reduce((n, c) => n + c.operations.length, 0);
export const kinds = Object.keys(categories).filter((key): key is Category => Object.hasOwn(categories, key));
export const serviceModels = ['singleton', 'collection', 'pipeline'] as const;

export interface Selection {
  readonly item: Artifact;
  readonly operation?: Operation;
}

export function resolveEntry(pathname: string): Selection | undefined {
  let path: string;
  try {
    path = decodeURI(pathname.replace(/\/+$/, '')).replace(/%40/gi, '@');
  } catch {
    return;
  }
  for (const item of artifacts) {
    if (pathFor(item) === path) return { item };
    if (item.kind !== 'contracts') continue;
    const operation = item.operations.find((op) => pathFor(item, op) === path);
    if (operation) return { item, operation };
  }
}

export function suiteFor(contract: Contract): Suite | undefined {
  return artifacts.find((i): i is Suite => i.kind === 'tck' && i.type === 'contract' && i.id === contract.id);
}

export interface Filter {
  readonly query: string;
  readonly kind?: Category;
  readonly model?: Contract['cardinality'];
}

export function initialFilter(search: string): Filter {
  const params = new URLSearchParams(search);
  const model = serviceModels.find((m) => m === params.get('model'));
  const kind = model ? 'contracts' : kinds.find((k) => k === params.get('kind'));
  return { kind, model, query: params.get('q') ?? '' };
}

export function filterPath({ query, model, kind }: Filter): string {
  const params = new URLSearchParams();
  if (model) params.set('model', model);
  else if (kind) params.set('kind', kind);
  if (query) params.set('q', query);
  return '/registry' + (params.size ? '?' + params.toString() : '');
}

function keywords(item: Artifact): string[] {
  switch (item.kind) {
    case 'contracts':
      return [
        item.cardinality,
        item.failMode,
        ...(item.supportedTransports ?? []),
        ...(item.features?.required ?? []),
        ...(item.features?.optional ?? []),
        ...Object.keys(item.models ?? {}),
        ...item.operations.map((op) => op.id + ' ' + op.summary),
        ...(item.events ?? []).map((e) => e.type),
      ];
    case 'patterns':
      return [...item.recommendedBaseObjects, item.languageAnalogue];
    case 'base-objects':
      return [item.pattern, ...item.files.flatMap((f) => [f.language, f.filename])];
    case 'schemas':
      return [...item.fields];
    case 'templates':
      return item.files.map((f) => f.path);
    case 'tck':
      return item.type === 'kernel' ? ['kernel'] : item.checks.map((c) => c.title);
  }
}

export function matches(item: Artifact, query: string): boolean {
  const text = [item.name, item.id, item.summary, categories[item.kind], ...keywords(item)]
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function lockRef(id: string, version: string): string {
  return id.slice(0, id.lastIndexOf('@')) + '@' + version;
}

export interface RequestEnvelope {
  readonly spi: Contract['spiVersion'];
  readonly id: string;
  readonly contract: string;
  readonly contractVersion: string;
  readonly op: string;
  readonly params: Operation['params'];
}

export function envelope(contract: Contract, op: Operation): RequestEnvelope {
  return {
    spi: contract.spiVersion,
    id: 'example-1',
    contract: contract.id,
    contractVersion: contract.version,
    op: op.id,
    params: op.params,
  };
}
