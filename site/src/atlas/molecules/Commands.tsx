import { useState, type ReactElement } from 'react';
import { CodeBlock } from '@ryanhelms/ui';
import { lockRef } from '../catalog';
import type { ContractProps } from './SchemaPanel';

const languages = [
  ['ts', 'TypeScript'],
  ['py', 'Python'],
  ['go', 'Go'],
  ['bridge', 'Bridge'],
] as const;

export function Commands({ contract }: ContractProps): ReactElement {
  const [lang, setLang] = useState('ts');
  const target = contract.id + ' --version ' + contract.version;
  return (
    <section className="atlas-stack">
      <h2>Use the CLI</h2>
      <p>
        Run from a <a href="/docs/getting-started/quickstart">source checkout</a>. Set a local catalog
        directory to work offline.
      </p>
      <CodeBlock
        language="bash"
        label="Inspect operations"
        code={
          'node scripts/harness-spi.mts contract get ' +
          target +
          ' --fields operations,models,features --json'
        }
      />
      <div role="group" aria-label="SDK language" className="segmented">
        {languages.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setLang(id)} aria-pressed={lang === id}>
            {label}
          </button>
        ))}
      </div>
      <CodeBlock
        language="bash"
        label="Generate bindings in a new folder"
        code={
          'node scripts/harness-spi.mts codegen ' + target + ' --lang ' + lang + ' --out ./generated/' + lang
        }
      />
      <details>
        <summary>Pin and verify the contract revision</summary>
        <p>
          Generation writes <code>harness-spi.lock.json</code> in the workspace. Use a scratch checkout or
          include every required contract. Verification checks artifact digests, leaving provider binaries
          outside the lock.
        </p>
        <CodeBlock
          language="bash"
          label="Lockfile"
          code={
            'node scripts/harness-spi.mts lock generate --contracts ' +
            lockRef(contract.id, contract.version) +
            ' --json\nnode scripts/harness-spi.mts lock verify --json'
          }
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
        Set <code>PROVIDER_ID</code> to a registered test provider. These checks execute real operations and
        may have side effects. Use an isolated test environment. Check the returned contract and TCK versions,
        since the CLI can fall back to the channel suite.
      </p>
      <CodeBlock
        language="bash"
        label="Run conformance checks"
        code={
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
