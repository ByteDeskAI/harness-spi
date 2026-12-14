import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  BridgeTarget,
  createCodegenEngine,
  renderTsType,
  type EmitterContext,
  type IrNamedStructModel,
  type RawContractInput,
} from '../lib/codegen-core/index.mts';

const contract: RawContractInput = {
  id: 'fixture@1',
  name: 'Fixture',
  version: '1.0.0',
  summary: 'Echo the original request.',
  operations: { echo: {} },
};

test('bridge bundles ship the same Swift source with or without the companion smoke test', () => {
  const target = new BridgeTarget();
  const ir = createCodegenEngine().normalize(contract);
  const ctx: EmitterContext = { ir, options: {}, renderType: renderTsType };
  const full = target.emitBundle(ir);
  const runtime = target.emitBundle(ir, { emitTests: false });
  assert.deepEqual(runtime.files, full.files.filter((file) => file.kind !== 'tck'));
  const files = new Map(full.files.map((file) => [file.path, file.content]));
  assert.match(files.get('spi_bridge.swift') ?? '', /public enum FixtureV1Bridge/);
  assert.match(files.get('manifest.json') ?? '', /"spi_bridge\.swift"/);
  assert.equal(files.get('spi-bridge.sh'), target.emitConsumerPort(ir, ctx));
  assert.equal(files.get('spi_bridge.rb'), target.emitProviderBase(ir, ctx));
  assert.equal(files.get('spi_bridge.rs'), target.emitMockDouble(ir, ctx));
  assert.equal(files.get('bridge_test.sh'), target.emitTckSuite(ir, ctx));
});

test('bridge model projections preserve request fields, open operations and closed reply variants', () => {
  const target = new BridgeTarget();
  const ir = createCodegenEngine().normalize(contract);
  const ctx: EmitterContext = { ir, options: {}, renderType: renderTsType };
  const stringType = { kind: 'primitive', primitive: 'string' } as const;
  const request: IrNamedStructModel = {
    kind: 'named-struct',
    name: 'Request',
    fields: ['id', 'op'].map((name) => ({ name, type: stringType, required: true })),
  };
  assert.equal(target.mapPrimitive(stringType), 'string');
  assert.equal(target.emitStruct(request, ctx), 'struct Request { id, op }');
  assert.equal(target.emitValidator(request), 'validate request via harness-spi validate envelope');
  const values = ['ok', 'error'];
  const variants = values.map((tagValue) => ({ tagValue, type: stringType }));
  assert.equal(
    target.emitOpenEnum({ kind: 'open-enum', name: 'Op', values: ['echo'] }),
    'open-enum Op { echo | string }',
  );
  assert.equal(target.emitClosedEnum({ kind: 'closed-enum', name: 'Status', values }), 'enum Status { ok | error }');
  assert.equal(
    target.emitTaggedUnion({ kind: 'tagged-union', name: 'Reply', discriminator: 'status', variants }, ctx),
    'union Reply (status)',
  );
});

const driver = String.raw`
import Foundation

struct Request: Decodable {
    let op: String
}

if CommandLine.arguments[1] == "serve" {
    FixtureV1Bridge.runStdio(providerId: CommandLine.arguments[2]) { line in
        let request = try? JSONDecoder().decode(Request.self, from: Data(line.utf8))
        switch request?.op {
        case "echo": return line
        case "broken": return "{}\n{}"
        case "fragment": return "\n[1,\ntrue, null]\n"
        default: return nil
        }
    }
} else {
    do {
        let op = CommandLine.arguments[1]
        let output = try CommandLine.arguments.count == 2
            ? FixtureV1Bridge.invoke(op: op)
            : FixtureV1Bridge.invoke(op: op, paramsJson: CommandLine.arguments[2])
        FileHandle.standardOutput.write(Data(output.utf8))
    } catch {
        if case let .nonzeroExit(status, output, diagnostics) = error {
            precondition(status == 23 && output == #"{"ok":false}"#)
            precondition(diagnostics == (CommandLine.arguments[1] == "failure" ? "fixture failed" : ""))
        }
        FileHandle.standardError.write(Data(error.localizedDescription.utf8))
        exit(1)
    }
}
`;

// Write diagnostics first so sequential reads of stdout and then stderr would hang.
const cli = `#!/usr/bin/env node
import assert from 'node:assert/strict';
const [action, contract, op, flag, params, format] = process.argv.slice(2);
assert.deepEqual([action, contract, flag, format], ['invoke', 'fixture@1', '--params', '--json']);
switch (op) {
  case 'defaults':
    assert.equal(params, '{}');
    process.stdout.write('{"ok":true}\\n');
    break;
  case 'large':
    process.stderr.write('e'.repeat(1024 * 1024), () => {
      process.stdout.write(JSON.stringify({ result: 'x'.repeat(1024 * 1024), params }));
    });
    break;
  case 'failure':
  case 'failure-json':
    process.stdout.write('{"ok":false}');
    if (op === 'failure') process.stderr.write('fixture failed');
    process.exitCode = 23;
    break;
  case 'invalid-utf8': process.stdout.write(Buffer.from([0xff])); break;
  case 'bad-json': process.stdout.write('not JSON'); break;
  default: throw new Error('Unexpected operation');
}
`;

test('generated Swift bridge compiles with Swift 6 strict concurrency', async (t) => {
  const build = path.resolve(import.meta.dirname, '../.build');
  mkdirSync(build, { recursive: true });
  const cwd = mkdtempSync(path.join(build, 'swift-bridge-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const modules = path.join(cwd, 'modules');
  const bin = path.join(cwd, 'fixture-cli.mts');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TMPDIR: cwd,
    TMP: cwd,
    TEMP: cwd,
    CLANG_MODULE_CACHE_PATH: modules,
    SWIFT_MODULECACHE_PATH: modules,
    HARNESS_SPI_BIN: bin,
  };
  const bundle = createCodegenEngine().generate(contract, { target: 'bridge' });
  const bridge = bundle.files.find((file) => file.path === 'spi_bridge.swift');
  assert.ok(bridge);
  writeFileSync(path.join(cwd, bridge.path), bridge.content);
  writeFileSync(path.join(cwd, 'main.swift'), driver);
  writeFileSync(bin, cli, { mode: 0o700 });
  execFileSync('swiftc', [
    '-swift-version', '6', '-strict-concurrency=complete', '-warnings-as-errors',
    '-module-cache-path', modules, bridge.path, 'main.swift', '-o', 'driver',
  ], { cwd, env, timeout: 120_000 });
  const executable = path.join(cwd, 'driver');
  const options = { cwd, env, stdio: 'pipe', timeout: 15_000, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' } as const;

  await t.test('only the top-level op dispatches ping and all replies preserve the wire ID', () => {
    const provider = 'provider"\\\nπ';
    const base = { spi: '0.2', contract: contract.id, params: {} };
    const ping = { ...base, id: 'ping-"\\\n🐦', op: 'spi.ping' };
    const echo = { ...base, id: 'spi.ping', op: 'echo', params: { op: 'spi.ping' } };
    const unknown = { ...base, id: 'unknown-42', op: 'other' };
    const escapedPing = JSON.stringify(ping).replace('spi.ping', 'spi\\u002eping');
    const input = [escapedPing, ' \t', JSON.stringify(echo), JSON.stringify(unknown)].join('\n') + '\n';
    const output = execFileSync(executable, ['serve', provider], { ...options, input });
    const lines = output.trimEnd().split('\n');
    const reply = { spi: '0.2', provider };
    assert.deepEqual(lines.map((line): unknown => JSON.parse(line)), [
      { ...reply, id: ping.id, ok: true, result: { pong: true } },
      { ...reply, id: echo.id, ok: true, result: echo },
      { ...reply, id: unknown.id, ok: false, error: { code: 'UNSUPPORTED_OP', message: 'Unsupported op' } },
    ]);
  });

  await t.test('malformed frames and handler results stay isolated to one reply', () => {
    const input = [
      '{',
      '{"id":"bad","op":42}',
      '{"id":9,"op":"spi.ping"}',
      '{"id":"two","op":"broken"}',
      '{"id":"after","op":"fragment"}',
    ].join('\n');
    const output = execFileSync(executable, ['serve', 'mock'], { ...options, input });
    const lines = output.trimEnd().split('\n');
    const reply = { spi: '0.2', provider: 'mock' };
    const invalid = { ...reply, ok: false, error: { code: 'INVALID_REQUEST', message: 'Invalid request' } };
    assert.deepEqual(lines.map((line): unknown => JSON.parse(line)), [
      { ...invalid, id: 'parse-error' },
      { ...invalid, id: 'bad' },
      { ...invalid, id: 'parse-error' },
      { ...reply, id: 'two', ok: false, error: { code: 'INTERNAL', message: 'Invalid handler result' } },
      { ...reply, id: 'after', ok: true, result: [1, true, null] },
    ]);
  });

  await t.test('resolves the default CLI on PATH and passes default parameters', () => {
    symlinkSync(bin, path.join(cwd, 'harness-spi'));
    const cliEnv: NodeJS.ProcessEnv = { ...env, PATH: cwd + path.delimiter + env.PATH };
    delete cliEnv.HARNESS_SPI_BIN;
    assert.equal(execFileSync(executable, ['defaults'], { ...options, env: cliEnv }), '{"ok":true}\n');
  });

  await t.test('reports a failed response write and stops the provider loop', () => {
    const readOnly = openSync(bin, 'r');
    try {
      const result = spawnSync(executable, ['serve', 'mock'], {
        ...options,
        input: '{"id":"first","op":"spi.ping"}\n{"id":"second","op":"spi.ping"}\n',
        stdio: ['pipe', readOnly, 'pipe'],
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr.match(/Could not write SPI response/g)?.length, 1);
    } finally {
      closeSync(readOnly);
    }
  });

  await t.test('drains both pipes, preserves arguments and returns the entire large JSON result', () => {
    const params = JSON.stringify({ text: '"$*" 🐦' });
    const output = execFileSync(executable, ['large', params], options);
    assert.equal(output, JSON.stringify({ result: 'x'.repeat(1024 * 1024), params }));
  });

  await t.test('distinguishes launch, nonzero exit, UTF-8 and JSON failures', () => {
    const cases = [
      ['missing', path.join(cwd, 'no-such-cli'), /launch.*no-such-cli/i],
      ['missing', 'no-such-cli', /launch.*PATH/i],
      ['failure', bin, /23.*fixture failed/],
      ['failure-json', bin, /23.*"ok":false/],
      ['invalid-utf8', bin, /UTF-8/],
      ['bad-json', bin, /JSON/],
    ] as const;
    for (const [op, command, expected] of cases) {
      const cliEnv: NodeJS.ProcessEnv = { ...env, HARNESS_SPI_BIN: command };
      if (op === 'missing') delete cliEnv.PATH;
      const result = spawnSync(executable, [op, '{}'], { ...options, env: cliEnv });
      assert.ifError(result.error);
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, expected);
    }
  });
});
