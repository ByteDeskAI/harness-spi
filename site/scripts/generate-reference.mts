#!/usr/bin/env node
// Refresh the schema directory after the authored introduction. No provider, network or disk registry access.
import { strict as assert } from 'node:assert';
import { readFileSync, writeFileSync } from 'node:fs';
import { handleRpc } from '../../lib/mcp.mts';
import { executeCliArgv } from '../../scripts/harness-spi.mts';

interface ToolEntry {
  readonly name: string;
  readonly appOnly: boolean;
  readonly studio: boolean;
  readonly required: readonly string[];
  readonly optional: readonly string[];
}

type SchemaObject = { readonly [name: string]: unknown };

function object(value: unknown): asserts value is SchemaObject {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object');
}

function strings(value: unknown): asserts value is string[] {
  assert(
    Array.isArray(value) && value.every((item: unknown) => typeof item === 'string'),
    'Expected string array',
  );
}

function parameter(name: string, schema: unknown): string {
  object(schema);
  let kind: string;
  if (schema.enum !== undefined) {
    strings(schema.enum);
    assert.equal(schema.type, 'string');
    kind = schema.enum.map((value) => `\`${value}\``).join(' / ');
  } else if (schema.type === 'array') {
    object(schema.items);
    assert.equal(schema.items.type, 'string');
    kind = 'string array';
  } else if (name === 'mock_result' && schema.type === undefined) {
    kind = 'JSON value';
  } else {
    assert(
      typeof schema.type === 'string' && ['string', 'integer', 'boolean', 'object'].includes(schema.type),
    );
    kind = schema.type;
  }
  return `\`${name}\` (${kind})`;
}

function readTool(value: unknown): ToolEntry {
  object(value);
  assert(typeof value.name === 'string' && /^spi_[a-z_]+$/.test(value.name));
  const schema = value.inputSchema;
  object(schema);
  assert.equal(schema.type, 'object');
  assert.equal(schema.additionalProperties, false);
  object(schema.properties);
  const required = schema.required ?? [];
  strings(required);
  const fields = Object.entries(schema.properties);
  const mandatory = fields.filter(([key]) => required.includes(key));
  assert.equal(mandatory.length, required.length);
  let appOnly = false;
  let studio = false;
  if (value._meta !== undefined) {
    object(value._meta);
    const ui = value._meta.ui;
    object(ui);
    if (ui.visibility !== undefined) {
      assert.deepEqual(ui.visibility, ['app']);
      appOnly = true;
    }
    studio = typeof ui.resourceUri === 'string';
  }
  return {
    name: value.name,
    appOnly,
    studio,
    required: mandatory.map(([key, prop]) => parameter(key, prop)),
    optional: fields.filter(([key]) => !required.includes(key)).map(([key, prop]) => parameter(key, prop)),
  };
}

// Hand-reviewed descriptions keep examples independent of installed providers and live directory contents.
const sections = {
  'Discovery and inspection': {
    spi_open_studio:
      'Open Studio. The default tab is `explorer`. The result includes `catalog`, `providers`, `explain` and the focused contract.',
    spi_catalog_discover: 'Read the configured catalogs and their integrity status under `catalog`.',
    spi_search: 'Find matching artifacts under `search`. Use `q` for text and combine it with facets.',
    spi_contract_resolve: 'Resolve the contract, versions and conformance suite URIs for a reference.',
    spi_contract_get: 'Read a contract. Use a comma-separated field list for a smaller result.',
    spi_contract_versions: 'Inspect available immutable revisions and their publication status.',
    spi_schemas_list: 'List the canonical JSON Schemas.',
    spi_schemas_get: 'Read one schema, such as `wire-envelope`.',
    spi_patterns_list: 'List the supported integration patterns.',
    spi_patterns_get: 'Inspect a pattern, such as `pipeline-middleware`.',
    spi_templates_list: 'List construction templates.',
    spi_templates_get: 'Inspect a template by catalog ID.',
    spi_base_objects_list: 'List reusable building blocks.',
    spi_base_objects: 'Retrieve one base object, optionally limiting languages or fields.',
  },
  'Authoring and generation': {
    spi_construct_plan:
      'Preview a construction plan. Defaults to provider, ESM and exec. Use `python` for planning.',
    spi_codegen:
      'Write generated SDK and test files to a dedicated directory. Defaults to TypeScript. Use `py` for Python or `spi: false` to omit SPI integration files.',
    spi_contract_init: 'Write a draft contract, companion tests and README under the target directory.',
    spi_contract_lint: 'Check a draft for namespace, revision, schema and test coverage issues.',
    spi_contract_install_local: 'Copy a local draft into user or workspace storage.',
    spi_contract_diff:
      'Compare a baseline against a candidate and review breaking changes before publishing.',
  },
  'Validation and reproducibility': {
    spi_contract_validate: 'Validate a contract and its companion test suite.',
    spi_validate_descriptor: 'Provide a file or an inline descriptor. Contract checking defaults to enabled.',
    spi_validate_capabilities: 'Check a directory or capabilities manifest against the referenced contracts.',
    spi_validate_envelope:
      'Provide a file or an inline envelope. Include the contract and operation for response validation.',
    spi_validate_bindings: 'Check user or workspace bindings and version ranges.',
    spi_validate_plugin: 'Inspect a project. Enabling `run_tck` executes providers.',
    spi_semver_check: 'Check version syntax. Inspect `satisfies` and `channelMatch` separately.',
    spi_lock_generate: 'Write the workspace lockfile with contract and available suite digests.',
    spi_lock_verify: 'Compare the lockfile with resolved contract and suite bytes.',
  },
  'Local runtime': {
    spi_providers_list: 'Inspect local registrations and health under `providers`.',
    spi_plugin_sync: 'Synchronize runnable manifest entries. Set `dry_run` before using `prune`.',
    spi_explain: 'Inspect selection and rejection reasons under `explain`.',
    spi_bind: 'Change user or workspace bindings. Use provider `auto` to unpin.',
    spi_invoke:
      'Run an operation. Inspect `invocation.ok`, `invocation.output` and `invocation.validation`. Use provider `inline-mock` with `mock_result` for a fixture.',
    spi_compare_providers:
      'Run candidates concurrently and read `comparison.runs`. Omit the list only when all registered implementations are safe to call.',
    spi_tck_verify:
      'Run a suite against a registration or descriptor. Check `tck.ok` and the suite revision, since a missing pinned suite can fall back to a floating one.',
    spi_doctor: 'Inspect local health and permissions. Pruning removes stale registrations.',
    spi_config_get: 'Read the effective configuration and configuration file path.',
    spi_config_catalog_add:
      'Register an HTTPS or file catalog. Name the environment variable that contains its token.',
    spi_config_cache_clear: 'Remove locally cached catalog artifacts.',
  },
  'Registry and publishing': {
    spi_registry_init: 'Scaffold a registry source tree for a domain.',
    spi_registry_build: 'Compile a registry and optionally sign its integrity manifest.',
    spi_registry_validate: 'Check a built registry and verify integrity metadata.',
    spi_registry_export_worker: 'Write the files for a self-hosted Worker.',
    spi_auth_register:
      'Register a publisher and optionally save credentials. Prefer an environment variable over passing sensitive values in tool arguments.',
    spi_auth_domain_challenge: 'Request a domain ownership challenge.',
    spi_auth_domain_verify: 'Check the challenge after publishing its proof.',
    spi_auth_tokens:
      'Manage scoped tokens. Revocation requires `token_id`. Keep returned credentials out of transcripts.',
    spi_contract_publish:
      'Publish a revision to a writable registry. Specify the intended registry explicitly.',
    spi_contract_deprecate: 'Mark a channel deprecated and optionally suggest a replacement.',
    spi_contract_yank: 'Withdraw an exact revision from normal selection.',
    spi_providers_directory:
      'Query publisher claims. This returns directory metadata, separate from local health.',
    spi_providers_attest:
      'Submit a publisher claim. Supply the implementation name and version for the Worker. The CLI defaults to a pass even when this tool receives false. Only use this tool for passing results.',
    spi_federate_register: 'Register an HTTPS discovery document with a registry.',
    spi_federate_sync: 'Request a fresh index of a registered domain.',
    spi_federate_unregister: 'Remove a domain and its cached entries from the registry.',
    spi_feed: 'Read registry change events.',
  },
  'Studio application calls': {
    spi_app_state: 'Refresh the catalog, local providers and resolution trace.',
    spi_app_save_binding: 'Persist a binding from the Studio interface.',
    spi_app_event_test: 'Dispatch a synthetic event to local listeners.',
  },
} as const;

function render(tools: readonly ToolEntry[]): string {
  const remaining = new Map(tools.map((tool) => [tool.name, tool]));
  assert.equal(remaining.size, tools.length);
  const apps = tools.filter((tool) => tool.appOnly).length;
  const lines = [
    `The server lists **${tools.length} tools**. There are ${
      tools.length - apps
    } model-facing tools and ${apps} app-only tools. A Studio link means the tool advertises a UI resource. Every arguments object disallows additional properties. Pass \`{}\` when there are no arguments.`,
  ];
  for (const [title, entries] of Object.entries(sections)) {
    lines.push(`## ${title}`);
    for (const [name, description] of Object.entries(entries)) {
      const tool = remaining.get(name);
      assert(tool, `Unknown or duplicate tool: ${name}`);
      remaining.delete(name);
      const visibility = tool.appOnly ? 'App only' : tool.studio ? 'Model · Studio link' : 'Model';
      lines.push(`### ${name}`, `**${visibility}** · ${description}`);
      const rows: string[] = [];
      if (tool.required.length) rows.push(`- **Required** — ${tool.required.join(', ')}`);
      if (tool.optional.length) rows.push(`- **Optional** — ${tool.optional.join(', ')}`);
      lines.push(rows.join('\n') || 'No arguments.');
    }
  }
  assert.equal(remaining.size, 0, `Missing reference entries: ${[...remaining.keys()].join(', ')}`);
  return lines.join('\n\n') + '\n';
}

// Match command groups and whole option names, so "--contract-version" cannot mask a missing "--contract".
async function checkCommandCoverage(): Promise<void> {
  const usage = await executeCliArgv(['--help']);
  assert(usage.kind === 'help' && usage.text, 'Missing CLI help text');
  const reference = readFileSync(new URL('../../docs/reference/cli-and-mcp.md', import.meta.url), 'utf8');
  const flags = /--[a-z][a-z0-9-]*/g;
  const options = new Set(reference.match(flags));
  const commands = Array.from(
    usage.text.matchAll(/^\s+harness-spi ([a-z-]+(?: [a-z-]+)?)/gm),
    (match) => match[1],
  );
  assert(commands.length > 0, 'Cannot parse the CLI help format');
  for (const command of commands) {
    assert(
      command && (reference.includes('`' + command + '`') || reference.includes('`' + command + ' ')),
      `Undocumented CLI command: ${command}`,
    );
  }
  for (const flag of usage.text.match(flags) ?? []) {
    assert(options.has(flag), `Undocumented CLI option: ${flag}`);
  }
  console.log(`CLI reference covers ${commands.length} command signatures from --help.`);
}

await checkCommandCoverage();
const response = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
const values: unknown = response?.result?.tools;
assert(Array.isArray(values), 'tools/list did not return a tool list');
const file = new URL('../../docs/reference/mcp-tools.md', import.meta.url);
const current = readFileSync(file, 'utf8');
const divider = '\n## Tool directory\n\n';
const [intro, previous, extra] = current.split(divider);
assert(intro && previous !== undefined && extra === undefined, 'Expected one Tool directory heading');
const next = intro + divider + render(values.map(readTool));
if (process.argv.includes('--check')) {
  assert(current === next, 'MCP reference drift. Run node site/scripts/generate-reference.mts');
} else {
  writeFileSync(file, next);
}
console.log(`MCP reference covers ${values.length} tools.`);
