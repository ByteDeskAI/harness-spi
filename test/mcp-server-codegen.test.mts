import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  formatMcpToolDescription,
  generateMcpServer,
  MCP_SERVER_RUNTIME_TCK_CONTRACT,
  OperationSpecValidationError,
  runMcpServerRuntimeTck,
  validateOperationSpec,
  type McpTckJsonRpcRequest,
  type McpTckJsonRpcResponse,
  type OperationSpecV1,
} from '../lib/codegen-core/index.mts';

const SAMPLE_SPEC: OperationSpecV1 = {
  specVersion: '1.0',
  service: {
    id: 'acme-widgets',
    name: 'Acme Widgets',
    version: '1.2.3',
    summary: 'Manage Acme widgets via unified CLI and MCP.',
    binaryName: 'acme-widgets',
    packageName: '@acme/widgets-mcp',
    goModule: 'github.com/acme/widgets-mcp',
    pythonPackage: 'acme_widgets',
  },
  operations: [
    {
      id: 'widgets.list',
      title: 'List Widgets',
      summary: 'List all widgets in a workspace.',
      readOnly: true,
      inputSchema: {
        type: 'object',
        properties: {
          limit: { type: 'integer' },
          status: { type: 'string', enum: ['active', 'archived'] },
          includeMeta: { type: 'boolean' },
          tags: { type: 'array', items: { type: 'string' } },
          filter: { type: 'object', required: ['owner'], properties: { owner: { type: 'string' }, score: { type: 'number' } } },
        },
      },
      outputSchema: {
        type: 'object',
        required: ['items', 'total'],
        properties: {
          items: { type: 'array', items: { type: 'object' } },
          total: { type: 'integer' },
          cursor: { type: 'null' },
        },
      },
      tags: ['widgets', 'read'],
    },
    {
      id: 'widgets.create',
      mcpName: 'widgets_create',
      cliCommand: 'widgets create',
      title: 'Create Widget',
      summary: 'Create a new widget.',
      description: 'Create a new widget in the active workspace.',
      readOnly: false,
      destructive: false,
      idempotent: false,
      openWorld: false,
      inputSchema: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string' },
          count: { type: 'number' },
        },
      },
      outputSchema: {
        type: 'object',
        required: ['id', 'name'],
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
        },
      },
    },
    {
      id: 'widgets.ping',
      summary: 'Ping the widget service.',
      readOnly: true,
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
    },
  ],
};

test('validateOperationSpec accepts valid specs and rejects malformed inputs with detailed errors', () => {
  const validated = validateOperationSpec(SAMPLE_SPEC);
  assert.equal(validated.specVersion, '1.0');
  assert.equal(validated.service.id, 'acme-widgets');
  assert.equal(validated.operations.length, 3);
  assert.equal(validated.operations[0]?.mcpName, 'widgets_list');
  assert.equal(validated.operations[0]?.cliCommand, 'widgets list');

  assert.equal(formatMcpToolDescription('Create item', false), '[WRITE] Create item');
  assert.equal(formatMcpToolDescription('[WRITE] Create item', false), '[WRITE] Create item');
  assert.equal(formatMcpToolDescription('[WRITE] Read item', true), 'Read item');

  assert.throws(() => validateOperationSpec(null), OperationSpecValidationError);
  assert.throws(
    () =>
      validateOperationSpec({
        specVersion: '2.0',
        service: { id: '', name: '', version: '' },
        operations: [],
      }),
    (err: unknown) => {
      assert.ok(err instanceof OperationSpecValidationError);
      assert.ok(err.errors.length >= 4);
      return true;
    },
  );

  assert.throws(
    () =>
      validateOperationSpec({
        specVersion: '1.0',
        service: { id: 'svc', name: 'Svc', version: '1.0.0' },
        operations: [
          'not-an-object',
          {
            id: 'op.one',
            mcpName: '123bad!',
            summary: '',
            readOnly: 'yes',
            inputSchema: 'bad',
            outputSchema: null,
            tags: [123],
          },
          {
            id: 'op.dup',
            mcpName: 'op_dup',
            cliCommand: 'op dup',
            summary: 'First',
            readOnly: true,
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object' },
          },
          {
            id: 'op.dup',
            mcpName: 'op_dup',
            cliCommand: 'op dup',
            summary: 'Second',
            readOnly: true,
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object' },
          },
        ],
      }),
    (err: unknown) => {
      assert.ok(err instanceof OperationSpecValidationError);
      assert.ok(err.errors.some((e) => e.includes('duplicated')));
      assert.ok(err.errors.some((e) => e.includes('tags')));
      return true;
    },
  );
});

test('generateMcpServer emits ts-kit, ts-zero-dep, go, and py bundles with MCP/CLI -> API architecture', () => {
  const tsKit = generateMcpServer(SAMPLE_SPEC, { target: 'ts-kit' });
  assert.equal(tsKit.targetId, 'ts-kit');
  assert.equal(tsKit.contractId, 'acme-widgets');
  assert.equal(tsKit.files.length, 6);
  const tsKitMcp = tsKit.files.find((f) => f.path === 'src/mcp.mts')?.content ?? '';
  const tsKitTypes = tsKit.files.find((f) => f.path === 'src/types.mts')?.content ?? '';
  const tsKitPkg = tsKit.files.find((f) => f.path === 'package.json')?.content ?? '';
  assert.match(tsKitMcp, /@helms-ai\/mcp-kit-ts/);
  assert.match(tsKitMcp, /'x-mcp-read-only': op\.readOnly/);
  assert.match(tsKitTypes, /export interface WidgetsListInput/);
  assert.match(tsKitTypes, /export interface WidgetsCreateOutput/);
  assert.match(tsKitTypes, /\[WRITE\] Create a new widget/);
  assert.match(tsKitPkg, /"@helms-ai\/mcp-kit-ts"/);

  const tsZero = generateMcpServer(SAMPLE_SPEC, { target: 'ts-zero-dep' });
  assert.equal(tsZero.targetId, 'ts-zero-dep');
  assert.equal(tsZero.files.length, 6);
  const tsZeroPkg = JSON.parse(tsZero.files.find((f) => f.path === 'package.json')?.content ?? '{}') as {
    dependencies: Record<string, string>;
  };
  assert.deepEqual(tsZeroPkg.dependencies, {});

  const goBundle = generateMcpServer(SAMPLE_SPEC, { target: 'go' });
  assert.equal(goBundle.targetId, 'go');
  assert.equal(goBundle.files.length, 6);
  const goMcp = goBundle.files.find((f) => f.path === 'mcp.go')?.content ?? '';
  const goMod = goBundle.files.find((f) => f.path === 'go.mod')?.content ?? '';
  const goTypes = goBundle.files.find((f) => f.path === 'types.go')?.content ?? '';
  assert.match(goMcp, /github\.com\/Helms-AI\/mcp-kit-go/);
  assert.match(goMod, /module github\.com\/acme\/widgets-mcp/);
  assert.match(goTypes, /type WidgetsCreateInput struct/);
  assert.match(goTypes, /\[WRITE\] Create a new widget/);

  const pyBundle = generateMcpServer(SAMPLE_SPEC, { target: 'py' });
  assert.equal(pyBundle.targetId, 'py');
  assert.equal(pyBundle.files.length, 6);
  const pyMcp = pyBundle.files.find((f) => f.path === 'acme_widgets/mcp_server.py')?.content ?? '';
  const pyTypes = pyBundle.files.find((f) => f.path === 'acme_widgets/types.py')?.content ?? '';
  const pyProject = pyBundle.files.find((f) => f.path === 'pyproject.toml')?.content ?? '';
  assert.match(pyMcp, /from mcp_kit_py import McpServer, ToolSpec/);
  assert.match(pyTypes, /class WidgetsCreateInput\(TypedDict, total=False\):/);
  assert.match(pyProject, /mcp-kit-py/);

  assert.throws(
    () => generateMcpServer(SAMPLE_SPEC, { target: 'rust' as unknown as 'ts-kit' }),
    /Unsupported MCP server codegen target/,
  );
});

test('Generated ts-zero-dep bundle executes live and passes runMcpServerRuntimeTck (in-process & stdio subprocess)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-mcp-gen-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const bundle = generateMcpServer(SAMPLE_SPEC, { target: 'ts-zero-dep' });
  for (const file of bundle.files) {
    const outPath = path.join(tmpDir, file.path);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, file.content, 'utf8');
  }

  const registryMod = (await import(pathToFileURL(path.join(tmpDir, 'src', 'registry.mts')).href)) as {
    createOperationRegistry: (handlers: Record<string, (input: Record<string, unknown>) => unknown>) => unknown;
  };
  const cliMod = (await import(pathToFileURL(path.join(tmpDir, 'src', 'cli.mts')).href)) as {
    runCli: (argv: readonly string[], reg: unknown) => Promise<{ ok: boolean; exitCode: number; result?: unknown; error?: string }>;
  };
  const mcpMod = (await import(pathToFileURL(path.join(tmpDir, 'src', 'mcp.mts')).href)) as {
    handleMcpRpc: (req: McpTckJsonRpcRequest, reg: unknown) => Promise<McpTckJsonRpcResponse | null>;
  };
  const clientMod = (await import(pathToFileURL(path.join(tmpDir, 'src', 'client.mts')).href)) as {
    createAcmeWidgetsClient: (transport: { call: (name: string, input: unknown) => Promise<unknown> }) => {
      widgetsCreate: (input: { name: string }) => Promise<{ id: string; name: string }>;
    };
  };

  const registry = registryMod.createOperationRegistry({
    widgetsList: (input) => ({ items: [{ name: 'alpha', limit: input.limit ?? 10 }], total: 1 }),
    widgetsCreate: (input) => ({ id: 'w_1', name: String(input.name) }),
    widgetsPing: () => ({}),
  });

  // Verify generated client SDK
  const client = clientMod.createAcmeWidgetsClient({
    async call(toolName, input) {
      const resp = await mcpMod.handleMcpRpc(
        { jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: toolName, arguments: input as Record<string, unknown> } },
        registry,
      );
      return resp?.result?.structuredContent;
    },
  });
  const created = await client.widgetsCreate({ name: 'bolt' });
  assert.deepEqual(created, { id: 'w_1', name: 'bolt' });

  // 1. In-process black-box TCK
  const inProcessReport = await runMcpServerRuntimeTck({
    spec: SAMPLE_SPEC,
    mcpRpc: (req) => mcpMod.handleMcpRpc(req, registry),
    cliInvoke: async (argv) => {
      const res = await cliMod.runCli(argv, registry);
      return { ok: res.ok, exitCode: res.exitCode, data: res.result, error: res.error };
    },
    sampleCalls: [
      { id: 'list', mcpName: 'widgets_list', input: { limit: 5 }, cliArgv: ['widgets', 'list', '--limit=5'] },
      { id: 'create', mcpName: 'widgets_create', input: { name: 'gear' }, cliArgv: ['widgets', 'create', '--name', 'gear'] },
    ],
  });

  assert.equal(inProcessReport.contract, MCP_SERVER_RUNTIME_TCK_CONTRACT);
  assert.equal(inProcessReport.ok, true, JSON.stringify(inProcessReport, null, 2));
  assert.equal(inProcessReport.failed, 0);
  assert.ok(inProcessReport.passed >= 9);

  // 2. Real stdio subprocess black-box TCK
  const entryScript = path.join(tmpDir, 'run.mts');
  fs.writeFileSync(
    entryScript,
    `import { createOperationRegistry } from './src/registry.mts';
import { runCli } from './src/cli.mts';
import { startMcpStdioServer } from './src/mcp.mts';

const registry = createOperationRegistry({
  widgetsList: (input) => ({ items: [{ name: 'alpha', limit: input.limit ?? 10 }], total: 1 }),
  widgetsCreate: (input) => ({ id: 'w_1', name: String(input.name) }),
  widgetsPing: () => ({}),
});

if (process.argv[2] === 'mcp') {
  startMcpStdioServer(registry);
} else {
  const res = await runCli(process.argv.slice(2), registry);
  process.stdout.write(JSON.stringify(res.result ?? { ok: res.ok, error: res.error }) + '\\n');
  if (!res.ok) process.exitCode = res.exitCode;
}
`,
    'utf8',
  );

  const stdioReport = await runMcpServerRuntimeTck({
    spec: SAMPLE_SPEC,
    mcpCommand: { command: process.execPath, args: [entryScript, 'mcp'], cwd: tmpDir },
    cliCommand: { command: process.execPath, args: [entryScript], cwd: tmpDir },
    sampleCalls: [
      { id: 'stdio-list', mcpName: 'widgets_list', input: { limit: 3 }, cliArgv: ['widgets', 'list', '--limit=3'] },
      { id: 'stdio-create', mcpName: 'widgets_create', input: { name: 'sprocket' }, cliArgv: ['widgets', 'create', '--input-json', '{"name":"sprocket"}'] },
    ],
  });

  assert.equal(stdioReport.ok, true, JSON.stringify(stdioReport, null, 2));
  assert.equal(stdioReport.failed, 0);
});

test('runMcpServerRuntimeTck catches [WRITE] prefix violations, missing x-mcp-read-only, and CLI/MCP parity drift', async () => {
  await assert.rejects(() => runMcpServerRuntimeTck({}), /requires either mcpRpc or mcpCommand/);

  const badReport = await runMcpServerRuntimeTck({
    spec: SAMPLE_SPEC,
    mcpRpc: async (req) => {
      if (req.method === 'initialize') {
        return { jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'bad', version: '0.1.0' } } };
      }
      if (req.method === 'ping') {
        return { jsonrpc: '2.0', id: req.id, result: {} };
      }
      if (req.method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id: req.id,
          result: {
            tools: [
              // Read-only tool wrongly prefixed with [WRITE] and mismatched x-mcp-read-only
              { name: 'widgets_list', description: '[WRITE] List widgets', inputSchema: { type: 'object', 'x-mcp-read-only': false } },
              // Mutating tool missing [WRITE] prefix and missing x-mcp-read-only
              { name: 'widgets_create', description: 'Create widget without prefix', inputSchema: { type: 'object' } },
              { name: 'widgets_ping', description: 'Ping', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
            ],
          },
        };
      }
      if (req.method === 'tools/call') {
        return {
          jsonrpc: '2.0',
          id: req.id,
          result: { content: [{ type: 'text', text: JSON.stringify({ id: 'from-mcp' }) }] },
        };
      }
      return { jsonrpc: '2.0', id: req.id, error: { code: -32601, message: 'unknown' } };
    },
    cliInvoke: async () => ({ ok: true, exitCode: 0, data: { id: 'from-cli-mismatch' } }),
    sampleCalls: [{ id: 'drift', mcpName: 'widgets_create', input: { name: 'x' }, cliArgv: ['widgets', 'create', '--name=x'] }],
  });

  assert.equal(badReport.ok, false);
  assert.equal(badReport.checks.find((c) => c.id === 'mcp.readonly-metadata-invariant')?.ok, false);
  assert.equal(badReport.checks.find((c) => c.id === 'mcp.write-prefix-invariant')?.ok, false);
  assert.equal(badReport.checks.find((c) => c.id === 'parity.cli-mcp.drift')?.ok, false);

  // Additional branch coverage: schema default/empty-object/array/null types, TCK without spec, _meta readOnly, error & timeout paths
  const minimalSpec: OperationSpecV1 = {
    specVersion: '1.0',
    service: { id: 'min-svc', name: 'Min', version: '0.1.0' },
    operations: [
      {
        id: 'do.thing',
        summary: 'Do thing',
        readOnly: false,
        inputSchema: {
          type: 'object',
          properties: {
            anyVal: {},
            emptyObj: { type: 'object' },
            arr: { type: 'array', items: { type: 'boolean' } },
            nil: { type: 'null' },
            'weird-key': { type: 'string' },
          },
        },
        outputSchema: {
          type: 'object',
          properties: { ok: { type: 'boolean' }, extra: {} },
        },
      },
    ],
  };
  for (const target of ['ts-kit', 'ts-zero-dep', 'go', 'py'] as const) {
    const out = generateMcpServer(minimalSpec, { target, headerComment: 'Custom header' });
    assert.equal(out.files.length, 6);
  }

  assert.throws(() => validateOperationSpec({ specVersion: '1.0', service: 'bad', operations: 'bad' }), OperationSpecValidationError);

  const noSpecReport = await runMcpServerRuntimeTck({
    mcpRpc: async (req) => {
      if (req.method === 'initialize') return { jsonrpc: '2.0', id: req.id, result: {} };
      if (req.method === 'ping') return { jsonrpc: '2.0', id: req.id, error: { code: -1, message: 'fail' } };
      if (req.method === 'tools/list') {
        return {
          jsonrpc: '2.0',
          id: req.id,
          result: {
            tools: [{ name: 't1', description: 'Read', _meta: { 'x-mcp-read-only': true } }],
          },
        };
      }
      if (req.method === 'tools/call') {
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        if (args.mode === 'text') {
          return { jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'plain-text' }] } };
        }
        if (args.mode === 'err') {
          return { jsonrpc: '2.0', id: req.id, result: { isError: true, structuredContent: { ok: false } } };
        }
        return { jsonrpc: '2.0', id: req.id, result: { raw: 1 } };
      }
      return null;
    },
    cliInvoke: async (argv) => {
      if (argv[0] === 'err') return { ok: false, exitCode: 1, data: { ok: false } };
      if (argv[0] === 'text') return { ok: true, exitCode: 0, data: 'plain-text' };
      return { ok: true, exitCode: 0, data: { raw: 1 } };
    },
    sampleCalls: [
      { id: 'text', mcpName: 't1', input: { mode: 'text' }, cliArgv: ['text'] },
      { id: 'raw', mcpName: 't1', input: { mode: 'raw' }, cliArgv: ['raw'] },
      { id: 'err', mcpName: 't1', input: { mode: 'err' }, cliArgv: ['err'], expectOk: false },
    ],
  });
  assert.equal(noSpecReport.checks.find((c) => c.id === 'mcp.initialize')?.ok, false);
  assert.equal(noSpecReport.checks.find((c) => c.id === 'mcp.ping')?.ok, false);
  assert.equal(noSpecReport.checks.find((c) => c.id === 'parity.cli-mcp.text')?.ok, true);
  assert.equal(noSpecReport.checks.find((c) => c.id === 'parity.cli-mcp.raw')?.ok, true);
  assert.equal(noSpecReport.checks.find((c) => c.id === 'parity.cli-mcp.err')?.ok, true);

  // Stdio CLI non-zero exit & non-JSON stdout
  const cliFailReport = await runMcpServerRuntimeTck({
    mcpRpc: async (req) => {
      if (req.method === 'initialize') {
        return { jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 's', version: '1' } } };
      }
      if (req.method === 'ping') return { jsonrpc: '2.0', id: req.id, result: {} };
      if (req.method === 'tools/list') {
        return { jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 't1', description: 'Read', _meta: { 'x-mcp-read-only': true } }] } };
      }
      return { jsonrpc: '2.0', id: req.id, result: { isError: true, content: [{ type: 'text', text: 'boom' }] } };
    },
    cliCommand: { command: process.execPath, args: ['-e', 'process.stdout.write("boom"); process.stderr.write("err"); process.exit(1);'] },
    sampleCalls: [{ id: 'cli-fail', mcpName: 't1', input: {}, cliArgv: [], expectOk: false }],
  });
  assert.equal(cliFailReport.checks.find((c) => c.id === 'parity.cli-mcp.cli-fail')?.ok, true);
});
