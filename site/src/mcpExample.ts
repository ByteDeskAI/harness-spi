import type { SampleParams } from './atlas/examples';
import type { RequestEnvelope } from './atlas/catalog';

interface Call {
  readonly contract: string;
  readonly op: string;
  readonly params: SampleParams;
}

interface ToolInputs {
  spi_invoke: Call & { provider?: string };
  spi_compare_providers: Call & { providers: readonly string[] };
  spi_explain: { contract: string };
  spi_semver_check: { channel: string; version: string; range: string };
  spi_contract_get: { contract: string; version: string; fields: string };
  spi_codegen: { contract: string; version: string; lang: 'ts' | 'py' | 'go' | 'bridge'; out: string };
  spi_lock_generate: { contracts: readonly string[] };
  spi_lock_verify: { workspace?: string };
  spi_tck_verify: { contract: string; contract_version: string; provider: string };
  spi_validate_envelope: { kind: 'request'; envelope: RequestEnvelope };
  spi_base_objects: { id: string; lang: string };
  spi_patterns_get: { id: string };
  spi_schemas_get: { id: string };
  spi_templates_get: { id: string };
}

/** Copyable JSON-RPC for an initialized MCP connection. Never dispatch from the guide. */
export function mcpExample<Name extends keyof ToolInputs>(
  name: Name,
  args: ToolInputs[Name],
  id = 1,
): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
}
