import { chmodSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { evaluateTckAssertions as check, validateOutputSchema as validate, runTckVerification } from '../lib/tck.mts';
import { descriptor, sandbox, spec, suite } from './sandbox.mts';

test('assertion failures preserve paths and distinguish missing values, wrong types, and bounds', () => {
  const path = 'a.b';
  const ranges = { minimum: 0, maximum: 2, minItems: 1, maxItems: 2, minLength: 1, maxLength: 2 };
  for (const type of ['string', 'array', 'object', 'boolean', 'number', 'integer', 'null'] as const) {
    const valid = { string: 'a', array: [1], object: {}, boolean: true, number: 1.5, integer: 1, null: null }[type];
    assert.deepEqual(check({ a: { b: valid } }, [{ path, type, exists: true, equals: valid }]), []);
    for (const invalid of [null, NaN, 1.5, [], 'text']) {
      if (type === 'array' && Array.isArray(invalid) || type === 'null' && invalid === null ||
        type === 'number' && invalid === 1.5 || type === 'string' && typeof invalid === 'string') continue;
      assert.match(String(check({ a: { b: invalid } }, [{ path, type }])), /a.b/);
    }
  }
  for (const invalid of [null, undefined, 1]) assert.match(String(check({ a: invalid }, [{ path, exists: true }])), /exist/);
  for (const value of [NaN, 'abc', '', [], [1, 2, 3], -1, 4, null]) {
    assert.ok(check({ a: { b: value } }, [{ path, ...ranges, enum: ['x'], pattern: '^x$', equals: 1 }]).length >= 7);
  }
  assert.deepEqual(check(1, [{ path: '', minimum: 1, maximum: 1 }]), []);
});

test('schema validation follows local definitions, open enums and composite alternatives', () => {
  for (const prefix of ['#/models/', '#/definitions/', '#/$defs/', '']) {
    const ref = { $ref: prefix + 'A' };
    assert.match(String(validate({}, ref)), /unresolved/);
    assert.deepEqual(validate(3, { ...ref, $defs: { A: { const: 3 } } }), []);
    assert.deepEqual(validate(3, ref, { models: { A: ref } }), []);
  }
  const choices = [{ const: false }, { type: 'number' }] as const;
  for (const schema of [{ oneOf: choices }, { anyOf: choices }]) {
    assert.deepEqual(validate(4, schema), []);
    assert.match(String(validate([], schema)), /branch/);
  }
  for (const open of [{ kind: 'open-enum' }, { enumKind: 'open' }, { 'x-enumKind': 'open' },
    { 'x-enum-kind': 'open' }, { 'x-open-enum': true }] as const) {
    assert.match(String(validate(1, { ...open, enum: ['a'] })), /open-enum/);
    assert.deepEqual(validate('b', { ...open, enum: ['a'] }), []);
  }
  assert.match(String(validate('abc', { maxLength: 2 })), /maxLength/);
  assert.match(String(validate(1, { minimum: 2 })), /minimum/);
  assert.match(String(validate(1, { maximum: 0 })), /maximum/);
  assert.deepEqual(validate(null, { type: ['string', 'null'] }), []);
  assert.equal(validate({ known: undefined, other: 2 }, { required: ['known'], properties: { known: {} },
    additionalProperties: { type: 'string' } }).length, 2);
});

test('verification distinguishes missing providers, optional checks and strict negatives', async t => {
  const { env, cwd: workspaceRoot, write } = sandbox(t);
  const options = { env, workspaceRoot, contractId: spec.id };
  for (const opt of [{}, { providerId: 'absent' }, { descriptorPath: workspaceRoot + '/absent' }]) {
    assert.match(String((await runTckVerification({ ...options, ...opt })).error), /registered|Unreadable/);
  }
  const contractUri = pathToFileURL(write('contract.json', spec)).href;
  const descriptorPath = write('provider.json', { ...descriptor, contractUri });
  assert.match(String((await runTckVerification({ ...options, descriptorPath })).error), /TCK suite/);
  const unsupported = { op: 'unknown', expectErrorCode: 'UNSUPPORTED_OP', expectRetryable: true };
  const params = { repoRoot: '.', cwd: '.' };
  write('tck.json', { ...suite, requiredFeatures: ['read', 'absent'], checks: [
    { id: 'optional', op: 'unknown', expectOk: true, optional: true }, { id: 'missing', whenFeature: 'absent' },
    { id: 'reject', op: 'read', expectOk: false }, { id: 'code', op: 'unknown', expectErrorCode: 'INVALID_PARAMS' },
    { id: 'retry', ...unsupported }, { id: 'bad-value', op: 'read', expectOk: true, assertions: [{ path: '', equals: false }] },
    { id: 'sla', op: 'read', expectOk: true, maxDurationMs: -1, repeat: 2, params },
  ], negative: [
    { id: 'optional', op: 'unknown', optional: true, expectErrorCode: 'INVALID_PARAMS', params },
    { id: 'retry', ...unsupported }, { id: 'code', op: 'unknown', expectErrorCode: 'INTERNAL' },
    { id: 'unexpected', op: 'read', optional: true }, { id: 'missing', whenFeature: 'absent' },
  ], compositionChecks: [{ id: 'future', kind: 'unsupported', params }] });
  for (const strictNegative of [true, false]) {
    const report = await runTckVerification({ ...options, descriptorPath, strictNegative });
    const checks = report.checks;
    assert.ok(checks && !report.ok);
    for (const [id, message] of [['code', /error.code/], ['retry', /retryable/], ['bad-value', /equal/],
      ['sla', /SLA/], ['reject', /structured error/], ['negative:retry', /retryable/], ['future', /unsupported/]] as const) {
      assert.match(String(checks.find(c => c.id === id)?.detail), message);
    }
    assert.equal(checks.find(c => c.id === 'negative:optional')?.skipped, !strictNegative);
    assert.equal(checks.find(c => c.id === 'negative:unexpected')?.skipped, !strictNegative);
  }
});

test('legacy and mismatched descriptors surface version, health and composition diagnostics', async t => {
  const { write, cwd: workspaceRoot, env } = sandbox(t);
  const contractUri = pathToFileURL(write('contract.json', spec)).href;
  write('tck.json', { contract: spec.id, summary: 'Composition', compositionChecks: [
    { id: 'closed', kind: 'pipeline-fail-closed', op: 'missing' },
    { id: 'collection', kind: 'collection-isolation', op: 'missing' },
  ] });
  const bare = { id: 'local', transport: 'static', static: {}, contractUri,
    health: { mode: 'file-exists', path: workspaceRoot + '/absent' } };
  for (const version of [undefined, '2.0.0']) {
    const descriptorPath = write('old.json', { ...bare, contractVersion: version });
    chmodSync(descriptorPath, 0o666);
    const result = await runTckVerification({ env, workspaceRoot, contractId: spec.id, descriptorPath });
    const checks = result.checks;
    assert.ok(checks);
    assert.match(String(checks.find(c => c.id === 'contract-version-valid')?.detail), version ? /mismatched/ : /Legacy/);
    assert.match(String(checks.find(c => c.id === 'descriptor-permissions')?.detail), /invalid-permissions/);
    for (const id of ['collection', 'closed']) assert.equal(checks.find(c => c.id === id)?.passed, false);
  }
});
