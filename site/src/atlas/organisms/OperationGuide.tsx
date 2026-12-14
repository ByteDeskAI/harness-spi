import { CodeBlock, CommandExample } from '@helms-ai/ui';
import type { ReactElement } from 'react';
import { mcpExample } from '../../mcpExample';
import { envelope, suiteFor } from '../catalog';
import { Models, SchemaPanel, type ContractProps } from '../molecules/SchemaPanel';
import { pathFor, type Operation } from '../types';

interface OperationProps extends ContractProps {
  readonly operation: Operation;
}

export function OperationGuide({ contract, operation: op }: OperationProps): ReactElement {
  const suite = suiteFor(contract);
  const policy = op.pipelinePolicy ?? contract.pipelinePolicy;
  const checks = suite?.checks.filter((c) => c.op === op.id) ?? [];
  const request = envelope(contract, op);
  return (
    <>
      <div className="atlas-note">
        {op.required ? (
          'Required operation.'
        ) : (
          <>
            Optional. Check for the <code>{op.feature ?? op.id}</code> feature first.
          </>
        )}
        {policy && (
          <>
            {' '}
            Pipeline policy <code>{policy}</code>.
          </>
        )}
        {op.errors?.length ? (
          <>
            {' '}
            Declared errors <code>{op.errors.join(', ')}</code>.
          </>
        ) : null}
      </div>
      <section className="atlas-stack">
        <h2>Example request</h2>
        {op.id === "evaluate-command" ? <p>Example task · Check this Git repository for local changes.</p> : <CodeBlock language="json" label="Parameters" code={JSON.stringify(op.params, null, 2)} />}
        <p>
          Check the envelope against the schema from a{' '}
          <a href="/docs/getting-started/quickstart">source checkout</a>. Validation runs without invoking a
          provider.
        </p>
        <CommandExample
          label="Validate request"
          harnessPrompt={`Validate a Harness SPI ${contract.spiVersion} request with ID ${request.id} for ${contract.id} version ${contract.version}, operation ${op.id}. Use the example parameters shown above. Do not call a provider.`}
          mcp={mcpExample('spi_validate_envelope', { kind: 'request', envelope: request })}
          command={
            "node scripts/harness-spi.mts validate envelope --kind request --json-input '" +
            JSON.stringify(request) +
            "' --json"
          }
        />
        <details>
          <summary>Invoke in a test environment</summary>
          <p>
            Invocation runs the selected implementation and can modify state or send data. Replace the sample
            values with isolated test inputs. Check the response, validation status and operation result
            separately.
          </p>
          <CommandExample
            label="Invoke"
            harnessPrompt={`Use ${contract.id} in an isolated Harness SPI test environment. ${op.harnessPrompt}`}
            mcp={mcpExample('spi_invoke', { contract: contract.id, op: op.id, params: op.params })}
            command={
              'node scripts/harness-spi.mts invoke ' +
              contract.id +
              ' ' +
              op.id +
              " --params '" +
              JSON.stringify(op.params) +
              "' --json"
            }
          />
        </details>
      </section>
      {op.inputSchema && <SchemaPanel label="Input" schema={op.inputSchema} contract={contract} />}
      {op.outputSchema && <SchemaPanel label="Output" schema={op.outputSchema} contract={contract} />}
      {suite && (
        <section>
          <h2>Conformance</h2>
          {checks.length ? (
            <ul>
              {checks.map((c) => (
                <li key={c.id}>{c.title}</li>
              ))}
            </ul>
          ) : (
            <p>
              The suite has no dedicated positive check for this operation. Test it against the schemas above.
            </p>
          )}
          <a href={pathFor(suite)}>Open the {contract.id} test suite →</a>
        </section>
      )}
      <Models contract={contract} />
    </>
  );
}
