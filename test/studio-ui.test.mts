import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { setImmediate as settle } from 'node:timers/promises';
import { JSDOM } from 'jsdom';
import pkg from '../package.json' with { type: 'json' };
import { App, effects } from './studio-host.mts';

const discovery = 'harness-discovery@1';
const voice = 'voice-profile@0.1';
const catalog = {
  catalogs: [{ id: 'local', ok: true, transport: 'file' }, { id: 'missing', ok: false }],
  contracts: [{ id: discovery, summary: '<i>literal</i>' }, { id: voice }, { id: 'custom' }],
  baseObjects: [{ id: 'base', languages: ['ts', 'go'] }, { id: 'legacy' }],
};
const providers = { spiHome: '/fixture', providers: [
  { id: 'primary', contract: discovery, priority: 5, features: ['local'], health: { ok: true, status: 'ready' } },
  { id: 'other', contract: discovery }, { id: 'writer', contract: voice },
] };
const contract = { id: discovery, supportedTransports: ['exec'], aiHints: { constructorRecipe: 'recipe' },
  operations: { detect: { required: true, summary: 'Discover' }, list: {} } };
const explain = { winners: [{ id: 'primary', transport: 'exec', contractVersion: '1.0.0' }] };
const invocation = { contract: discovery, provider: 'primary', op: 'detect', ok: true, params: { local: true },
  transport: 'exec', tier: 'auto', contractVersion: '1.0.0', durationMs: 3, output: { a: 1, b: 1, c: 1 },
  validation: { input: { ok: true }, output: { ok: true } } };
const comparison = { contract: discovery, op: 'detect', baselineProvider: 'primary', params: {}, ok: true,
  summary: { succeeded: 3, total: 4 }, runs: [
    invocation, { provider: 'other', ok: true, output: { systemPrompt: 'prompt' }, diffFromBaseline: { identical: true } },
    { provider: 'third', ok: true, output: { transformedText: 'short' },
      diffFromBaseline: { changed: ['b'], added: ['d'], removed: ['c'] } },
    { provider: 'inline-mock', ok: false, error: 'bad output', schemaErrors: ['missing d'] },
  ] };

test('Studio renders and routes host events without a live MCP server', async t => {
  const dom = new JSDOM('<div id="root"></div>');
  const { document } = dom.window;
  Object.defineProperty(globalThis, 'document', { configurable: true, value: document });
  t.after(() => { dom.window.close(); Reflect.deleteProperty(globalThis, 'document'); });
  const hook = registerHooks({ resolve(name, context, next) {
    if (name === '@modelcontextprotocol/ext-apps' && context.parentURL?.endsWith('/studio/main.ts')) {
      return { shortCircuit: true, url: new URL('./studio-host.mts', import.meta.url).href };
    }
    return next(name, context);
  } });
  try { await import(new URL('../studio/main.ts', import.meta.url).href); }
  finally { hook.deregister(); }
  await settle();
  const host = App.current;
  const element = (selector: string): HTMLInputElement => {
    const node = document.querySelector<HTMLInputElement>(selector);
    assert.ok(node, selector);
    return node;
  };
  const click = async (selector: string): Promise<void> => { element(selector).click(); await settle(); };
  const tab = (name: string): Promise<void> => click('[data-tab="' + name + '"]');
  const edit = async (selector: string, value: string, event = 'input'): Promise<void> => {
    const node = element(selector);
    node.value = value;
    node.dispatchEvent(new dom.window.Event(event));
    await settle();
  };
  const contains = (text: string): void => { assert.ok(document.body.textContent?.includes(text), text); };
  const result = (structuredContent: object): void => host.ontoolresult({ structuredContent });
  const reply = (name: string, structuredContent: object): void => { host.responses.set('spi_' + name, { structuredContent }); };
  const lastArgs = (): object | undefined => host.calls.at(-1)?.arguments;
  assert.deepEqual(host.calls.map(c => c.name), ['spi_app_state', 'spi_contract_get']);
  host.onhostcontextchanged({ styles: { variables: { accent: 'blue' }, css: { fonts: 'demo' } } });
  assert.deepEqual(effects, ['dark', { accent: 'blue' }, 'demo']);
  host.ontoolinput({});
  contains('Syncing');
  contains('v' + pkg.version);
  for (const payload of [{}, { content: [{}] }, { content: [{ text: 'broken' }] }, { content: [{ text: 'null' }] }]) {
    host.ontoolresult(payload);
  }
  for (const name of ['constructor', 'tck', 'graph', 'playground', 'explorer']) await tab(name);
  reply('app_state', { catalog, providers, explain });
  reply('contract_get', { contract });
  await click('#btnRefreshCatalog');
  contains('<i>literal</i>');
  assert.equal(document.querySelector('i'), null);
  contains('recipe');
  await edit('#spiSearchInput', 'voice');
  host.responses.set('spi_search', { content: [{ text: JSON.stringify({ search: {
    totalMatches: 1, returned: 1, source: 'local', results: [{ id: voice, summary: 'Found voice' }],
  } }) }] });
  for (const key of ['Space', 'Enter']) element('#spiSearchInput').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key }));
  await settle();
  assert.deepEqual(lastArgs(), { q: 'voice', limit: 12 });
  contains('Found voice');
  reply('search', { search: {} });
  await click('#btnRunSearch');
  contains('No matches');
  host.responses.set('spi_search', new Error('unavailable'));
  await click('#btnRunSearch');
  contains('unavailable');
  reply('base_objects', { baseObject: { id: 'base', implementations: { ts: { code: 'sample code' } } } });
  await click('[data-load-base]');
  contains('sample code');
  reply('base_objects', { baseObject: { id: 'base' } });
  await edit('#baseLangSelect', 'go', 'change');
  assert.deepEqual(lastArgs(), { id: 'base', lang: 'go' });
  await click('[data-select-contract]');
  await click('#btnJumpConstruct');
  await click('#btnBuildPlan');
  assert.ok(!JSON.stringify(lastArgs()).includes('plugin_name'));
  await edit('#cPluginName', ' demo ');
  reply('construct_plan', { plan: { contract: discovery, pluginName: 'demo', baseObjects: [{ id: 'base' }], capabilities: {} } });
  await click('#btnBuildPlan');
  assert.match(JSON.stringify(lastArgs()), /"plugin_name":"demo"/);
  await click('#btnAttachCtx');
  await click('#btnSendBuildMsg');
  assert.match(JSON.stringify(effects.at(-2)), /spi:\/\/catalog\/contracts/);
  assert.match(JSON.stringify(effects.at(-1)), /demo/);
  await tab('explorer');
  await click('#btnJumpTck');
  await click('#btnRunTck');
  assert.deepEqual(lastArgs(), { contract: discovery });
  await edit('#tckProviderInput', 'primary');
  reply('tck_verify', { tck: { ok: true, summary: { passed: 1, executed: 1 }, checks: [{ ok: true, name: 'ping' }] } });
  await click('#btnRunTck');
  assert.deepEqual(lastArgs(), { contract: discovery, provider: 'primary' });
  contains('PASS');
  reply('app_event_test', { delivered: true });
  await click('#btnTestEvent');
  contains('delivered');
  host.ontoolresult({ content: [{ text: JSON.stringify({ view: 'tck', tck: { ok: false, checks: [{ ok: false }] } }) }] });
  contains('FAIL');

  await tab('graph');
  await click('#btnRunExplain');
  assert.deepEqual(lastArgs(), { contract: discovery });
  reply('explain', { explain: { directive: 'auto' } });
  await edit('#explainRangeInput', ' ^1 ');
  await click('#btnRunExplain');
  assert.deepEqual(lastArgs(), { contract: discovery, contract_range: '^1' });
  await click('#btnBindAuto');
  reply('app_save_binding', { ok: true });
  await click('#btnBindBuiltin');
  contains('-> builtin');
  await click('[data-pin-provider]');
  contains('-> primary');
  await click('[data-try-provider]');
  await click('#btnPgRunSingle');
  assert.match(JSON.stringify(lastArgs()), /"provider":"primary"/);
  await tab('explorer');
  await click('#btnJumpPlayground');
  await edit('#pgOpSelect', 'list', 'change');
  await click('#pgValidateToggle');
  await click('#btnPgResetSample');
  const before = host.calls.length;
  for (const input of ['{', 'null', '[]', '2']) {
    await edit('#pgParamsEditor', input);
    await click('#btnPgRunSingle');
    await click('#btnPgCompare');
  }
  assert.equal(host.calls.length, before);
  await edit('#pgParamsEditor', '');
  await click('#pgToggleMock');
  await edit('#pgMockEditor', '{');
  await click('[data-pg-swap="inline-mock"]');
  assert.equal(host.calls.length, before);
  await edit('#pgMockEditor', '');
  await edit('#pgRangeInput', ' ^1 ');
  reply('invoke', { invocation });
  await click('[data-pg-swap="inline-mock"]');
  assert.deepEqual(lastArgs(), { contract: discovery, op: 'list', provider: 'inline-mock', params: {},
    mock_result: {}, contract_range: '^1', validate_output: false });
  await click('[data-pg-cmp-toggle]');
  await click('[data-pg-cmp-toggle]');
  reply('compare_providers', { comparison });
  await click('#btnPgCompare');
  assert.match(JSON.stringify(lastArgs()), /inline-mock/);
  contains('Identical to baseline');
  contains('changed[b]');
  contains('missing d');
  await click('#pgToggleMock');
  await click('[data-pg-swap="auto"]');
  reply('invoke', { invocation: { ...invocation, provider: 'other', output: { a: 1, b: 2, d: 3 } } });
  await click('[data-pg-swap="other"]');
  contains('changed=[b]');
  contains('added=[d]');
  contains('removed=[c]');
  const failed = { ok: false, errors: ['invalid'] };
  reply('invoke', { invocation: { ok: false, error: 'failed', validation: { input: failed, output: failed } } });
  await click('#btnPgRunSingle');
  contains('Output Schema Mismatch');
  reply('invoke', { invocation });
  for (let i = 0; i < 12; i++) await click('#btnPgRunSingle');
  contains('Recent Swap Runs (12)');
  assert.equal(document.querySelectorAll('[data-pg-history]').length, 8);
  await click('[data-pg-history]');
  assert.equal(element('#pgOpSelect').value, 'detect');

  reply('contract_get', { contract: { id: voice, operations: { 'audit-text': {}, 'transform-text': {} } } });
  await edit('#pgContractSelect', voice, 'change');
  assert.equal(element('#pgOpSelect').value, 'transform-text');
  await edit('#pgOpSelect', 'audit-text', 'change');
  assert.match(element('#pgParamsEditor').value, /procedural/);
  host.responses.set('spi_contract_get', { content: [{}] });
  await edit('#pgContractSelect', 'custom', 'change');
  await edit('#pgOpInput', ' custom-op ');
  await edit('#pgRangeInput', '');
  reply('compare_providers', {});
  assert.ok(element('#btnPgCompare').disabled);
  await click('#btnPgRunSingle');
  assert.deepEqual(lastArgs(), { contract: 'custom', op: 'custom-op', provider: 'auto', params: {}, validate_output: false });
  host.ontoolinput({ arguments: { tab: 'playground', contract: discovery } });
  result({ view: 'playground', catalog, contract, focusContract: discovery, providers, explain, search: {}, plan: {}, invocation });
  for (const output of [1, 'string', [], {}, [], null, { transformedText: 'done', standard: 'basic',
    metrics: { wordCountBefore: 2, wordCountAfter: 1 } }]) {
    result({ invocation: { ...invocation, provider: 'other', output } });
    result({ invocation });
  }
  result({ comparison });
  contains('Baseline');
  result({ comparison: {} });
  result({ view: 'constructor' });
  contains('Files & Base Objects (0)');
  result({ plan: { sampleDescriptor: { id: 'sample-descriptor' } } });
  contains('sample-descriptor');
  result({ view: 'tck', tck: { contract: discovery, contractVersion: '1.0.1', error: 'unsupported' } });
  contains('unsupported');
  result({ tck: { checks: [{ id: 'unused', skipped: true, category: 'optional' },
    { id: 'ping', category: 'check', passed: true, durationMs: 3 }] } });
  contains('SKIP');
  contains('3ms');
  contains('PASS');
  result({ view: 'graph', explain: { contract: discovery } });
  contains('builtin-fallback');
  result({ explain: { contract: discovery, directive: 'forced' } });
  contains('forced');
  result({ explain: { contract: discovery, contractRange: '^1.0', ...explain, candidates: [] } });
  contains('^1.0');
  contains('v1.0.0');
  result({ view: 'playground', invocation });
  result({ invocation: { ...invocation, provider: 'replica', validation: {} } });
  contains('Identical output to primary');
  result({ comparison: { ...comparison, summary: { identicalOutputs: true, fastestProvider: 'primary',
    fastestMs: 3, allSchemaValid: true }, runs: [{ ...invocation, schemaValid: true }, { ...invocation, schemaValid: null }] } });
  for (const label of ['Identical Outputs', 'Fastest: primary', 'All Schema Valid', 'Schema OK']) contains(label);
  result({ comparison: { error: 'comparison unavailable' } });
  contains('comparison unavailable');
  result({ invocation: { ...invocation, output: { transformedText: 'result', metrics: { wordCountBefore: 2 } } } });
  contains('Words:');
  await edit('#pgRangeInput', '');
  for (const node of Array.from(document.querySelectorAll<HTMLInputElement>('[data-pg-cmp-toggle]'))) {
    if (node.checked) await click('[data-pg-cmp-toggle="' + node.getAttribute('data-pg-cmp-toggle') + '"]');
  }
  element('#btnPgCompare').dispatchEvent(new dom.window.Event('click'));
  await settle();
  assert.ok(!JSON.stringify(lastArgs()).includes('mock_result'));
  result({ view: 'explorer', focusContract: 'custom', contract: { id: 'custom' } });
  await click('#btnRefreshCatalog');
  result({ contract: { id: 'custom', operations: { probe: {} } } });
  await click('#btnRefreshCatalog');
  await tab('playground');
  assert.equal(element('#pgOpSelect').value, 'probe');
});
