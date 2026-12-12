import { CodeBlock } from '@ryanhelms/ui';
import { artifacts } from 'virtual:harness-spi/atlas';
import type { ReactElement } from 'react';
import { Icon } from '../../atoms/Icon';
import { Commands } from '../molecules/Commands';
import { Models, type ContractProps } from '../molecules/SchemaPanel';
import { pathFor } from '../types';

export function ContractGuide({ contract }: ContractProps): ReactElement {
  const related = artifacts.filter(
    (item) => (item.kind === 'patterns' || item.kind === 'contracts') && contract.related.includes(item.id),
  );
  const facts = [
    ['Cardinality', contract.cardinality],
    ['Failure mode', contract.failMode],
    ['Protocol', 'SPI ' + contract.spiVersion],
    ['Workspace static', contract.allowWorkspaceStatic ? 'Allowed' : 'Disallowed'],
    ['Transports', contract.supportedTransports?.join(', ')],
    ['Required features', contract.features?.required?.join(', ')],
    ['Optional features', contract.features?.optional?.join(', ')],
    ['Default policy', contract.pipelinePolicy],
  ] as const;
  return (
    <>
      <p className="atlas-note">{contract.guide}</p>
      <section>
        <h2>Operations</h2>
        {contract.operations.map((op) => (
          <a key={op.id} className="atlas-row" href={pathFor(contract, op)}>
            <span>
              <strong>{op.id}</strong>
              <span className="atlas-description">{op.summary}</span>
            </span>
            <span className="atlas-metric">{op.required ? 'Required' : 'Optional'}</span>
            <Icon name="arrow" size={18} />
          </a>
        ))}
      </section>
      <section>
        <h2>Resolution and transport</h2>
        <dl className="atlas-facts">
          {facts.map(([label, value]) =>
            value ? (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
        {contract.stateProjection && (
          <details>
            <summary>State projection</summary>
            <CodeBlock
              language="json"
              label="State projection"
              code={JSON.stringify(contract.stateProjection, null, 2)}
            />
          </details>
        )}
      </section>
      <Commands contract={contract} />
      {contract.events?.length ? (
        <section>
          <h2>Events</h2>
          {contract.events.map((event) => (
            <details key={event.type}>
              <summary>{event.type}</summary>
              <p>{event.summary}</p>
              {event.payload && (
                <CodeBlock
                  language="json"
                  label="Payload schema"
                  code={JSON.stringify(event.payload, null, 2)}
                />
              )}
            </details>
          ))}
        </section>
      ) : null}
      {contract.errors?.length ? (
        <section>
          <h2>Errors</h2>
          <dl className="atlas-facts">
            {contract.errors.map((e) => (
              <div key={e.code}>
                <dt>{e.code}</dt>
                <dd>
                  {e.summary} {e.retryable && 'Retryable.'}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      <Models contract={contract} />
      {related.length > 0 && (
        <section>
          <h2>Related contracts and patterns</h2>
          <div className="atlas-related">
            {related.map((item) => (
              <a key={item.id} href={pathFor(item)}>
                {item.id}
              </a>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
