import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildCatalog } from '../catalog/build-catalog.mts';
import { CONTRACTS } from '../catalog/src/contracts.mts';
import { TCK_SUITES } from '../catalog/src/tck.mts';
import {
  SwiftTarget,
  createCodegenEngine,
  renderSwiftKernel,
  renderSwiftType,
  swiftPackageName,
  type EmitterContext,
  type IrClosedEnumModel,
  type IrNamedStructModel,
  type IrOpenEnumModel,
  type IrTaggedUnionModel,
  type RawContractInput,
} from '../lib/codegen-core/index.mts';
import { handleRpc } from '../lib/mcp.mts';
import { runSwiftKernelTck, verifyLanguageTarget } from '../lib/spi-codegen/index.mts';
import { startCatalogServer } from '../server/node-server.mts';

function writeBundle(dir: string, files: readonly { path: string; content: string }[]): void {
  for (const f of files) {
    const dest = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, f.content, 'utf8');
  }
}

test('SwiftTarget renders all IR types, models, validators, and bundle options', () => {
  const target = new SwiftTarget();
  assert.equal(target.id, 'swift');
  assert.equal(target.fileExtension, '.swift');
  assert.equal(swiftPackageName('harness-discovery@1'), 'SpiHarnessDiscovery1');
  assert.equal(swiftPackageName('harness-discovery@1', 'CustomPkg'), 'CustomPkg');
  assert.equal(swiftPackageName('@@@'), 'SpiUnnamed');

  assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'string' }), 'String');
  assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'number' }), 'Double');
  assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'integer' }), 'Int64');
  assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'boolean' }), 'Bool');
  assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'null' }), 'SpiJsonValue');
  assert.equal(target.mapPrimitive({ kind: 'primitive', primitive: 'unknown' }), 'SpiJsonValue');

  assert.equal(renderSwiftType({ kind: 'ref', name: 'Foo' }), 'Foo');
  assert.equal(renderSwiftType({ kind: 'list', elementType: { kind: 'primitive', primitive: 'string' } }), '[String]');
  assert.equal(renderSwiftType({ kind: 'map', valueType: { kind: 'primitive', primitive: 'integer' } }), '[String: Int64]');
  assert.equal(renderSwiftType({ kind: 'nullable', innerType: { kind: 'primitive', primitive: 'string' } }), 'String?');
  assert.equal(
    renderSwiftType({
      kind: 'nullable',
      innerType: { kind: 'nullable', innerType: { kind: 'primitive', primitive: 'string' } },
    }),
    'String?',
  );
  assert.equal(renderSwiftType({ kind: 'union', variants: [] }), 'SpiJsonValue');
  assert.equal(renderSwiftType({ kind: 'inline-struct', fields: [] }), '[String: SpiJsonValue]');
  assert.equal(renderSwiftType({ kind: 'inline-enum', values: ['a'], open: false }), 'String');

  const syntheticContract: RawContractInput = {
    id: 'edge-case@1',
    name: 'Edge Case',
    version: '1.0.0',
    summary: 'Covers Swift keyword escaping, enums, unions, maps, lists, and additionalProperties.',
    operations: {
      check: {
        summary: 'Check edge cases',
        inputSchema: {
          type: 'object',
          required: ['default', 'count', 'score', 'flag', 'items', 'meta', 'mode', 'openMode'],
          properties: {
            default: { type: 'string', description: 'Keyword field' },
            count: { type: 'integer' },
            score: { type: 'number' },
            flag: { type: 'boolean' },
            nothing: { type: 'null' },
            anyVal: {},
            items: { type: 'array', items: { type: 'string' } },
            anyItems: { type: 'array', items: {} },
            meta: { type: 'object', additionalProperties: { type: 'integer' } },
            anyMeta: { type: 'object', additionalProperties: true },
            mode: { type: 'string', enum: ['fast', '0.1', 'default'] },
            openMode: { type: 'string', enum: ['a', 'b'], 'x-open-enum': true },
            nullableStr: { type: ['string', 'null'] },
          },
          additionalProperties: { type: 'string' },
        },
        outputSchema: {
          type: 'object',
          properties: {},
        },
      },
    },
  };

  const ir = createCodegenEngine().normalize(syntheticContract);
  const ctx: EmitterContext = { ir, options: {}, renderType: renderSwiftType };

  const emptyStruct: IrNamedStructModel = { kind: 'named-struct', name: 'Empty', fields: [] };
  assert.match(target.emitStruct(emptyStruct, ctx), /public init\(\) \{\}/);
  assert.match(target.emitValidator(emptyStruct), /return \[\]/);

  const dupStruct: IrNamedStructModel = {
    kind: 'named-struct',
    name: 'DupFields',
    description: 'Duplicate camelCase test',
    fields: [
      { name: 'foo_bar', type: { kind: 'primitive', primitive: 'string' }, required: true },
      { name: 'foo-bar', type: { kind: 'primitive', primitive: 'string' }, required: false },
      { name: '1st', type: { kind: 'primitive', primitive: 'integer' }, required: true },
    ],
  };
  const dupCode = target.emitStruct(dupStruct, ctx);
  assert.match(dupCode, /public let fooBar: String/);
  assert.match(dupCode, /public let fooBar2: String\?/);
  assert.match(dupCode, /public let f1st: Int64/);

  const closedEnum: IrClosedEnumModel = {
    kind: 'closed-enum',
    name: 'Status',
    description: 'Closed enum',
    values: ['ok', '0.1', '0-1', 'default'],
  };
  const closedCode = target.emitClosedEnum(closedEnum);
  assert.match(closedCode, /case ok/);
  assert.match(closedCode, /case `default`/);
  assert.match(target.emitValidator(closedEnum), /expected one of/);

  const openEnum: IrOpenEnumModel = {
    kind: 'open-enum',
    name: 'Channel',
    description: 'Open enum',
    values: ['stable', 'beta'],
  };
  const openCode = target.emitOpenEnum(openEnum);
  assert.match(openCode, /public struct Channel: RawRepresentable/);
  assert.match(target.emitValidator(openEnum), /expected string/);

  const taggedUnion: IrTaggedUnionModel = {
    kind: 'tagged-union',
    name: 'EventPayload',
    description: 'Tagged union',
    discriminator: 'kind',
    variants: [{ tagValue: 'a', type: { kind: 'primitive', primitive: 'string' } }],
  };
  assert.match(target.emitTaggedUnion(taggedUnion, ctx), /public typealias EventPayload = SpiJsonValue/);
  assert.match(target.emitValidator(taggedUnion), /expected object/);

  const minBundle = target.emitBundle(ir, { emitMocks: false, emitTests: false });
  assert.ok(!minBundle.files.some((f) => f.kind === 'mock'));
  assert.ok(!minBundle.files.some((f) => f.kind === 'tck'));
  assert.ok(renderSwiftKernel().includes('public enum SpiSemver'));
});

test('Tier-B Swift 6 target passes swift test, typed client/provider round-trip, kernel-tck.json, and verifyLanguageTarget', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-swift-tierb-'));
  const catalogDir = path.join(tmp, 'catalog');
  const spiHome = path.join(tmp, 'spi-home');
  buildCatalog(catalogDir);
  const srv = await startCatalogServer({ catalogDir, host: '127.0.0.1', port: 0 });
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: tmp, HARNESS_SPI_HOME: spiHome, HARNESS_SPI_CATALOG_URL: srv.wellKnownUrl };

  try {
    const engine = createCodegenEngine();

    // 1. Generate and `swift test` harness-discovery@1 (direct target for helms-ade)
    const discovery = CONTRACTS.find((c) => c.id === 'harness-discovery@1')!;
    const discoveryBundle = engine.generate(discovery, { tck: TCK_SUITES['harness-discovery@1'] ?? null, target: 'swift' });
    const discoveryDir = path.join(tmp, 'swift-discovery');
    writeBundle(discoveryDir, discoveryBundle.files);
    execFileSync('swift', ['test'], { cwd: discoveryDir, stdio: 'pipe', timeout: 120_000 });

    // 2. Typed client + typed provider + injectable SpiTransport round-trip test for voice-profile@0.1
    const voice = CONTRACTS.find((c) => c.id === 'voice-profile@0.1')!;
    const voiceBundle = engine.generate(voice, { tck: TCK_SUITES['voice-profile@0.1'] ?? null, target: 'swift' });
    const voiceDir = path.join(tmp, 'swift-voice');
    writeBundle(voiceDir, voiceBundle.files);
    const manifest = JSON.parse(fs.readFileSync(path.join(voiceDir, 'manifest.json'), 'utf8')) as { packageName: string };
    fs.writeFileSync(
      path.join(voiceDir, 'Tests', `${manifest.packageName}Tests`, 'TypedRoundTripTests.swift'),
      `import Foundation
import XCTest
@testable import ${manifest.packageName}

final class TypedRoundTripTests: XCTestCase {
    func testTypedProviderAndClientRoundTrip() throws {
        let provider = VoiceProfileV01ProviderBase.typed(
            VoiceProfileV01TypedHandlers(
                transformText: { params in
                    VoiceTransformResult(
                        profileId: "iso-24495",
                        standard: "ISO 24495-1",
                        originalText: params.text,
                        transformedText: params.text.replacingOccurrences(of: "utilize", with: "use"),
                        appliedRules: ["plain-words"],
                        metrics: VoiceTextMetrics(
                            wordCountBefore: 3,
                            wordCountAfter: 3,
                            sentenceCountBefore: 1,
                            sentenceCountAfter: 1,
                            avgSentenceWordsBefore: 3.0,
                            avgSentenceWordsAfter: 3.0,
                            estimatedGradeBefore: 6.0,
                            estimatedGradeAfter: 5.0,
                            readingTimeSecAfter: 1.0
                        )
                    )
                }
            )
        )
        let client = VoiceProfileV01Client(invoker: provider.asInvoker())
        let result = try client.transformTextTyped(VoiceProfileV01TransformTextParams(text: "Please utilize Swift."))
        XCTAssertEqual(result.transformedText, "Please use Swift.")
    }

    func testExecutableVerifierRejectsUntrustedBinary() throws {
        let transport = SpiDefaultTransport(executableVerifier: { _ in false })
        let desc = SpiProviderDescriptor(
            spiVersion: spiVersion,
            contract: "voice-profile@0.1",
            contractVersion: "0.1.0",
            id: "untrusted",
            enabled: true,
            priority: 100,
            features: [],
            transport: "exec",
            staticPayload: nil,
            state: nil,
            exec: SpiExecConfig(command: "/bin/echo", args: [], timeoutMs: 1000),
            health: nil
        )
        XCTAssertThrowsError(try transport.invoke(descriptor: desc, op: "get-profile", params: [:])) { error in
            guard let spiErr = error as? SpiProviderError else {
                XCTFail("Expected SpiProviderError, got \\(error)")
                return
            }
            XCTAssertEqual(spiErr.code, "PERMISSION_DENIED")
        }
    }
}
`,
      'utf8',
    );
    execFileSync('swift', ['test'], { cwd: voiceDir, stdio: 'pipe', timeout: 120_000 });

    // 3. Direct kernel-tck.json parity check via runSwiftKernelTck
    const builtTckPath = path.join(catalogDir, 'v0.1', 'tck', 'kernel-tck.json');
    const policy = CONTRACTS.find((c) => c.id === 'policy-guard@1')!;
    const policyBundle = engine.generate(policy, { tck: TCK_SUITES['policy-guard@1'] ?? null, target: 'swift' });
    const policyDir = path.join(tmp, 'swift-policy');
    writeBundle(policyDir, policyBundle.files);
    runSwiftKernelTck(policyDir, builtTckPath);

    // 4. Full zero-trust verifyLanguageTarget({ lang: 'swift' }) (generate + swift test + kernel-tck + cross-language SpiTckRunner)
    const verifySwift = await verifyLanguageTarget({ lang: 'swift', env, workspaceRoot: tmp });
    assert.equal(verifySwift.ok, true, JSON.stringify(verifySwift, null, 2));
    assert.equal(verifySwift.stages.generate.ok, true);
    assert.equal(verifySwift.stages.nativeTests.ok, true);
    assert.equal(verifySwift.stages.kernelTck.ok, true);
    assert.equal(verifySwift.stages.crossLanguageTck.ok, true);

    // 5. MCP `spi_codegen` with `lang: 'swift'`
    const mcpOutDir = path.join(tmp, 'mcp-swift-out');
    const mcpResp = await handleRpc(
      {
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: {
          name: 'spi_codegen',
          arguments: {
            contract: 'harness-discovery@1',
            lang: 'swift',
            out: mcpOutDir,
            provider_id: 'discovery-swift',
          },
        },
      },
      { defaultCwd: tmp, env },
    );
    const sc = mcpResp?.result?.structuredContent as { ok?: boolean; lang?: string; files?: string[] } | undefined;
    assert.equal(sc?.ok, true, JSON.stringify(mcpResp));
    assert.equal(sc?.lang, 'swift');
    assert.ok(fs.existsSync(path.join(mcpOutDir, 'Package.swift')));
    assert.ok(fs.existsSync(path.join(mcpOutDir, 'provider-descriptor.harness-discovery@1.json')));
  } finally {
    await srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
