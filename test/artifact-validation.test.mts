import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ContractUriResolver } from '../lib/uri-resolver.mts';
import * as validate from '../lib/validators.mts';
import { descriptor, sandbox, spec, suite } from './sandbox.mts';

const rule = { id: 'sample', description: 'diagnostics', validate: (): validate.ValidationRuleResult =>
  ({ errors: ['rejected'], warnings: ['review'] }) };
const silent = { ...rule, validate: (): validate.ValidationRuleResult => ({}) };

test('contract validator reports invalid schemas, features, references, metadata and companion checks', async t => {
  const ctx = sandbox(t);
  const validator = new validate.SpiValidator(ctx).addContractRule(rule).addContractRule(silent);
  assert.equal((await validate.validateContractArtifact('')).ok, false);
  assert.equal((await validator.contract('./absent')).ok, false);
  const file = ctx.write('contract.json', { ...spec, uri: 'invalid', spiVersion: '99', supportedTransports: ['unknown'],
    models: { empty: { kind: 'open-enum' }, bad: 4, closed: { enumKind: 'closed', enum: [] } },
    $defs: { more: { items: { $ref: '#/models/missing' }, additionalProperties: { $ref: '#/$defs/missing' },
      anyOf: [{ $ref: 'missing' }], oneOf: [{ $ref: 'empty' }] } },
    operations: { ...spec.operations, bad: null, broken: { inputSchema: [], outputSchema: 3 },
      invalid: { feature: 'notListed', inputSchema: { type: ['object', 'wrong'], required: 'bad', properties: [] },
        outputSchema: { properties: null } } },
    events: [null, {}, { type: 'INVALID', payload: [] }, ...spec.events], errors: [null, {}, { code: ' ', detailSchema: { $ref: 'absent' } }] });
  ctx.write('tck.json', { ...suite, checks: [{}, { id: 'bad', op: 'unknown', expectOk: true, whenFeature: 'absent',
    assertions: [{ type: 'invalid' }, { path: 'id', type: 'string' }] }] });
  const bad = await validator.contract(file);
  for (const marker of ['uri', 'spiVersion', 'open-enum', 'missing', 'undeclared feature', 'assertion', 'payload', 'required', '[sample] rejected']) {
    assert.ok(bad.errors.some(e => e.includes(marker)), marker + JSON.stringify(bad.errors));
  }
  assert.ok(bad.warnings.includes('[sample] review'));
  ctx.write('tck.json', suite);
  for (const uri of ['file:///sample', 'https://example.org', 'spi://local/sample', 'http://localhost:123/']) {
    ctx.write('contract.json', { ...spec, uri });
    const good = await validate.validateContractArtifact(file, { ...ctx, version: spec.version });
    assert.deepEqual(good.errors, []);
    assert.ok(good.tckResolvedUri);
  }
});

test('provider transports and routing are checked against the declared contract', async t => {
  const ctx = sandbox(t);
  const v = new validate.SpiValidator(ctx);
  const file = ctx.write('descriptor.json', []);
  assert.equal((await validate.validateProviderDescriptor(file)).ok, false);
  assert.equal((await v.descriptor('./missing')).ok, false);
  for (const invalid of [{}, { transport: 'exec', exec: { env: { HARNESS_SPI_SESSION_BINDING: 'fixture' } } },
    { transport: 'state' }, { transport: 'static' }, { transport: 'hybrid' }, { transport: 'hybrid', transports: {} },
    { contract: spec.id, contractVersion: '2.0.0' }, { contractVersion: 'bad' }]) {
    ctx.write('descriptor.json', invalid);
    assert.ok((await v.descriptor(file, { checkContract: false })).errors.length >= 3);
  }
  for (const ipc of [{ protocol: 'bad', sessionBound: 42 }, { protocol: 'unix', sessionBound: true },
    { protocol: 'http', endpoint: 'http://example.org' }, { protocol: 'http', endpoint: 'bad' }]) {
    ctx.write('descriptor.json', { ...descriptor, transport: 'ipc', ipc });
    assert.ok((await v.descriptor(file, { checkContract: false })).errors.length);
  }
  ctx.write('descriptor.json', { ...descriptor, transport: 'ipc', ipc: { protocol: 'http', endpoint: 'http://localhost/' } });
  chmodSync(file, 0o666);
  assert.equal((await v.descriptor(file)).ok, false);
  const contractUri = pathToFileURL(ctx.write('contract.json', spec)).href;
  const routed = ctx.write('hybrid.json', { ...descriptor, contractUri, features: [], transport: 'hybrid',
    transports: { ipc: { protocol: 'unix', sessionBound: true, socketPath: ctx.cwd + '/missing' }, static: {} },
    opRouting: { read: 'static', unknown: 'ipc' } });
  const report = await v.addDescriptorRule(rule).addDescriptorRule(silent).descriptor(routed);
  assert.ok(report.errors.length >= 3 && report.warnings.includes('[sample] review'));
  assert.ok((await validate.validateProviderDescriptor({ ...descriptor, contractUri }, ctx)).ok);
});

test('manifest validation de-duplicates contract resolutions and aggregates plugin diagnostics', async t => {
  const ctx = sandbox(t);
  const v = new validate.SpiValidator(ctx);
  assert.equal((await validate.validateCapabilitiesManifest(ctx.cwd)).ok, false);
  assert.equal((await validate.validatePluginRepo(ctx.cwd)).ok, false);
  const contractUri = pathToFileURL(ctx.write('contract.json', spec)).href;
  const ref = { contract: spec.id, contractUri };
  const missing = { contract: 'local/missing@1' };
  const file = ctx.write('capabilities.json', {
    plugin: ' ', version: 'bad', provides: [null, { ...missing, id: 'INVALID', contractVersion: 'oops' },
      { ...missing, id: 'missing', contractVersion: '2.0.0' }, { ...ref, id: 'demo', transport: 'ipc', transports: ['exec'] }],
    consumes: [null, { ...missing, contractRange: 'bad', cardinality: 'bad' }, { ...ref, requiredFeatures: ['read', 'missing'] }],
    subscribes: [null, missing, { ...ref, events: ['*', 'absent', 'sample.read'] }],
  });
  const res = await v.addCapabilitiesRule(rule).addCapabilitiesRule(silent).capabilities(file);
  assert.ok(res.errors.length >= 10);
  assert.equal(res.resolvedContracts.length, 1);
  assert.ok(res.warnings.includes('[sample] review'));
  ctx.write('.harness-spi.json', { extra: true });
  const plugin = await validate.validatePluginRepo(ctx.cwd, { ...ctx, runTck: true });
  assert.ok(plugin.errors.some(e => e.includes('.harness-spi.json')));
  assert.ok(plugin.warnings.some(e => e.includes('not currently registered')));
  ctx.write('capabilities.json', { spiVersion: '0.2', plugin: 'demo', version: '1.0.0', provides: [descriptor],
    consumes: [ref], subscribes: [ref] });
  assert.ok((await validate.validateCapabilitiesManifest(file, { ...ctx, checkContracts: false })).ok);
});

test('wire validation distinguishes errors, typed responses, request context and event payloads', async t => {
  const ctx = sandbox(t);
  const v = new validate.SpiValidator(ctx);
  const base = { spi: '0.2', id: 'request' };
  const request = { ...base, contract: spec.id, op: 'read', params: { id: 'key' } };
  const event = { ...base, contract: spec.id, type: 'sample.read', source: 'fixture', time: '2026-05-01T00:00:00Z', data: 42 };
  const response = { ...base, provider: 'demo', ok: true, result: 42 };
  const opts = { contractSpec: spec, op: 'read' };
  assert.equal((await validate.validateWireOrEventEnvelope('absent')).ok, false);
  assert.equal((await v.envelope(ctx.write('envelope.json', []))).ok, false);
  for (const kind of ['request', 'response', 'event', 'invalid']) {
    assert.equal((await v.envelope({}, { kind })).ok, false);
    assert.equal((await v.envelope({ ...base, id: ' ', contract: spec.id, type: ' ', source: ' ', time: 'bad',
      op: ' ', provider: ' ', ok: true }, { kind, op: 'read' })).ok, false);
  }
  for (const obj of [request, event, response]) {
    assert.ok((await validate.validateWireOrEventEnvelope(obj, { ...ctx, ...opts })).ok);
    assert.equal((await v.envelope(obj, { ...opts, contractSpec: null, contract: spec.id })).ok, false);
  }
  for (const obj of [{ ...request, contractVersion: 'bad' }, { ...request, contractVersion: '2.0.0' },
    { ...request, op: 'unknown' }, { ...request, params: null }, { ...event, data: 'wrong' }, { ...event, type: 'missing' },
    { ...response, result: 'wrong' }, { ...response, ok: false }, { ...response, ok: false, error: 2 },
    { ...response, ok: false, error: {} }]) assert.equal((await v.envelope(obj, opts)).ok, false, JSON.stringify(obj));
  assert.ok((await v.envelope({ ...response, ok: false, error: { code: 'INTERNAL', message: 'example' } })).ok);
  assert.equal((await v.envelope(response, { ...opts, op: 'bad' })).ok, false);
  const proof = { sessionBinding: '0'.repeat(64), traceId: '1234567890123_' + 'f'.repeat(32) };
  for (const context of [{ sessionBinding: 1 }, { sessionBinding: '' }, { sessionBinding: proof.sessionBinding },
    { ...proof, traceId: '' }, { ...proof, traceId: null }, proof]) {
    assert.equal((await v.envelope({ ...request, context, contractVersion: spec.version }, opts)).ok, context === proof);
  }
  const contract = ctx.write('contract.json', { ...spec, models: {}, $defs: {}, events: [] });
  for (const obj of [{ ...request, op: 'noop' }, response, { ...event, contractVersion: spec.version }]) {
    const valid = await v.envelope(obj, { contract, op: 'noop' });
    assert.ok(valid.ok && valid.resolvedContractUri);
  }
});

test('user and workspace bindings validate distinct scopes, modes and provider lists', t => {
  const ctx = sandbox(t);
  const v = new validate.SpiValidator(ctx);
  assert.equal(v.bindings().ok, false);
  assert.equal(v.bindings(null, { scope: 'workspace' }).ok, false);
  for (const [file, field, scope] of [['.harness-spi.json', 'bindings', 'workspace'], ['home/bindings.json', 'contracts', 'user']] as const) {
    const path = ctx.write(file, {});
    assert.equal(validate.validateBindingsFile(path).ok, false);
    ctx.write(file, { extra: 1, [field]: { bad: null, invalid: [], [spec.id]: {
      provider: 'bad id', mode: 'bad', failMode: 'bad', order: ['valid', 'builtin'], disabled: ['auto', 'disabled', '!'], contractRange: '?' } } });
    const invalid = validate.validateBindingsFile(file, { workspaceRoot: ctx.cwd, env: ctx.env });
    assert.equal(invalid.scope, scope);
    assert.ok(invalid.errors.length >= 4);
    ctx.write(file, { spiVersion: '0.2', [field]: { [spec.id]: { provider: 'demo', contractRange: '^1' }, 'example@1': {} } });
    assert.deepEqual(v.bindings(null, { scope }).errors, []);
  }
});

test('sparse and legacy manifests collect diagnostics without requiring optional arrays', async t => {
  const ctx = sandbox(t);
  const validator = new validate.SpiValidator(ctx);
  const path = ctx.write('contract.json', {});
  const ref = pathToFileURL(path).href;
  const missing = await validator.contract(ref);
  assert.equal(missing.ok, false);
  assert.ok(missing.checks.some(item => item.detail.includes('missing companion')));
  ctx.write('tck.json', {});
  const report = await validator.contract(ref);
  assert.equal(report.ok, false);
  assert.equal(report.contractId, null);
  const legacy = { contract: spec.id, contractUri: ref, transport: 'static', id: descriptor.id, static: {} };
  const item = ctx.write('home/contracts/local__sample@1/providers/demo.json', legacy);
  const cap = { contract: spec.id, contractUri: ref };
  ctx.write('capabilities.json', { spiVersion: '0.2', plugin: 'example', version: '1.0.0',
    provides: [legacy], consumes: [cap], subscribes: [{ ...cap, events: ['test'] }] });
  ctx.write('.harness-spi.json', { spiVersion: '0.2', bindings: {}, extra: {} });
  await validator.descriptor(item);
  const broken = await validator.plugin(ctx.cwd);
  assert.ok(broken.errors.length);
  ctx.write('contract.json', spec);
  ctx.write('tck.json', { ...suite, requiredFeatures: ['absent'] });
  ctx.write('capabilities.json', { spiVersion: '0.2', plugin: 'example', version: '1.0.0',
    provides: [{ contract: spec.id, id: descriptor.id }] });
  const plugin = await validator.plugin(ctx.cwd, { runTck: true });
  assert.ok(plugin.errors.some(error => error.includes('TCK failed')), JSON.stringify(plugin.errors));
  assert.ok(plugin.errors.some(error => error.includes('descriptor:demo')));
});

test('a resolver without wire metadata still reports failures and validates inline results', async t => {
  const ctx = sandbox(t);
  const resolver = new ContractUriResolver(ctx);
  const validator = new validate.SpiValidator({ ...ctx, uriResolver: resolver });
  const fetch = t.mock.method(resolver, 'fetchContract', async () => ({ ok: false }));
  assert.match(String((await validator.contract(spec.id)).errors), /Failed to fetch/);
  fetch.mock.mockImplementation(async () => ({ ok: true, contract: spec }));
  t.mock.method(resolver, 'fetchTck', async () => ({ ok: true, suite: { summary: 'fixture', ...suite } }));
  const report = await validator.contract(spec.id);
  assert.equal(report.resolvedUri, null);
  assert.equal(report.sha256, null);
  assert.ok((await validator.descriptor(descriptor)).ok);
});
