import assert from 'node:assert/strict';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCodegenEngine, GoTarget, PythonTarget, TypeScriptTarget, renderTsType,
  type RawContractInput, type IrInlineStructType } from '../lib/codegen-core/index.mts';
import { KERNEL_TCK } from '../catalog/src/kernel-tck.mts';
import { runTypeScriptKernelTckAsync, verifyLanguageTarget } from '../lib/spi-codegen/bootstrapper.mts';
import { sandbox, spec } from './sandbox.mts';

const engine = createCodegenEngine();
const message: RawContractInput = {
  ...spec,
  $defs: {
    Status: { enum: ['2nd', 'done'] },
    Empty: { kind: 'struct', properties: {} },
    Event: { description: 'Change event', discriminator: { propertyName: 'kind' }, oneOf: [
      { title: 'Added', properties: { kind: { const: 'add' }, value: { $ref: '#/$defs/Status' } } },
      { title: 'Removed', properties: { kind: { enum: ['remove'] } } },
      { $ref: '#/definitions/Empty' },
    ] },
    Extra: { kind: 'struct', additionalProperties: { $ref: 'Status' } },
  },
  errors: [{ code: 'BAD_INPUT', detailSchema: { $ref: 'Event' } }],
  events: [{ type: 'updated' }],
  operations: {
    change: {
      inputSchema: { title: 'Patch', additionalProperties: true, properties: {
        '3items': { type: 'array' }, empty: { type: 'object', properties: {} },
        condition: { type: ['number', 'string'] }, mode: { enum: ['partial'], 'x-open-enum': true },
        state: { title: 'Status', enum: ['done'] }, changed: { type: 'null' },
        reference: { oneOf: [{ type: 'string' }, { $ref: 'Extra' }] },
        choice: { anyOf: [{ type: 'boolean' }, { type: 'string' }] },
        maybe: { anyOf: [{ type: 'integer' }, { type: 'null' }] },
        alias: { oneOf: [{}, { type: 'null' }] },
        custom: { type: 'object', properties: { id: { type: 'string' } }, additionalProperties: { type: 'string' } },
        note: { properties: { text: { type: 'string' } }, additionalProperties: true },
      } },
      outputSchema: { $ref: '#/$defs/Status' },
    },
    read: { inputSchema: { properties: { key: { type: 'string', deprecated: true } }, additionalProperties: { type: 'string' } },
      outputSchema: { type: 'string' } },
  },
};

test('schema normalization resolves explicit and legacy references and separates nullable fields from unions', () => {
  const ir = engine.normalize(message, { summary: 'Shape suite', negative: [
    { id: 'bad', title: 'bad request', op: 'change', expectErrorCode: 'BAD_INPUT' },
  ] });
  assert.deepEqual(ir.diagnostics, []);
  assert.deepEqual(ir.tck?.negative[0]?.params, {});
  const event = ir.models.find(m => m.name === 'Event');
  assert.ok(event?.kind === 'tagged-union');
  assert.deepEqual(event.variants.map(v => v.tagValue), ['add', 'remove', 'variant']);
  const patch = ir.models.find(m => m.name === 'Patch');
  assert.ok(patch?.kind === 'named-struct');
  const fields = Object.fromEntries(patch.fields.map(f => [f.name, f.type]));
  assert.deepEqual(fields.state, { kind: 'ref', name: 'Status' });
  assert.equal(fields.maybe?.kind, 'nullable');
  for (const key of ['condition', 'choice', 'reference']) assert.equal(fields[key]?.kind, 'union');
  assert.equal(ir.events[0]?.payloadType.kind, 'map');
  const broken = engine.normalize({ ...spec, id: 'orphan', models: { Bad: { type: 'number' },
    Record: { properties: { '': { type: 'custom' }, target: { $ref: 'Nonexistent' } } } } });
  assert.match(broken.diagnostics.join('\n'), /Bad.*could not be mapped.*\n.*Nonexistent/);
});

test('native targets render union, enum, typed dictionary, empty service and null guards', () => {
  const string = { kind: 'primitive', primitive: 'string' } as const;
  const shape: IrInlineStructType = { kind: 'inline-struct', fields: [
    { name: 'full-name', type: string, required: true }, { name: 'city', type: string, required: false },
  ], additionalProperties: string };
  assert.match(renderTsType(shape), /"full-name": string; readonly city\?: string; readonly \[key: string\]: string/);
  assert.match(renderTsType({ ...shape, additionalProperties: true }), /: unknown/);
  for (const [target, expected, union, check] of [
    [new GoTarget(), 'interface{}', /type Event interface\{\}/, /expected null/],
    [new PythonTarget(), 'None', /Event = Added \| Removed \| Empty/, /expected None/],
    [new TypeScriptTarget(), 'null', /type Event = Added \| Removed \| Empty/, /expected null/],
  ] as const) {
    assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'null' }), expected);
    const bundle = engine.generate(message, { target: target.id, tck: { summary: 'fixtures',
      fixtures: [{ id: 'blank', op: 'other', params: {} }] } });
    const source = bundle.files.map(f => f.content).join('\n');
    assert.match(source, union);
    assert.match(source, check);
    assert.match(source, /[Vv]alidate_?[Ee]vent/);
    assert.match(source, /known/);
    const empty = engine.generate({ ...spec, operations: {} }, { target: target.id });
    assert.ok(empty.files.find(f => f.kind === 'provider')?.content.includes('Provider'));
  }
});

test('target verification distinguishes invalid identifiers and unknown adapters from working native targets', async t => {
  const { cwd: workspaceRoot, env } = sandbox(t, buildCatalog);
  await assert.rejects(verifyLanguageTarget({ lang: '../bad', env, workspaceRoot }), /Invalid language/);
  const unsupported = await verifyLanguageTarget({ lang: 'absent', env, workspaceRoot });
  assert.equal(unsupported.stages.generate.ok, false);
  assert.equal(existsSync(unsupported.outDir), false);
  mkdirSync('.build', { recursive: true });
  const out = mkdtempSync('.build/target-tests-');
  t.after(() => rmSync(out, { recursive: true, force: true }));
  for (const lang of ['ts', 'bridge']) {
    const res = await verifyLanguageTarget({ lang, workspaceRoot, env, outDir: join(out, lang) });
    assert.equal(res.ok, true, JSON.stringify(res.stages));
    assert.equal(res.cleanedUp, false);
  }
});

test('kernel parity reports the failing fixture for each stage', async () => {
  const base = { ...KERNEL_TCK, bindingResolution: [], pipeline: [], collection: [] };
  const semver = base.semver;
  const binding = KERNEL_TCK.bindingResolution[0]!;
  const pipeline = KERNEL_TCK.pipeline[0]!;
  const stream = base.ndjsonFraming.streams[0]!;
  const collection = KERNEL_TCK.collection[0]!;
  for (const [patch, expected] of [
    [{ semver: { ...semver, compare: [{ id: 'higher', a: '2.0.0', b: '1.0.0', expected: -1 }] } }, /compare "higher"/],
    [{ semver: { ...semver, channelMatch: [{ ...semver.channelMatch[0]!, expectedEpoch: null }] } }, /channelMatch/],
    [{ semver: { ...semver, satisfies: [{ ...semver.satisfies[0]!, expected: false }] } }, /satisfies/],
    [{ bindingResolution: [{ ...binding, candidates: binding.candidates.map(c => ({ ...c, healthOk: false })) }] }, /binding/],
    [{ ndjsonFraming: { streams: [{ ...stream, expectedIds: ['absent'] }] } }, /ndjson/],
    [{ pipeline: [{ ...pipeline, expectedExecutedCount: -1, stages: [{ id: 'a', ok: true }, { id: 'b', ok: false }] }] }, /pipeline/],
    [{ collection: [{ ...collection, expectedSuccessIds: ['missing'],
      contributors: [{ id: 'healthy', ok: true }, { id: 'faulty', ok: false }] }] }, /collection/],
  ] as const) {
    await assert.rejects(runTypeScriptKernelTckAsync({ ...base, ...patch }), expected);
  }
});
