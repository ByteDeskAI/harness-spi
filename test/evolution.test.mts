import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as life from '../lib/contracts-lifecycle.mts';
import type { ContractJsonSchema, ContractSpecification } from '../lib/types.mts';
import { sandbox, spec, suite } from './sandbox.mts';

const text = { type: 'string' } as const;
const number = { type: 'number' } as const;
const nullable = { type: ['string', 'null'] } as const;
const shape = { properties: { key: text } };
const required = { ...shape, required: ['key'] };
const closed = { ...shape, additionalProperties: false } as const;
const list = { type: 'array' } as const;
const strings = { items: text };
const choices = { oneOf: [text, number] };
const colors = { enum: ['red', 'green'] };
const red = { enum: ['red'] };
type Schema = ContractJsonSchema | undefined;

function compare(before: Schema, after: Schema, side: 'inputSchema' | 'outputSchema'): life.ContractDiffResult {
  const contract = (schema: Schema): ContractSpecification => ({ ...spec, operations: { read: { [side]: schema } } });
  return life.diffContracts(contract(before), contract(after));
}

test('schema evolution tracks opposite variance for requests and replies', () => {
  const narrower: readonly (readonly [Schema, Schema])[] = [
    [nullable, text], [colors, red], [{}, colors], [shape, required], [shape, closed],
    [shape, { ...shape, additionalProperties: text }], [choices, text], [list, strings], [text, { ...text, const: 'x' }],
  ];
  for (const [wide, narrow] of narrower) {
    const label = JSON.stringify([wide, narrow]);
    assert.equal(compare(wide, narrow, 'inputSchema').requiredBump, 'major', label);
    assert.equal(compare(narrow, wide, 'inputSchema').requiredBump, narrow?.const === undefined ? 'minor' : 'major', label);
    assert.equal(compare(wide, narrow, 'outputSchema').requiredBump, 'minor', label);
    if (narrow !== closed) assert.equal(compare(narrow, wide, 'outputSchema').requiredBump, 'major', label);
  }
  assert.equal(compare(closed, shape, 'outputSchema').requiredBump, 'minor');
  for (const [a, b] of [[undefined, required], [{}, text], [closed, { properties: {} }],
    [{ ...shape, additionalProperties: number }, { ...shape, additionalProperties: text }]] as const) {
    assert.equal(compare(a, b, 'inputSchema').requiredBump, 'major');
  }
  assert.equal(compare(text, undefined, 'inputSchema').requiredBump, 'minor');
  assert.equal(compare(undefined, text, 'inputSchema').requiredBump, 'minor');
  assert.equal(compare(undefined, text, 'outputSchema').requiredBump, 'minor');
  assert.equal(compare(text, undefined, 'outputSchema').requiredBump, 'major');
  assert.equal(compare(text, {}, 'outputSchema').requiredBump, 'major');
  assert.equal(compare({ type: 'integer' }, number, 'inputSchema').requiredBump, 'minor');
  for (const side of ['inputSchema', 'outputSchema'] as const) {
    for (const value of [null, 1, 1.5, 'x', false]) {
      assert.equal(compare({ const: value }, { const: 'changed' }, side).requiredBump, 'major');
    }
    for (const alternative of [{ anyOf: [number, text] }, { oneOf: [{ ...text }, number] }]) {
      assert.equal(compare(choices, alternative, side).requiredBump, 'none');
    }
    assert.equal(compare(choices, { anyOf: [{ type: 'boolean' }, text] }, side).requiredBump, 'major');
    assert.equal(compare({ items: text }, { items: number }, side).requiredBump, 'major');
  }
  assert.equal(compare(text, { oneOf: [] }, 'inputSchema').requiredBump, 'major');
  assert.equal(compare({ oneOf: [] }, text, 'outputSchema').requiredBump, 'major');
  for (const open of [{ kind: 'open-enum' }, { enumKind: 'open' }, { 'x-enum-kind': 'open' },
    { 'x-enumKind': 'open' }, { 'x-open-enum': true }] as const) {
    assert.equal(compare(red, { ...red, ...open }, 'outputSchema').requiredBump, 'major');
    assert.equal(compare({ ...red, ...open }, { ...colors, ...open }, 'outputSchema').requiredBump, 'minor');
  }
});

test('recursive definitions and aliases terminate and retain deep property paths', () => {
  for (const prefix of ['#/models/', '#/definitions/', '#/$defs/', '']) {
    const ref = { $ref: prefix + 'Model' };
    const model = (field: ContractJsonSchema): ContractSpecification => ({ ...spec,
      models: { Model: { properties: { next: ref, field }, $defs: { val: text } } },
      operations: { read: { inputSchema: ref, outputSchema: ref } },
    });
    assert.ok(life.diffContracts(model(text), model(text)).ok);
    assert.match(String(life.diffContracts(model(text), model(number)).breaking), /properties.field/);
    assert.equal(compare(ref, ref, 'inputSchema').requiredBump, 'none');
    const alias = { ...ref, $defs: { Model: ref } };
    assert.equal(compare(alias, alias, 'outputSchema').requiredBump, 'none');
  }
});

test('version compliance distinguishes metadata, additive and incompatible changes before and after 1.0', () => {
  assert.equal(life.diffContracts(null, spec).ok, false);
  assert.equal(life.diffContracts(spec, undefined).ok, false);
  for (const [id, version, next] of [['demo@1', '1.0.0', '1.1.0'], ['demo@0.3', '0.3.0', '0.3.1']] as const) {
    const base = { ...spec, id, version };
    const metadata = { ...base, aiHints: { test: true } };
    assert.equal(life.diffContracts(base, metadata).ok, false);
    assert.ok(life.diffContracts(base, { ...metadata, version: next }).ok);
    const added = { ...base, failMode: 'fail-closed', features: { ...spec.features, optional: ['more', 'read'] },
      operations: { ...base.operations, extra: {} }, events: [...spec.events, { type: 'sample.updated' }] } as const;
    assert.equal(life.diffContracts(base, added).ok, false);
    assert.ok(life.diffContracts(base, { ...added, version: next }).ok);
    const incompatible = life.diffContracts(added, { ...base, cardinality: 'pipeline', features: { required: ['new'] },
      operations: { noop: { required: true }, create: { required: true } }, events: [] });
    assert.equal(incompatible.ok, false);
    assert.ok((incompatible.breaking?.length ?? 0) >= 8);
    assert.equal(life.diffContracts(base, { ...added, version: '2.0.0', id: 'demo@2' }).ok, id === 'demo@0.3');
    assert.ok(life.diffContracts(base, { ...base, version: '2.0.0', id: 'demo@2', operations: {} }).ok);
  }
  for (const id of ['other@1', 'local/sample@0.1', 'sample@1']) assert.equal(life.diffContracts(spec, { ...spec, id }).ok, false);
  const draft = { ...spec, id: 'sample@0.2', version: '0.2.0' };
  assert.equal(life.diffContracts(draft, { ...draft, id: 'sample@0.1' }).ok, false);
  assert.ok(life.diffContracts(draft, { ...draft, id: 'sample@0.3', version: '0.3.0', operations: {} }).ok);
});

test('scaffold and lint reject invalid channels and keep local drafts private', async t => {
  const { env, cwd: dir, write } = sandbox(t);
  assert.ok(!life.lintContract().ok);
  assert.ok(!life.lintContract({ contract: {} }).ok);
  for (const version of ['invalid', '2.0.0']) assert.throws(() => life.initContractScaffold({ contractId: spec.id, version, dir }));
  for (const id of ['demo@1', 'demo@0.2']) {
    const lint = life.lintContract({ contract: { ...spec, id, version: '3.0.0', cardinality: 'pipeline',
      name: ' ', summary: 'short', tags: [], operations: {} }, tck: { contract: 'bad', version: 'bad' } });
    assert.ok(lint.errors.length >= 6 && lint.warnings.length >= 2);
  }
  assert.equal((await life.publishContract({ dir, env })).stage, 'lint');
  write('contract.json', spec);
  write('tck.json', { ...suite, fixtures: [{}, { id: 'invalid', op: 'missing' }, { id: 'ok', op: 'read' }],
    negative: [{}, { id: 'no-op' }, { id: 'bad', op: 'read' }] });
  assert.ok(life.lintContract(life.loadContractDir(dir)).errors.length >= 5);
  write('tck.json', suite);
  assert.equal((await life.publishContract({ dir, env, registryUrl: 'http://127.0.0.1:1' })).stage, 'namespace');
  for (const contractId of ['local/item@0.1', '@demo/item@1', 'demo.example/item@1', 'item@1']) {
    const plan = life.initContractScaffold({ dir, contractId, cardinality: 'pipeline', name: 'Fixture', summary: spec.summary });
    assert.ok(plan.ok);
  }
});
