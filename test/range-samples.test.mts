import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ver from '../lib/semver.mts';
import { synthesizeSchemaSample as sample, synthesizeOperationOutput, synthesizeOperationParams } from '../studio/schema-sample.ts';

test('partial, inclusive, union and prerelease range boundaries', () => {
  const bounds = [
    ['^0', '0.9.0', '1.0.0'], ['^0.0', '0.0.3', '0.1.0'], ['^0.0.2', '0.0.2', '0.0.3'],
    ['^0.1', '0.1.1', '0.2.0'], ['~2', '2.9.3', '3.0.0'], ['~2.2', '2.2.9', '2.3.0'],
    ['1 - 2', '2.9.9', '3.0.0'], ['1 - 2.1', '2.1.9', '2.2.0'], ['1 - 2.1.2', '2.1.2', '2.1.3'],
    ['>1', '2.0.0', '1.9.9'], ['>1.1', '1.2.0', '1.1.3'], ['>1.1.0', '1.1.1', '1.1.0'],
    ['<=1', '1.9.9', '2.0.0'], ['<=1.2', '1.2.8', '1.3.0'], ['<=1.0.0', '1.0.0', '1.0.1'],
    ['>=1 <2', '1.0.0', '2.0.0'], ['1.X || 3.4.x', '3.4.5', '2.0.0'],
    ['<1.3', '1.2.9', '1.3.0'], ['>=1.0.0-rc.1', '1.0.0-rc.2', '1.0.1-rc.1'],
  ] as const;
  for (const [input, inside, outside] of bounds) {
    const range = ver.SemverRange.parse(input);
    const v = ver.SemverVersion.parse(inside);
    assert.ok(v.satisfies(input) && v.satisfies(range), input);
    assert.equal(range.test(outside), false, input);
    assert.equal(range.maxSatisfying([v, 'bad', outside]), inside);
    assert.equal(range.maxSatisfying([outside]), null);
    assert.equal(String(ver.SemverRange.tryParse(input)), input);
    assert.equal(String(ver.SemverVersion.tryParse(inside)), inside);
    assert.equal(v.isPrerelease(), inside.includes('-'));
    assert.ok(v.matchesChannel('demo@' + v.epoch()));
  }
  for (const wildcard of ['*', 'X', 'x', '^*', '~*', '=*', '>=*', '<=*']) {
    assert.equal(ver.maxSatisfying(['2.4.0', '2.3.9', '3.0.0-beta'], wildcard), '2.4.0');
    assert.ok(ver.satisfiesSemver('3.0.0-beta', wildcard, { includePrerelease: true }));
  }
  for (const invalid of ['1 ||', 'x - 2', '2 - x', 'bad - 2', '1 - bad', '>*', '', 'bogus']) {
    assert.throws(() => ver.SemverRange.parse(invalid));
    assert.equal(ver.SemverRange.tryParse(invalid), null);
    assert.equal(ver.satisfiesSemver('1.0.0', invalid), false);
  }
  assert.equal(ver.SemverRange.tryParse(null), null);
  assert.throws(() => ver.SemverVersion.parse('01.2.3'));
  assert.equal(ver.SemverVersion.tryParse(null), null);
  assert.equal(ver.satisfiesSemver(null, '*'), false);
});

test('version ordering and contract epochs', () => {
  const order = ['1.0.0-a', '1.0.0-a.2', '1.0.0-a.10', '1.0.0-a.beta', '1.0.0-b', '1.0.0', '1.0.1', '1.1.0', '2.0.0'];
  for (const [i, value] of order.entries()) {
    const version = ver.SemverVersion.parse(value);
    for (const [j, other] of order.entries()) assert.equal(Math.sign(version.compareTo(other)), Math.sign(i - j));
  }
  assert.deepEqual(ver.parseSemver('1.2.3+v.2')?.build, ['v', '2']);
  assert.equal(ver.compareSemver('bad', '1.0.0'), 0);
  assert.equal(ver.parseContractEpoch('demo@1.2'), null);
  assert.equal(ver.compareSemver('1.0.0', null), 0);
  assert.equal(ver.semverEpoch('0.2.4'), '0.2');
  assert.equal(ver.semverEpoch(null), null);
  assert.equal(ver.channelToDefaultRange('demo@0.2'), '^0.2.0');
  assert.equal(ver.channelToDefaultRange(null), null);
  assert.equal(ver.resolveProviderContractVersion(null), null);
  assert.equal(ver.resolveProviderContractVersion({ contract: 'demo@2', contractVersion: 'bad' }), '2.0.0');
  assert.equal(ver.contractVersionMatchesChannel('demo@2', null), false);
  assert.equal(ver.contractVersionMatchesChannel('bad', '1.2.3'), false);
  for (const invalid of [null, 'bad', 'Bad Stem@1', 'demo@bad', 'demo@~1.2.bad']) assert.equal(ver.parseContractRef(invalid), null);
  for (const input of ['demo@0.2', 'demo@0.2.3', 'demo@^0.2.3']) assert.equal(ver.parseContractRef(input)?.contract, 'demo@0.2');
  assert.equal(ver.parseContractRef('demo@~1.2')?.contract, 'demo@1');
});

test('schema sample references, depth limits and alternatives', () => {
  for (const prefix of ['#/definitions/', '#/models/', '#/$defs/', '']) {
    const ref = { $ref: prefix + 'A' };
    assert.deepEqual(sample(ref), {});
    assert.deepEqual(sample({ ...ref, $defs: { A: { const: false } } }), false);
    assert.deepEqual(sample(ref, { models: { A: ref } }), {});
    assert.deepEqual(sample(ref, { maxDepth: 0 }), {});
  }
  assert.equal(sample({ type: ['null', 'number'], minimum: 2.5 }), 2.5);
  assert.equal(sample({ type: 'integer', maximum: -1.3 }), -1);
  assert.equal(sample({ type: ['null'] }), null);
  assert.equal(sample({ type: [] }), 'sample-value');
  assert.equal(sample({ oneOf: [{ type: 'null' }, { type: 'boolean' }] }), true);
  assert.equal(sample({ anyOf: [{ type: 'null' }] }), null);
  assert.equal(sample({ default: 'a', examples: ['b'] }), 'a');
  assert.equal(sample({ examples: ['b'], enum: ['c'] }), 'b');
  assert.equal(sample({ examples: [], enum: ['c'] }), 'c');
  const list = { items: { type: 'boolean' }, minItems: 3 } as const;
  assert.deepEqual(sample(list), [true, true]);
  assert.deepEqual(sample(list, { maxDepth: 0 }), []);
  assert.deepEqual(sample({ type: 'array' }, { mode: 'output' }), []);
  assert.deepEqual(sample({ type: 'object' }, { maxDepth: 0 }), {});
  assert.deepEqual(sample({ properties: { old: { deprecated: true }, a: { default: 1 } } }), { a: 1 });
  assert.deepEqual(synthesizeOperationOutput(null, 'op', { outputSchema: { type: 'array' } }), { ok: true });
  assert.deepEqual(synthesizeOperationParams(null, 'op', { inputSchema: { type: 'null' } }), {});
});

test('schema samples apply formats, field hints and string limits', () => {
  for (const [format, expected] of [['date-time', '2026-01-01T00:00:00.000Z'], ['uri', 'https://example.com'],
    ['url', 'https://example.com'], ['email', 'dev@example.com']] as const) assert.equal(sample({ format }), expected);
  assert.equal(sample({ minLength: 4, maxLength: 2 }), 'saxx');
  const fields = ['url', 'baseUrl', 'email', 'repoRoot', 'cwd', 'dir', 'path', 'file', 'harness', 'command', 'method',
    'text', 'body', 'prompt', 'key', 'namespace', 'id', 'userId'];
  const prose = 'Sample text payload for Harness SPI Playground.';
  assert.deepEqual(sample({ properties: Object.fromEntries(fields.map(key => [key, {}])), required: fields }), {
    url: 'https://example.com', baseUrl: 'https://example.com', email: 'dev@example.com', repoRoot: '.', cwd: '.', dir: '.',
    path: 'README.md', file: 'README.md', harness: 'claude', command: 'git status', method: 'GET',
    text: prose, body: prose, prompt: prose, key: 'sample-key', namespace: 'default', id: 'sample-id', userId: 'sample-userId',
  });
});
