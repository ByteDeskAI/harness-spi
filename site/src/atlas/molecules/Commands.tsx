import { useState, type ReactElement } from 'react';
import { CommandExample } from '@helms-ai/ui';
import { mcpExample } from '../../mcpExample';
import { lockRef } from '../catalog';
import type { ContractProps } from './SchemaPanel';

const languages = [
  ['ts', 'TypeScript'],
  ['py', 'Python'],
  ['go', 'Go'],
  ['bridge', 'Bridge'],
] as const;

export function Commands({ contract }: ContractProps): ReactElement {
  const [language, setLanguage] = useState<(typeof languages)[number]>(languages[0]);
  const [lang, name] = language;
  const target = { contract: contract.id, version: contract.version };
  const flags = contract.id + ' --version ' + contract.version;
  const fields = 'operations,models,features';
  const out = './generated/' + lang;
  const pin = lockRef(contract.id, contract.version);
  return (
    <section className="atlas-stack">
      <h2>Inspect and generate bindings</h2>
      <p>
        Ask your harness to work from a <a href="/docs/getting-started/quickstart">source checkout</a>.
        Set a local catalog directory to work offline.
      </p>
      <CommandExample
        label="Inspect operations"
        harnessPrompt={`Show the operations, models and features of Harness SPI contract ${contract.id} at version ${contract.version} as JSON.`}
        command={`node scripts/harness-spi.mts contract get ${flags} --fields ${fields} --json`}
        mcp={mcpExample('spi_contract_get', { ...target, fields })}
      />
      <div role="group" aria-label="SDK language" className="segmented">
        {languages.map((option) => (
          <button key={option[0]} type="button" onClick={() => setLanguage(option)} aria-pressed={language === option}>
            {option[1]}
          </button>
        ))}
      </div>
      <CommandExample
        label="Generate bindings in a new folder"
        harnessPrompt={`Generate ${name} bindings and tests for Harness SPI contract ${contract.id} at version ${contract.version} in ${out}.`}
        command={`node scripts/harness-spi.mts codegen ${flags} --lang ${lang} --out ${out}`}
        mcp={mcpExample('spi_codegen', { ...target, lang, out })}
      />
      <details>
        <summary>Pin and verify the contract revision</summary>
        <p>
          Generation writes <code>harness-spi.lock.json</code> in the workspace. Use a scratch checkout or
          include every required contract. Verification checks artifact digests, leaving provider binaries
          outside the lock.
        </p>
        <CommandExample
          label="Lockfile"
          harnessPrompt={`In a scratch checkout, generate a Harness SPI lockfile for ${pin}.\nVerify its artifact digests and show me the JSON results.`}
          command={`node scripts/harness-spi.mts lock generate --contracts ${pin} --json\nnode scripts/harness-spi.mts lock verify --json`}
          mcp={[
            mcpExample('spi_lock_generate', { contracts: [pin] }),
            mcpExample('spi_lock_verify', {}, 2),
          ].join('\n')}
        />
      </details>
    </section>
  );
}

interface VerifyProps {
  readonly id: string;
  readonly version: string;
}

export function Verify({ id, version }: VerifyProps): ReactElement {
  return (
    <section>
      <h2>Verify an implementation</h2>
      <p>
        Set <code>PROVIDER_ID</code> in your shell or replace it in the MCP request with a registered
        test provider. These checks execute real operations and
        may have side effects. Use an isolated test environment. Check the returned contract and TCK versions,
        since Harness SPI can fall back to the channel suite.
      </p>
      <CommandExample
        label="Run conformance checks"
        harnessPrompt={`In an isolated test environment, check the provider named by PROVIDER_ID against ${id} version ${version}. Show the Harness SPI results and both the contract and test suite versions.`}
        mcp={mcpExample('spi_tck_verify', { contract: id, provider: 'PROVIDER_ID', contract_version: version })}
        command={
          'node scripts/harness-spi.mts verify ' +
          id +
          ' "${PROVIDER_ID:?Set a test provider ID}" --contract-version ' +
          version +
          ' --json'
        }
      />
    </section>
  );
}
