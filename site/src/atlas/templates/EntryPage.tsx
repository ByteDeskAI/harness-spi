import type { ReactElement } from 'react';
import { artifacts } from 'virtual:harness-spi/atlas';
import { filterPath, suiteFor, type Selection } from '../catalog';
import { ArtifactGuide } from '../organisms/ArtifactGuide';
import { ContractGuide } from '../organisms/ContractGuide';
import { OperationGuide } from '../organisms/OperationGuide';
import { categories, pathFor } from '../types';

function Sidebar({ item, operation }: Selection): ReactElement {
  const suite = item.kind === 'contracts' && suiteFor(item);
  return (
    <nav className="atlas-rail atlas-sections" aria-label="Related entries">
      {item.kind === 'contracts' ? (
        <>
          <h2 className="atlas-label">Contract</h2>
          <a href={pathFor(item)} aria-current={!operation ? 'page' : undefined}>
            Overview
          </a>
          {suite && <a href={pathFor(suite)}>Test suite</a>}
          <h2 className="atlas-label">Operations</h2>
          {item.operations.map((op) => (
            <a
              key={op.id}
              href={pathFor(item, op)}
              aria-current={operation?.id === op.id ? 'page' : undefined}
            >
              {op.id}
            </a>
          ))}
        </>
      ) : (
        <>
          <h2 className="atlas-label">{categories[item.kind]}</h2>
          {artifacts
            .filter((a) => a.kind === item.kind)
            .map((a) => (
              <a key={a.id} href={pathFor(a)} aria-current={a.id === item.id ? 'page' : undefined}>
                {a.id}
              </a>
            ))}
        </>
      )}
    </nav>
  );
}

export function EntryPage({ item, operation }: Selection): ReactElement {
  return (
    <>
      <nav aria-label="Breadcrumb" className="atlas-crumbs">
        <a href="/registry">Registry</a> /
        <a href={filterPath({ kind: item.kind, query: '' })}>{categories[item.kind]}</a> /
        {operation ? (
          <>
            <a href={pathFor(item)}>{item.id}</a> / {operation.id}
          </>
        ) : (
          item.id
        )}
      </nav>
      <div className="atlas-grid">
        <Sidebar item={item} operation={operation} />
        <article className="atlas-entry">
          <header>
            <div className="atlas-label">
              {item.id}
              {'version' in item && item.version && ' · v' + item.version}
            </div>
            <h1>{operation?.id ?? item.name}</h1>
            <p>{operation?.summary ?? item.summary}</p>
          </header>
          {item.kind !== 'contracts' ? (
            <ArtifactGuide artifact={item} />
          ) : operation ? (
            <OperationGuide contract={item} operation={operation} />
          ) : (
            <ContractGuide contract={item} />
          )}
        </article>
      </div>
    </>
  );
}
