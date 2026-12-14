import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCliAction as run } from '../lib/cli-core.mts';
import * as registry from '../lib/contracts-lifecycle.mts';
import { executeCliArgv as cli } from '../scripts/harness-spi.mts';
import { sandbox, spec } from './sandbox.mts';

const target = { contractId: spec.id, domain: 'fixture.example', handle: 'fixture', tokenId: 'fixture',
  version: spec.version };
const attestation = { providerId: 'demo', contractId: spec.id, contractVersion: spec.version, tckPassed: true };

test('registry clients reject missing identifiers and invalid versions before making a request', async t => {
  const { env } = sandbox(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const empty = { env, domain: '', handle: '', tokenId: '', wellKnownUrl: '' };
  for (const call of [registry.registerFederatedDomain(empty), registry.unregisterFederatedDomain(empty),
    registry.syncFederatedDomain(empty), registry.registerPublisher(empty), registry.requestDomainChallenge(empty),
    registry.verifyDomainChallenge(empty), registry.revokePublisherToken(empty)]) {
    await assert.rejects(call, /required/);
  }
  await assert.rejects(registry.yankContractVersion({ ...target, env, version: 'x' }), /SemVer/);
  await assert.rejects(registry.publishProviderAttestation({ env,
    attestation: { ...attestation, contractVersion: 'x' } }), /SemVer/);
  assert.equal(fetch.mock.callCount(), 0);
});

test('registry actions preserve HTTP errors for every mutation and use typed defaults on partial replies', async t => {
  const ctx = sandbox(t);
  const { env } = ctx;
  env.HARNESS_SPI_CATALOG_URL = 'https://fixture.invalid';
  let response: object = { error: 'fixture offline' };
  let status = 503;
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    calls.push(String(init.method) + ' ' + String(input));
    return Response.json(response, { status });
  });
  const options = { ...target, ...attestation, contract: spec.id, tokenEnv: 'FIXTURE', noSave: true };
  const actions = ['contract.deprecate', 'contract.yank', 'contract.delete', 'federate.unregister', 'federate.sync',
    'auth.register', 'auth.domainChallenge', 'auth.domainVerify', 'auth.tokenCreate', 'auth.tokenList',
    'auth.tokenRevoke', 'providers.attest', 'providers.directory'] as const;
  for (const action of actions) {
    const failure = await run(action, options, ctx);
    assert.equal(failure.ok, false, action);
    assert.ok('error' in failure && failure.error === 'fixture offline', action);
  }
  assert.ok(calls.some(c => c.startsWith('DELETE https://fixture.invalid/')));
  assert.ok(calls.every(c => c.includes('https://fixture.invalid/')));
  status = 200;
  response = {};
  const opts = { ...target, env };
  assert.equal((await registry.deleteContract(opts)).deleted, true);
  assert.equal((await registry.deprecateContract({ ...opts, replacementId: 'demo@1' })).replacementId, 'demo@1');
  assert.equal((await registry.requestDomainChallenge(opts)).domain, target.domain);
  assert.deepEqual((await registry.listPublisherTokens(opts)).tokens, []);
  assert.deepEqual((await registry.fetchRegistryProviders(opts)).items, []);
  assert.equal((await registry.verifyDomainChallenge({ ...opts, challengeId: 'test' })).ok, true);
  response = { contractId: 'remote@1', deleted: false, dnsRecord: 'fixture.example', expiresAt: null };
  assert.equal((await registry.deleteContract(opts)).deleted, false);
  assert.equal((await registry.requestDomainChallenge(opts)).dnsRecord, 'fixture.example');
  assert.equal((await registry.createPublisherToken({ ...opts, expiresAt: '2030-01-01' })).expiresAt, null);
  response = { tokens: [{}, { id: 'x', expiresAt: null, label: null, revokedAt: null },
    { id: 'y', label: 'y', scopes: ['read'], createdAt: 'yesterday', expiresAt: 'later', revokedAt: 'today' }] };
  const { tokens } = await registry.listPublisherTokens(opts);
  assert.deepEqual(tokens.map(tok => tok.id), ['', 'x', 'y']);
  assert.equal(tokens[1]?.label, null);
  assert.deepEqual(tokens[2]?.scopes, ['read']);
  assert.ok((await cli(['auth', 'token-create', '--label=test', '--scopes=read', '--expires-in-days=1'], ctx)).ok);
  assert.ok((await cli(['providers', 'directory', '--contract=' + spec.id, '--trust=local',
    '--provider-id=demo', '--tck-passed'], ctx)).ok);
  assert.ok((await run('providers.directory', {}, ctx)).ok);
  assert.ok((await cli(['providers', 'directory'], ctx)).ok);
  assert.ok((await cli(['providers', 'directory', spec.id], ctx)).ok);
  assert.ok((await cli(['providers', 'directory', '--registry=https://fixture.invalid'], ctx)).ok);
  assert.ok((await cli(['providers', 'attest', 'demo', spec.id, '--version=1.0.0', '--no-tck-passed'], ctx)).ok);
  assert.ok((await cli(['auth', 'token-create'], ctx)).ok);
  response = { ok: true };
  assert.ok((await run('federate.register', { wellKnownUrl: 'https://fixture.invalid/discovery' }, ctx)).ok);
  for (const action of ['contract.deprecate', 'contract.yank', 'contract.delete', 'federate.unregister', 'federate.sync'] as const) {
    assert.ok((await run(action, { ...target, contract: spec.id }, ctx)).ok);
  }
});

test('publisher registration stores only successful replies in an isolated home', async t => {
  const ctx = sandbox(t);
  const { env, cwd } = ctx;
  env.HARNESS_SPI_REGISTRY_URL = 'https://fixture.invalid';
  env.FIXTURE = ' ';
  let body: object = { token: 'fixture', expiresAt: null, tokenId: 'fixture', scopes: ['read'], trust: 'local' };
  t.mock.method(globalThis, 'fetch', async () => Response.json(body));
  const created = await run('auth.register', { handle: 'demo', oidcJwt: 'fixture', tokenEnv: 'FIXTURE',
    githubTokenEnv: 'FIXTURE', label: 'example' }, ctx);
  assert.ok(created.savedTo?.startsWith(cwd));
  assert.equal(created.expiresAt, null);
  body = { token: 'fixture', expiresAt: '2030-01-01' };
  const minimal = await registry.registerPublisher({ env, handle: 'demo', token: 'fixture' });
  assert.ok(minimal.savedTo?.startsWith(cwd));
  assert.equal(minimal.trust, undefined);
  body = { token: 'fixture' };
  assert.equal((await registry.registerPublisher({ env, handle: 'demo' })).expiresAt, undefined);
  assert.equal((await registry.registerPublisher({ env, handle: 'demo', noSave: true })).savedTo, null);
});
