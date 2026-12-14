import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createReferenceExtendedProviders } from '../examples/register-all.mts';
import { createReferenceVoiceProviders } from '../examples/voice-providers/register-all.mts';
import * as words from '../examples/voice-providers/text-utils.mts';

type Reference = ReturnType<typeof createReferenceExtendedProviders>[number] | ReturnType<typeof createReferenceVoiceProviders>[number];
type Case = readonly [operation: string, input: object, expected: object | string];
const [dlp, invoker, mail, catalog, discovery, lifecycle, rules, vault] = createReferenceExtendedProviders();

function fixture(t: TestContext): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spi-reference-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  return home;
}

function put(root: string, file: string, data: string): void {
  const dest = path.join(root, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data, { mode: 0o700 });
}

// The subprocess is given only fixture directories. In particular its PATH
// cannot discover installed tools, and no host identity or bindings are copied.
function examples(home: string, provider: Reference, scenarios: readonly Case[], overrides: NodeJS.ProcessEnv = {}): void {
  const entry = provider.execConfig.args?.[0];
  assert.ok(entry);
  const input = scenarios.map(([op, params], index) =>
    JSON.stringify({ spi: '0.2', id: String(index), contract: provider.contract, op, params })).join('\n');
  const { NODE_V8_COVERAGE, NODE_DISABLE_COMPILE_CACHE } = process.env;
  const output = execFileSync(process.execPath, [entry], {
    input, cwd: home, encoding: 'utf8', timeout: 15_000,
    env: { HOME: home, PATH: home, NODE_V8_COVERAGE, NODE_DISABLE_COMPILE_CACHE, ...overrides },
  });
  const frames = output.trimEnd().split('\n');
  assert.equal(frames.length, scenarios.length);
  for (const [index, [op, , expected]] of scenarios.entries()) {
    const envelope: unknown = JSON.parse(frames[index] ?? '');
    const response = typeof expected === 'string' ? { ok: false, error: { code: expected } } : { ok: true, result: expected };
    assert.partialDeepStrictEqual(envelope, { spi: '0.2', id: String(index), provider: provider.id, ...response },
      provider.id + ' ' + op + ' case ' + index + ': ' + frames[index]);
  }
}

test('filesystem discovery separates project markers, home directories and available commands', (t) => {
  const home = fixture(t);
  examples(home, catalog, [['list-definitions', {}, { definitions: [{ id: 'roo-code' }] }]]);
  examples(home, discovery, [['detect', {}, { detectedIds: [] }], ['get-harness', { id: 'missing' }, { harness: null }]]);
  put(home, 'AGENTS.md', 'fixture');
  put(home, 'claude', 'fixture');
  put(home, '.codex/config', '');
  put(home, 'config/opencode/init', '');
  examples(home, discovery, [
    ['detect', { scope: 'project', repoRoot: home }, { detectedIds: ['codex'] }],
    ['scan', { scope: 'global' }, { detectedIds: ['claude', 'codex', 'opencode'] }],
    ['get-harness', { id: ' claude ' }, { harness: { detected: true, metadata: { binaryPath: path.join(home, 'claude') } } }],
    ['get-harness', { id: '' }, 'INVALID_PARAMS'], ['get-harness', {}, 'INVALID_PARAMS'],
    ['resolve-homes', {}, { homes: { opencode: path.join(home, 'config/opencode') } }],
  ], { XDG_CONFIG_HOME: path.join(home, 'config') });
});

test('local invoker distinguishes availability, loopback fanout and filtered persisted sessions', (t) => {
  const home = fixture(t);
  examples(home, invoker, [
    ['list-targets', {}, { defaultTarget: 'loopback-dryrun' }],
    ['list-targets', { includeUnavailable: true, harness: 'codex-cli' }, { targets: [{ status: 'unavailable' }] }],
    ['list-targets', { harness: 'local-loopback' }, { targets: [{ status: 'ready' }] }],
    ['invoke-turn', { prompt: 'ping' }, { ok: true, target: 'loopback-dryrun' }],
    ['invoke-turn', { prompt: 'ping', target: 'local-loopback', cwd: home, sessionId: 'a', model: 'm', readOnly: true }, { sessionId: 'a', model: 'm' }],
    ['invoke-turn', { prompt: 'ping', target: 'missing' }, 'UNAVAILABLE'],
    ['invoke-turn', {}, 'INVALID_PARAMS'], ['invoke-turn', { prompt: ' ' }, 'INVALID_PARAMS'],
    ['fanout', { targets: ['default', 'claude', 'unknown'], prompt: 'ping' }, { succeeded: 1, failed: 2 }],
    ...[{}, { targets: [] }, { targets: [''] }, { targets: [0] }, { targets: ['a'], prompt: '' }, { targets: ['a'] }]
      .map((params): Case => ['fanout', params, 'INVALID_PARAMS']),
    ['list-sessions', {}, { sessions: [{ sessionId: 'local-loopback-default' }] }],
  ]);
  const ledger = 'harness-spi/local-cli-invoker-sessions.json';
  for (const text of ['{', '{}']) {
    put(home, ledger, text);
    examples(home, invoker, [['list-sessions', { limit: 0 }, { sessions: [{ target: 'loopback-dryrun' }] }]], { XDG_STATE_HOME: home });
  }
  put(home, 'codex', 'fixture');
  put(home, ledger, JSON.stringify([null, {}, { sessionId: 's', target: 'test', harness: 'code', status: 'running' }]));
  examples(home, invoker, [
    ['list-sessions', { target: 'test', status: 'running', limit: 1 }, { sessions: [{ sessionId: 's' }] }],
    ['list-sessions', { target: 'other' }, { sessions: [] }],
    ['list-targets', { harness: 'codex' }, { defaultTarget: 'codex-cli' }],
  ], { XDG_STATE_HOME: home });
});

test('maildir delivers and acknowledges local messages and checks signed fixture timestamps', (t) => {
  const home = fixture(t);
  examples(home, mail, [['status', {}, { connected: true }], ['inbox', {}, { messages: [] }]]);
  put(home, 'inbox/bad.json', '{');
  put(home, 'inbox/list.json', '[]');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = 'sha256=' + createHmac('sha256', 'fixture').update(timestamp + '.body').digest('hex');
  const signed = { payload: 'body', signature };
  examples(home, mail, [
    ['send', {}, 'INVALID_PARAMS'], ['send', { to: '' }, 'INVALID_PARAMS'], ['send', { to: 'a' }, 'INVALID_PARAMS'],
    ['send', { to: 'a', body: '' }, 'INVALID_PARAMS'], ['send', { to: '__tck_probe__', body: 'probe' }, { delivered: true }],
    ['send', { to: 'a', body: 'one', room: 'dev', correlationId: 'id' }, { delivered: true }],
    ['send', { to: 'b', body: 'two' }, { delivered: true }],
    ...['one', 'two'].map((body): Case => ['inbox', { limit: 2 }, { messages: [{ body }] }]),
    ['rooms', { includeArchived: true }, { rooms: [{ id: 'dev' }, { id: 'archive-spool' }] }],
    ['rooms', { limit: 1 }, { rooms: [{ id: 'general' }] }],
    ['peers', {}, { peers: [{ id: 'a' }] }], ['peers', { limit: 1, status: 'online', room: 'general' }, { peers: [{ status: 'online' }] }],
    ['peers', { status: 'all', room: 'none' }, { peers: [] }],
    ['ack', {}, 'INVALID_PARAMS'], ['ack', { messageId: '' }, 'INVALID_PARAMS'],
    ...['tck-1', 'msg_mock', 'a/b'].map((messageId): Case => ['ack', { messageId }, { acknowledged: true }]),
    ['ack', { messageId: 'ack', status: 'read', note: 'seen', identity: 'a' }, { messageId: 'ack' }],
    ...[{}, { payload: '' }, { payload: '', signature: '' }].map((params): Case => ['webhook-verify', params, 'INVALID_PARAMS']),
    ['webhook-verify', signed, { reason: 'invalid timestamp' }],
    ['webhook-verify', { ...signed, timestamp: '1', maxSkewSeconds: 0 }, { reason: 'timestamp outside skew window' }],
    ['webhook-verify', { ...signed, payload: 'changed', timestamp }, { valid: false }],
    ['webhook-verify', { ...signed, signature: 'sha256=a', timestamp }, { valid: false }],
    ['webhook-verify', { ...signed, timestamp, secretRef: 'TEST_SIGNER' }, { valid: true, keyId: 'TEST_SIGNER' }],
    ['webhook-verify', { ...signed, headers: { 'x-webhook-timestamp': timestamp } }, { valid: true, keyId: 'env-default' }],
  ], { HARNESS_SPI_MAILDIR_ROOT: home, HARNESS_SPI_MAILDIR_WEBHOOK_SECRET: 'fixture', TEST_SIGNER: 'fixture', AGENT_MAILDIR_IDENTITY: 'test' });
  assert.deepEqual(fs.readdirSync(path.join(home, 'acks')).sort(), ['a_b.json', 'ack.json']);
  examples(home, mail, [['webhook-verify', signed, { valid: false }], ['inbox', { limit: 0 }, { messages: [] }]], { XDG_DATA_HOME: home });
});

test('scanning and redaction walk nested fields, preserve clean values and reject malformed requests', (t) => {
  const home = fixture(t);
  const text = 'person@example.test';
  const payload = { password: 'fixture', note: [1, text, { password: null }], other: { password: '[REDACTED]' } };
  examples(home, dlp, [
    ['scan-payload', {}, 'INVALID_PARAMS'], ['redact-payload', { text: 2 }, 'INVALID_PARAMS'],
    ['scan-payload', { payload: [] }, 'INVALID_PARAMS'], ['scan-payload', { text: 'clear' }, { clean: true, decision: 'allow' }],
    ['scan-payload', { text }, { decision: 'ask' }], ['scan-payload', { payload, failOnSeverity: 'low' }, { decision: 'deny' }],
    ['redact-payload', { text, replacement: 'removed' }, { changed: true, redactedText: 'removed' }],
    ['redact-payload', { payload }, { changed: true, redactedPayload: { password: '[REDACTED]', note: [1, '[REDACTED]'] } }],
    ['redact-payload', { text: 'clear', payload: { values: [1, 2] } }, { changed: false, clean: true }],
  ]);
});

test('keychain metadata filters namespaces and deduplicates probe names without accessing host values', (t) => {
  const home = fixture(t);
  examples(home, vault, [['list-names', {}, { names: [] }]]);
  put(home, 'harness-spi/local-keychain-index.json', JSON.stringify([{}, null, { name: 'label' }, { name: 'label' }, { name: 'other', namespace: 'dev' }]));
  const names = ['__TCK_SAMPLE', '__tck_probe__'];
  examples(home, vault, [
    ['list-names', { prefix: 'la', namespace: 'default' }, { names: ['label'] }],
    ['list-names', { namespace: 'dev' }, { names: ['other'] }],
    ['resolve-env', { names: [...names, ...names], namespace: 'dev' }, { missingNames: names, env: {} }],
    ['provision', { names, target: 'test' }, { provisioned: false }],
    ['provision', { names }, 'INVALID_PARAMS'], ['provision', { names, target: '' }, 'INVALID_PARAMS'],
    ...['resolve-env', 'provision'].flatMap(op => [{}, { names: [] }, { names: [''] }, { names: [false] }]
      .map((params): Case => [op, params, 'INVALID_PARAMS'])),
  ], { XDG_CONFIG_HOME: home });
});

test('plugin lifecycle previews and writes versions only in a disposable repository', (t) => {
  const repoRoot = fs.mkdtempSync('/tmp/spi-plugin-');
  t.after(() => fs.rmSync(repoRoot, { recursive: true, force: true }));
  examples(repoRoot, lifecycle, [
    ['audit', {}, 'INVALID_PARAMS'], ['audit', { repoRoot: ' ' }, 'INVALID_PARAMS'],
    ['audit', { repoRoot: path.join(repoRoot, 'absent') }, 'UNAVAILABLE'],
    ['audit', { repoRoot }, { ok: true, version: null }], ['audit', { repoRoot, strict: true }, { ok: false }],
    ['validate-deploy', { repoRoot }, { ok: true }],
    ['validate-deploy', { repoRoot, siteDir: '.' }, { ok: false, errors: ['Missing ./package.json.'] }],
    ['scaffold', {}, 'INVALID_PARAMS'], ['scaffold', { name: '' }, 'INVALID_PARAMS'],
    ['scaffold', { name: 'test' }, 'INVALID_PARAMS'], ['scaffold', { name: 'test', dir: '' }, 'INVALID_PARAMS'],
    ['bump-version', { repoRoot, version: 'major' }, { newVersion: '1.0.0' }],
    ['scaffold', { name: 'Test Site', dir: repoRoot }, { ok: true, outDir: repoRoot }],
    ['audit', { repoRoot }, { ok: true, plugin: 'test-site', version: '0.1.0' }],
    ['configure-deploy', { repoRoot }, { updatedFiles: [] }],
    ['configure-deploy', { repoRoot, domain: 'example.test', dryRun: false }, { summary: 'Inspected deploy configuration target example.test' }],
    ['bump-version', { repoRoot }, 'INVALID_PARAMS'], ['bump-version', { repoRoot, version: '' }, 'INVALID_PARAMS'],
    ['bump-version', { repoRoot, version: 'wat' }, 'INVALID_PARAMS'],
    ['bump-version', { repoRoot, version: 'v2.3.4' }, { newVersion: '2.3.4' }],
    ['bump-version', { repoRoot, version: 'minor' }, { newVersion: '0.2.0' }],
    ['bump-version', { repoRoot, version: 'patch', dryRun: false }, { newVersion: '0.1.1' }],
    ['vendor', { repoRoot, checkOnly: true }, { updatedFiles: [] }],
    ['vendor', { repoRoot }, { vendoredCount: 3, updatedFiles: ['capabilities.json'] }],
  ]);
  assert.match(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'), /0\.1\.1/);
  put(repoRoot, 'site/package.json', '{"version":"1.2.3"}');
  put(repoRoot, 'site/plugin.site.json', '[]');
  put(repoRoot, '.antigravity-plugin/plugin.json', '{');
  put(repoRoot, 'site/wrangler.json', '{}');
  put(repoRoot, 'README.md', 'Example');
  examples(repoRoot, lifecycle, [
    ['audit', { repoRoot }, { ok: false, findings: [{ code: 'AUDIT_VERSION_DRIFT' }] }],
    ['validate-deploy', { repoRoot }, { ok: true, warnings: [] }],
    ['bump-version', { repoRoot, version: 'patch', dryRun: false }, { newVersion: '0.1.2' }],
  ]);
});

test('rule discovery respects project, global and harness filters and handles incomplete projections', (t) => {
  const home = fixture(t);
  examples(home, rules, [
    ['status', {}, { initialized: false, ruleCount: 0 }], ['sync', {}, { synced: false }],
    ['explain', {}, 'INVALID_PARAMS'], ['explain', { ruleId: '' }, 'INVALID_PARAMS'],
    ['subscribe', {}, 'INVALID_PARAMS'], ['subscribe', { source: '' }, 'INVALID_PARAMS'],
    ['subscribe', { source: '__tck_probe__' }, { addedRules: [] }],
  ]);
  put(home, 'AGENTS.md', '# Local');
  examples(home, rules, [['status', {}, { initialized: true, inSync: true, ruleCount: 1 }]]);
  put(home, '.agents/rules/plain.md', 'Plain');
  put(home, 'CLAUDE.md', '# Claude');
  put(home, 'GEMINI.md', '# Gemini');
  examples(home, rules, [['sync', {}, { synced: true }], ['explain', { ruleId: 'plain' }, { found: true }]]);
  put(home, '.rules/config.json', '{"hubs":[{"name":"fixture"}]}');
  put(home, '.rules/sub/code.md', '---\nid: only\ntitle: Test Title\nharnesses: [codex, claude]\nseverity: warn\ntags: example\n---\nBody');
  put(home, 'rulebook/rules/global.md', '---\ndescription: Global\nseverity: info\n---\nGlobal body');
  examples(home, rules, [
    ['status', { repoRoot: home }, { hubSource: 'fixture', ruleCount: 1 }],
    ['effective-rules', { scope: 'project', harness: 'CODEX' }, { rules: [{ id: 'only', tags: ['example'] }] }],
    ['effective-rules', { scope: 'global' }, { rules: [{ title: 'Global' }] }],
    ['effective-rules', { harness: 'other' }, { renderedMarkdown: '## Global (global)\nGlobal body' }],
    ['explain', { ruleId: 'title' }, { found: true, ruleId: 'only' }],
    ['explain', { ruleId: 'code.md' }, { found: true }], ['explain', { ruleId: 'absent' }, { found: false }],
    ['subscribe', { source: 'fixture' }, { subscribed: true, addedRules: ['only'] }],
  ], { XDG_CONFIG_HOME: home });
  put(home, '.rules/config.json', '{');
  examples(home, rules, [['status', {}, { hubSource: null }]]);
});

test('all four voices apply directives, rewrite and audit short and complex sentences', async (t) => {
  const home = fixture(t);
  const texts = [
    'Read this.',
    'BOTTOM LINE: Stop. Before deployment, verify the pipeline. We must avoid risk.',
    'It is important to note that personnel should utilize the script to verify the configuration and circle back.',
    'The deployment was validated by the team and the implementation was completed by reviewers before the final test.',
    'Perhaps we should consider the ramifications of this complicated recommendation for documentation interoperability and other operational dependencies; then the people who carry out the review must verify the new documentation carefully.',
  ];
  for (const voice of createReferenceVoiceProviders()) {
    const result = { profileId: voice.id };
    examples(home, voice, [
      ['get-profile', {}, result], ['render-directives', {}, result],
      ['render-directives', { audience: 'readers', task: 'review', channel: 'docs', intensity: 1 }, result],
      ...texts.flatMap((text, i): Case[] => {
        const contentType = [undefined, 'procedural', 'summary', 'general', 'descriptive'][i];
        return [['audit-text', { text, contentType }, result], ['transform-text', { text, contentType }, result]];
      }),
    ]);
    const audit = await voice.handle('audit-text', { text: texts[4] ?? '' });
    assert.ok(audit.violations.length > 0 && audit.score < 100);
    const rewrite = await voice.handle('transform-text', { text: texts[2] ?? '' });
    assert.ok(rewrite.transformedText && rewrite.transformedText !== texts[2]);
  }
});

test('voice helpers preserve capitalization, separate clauses and handle empty text', () => {
  assert.deepEqual(words.splitSentences('  '), []);
  assert.equal(words.estimateSyllables('!'), 1);
  assert.equal(words.estimateSyllables('zzzz'), 1);
  assert.equal(words.fleschKincaidGrade(''), 0);
  assert.equal(words.preserveCase('', 'word'), 'word');
  assert.equal(words.preserveCase('INPUT', ''), '');
  assert.equal(words.preserveCase('INPUT', 'read'), 'READ');
  assert.equal(words.preserveCase('Input', 'read'), 'Read');
  assert.equal(words.capitalizeSentence(' '), '');
  assert.equal(words.applyReplacements('big big', [{ id: 'a', reason: 'test', pattern: /big/, replacement: 'large' }]).text, 'large large');
  assert.deepEqual(words.splitLongSentence('', 5), []);
  assert.deepEqual(words.splitLongSentence('check the files to make sure they exist', 5), ['Check the files to make sure they exist.']);
  assert.deepEqual(words.splitLongSentence('read the text of this file to verify all the requested values', 6),
    ['Read the text of this file.', 'Verify all the requested values.']);
  assert.deepEqual(words.splitLongSentence('read this page, ask for help', 4), ['Read this page.', 'Ask for help.']);
  assert.deepEqual(words.splitLongSentence('if unsure, read the manual, ask for help', 4), ['If unsure, read the manual, ask for help.']);
});
