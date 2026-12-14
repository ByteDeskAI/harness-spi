import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  OperationSpecValidationError,
  validateOperationSpec,
} from '../lib/codegen-core/index.mts';
import {
  handleRpc,
  isReadOnlyMode,
  READ_ONLY_BLOCKED_TOOLS,
  READ_ONLY_ENV_VAR,
} from '../lib/mcp.mts';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const CLI_ENTRY = path.join(ROOT, 'scripts', 'harness-spi.mts');
const SPEC_PATH = path.join(ROOT, 'operations.spec.json');
const MCP_JSON_PATH = path.join(ROOT, '.mcp.json');
const VENDOR_JSON_PATH = path.join(ROOT, 'vendor.json');
const PKG_JSON_PATH = path.join(ROOT, 'package.json');

interface OperationSpecOperation {
  readonly id: string;
  readonly cli: {
    readonly path: readonly string[];
    readonly summary?: string;
  };
  readonly mcp: {
    readonly name: string;
    readonly title: string;
    readonly description: string;
    readonly readOnlyDescription?: string;
  };
  readonly policy: {
    readonly access: 'read' | 'write' | 'destructive';
    readonly audit?: boolean;
    readonly idempotent?: boolean;
  };
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema: Record<string, unknown>;
  readonly compaction?: {
    readonly returnsRecord?: boolean;
    readonly maxBytes?: number;
  };
}

interface OperationSpecDocument {
  readonly specVersion: string;
  readonly service: {
    readonly name: string;
    readonly toolPrefix: string;
    readonly version: string;
    readonly description?: string;
  };
  readonly operations: readonly OperationSpecOperation[];
}

interface JsonRpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: number | string | null;
  readonly result?: Record<string, unknown>;
  readonly error?: { readonly code: number; readonly message: string };
}

interface McpToolSummary {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

interface StdioMcpClient {
  readonly request: (method: string, params?: Record<string, unknown>) => Promise<JsonRpcResponse>;
  readonly close: () => Promise<void>;
}

function createIsolatedEnv(extra: NodeJS.ProcessEnv = {}): {
  readonly home: string;
  readonly env: NodeJS.ProcessEnv;
  readonly cleanup: () => void;
} {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hspi-tck-'));
  const spiHome = path.join(home, '.config', 'harness-spi');
  fs.mkdirSync(spiHome, { recursive: true });
  return {
    home,
    env: {
      ...process.env,
      HOME: home,
      HARNESS_SPI_HOME: spiHome,
      HARNESS_SPI_CATALOG_MODE: 'local',
      ...extra,
    },
    cleanup: () => fs.rmSync(home, { recursive: true, force: true }),
  };
}

function createStdioClient(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv },
): StdioMcpClient {
  const child: ChildProcessWithoutNullStreams = spawn(command, [...args], {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let nextId = 1;
  let stdoutBuf = '';
  let stderrBuf = '';
  const pending = new Map<
    number,
    { readonly resolve: (res: JsonRpcResponse) => void; readonly reject: (err: Error) => void }
  >();

  child.stderr.on('data', (chunk: Buffer) => {
    stderrBuf += chunk.toString('utf8');
  });

  child.stdout.on('data', (chunk: Buffer) => {
    stdoutBuf += chunk.toString('utf8');
    for (;;) {
      const nl = stdoutBuf.indexOf('\n');
      if (nl < 0) break;
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as JsonRpcResponse;
      if (typeof msg.id === 'number') {
        const entry = pending.get(msg.id);
        if (entry) {
          pending.delete(msg.id);
          entry.resolve(msg);
        }
      }
    }
  });

  child.on('exit', (code) => {
    for (const [, entry] of pending) {
      entry.reject(new Error(`MCP process exited prematurely (code=${String(code)}): ${stderrBuf}`));
    }
    pending.clear();
  });

  const request = (method: string, params: Record<string, unknown> = {}): Promise<JsonRpcResponse> => {
    const id = nextId++;
    return new Promise<JsonRpcResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timed out waiting for MCP response to ${method} (stderr: ${stderrBuf})`));
      }, 15_000);
      pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  };

  const close = async (): Promise<void> => {
    if (!child.stdin.destroyed) child.stdin.end();
    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        child.kill('SIGTERM');
        resolve();
      }, 3_000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
    });
  };

  return { request, close };
}

test('Layer 4: operations.spec.json conforms to OperationSpec v1, passes validateOperationSpec, and achieves 60/60 golden parity', async () => {
  const spec = JSON.parse(fs.readFileSync(SPEC_PATH, 'utf8')) as OperationSpecDocument;
  const pkg = JSON.parse(fs.readFileSync(PKG_JSON_PATH, 'utf8')) as { version: string; description: string };
  const vendor = JSON.parse(fs.readFileSync(VENDOR_JSON_PATH, 'utf8')) as { output: string[] };

  // Root & service constraints from mcp-operation-spec.v1.json
  assert.deepEqual(Object.keys(spec).sort(), ['operations', 'service', 'specVersion']);
  assert.equal(spec.specVersion, '1.0.0');
  assert.equal(spec.service.name, 'harness-spi');
  assert.equal(spec.service.toolPrefix, 'spi_');
  assert.equal(spec.service.version, pkg.version);
  assert.equal(spec.operations.length, 60);
  assert.ok(vendor.output.includes('operations.spec.json'), 'vendor.json must include operations.spec.json');

  // Validate directly with harness-spi's own validateOperationSpec
  const validated = validateOperationSpec(spec);
  assert.equal(validated.operations.length, 60);
  assert.equal(validated.service.id, 'harness-spi');
  assert.equal(validated.service.version, pkg.version);

  const allowedOpKeys = new Set(['id', 'cli', 'mcp', 'policy', 'inputSchema', 'outputSchema', 'compaction']);
  const seenIds = new Set<string>();
  const seenMcpNames = new Set<string>();
  const seenCliPaths = new Set<string>();

  for (const op of spec.operations) {
    for (const key of Object.keys(op)) {
      assert.ok(allowedOpKeys.has(key), `Unexpected operation key: ${key}`);
    }
    assert.match(op.id, /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_-]*)*$/);
    assert.ok(!seenIds.has(op.id), `Duplicate operation id: ${op.id}`);
    seenIds.add(op.id);

    assert.ok(Array.isArray(op.cli.path) && op.cli.path.length >= 1);
    for (const seg of op.cli.path) {
      assert.match(seg, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
    const cliKey = op.cli.path.join(' ');
    assert.ok(!seenCliPaths.has(cliKey), `Duplicate CLI path: ${cliKey}`);
    seenCliPaths.add(cliKey);

    assert.match(op.mcp.name, /^[a-z][a-z0-9_]*$/);
    assert.ok(op.mcp.name.startsWith(spec.service.toolPrefix));
    assert.ok(!seenMcpNames.has(op.mcp.name), `Duplicate MCP name: ${op.mcp.name}`);
    seenMcpNames.add(op.mcp.name);
    assert.ok(op.mcp.title.length > 0);
    assert.ok(op.mcp.description.length > 0);
    assert.ok(['read', 'write', 'destructive'].includes(op.policy.access));
    assert.equal(typeof op.inputSchema, 'object');
    assert.equal(typeof op.outputSchema, 'object');
  }

  // Golden parity against live handleRpc tools/list (default mode & read-only mode)
  const iso = createIsolatedEnv();
  try {
    const listReply = await handleRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
      { defaultCwd: ROOT, env: iso.env, readOnly: false },
    );
    assert.ok(listReply?.result);
    const liveTools = (listReply.result as { tools: readonly McpToolSummary[] }).tools;
    assert.equal(liveTools.length, 60);

    const liveByName = new Map(liveTools.map((t) => [t.name, t]));
    for (const op of spec.operations) {
      const live = liveByName.get(op.mcp.name);
      assert.ok(live, `Live MCP server missing tool ${op.mcp.name}`);
      assert.equal(live.title, op.mcp.title, `Title mismatch for ${op.mcp.name}`);
      assert.equal(live.description, op.mcp.description, `Description mismatch for ${op.mcp.name}`);
      assert.deepEqual(live.inputSchema, op.inputSchema, `inputSchema mismatch for ${op.mcp.name}`);

      const isWrite = op.policy.access !== 'read';
      assert.equal(
        READ_ONLY_BLOCKED_TOOLS.has(op.mcp.name),
        isWrite,
        `READ_ONLY_BLOCKED_TOOLS mismatch for ${op.mcp.name}`,
      );
    }

    const readOnlyReply = await handleRpc(
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { defaultCwd: ROOT, env: iso.env, readOnly: true },
    );
    assert.ok(readOnlyReply?.result);
    const roTools = (readOnlyReply.result as { tools: readonly McpToolSummary[] }).tools;
    const expectedReadOps = spec.operations.filter((op) => op.policy.access === 'read');
    assert.equal(roTools.length, expectedReadOps.length);
    for (const t of roTools) {
      assert.ok(!READ_ONLY_BLOCKED_TOOLS.has(t.name), `Write tool ${t.name} leaked in read-only mode`);
    }
  } finally {
    iso.cleanup();
  }
});

test('Layer 4b: validateOperationSpec validates canonical 1.0.0 error branches and isReadOnlyMode parses env flags', () => {
  assert.equal(isReadOnlyMode({}), false);
  assert.equal(isReadOnlyMode({ [READ_ONLY_ENV_VAR]: 'false' }), false);
  assert.equal(isReadOnlyMode({ [READ_ONLY_ENV_VAR]: 'true' }), true);
  assert.equal(isReadOnlyMode({ [READ_ONLY_ENV_VAR]: ' 1 ' }), true);

  // Minimal valid canonical 1.0.0 spec (no optional service description, no cli.summary, no idempotent)
  const minimal = validateOperationSpec({
    specVersion: '1.0.0',
    service: { name: 'mini-svc', toolPrefix: 'mini_', version: '0.1.0' },
    operations: [
      {
        id: 'ping',
        cli: { path: ['ping'] },
        mcp: { name: 'mini_ping', title: 'Ping', description: 'Ping service.' },
        policy: { access: 'read' },
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
      },
    ],
  });
  assert.equal(minimal.operations.length, 1);
  assert.equal(minimal.operations[0]?.summary, 'Ping service.');

  // Malformed canonical 1.0.0 specs trigger detailed OperationSpecValidationError
  assert.throws(
    () =>
      validateOperationSpec({
        specVersion: '1.0.0',
        service: 'bad',
        operations: [],
      }),
    (err: unknown) => err instanceof OperationSpecValidationError && err.errors.length >= 2,
  );

  assert.throws(
    () =>
      validateOperationSpec({
        specVersion: '1.0.0',
        service: { name: 'BAD NAME', toolPrefix: '9bad', version: '' },
        operations: [
          null,
          {
            id: 'BAD ID',
            cli: { path: [] },
            mcp: { name: '9bad', title: '', description: '' },
            policy: { access: 'invalid' },
            inputSchema: 'bad',
            outputSchema: 'bad',
          },
          {
            id: 'dup.op',
            cli: { path: ['dup'] },
            mcp: { name: 'mini_dup', title: 'Dup', description: 'First' },
            policy: { access: 'read' },
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object' },
          },
          {
            id: 'dup.op',
            cli: { path: ['dup'] },
            mcp: { name: 'mini_dup', title: 'Dup 2', description: 'Second' },
            policy: { access: 'destructive' },
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object' },
          },
          {
            id: 'missing.nested',
            cli: 'bad',
            mcp: 'bad',
            policy: 'bad',
            inputSchema: {},
            outputSchema: {},
          },
        ],
      }),
    (err: unknown) => err instanceof OperationSpecValidationError && err.errors.length >= 12,
  );
});

test('Layer 3: Live black-box stdio JSON-RPC TCK (initialize, tools/list, HARNESS_SPI_READ_ONLY gating, live read call, CLI <-> MCP parity)', async () => {
  const iso = createIsolatedEnv();
  try {
    // Default (read + write) stdio MCP server
    const client = createStdioClient(process.execPath, [CLI_ENTRY, 'mcp'], {
      cwd: ROOT,
      env: iso.env,
    });
    try {
      const init = await client.request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'tck-client', version: '1.0.0' },
      });
      assert.equal(init.error, undefined);
      assert.equal((init.result?.serverInfo as { name: string }).name, 'harness-spi');

      const list = await client.request('tools/list');
      const tools = (list.result?.tools as readonly McpToolSummary[]) ?? [];
      assert.equal(tools.length, 60);

      // Live read call: spi_semver_check
      const semverMcp = await client.request('tools/call', {
        name: 'spi_semver_check',
        arguments: { version: '1.2.3', range: '^1.0.0' },
      });
      assert.equal(semverMcp.error, undefined);
      const mcpStructured = semverMcp.result?.structuredContent as Record<string, unknown>;
      assert.equal(mcpStructured.ok, true);
      assert.equal(mcpStructured.satisfies, true);

      // CLI <-> MCP parity for semver check
      const cliSemverOut = execFileSync(
        process.execPath,
        [CLI_ENTRY, 'semver', 'check', '1.2.3', '^1.0.0'],
        { cwd: ROOT, env: iso.env, encoding: 'utf8' },
      );
      const cliSemver = JSON.parse(cliSemverOut) as Record<string, unknown>;
      assert.deepEqual(mcpStructured, cliSemver);

      // CLI <-> MCP parity for config get
      const configMcp = await client.request('tools/call', {
        name: 'spi_config_get',
        arguments: {},
      });
      assert.equal(configMcp.error, undefined);
      const cliConfigOut = execFileSync(process.execPath, [CLI_ENTRY, 'config', 'get'], {
        cwd: ROOT,
        env: iso.env,
        encoding: 'utf8',
      });
      assert.deepEqual(configMcp.result?.structuredContent, JSON.parse(cliConfigOut));
    } finally {
      await client.close();
    }

    // Read-only mode (HARNESS_SPI_READ_ONLY=true) stdio MCP server
    const roClient = createStdioClient(process.execPath, [CLI_ENTRY, 'mcp'], {
      cwd: ROOT,
      env: { ...iso.env, [READ_ONLY_ENV_VAR]: 'true' },
    });
    try {
      const init = await roClient.request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'tck-ro-client', version: '1.0.0' },
      });
      assert.equal(init.error, undefined);

      const list = await roClient.request('tools/list');
      const tools = (list.result?.tools as readonly McpToolSummary[]) ?? [];
      assert.equal(tools.length, 60 - READ_ONLY_BLOCKED_TOOLS.size);
      assert.ok(!tools.some((t) => READ_ONLY_BLOCKED_TOOLS.has(t.name)));

      // Write tool calls are blocked
      const blockedBind = await roClient.request('tools/call', {
        name: 'spi_bind',
        arguments: { contract: 'harness-discovery@1', provider: 'auto' },
      });
      assert.equal(blockedBind.error?.code, -32602);
      assert.match(blockedBind.error?.message ?? '', /disabled in read-only mode/);

      const blockedCache = await roClient.request('tools/call', {
        name: 'spi_config_cache_clear',
        arguments: {},
      });
      assert.equal(blockedCache.error?.code, -32602);

      // Read tool calls still succeed
      const allowedRead = await roClient.request('tools/call', {
        name: 'spi_semver_check',
        arguments: { version: '2.0.0', range: '^2.0.0' },
      });
      assert.equal(allowedRead.error, undefined);
      assert.equal((allowedRead.result?.structuredContent as Record<string, unknown>).satisfies, true);
    } finally {
      await roClient.close();
    }
  } finally {
    iso.cleanup();
  }
});

test('Layer 5: Real .mcp.json launcher smoke test (default and HARNESS_SPI_READ_ONLY=true)', async () => {
  const mcpConfig = JSON.parse(fs.readFileSync(MCP_JSON_PATH, 'utf8')) as {
    mcpServers: Record<string, { command: string; args: string[] }>;
  };
  const serverCfg = mcpConfig.mcpServers['harness-spi'];
  assert.ok(serverCfg, '.mcp.json must define mcpServers["harness-spi"]');
  const resolvedArgs = serverCfg.args.map((arg) => arg.replace('${CLAUDE_PLUGIN_ROOT}', ROOT));

  const iso = createIsolatedEnv({ CLAUDE_PLUGIN_ROOT: ROOT, HARNESS_SPI_PLUGIN_ROOT: ROOT });
  try {
    const client = createStdioClient(serverCfg.command, resolvedArgs, {
      cwd: ROOT,
      env: iso.env,
    });
    try {
      const init = await client.request('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'mcp-json-smoke', version: '1.0.0' },
      });
      assert.equal(init.error, undefined);
      assert.equal((init.result?.serverInfo as { name: string }).name, 'harness-spi');

      const list = await client.request('tools/list');
      const tools = (list.result?.tools as readonly McpToolSummary[]) ?? [];
      assert.equal(tools.length, 60);

      const call = await client.request('tools/call', {
        name: 'spi_semver_check',
        arguments: { version: '1.5.0', range: '>=1.0.0 <2.0.0' },
      });
      assert.equal(call.error, undefined);
      assert.equal((call.result?.structuredContent as Record<string, unknown>).satisfies, true);
    } finally {
      await client.close();
    }

    // Smoke test .mcp.json launcher with HARNESS_SPI_READ_ONLY=true
    const roClient = createStdioClient(serverCfg.command, resolvedArgs, {
      cwd: ROOT,
      env: { ...iso.env, [READ_ONLY_ENV_VAR]: 'true' },
    });
    try {
      const list = await roClient.request('tools/list');
      const tools = (list.result?.tools as readonly McpToolSummary[]) ?? [];
      assert.equal(tools.length, 60 - READ_ONLY_BLOCKED_TOOLS.size);
    } finally {
      await roClient.close();
    }
  } finally {
    iso.cleanup();
  }
});
