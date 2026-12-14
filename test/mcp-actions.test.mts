import assert from 'node:assert/strict';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { closeMcpCliWorker, handleRpc, invokeCli, STUDIO_RESOURCE_URI, type McpRpcResultPayload } from '../lib/mcp.mts';
import { sandbox, descriptor, spec, suite } from './sandbox.mts';

interface Session {
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly call: (name: string, args?: object, expected?: boolean) => Promise<McpRpcResultPayload>;
}
function session(t: TestContext): Session {
  const { cwd, env, write } = sandbox(t, buildCatalog);
  t.after(closeMcpCliWorker);
  write('contract.json', spec);
  write('tck.json', suite);
  write('descriptor.json', descriptor);
  write('capabilities.json', { spiVersion: '0.2', plugin: 'demo', version: spec.version, provides: [descriptor] });
  write('.harness-spi.json', { spiVersion: '0.2', bindings: {} });
  let id = 0;
  return { cwd, env, async call(name, args = {}, expected = true) {
    const rpc = await handleRpc({ id: ++id, jsonrpc: '2.0', method: 'tools/call',
      params: { name: 'spi_' + name, arguments: args } }, { defaultCwd: cwd, env });
    assert.equal(rpc?.id, id);
    const result = rpc?.result;
    assert.ok(result?.structuredContent && result.content?.[0], name);
    assert.equal(result.content[0].text, JSON.stringify(result.structuredContent, null, 2));
    assert.equal(!result.isError, expected, name + ' ' + result.content[0].text.slice(0, 260));
    return result;
  } };
}

test('MCP catalog resources, search, templates and protocol errors', async t => {
  const { env, cwd, call } = session(t);
  const rpc = (method: string, params: object = {}) =>
    handleRpc({ jsonrpc: '2.0', id: 1, method, params: { ...params } }, { env, defaultCwd: cwd });
  assert.equal(await handleRpc(null), null);
  assert.equal((await handleRpc({ id: 3 }))?.error?.code, -32600);
  assert.equal((await rpc('unknown'))?.error?.code, -32601);
  assert.equal((await rpc('tools/call'))?.error?.code, -32602);
  for (const protocolVersion of ['2024-11-05', 123]) {
    assert.equal((await rpc('initialize', { protocolVersion }))?.result?.protocolVersion,
      typeof protocolVersion === 'string' ? protocolVersion : '2025-11-25');
  }
  assert.deepEqual((await rpc('ping'))?.result, {});
  assert.ok(Array.isArray((await rpc('resources/templates/list'))?.result?.resourceTemplates));
  assert.ok((await rpc('resources/read'))?.error);
  for (const uri of ['spi://catalog/discovery', 'spi://registry/providers', 'spi://catalog/contracts/harness-discovery@1',
    'spi://catalog/base-objects/spi-container-lite', 'spi://catalog/schemas/provider-descriptor']) {
    const content = (await rpc('resources/read', { uri }))?.result?.contents?.[0];
    assert.equal(content?.uri, uri);
    assert.match(content.text, /"ok": true/);
  }
  env.HARNESS_SPI_STUDIO_HTML = join(cwd, 'missing');
  assert.match(String((await rpc('resources/read', { uri: STUDIO_RESOURCE_URI }))?.result?.contents?.[0]?.text), /build:studio/);
  assert.equal((await call('open_studio')).structuredContent?.view, 'explorer');
  const contract = 'harness-discovery@1';
  assert.equal((await call('open_studio', { contract, tab: 'tck', workspace: cwd })).structuredContent?.focusContract, contract);
  await call('app_state');
  await call('app_state', { contract });
  await call('catalog_discover');
  await call('search');
  const search = await call('search', { q: 'detect', kind: 'contract', cardinality: 'singleton', transport: 'exec',
    lang: 'ts', feature: 'demo', tag: 'tag', trust: 'official', status: 'stable', namespace: 'core', source_domain: 'example.org',
    limit: 2, offset: 1, max_tokens: 200 });
  assert.equal(search.structuredContent?.view, 'explorer');
  for (const [kind, id] of [['schemas', 'provider-descriptor'], ['patterns', 'singleton-di'], ['templates', 'provider'],
    ['base_objects', 'spi-container-lite']] as const) {
    await call(kind + '_list');
    await call(kind === 'base_objects' ? kind : kind + '_get', { id, lang: 'ts', fields: 'id,summary' });
  }
  await call('contract_resolve', { contract, range: '^1' });
  await call('contract_get', { contract, version: spec.version, fields: 'id,version' });
  await call('contract_versions', { contract });
  await call('construct_plan', { contract, role: 'provider', plugin_name: 'demo', provider_id: 'demo',
    transport: 'exec', features: ['detect'], lang: 'ts' });
  await call('codegen', { contract, lang: 'go', spi: false, out: join(cwd, 'sdk'), package_name: 'demo', provider_id: 'demo' });
  await call('codegen', { contract, out: join(cwd, 'sdk-ts') });
  await call('semver_check', { version: '1.0.0-rc.1', channel: contract, range: '^1.0.0-rc.1', compare_to: '1.0.0',
    include_prerelease: true, ref: contract });
  await call('semver_check', { version: 'bad' }, false);
});

test('MCP contract, plugin, binding, invocation and registry workflows stay inside the fixture', async t => {
  const { env, cwd, call } = session(t);
  const workspace = cwd;
  const contract = spec.id;
  const params = { id: 'fixture' };
  const envelope = { op: 'read', id: 'demo', spi: '0.2', contract, params };
  await call('contract_init', { contract: 'local/demo@1', name: 'Demo', version: spec.version, summary: spec.summary,
    cardinality: 'collection', fail_mode: 'fail-closed', dir: cwd });
  await call('contract_install_local', { dir: cwd, scope: 'user', workspace });
  await call('contract_validate', { target: cwd, version: spec.version });
  await call('contract_lint', { path: cwd });
  await call('contract_diff', { old_path: cwd, new_path: cwd });
  await call('contract_publish', { dir: cwd, registry: 'http://127.0.0.1:1' }, false);
  await call('validate_descriptor', { descriptor, check_contract: false });
  await call('validate_descriptor', { file: join(cwd, 'descriptor.json') });
  await call('validate_capabilities', { path: cwd, check_contracts: false });
  await call('validate_capabilities', { path: cwd });
  await call('validate_envelope', { envelope, kind: 'request', op: 'read', contract });
  await call('validate_envelope', { file: join(cwd, 'descriptor.json') }, false);
  await call('validate_bindings', { file: join(cwd, '.harness-spi.json'), workspace, scope: 'workspace' });
  await call('validate_plugin', { dir: cwd, run_tck: true });
  await call('plugin_sync', { dir: cwd, prune: true, dry_run: true });
  await call('plugin_sync');
  await call('providers_list', { workspace, contract });
  const binding = { contract, scope: 'user', workspace, provider: 'auto', order: ['demo'], disabled: ['other'],
    mode: 'singleton', fail_mode: 'fail-open', contract_range: '^1' };
  await call('bind', binding);
  await call('app_save_binding', binding);
  await call('validate_bindings');
  await call('explain');
  await call('explain', { ...binding, include_prerelease: true, lockfile_mode: 'off', cardinality: 'singleton' });
  const mock = { contract, op: 'read', params, mock_result: 42, provider: 'inline-mock', contract_range: '^1',
    cardinality: 'singleton', validate_output: false, workspace };
  const invoked = await call('invoke', mock);
  assert.match(String(invoked.content?.[0]?.text), /"output": 42/);
  await call('compare_providers', { ...mock, providers: ['inline-mock'] });
  await call('compare_providers', { contract, op: 'read' });
  await call('tck_verify', { contract, descriptor_path: join(cwd, 'descriptor.json'), strict_negative: true,
    contract_version: spec.version, run_composition: false, provider: 'demo', workspace });
  await call('app_event_test', { contract, type: 'sample.read', subject: 'example' });
  await call('doctor', { prune: true });
  await call('config_get');
  await call('config_catalog_add', { id: 'fixture', source: pathToFileURL(String(env.HARNESS_SPI_CATALOG_DIR)).href,
    priority: 1, domains: ['example.org'], scopes: ['@demo/*'], auth_token_env: 'TEST_ONLY' });
  await call('config_cache_clear');
  await call('lock_generate', { contracts: [contract], include_providers: true, workspace });
  await call('lock_verify', { workspace });
  const dir = join(cwd, 'registry');
  const options = { domain: 'example.org', registry_id: 'example', name: 'Example', base_url: 'https://example.org' };
  await call('registry_init', { dir, ...options });
  await call('registry_validate', { dir }, false);
  await call('registry_build', { dir, domain: options.domain, out: join(cwd, 'published') });
  await call('registry_validate', { dir: join(cwd, 'published') });
  await call('registry_export_worker', { ...options, out: join(cwd, 'worker') });
});

test('registry actions route requests to an isolated loopback fixture', async t => {
  const { call, env } = session(t);
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(String(req.url));
    req.resume();
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, items: [], tokens: [] }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const registry = 'http://127.0.0.1:' + address.port;
  env.HARNESS_SPI_REGISTRY_URL = registry;
  const domain = 'example.org';
  const contract = 'sample@1';
  const args = { domain, contract, registry, token_env: 'TEST_ONLY', reason: 'retired', version: spec.version };
  await call('contract_deprecate', { ...args, replacement: 'sample@2' });
  await call('contract_yank', args);
  await call('federate_register', { registry, url: registry + '/.well-known/harness-spi.json' });
  await call('federate_sync', args);
  await call('federate_unregister', args);
  await call('feed', { registry });
  await call('auth_register', { handle: 'fixture', registry, no_save: true });
  await call('auth_domain_challenge', { domain, registry, method: 'dns' });
  await call('auth_domain_verify', { domain, registry, challenge_id: 'fixture', method: 'dns' });
  await call('auth_tokens', { action: 'list', registry });
  await call('auth_tokens', { action: 'create', registry, label: 'example', scopes: ['read'], expires_in_days: 1 });
  await call('auth_tokens', { action: 'revoke', registry, token_id: 'fixture' });
  await call('providers_directory', { contract, trust: 'official', provider_id: 'demo', tck_passed: true, registry });
  await call('providers_attest', { provider_id: 'demo', contract_id: contract, contract_version: spec.version, registry,
    plugin_name: 'fixture', plugin_version: spec.version, repository_url: 'https://example.org', checks_passed: 1,
    checks_total: 1, summary: spec.summary });
  assert.equal(requests.length, 14);
  assert.ok(requests.some(path => path.includes('providerId=demo')));
});

test('in-process CLI errors distinguish unknown commands, help output, and valid config', async t => {
  const { cwd, env } = session(t);
  const helpRes = await invokeCli(['help'], { cwd, env });
  assert.equal(helpRes.ok, true);
  assert.match(String(helpRes.text), /harness-spi invoke/);
  assert.equal((await invokeCli(['unknown'], { cwd, env })).ok, false);
  assert.match(String((await invokeCli(['unknown'], { cwd, env })).error), /Unknown command/);
  assert.equal((await invokeCli(['config'], { cwd, env })).ok, true);
});
