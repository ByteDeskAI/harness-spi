// Schema-driven sample synthesizer for Harness SPI Studio Playground.
// Generates schema-valid sample inputs and mock outputs for core, community, federated, and private contracts.
import type { ContractJsonSchema, ContractModelDef, ContractOperationSpec, ContractSpecification } from '../lib/types.mts';

export type JsonSampleValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonSampleValue[]
  | { readonly [key: string]: JsonSampleValue };

export interface SchemaSampleOptions {
  readonly models?: Readonly<Record<string, ContractModelDef>>;
  readonly mode?: 'input' | 'output';
  readonly maxDepth?: number;
}

function resolveRef(
  ref: string,
  models: Readonly<Record<string, ContractModelDef>>,
): ContractJsonSchema | null {
  if (ref.startsWith('#/models/')) return models[ref.slice('#/models/'.length)] ?? null;
  if (ref.startsWith('#/$defs/')) return models[ref.slice('#/$defs/'.length)] ?? null;
  if (ref.startsWith('#/definitions/')) return models[ref.slice('#/definitions/'.length)] ?? null;
  return models[ref] ?? null;
}

function pickPrimaryType(typeField: ContractJsonSchema['type']): string | null {
  if (typeof typeField === 'string') return typeField;
  if (Array.isArray(typeField)) {
    const nonNull = typeField.find((t) => t !== 'null');
    return nonNull ?? typeField[0] ?? null;
  }
  return null;
}

function synthesizeString(fieldName: string, schema: ContractJsonSchema): string {
  const lower = fieldName.toLowerCase();
  const minLen = typeof schema.minLength === 'number' && schema.minLength > 0 ? schema.minLength : 0;
  let candidate: string;
  if (schema.format === 'date-time') {
    candidate = '2026-01-01T00:00:00.000Z';
  } else if (schema.format === 'uri' || schema.format === 'url' || lower === 'url' || lower.endsWith('url')) {
    candidate = 'https://example.com';
  } else if (schema.format === 'email' || lower.includes('email')) {
    candidate = 'dev@example.com';
  } else if (lower === 'reporoot' || lower === 'cwd' || lower === 'dir') {
    candidate = '.';
  } else if (lower === 'path' || lower === 'file') {
    candidate = 'README.md';
  } else if (lower === 'harness') {
    candidate = 'claude';
  } else if (lower === 'command') {
    candidate = 'git status';
  } else if (lower === 'method') {
    candidate = 'GET';
  } else if (lower === 'text' || lower === 'body' || lower === 'prompt') {
    candidate = 'Sample text payload for Harness SPI Playground.';
  } else if (lower === 'key') {
    candidate = 'sample-key';
  } else if (lower === 'namespace') {
    candidate = 'default';
  } else if (lower === 'id' || lower.endsWith('id')) {
    candidate = `sample-${fieldName || 'id'}`;
  } else {
    candidate = `sample-${fieldName || 'value'}`;
  }

  if (typeof schema.maxLength === 'number' && candidate.length > schema.maxLength) {
    candidate = candidate.slice(0, Math.max(1, schema.maxLength));
  }
  if (candidate.length < minLen) {
    candidate = candidate.padEnd(minLen, 'x');
  }
  return candidate;
}

function synthesizeNumber(schema: ContractJsonSchema, integer: boolean): number {
  const min = typeof schema.minimum === 'number' ? schema.minimum : null;
  const max = typeof schema.maximum === 'number' ? schema.maximum : null;
  let value = min !== null ? min : 1;
  if (max !== null && value > max) value = max;
  return integer ? Math.trunc(value) : value;
}

function synthesizeValue(
  schema: ContractJsonSchema,
  models: Readonly<Record<string, ContractModelDef>>,
  fieldName: string,
  mode: 'input' | 'output',
  depth: number,
  maxDepth: number,
  visited: ReadonlySet<string>,
): JsonSampleValue {
  const mergedModels: Readonly<Record<string, ContractModelDef>> = schema.$defs
    ? { ...models, ...schema.$defs }
    : models;

  if (typeof schema.$ref === 'string') {
    if (visited.has(schema.$ref) || depth >= maxDepth) return {};
    const target = resolveRef(schema.$ref, mergedModels);
    if (!target) return {};
    const nextVisited = new Set(visited);
    nextVisited.add(schema.$ref);
    return synthesizeValue(target, mergedModels, fieldName, mode, depth + 1, maxDepth, nextVisited);
  }

  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default as JsonSampleValue;
  const examples = schema.examples;
  if (Array.isArray(examples) && examples.length > 0 && examples[0] !== undefined) {
    return examples[0] as JsonSampleValue;
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0 && schema.enum[0] !== undefined) {
    return schema.enum[0];
  }

  const branches = schema.oneOf ?? schema.anyOf;
  if (Array.isArray(branches) && branches.length > 0 && branches[0]) {
    const preferred = branches.find((b) => pickPrimaryType(b.type) !== 'null') ?? branches[0];
    return synthesizeValue(preferred, mergedModels, fieldName, mode, depth + 1, maxDepth, visited);
  }

  const primaryType =
    pickPrimaryType(schema.type) ?? (schema.properties ? 'object' : schema.items ? 'array' : 'string');

  if (primaryType === 'null') return null;
  if (primaryType === 'boolean') return true;
  if (primaryType === 'integer') return synthesizeNumber(schema, true);
  if (primaryType === 'number') return synthesizeNumber(schema, false);
  if (primaryType === 'string') return synthesizeString(fieldName, schema);

  if (primaryType === 'array') {
    if (depth >= maxDepth) return [];
    const minItems = typeof schema['minItems'] === 'number' ? schema['minItems'] : 0;
    const count = mode === 'output' ? Math.max(1, minItems) : minItems;
    if (count <= 0 || !schema.items) return [];
    const out: JsonSampleValue[] = [];
    const capped = Math.min(count, 2);
    for (let i = 0; i < capped; i += 1) {
      out.push(synthesizeValue(schema.items, mergedModels, fieldName, mode, depth + 1, maxDepth, visited));
    }
    return out;
  }

  if (primaryType === 'object') {
    if (depth >= maxDepth) return {};
    const props = schema.properties ?? {};
    const required = new Set(schema.required ?? []);
    const out: Record<string, JsonSampleValue> = {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (!propSchema) continue;
      const include =
        mode === 'output' ||
        required.has(key) ||
        propSchema.default !== undefined ||
        (depth === 0 && Object.keys(props).length <= 4 && !propSchema.deprecated);
      if (!include) continue;
      out[key] = synthesizeValue(propSchema, mergedModels, key, mode, depth + 1, maxDepth, visited);
    }
    return out;
  }

  return synthesizeString(fieldName, schema);
}

export function synthesizeSchemaSample(
  schema: ContractJsonSchema | undefined,
  options: SchemaSampleOptions = {},
): JsonSampleValue {
  if (!schema || typeof schema !== 'object') return {};
  return synthesizeValue(
    schema,
    options.models ?? {},
    '',
    options.mode ?? 'input',
    0,
    options.maxDepth ?? 4,
    new Set<string>(),
  );
}

export function synthesizeOperationParams(
  spec: ContractSpecification | null | undefined,
  opName: string,
  opDef?: ContractOperationSpec,
): Record<string, unknown> {
  const op = opDef ?? spec?.operations?.[opName];
  if (spec?.id === 'voice-profile@0.1') {
    if (opName === 'transform-text') {
      return {
        text: 'Prior to commencing the deployment procedure, it is important to note that personnel must utilize the verification script in order to ascertain whether the configuration was validated properly — because in the event that any check fails, the rollback pipeline will be automatically triggered to facilitate rapid remediation.',
        audience: 'developers',
        contentType: 'procedural',
      };
    }
    if (opName === 'audit-text') {
      return {
        text: 'Please be advised that at this point in time personnel are required to utilize the verification script prior to commencing a deployment, and could potentially circle back later to conduct an evaluation of the remediation.',
        contentType: 'procedural',
      };
    }
  }
  const models: Readonly<Record<string, ContractModelDef>> = {
    ...(spec?.$defs ?? {}),
    ...(spec?.models ?? {}),
  };
  const synthesized = synthesizeSchemaSample(op?.inputSchema, { models, mode: 'input' });
  if (synthesized && typeof synthesized === 'object' && !Array.isArray(synthesized)) {
    return synthesized as Record<string, unknown>;
  }
  return {};
}

export function synthesizeOperationOutput(
  spec: ContractSpecification | null | undefined,
  opName: string,
  opDef?: ContractOperationSpec,
): Record<string, unknown> {
  const op = opDef ?? spec?.operations?.[opName];
  const models: Readonly<Record<string, ContractModelDef>> = {
    ...(spec?.$defs ?? {}),
    ...(spec?.models ?? {}),
  };
  const synthesized = synthesizeSchemaSample(op?.outputSchema, { models, mode: 'output' });
  if (synthesized && typeof synthesized === 'object' && !Array.isArray(synthesized)) {
    const rec = synthesized as Record<string, unknown>;
    return Object.keys(rec).length > 0 ? rec : { ok: true };
  }
  return { ok: true };
}
