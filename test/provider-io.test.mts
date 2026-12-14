import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { test } from 'node:test';
import { defineProvider, ExecProviderBase, StaticProviderBase } from '../lib/provider-base.mts';
import type { ProviderDescriptor, SpiContractDef, SpiOperationDef } from '../lib/types.mts';
import { sandbox, spec } from './sandbox.mts';

interface Local extends SpiContractDef<typeof spec.id, 'singleton', {
  read: SpiOperationDef<{ readonly id?: string }, number>;
  noop: SpiOperationDef<{ readonly id?: string }, null>;
}> {}

class Fixture extends StaticProviderBase<Local> {
  override readonly id = 'fixture';
  override readonly contract = spec.id;
  override readonly contractUri = 'spi://local/sample@1';
  override readonly contractVersion = spec.version;
  override readonly staticData = { read: 4 };
}
class Empty extends ExecProviderBase<Local> {
  override readonly contract = spec.id;
  override readonly contractVersion = spec.version;
  override readonly id = 'empty';
  override readonly execConfig = { command: process.execPath };
}

test('stdio keeps processing after malformed lines and missing operations', async t => {
  const { env } = sandbox(t);
  const fixture = new Fixture();
  assert.throws(() => new Empty().handle('read', {}), /support|handler/i);
  assert.equal(fixture.buildDescriptor().contractUri, fixture.contractUri);
  assert.deepEqual(fixture.buildDescriptor().static, { read: 4 });
  assert.equal(fixture.buildHybridUnixDescriptor('socket').contractUri, fixture.contractUri);
  assert.equal((await fixture.runMain('file://remote/unknown', [], { env })).mode, 'imported');
  const stdout = new PassThrough();
  const stdin = Readable.from([' \n{\nnull\n{"op":false}\n{"id":"b","op":"noop"}\n{"id":"c","op":"read"}\n']);
  assert.equal((await fixture.runMain(undefined, [], { env, stdin, stdout })).mode, 'stdio');
  const lines = String(stdout.read()).trim().split('\n');
  assert.equal(lines.length, 5);
  for (const line of lines.slice(0, 3)) assert.match(line, /INVALID_REQUEST/);
  assert.match(lines[3]!, /"id":"b".*UNSUPPORTED_OP/);
  assert.match(lines[4]!, /"id":"c".*"result":4/);
});

test('Unix providers recover after invalid input, register on startup and close idempotently', { timeout: 5000 }, async t => {
  const { cwd, env } = sandbox(t);
  const socket = join(cwd, 'test.sock');
  const fixture = new Fixture();
  mkdirSync(join(cwd, 'dir'));
  assert.throws(() => fixture.serveUnixSocket(join(cwd, 'dir'), { env }), /EISDIR|EPERM/);
  const server = await fixture.serveUnixSocket(socket, { env });
  t.after(() => server.close());
  const client = connect(server.socketPath);
  t.after(() => { client.destroy(); });
  await once(client, 'connect');
  client.write('\nnot-json\n');
  assert.match(String((await once(client, 'data'))[0]), /parse-error.*INVALID_REQUEST/);
  client.write('{"op":"read","id":"second"}\n');
  assert.match(String((await once(client, 'data'))[0]), /second.*"result":4/);
  await Promise.all([server.close(), server.close()]);
  const result = await fixture.runMain(undefined, ['--serve-unix', '--register', '--socket=' + socket],
    { env, signal: AbortSignal.abort() });
  assert.equal(result.mode, 'serve-unix');
  assert.ok(result.registration?.ok);
  assert.equal(existsSync(socket), false);
});

test('legacy descriptors retain metadata, imported scripts stay inert, handler faults remain correlated', async t => {
  const { env, cwd } = sandbox(t);
  class Legacy extends Fixture {
    override buildDescriptor(): ProviderDescriptor {
      return { id: this.id, contract: this.contract, metadata: { source: 'fixture' }, transport: 'static' };
    }
  }
  const legacy = new Legacy();
  const hybrid = legacy.buildHybridUnixDescriptor(join(cwd, 'demo'));
  assert.equal(hybrid.enabled, true);
  assert.equal(hybrid.name, legacy.id);
  assert.deepEqual(hybrid.metadata, { source: 'fixture' });
  const prior = process.argv;
  process.argv = [process.execPath];
  t.after(() => { process.argv = prior; });
  assert.equal((await legacy.runMain('module.mts')).mode, 'imported');
  const broken = defineProvider<Local>({ contract: spec.id, id: 'broken', contractVersion: spec.version,
    handlers: { read: () => { throw new Error('missing source'); }, noop: async () => Promise.reject('unreachable') } });
  assert.equal(broken.execConfig.args, undefined);
  for (const [op, message] of [['read', 'missing source'], ['noop', 'unreachable']] as const) {
    const result = await broken.handleEnvelope({ spi: '0.2', id: 'r1', contract: spec.id, op, params: {} });
    assert.equal(result.id, 'r1');
    assert.equal(result.error?.code, 'INTERNAL');
    assert.equal(result.error?.message, message);
  }
  process.argv = prior;
  assert.equal((await legacy.runMain(join(cwd, 'missing.mts'))).mode, 'imported');
  const local = await legacy.runMain(undefined, ['--serve-unix', '--socket', join(cwd, 'demo')],
    { env, signal: AbortSignal.abort() });
  assert.equal(local.mode, 'serve-unix');
  assert.equal(local.registration, undefined);
});
