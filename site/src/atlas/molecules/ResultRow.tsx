import type { ReactElement } from 'react';
import { Icon } from '../../atoms/Icon';
import { pathFor, type Artifact } from '../types';

interface ResultProps {
  readonly item: Artifact;
  readonly query: string;
}

function attributes(item: Artifact): string {
  switch (item.kind) {
    case 'contracts':
      return item.operations.length + (item.operations.length === 1 ? ' operation' : ' operations');
    case 'base-objects':
      return item.files.map((f) => f.language).join(' · ');
    case 'patterns':
      return (
        item.recommendedBaseObjects.length +
        (item.recommendedBaseObjects.length === 1 ? ' base object' : ' base objects')
      );
    case 'schemas':
      return item.fields.length + ' required';
    case 'templates':
      return item.files.length + ' files';
    case 'tck':
      return 'v' + item.version;
  }
}

export function ResultRow({ item, query }: ResultProps): ReactElement {
  const term = query.trim().toLowerCase();
  const hits = term && item.kind === 'contracts' ? item.operations.filter((op) => op.id.includes(term)) : [];
  return (
    <div>
      <a className="atlas-row" href={pathFor(item)}>
        <span>
          <strong>{item.id}</strong>
          {item.kind === 'contracts' && (
            <span className="atlas-model" data-model={item.cardinality}>
              {item.cardinality}
            </span>
          )}
          <span className="atlas-description">{item.summary}</span>
        </span>
        <span className="atlas-metric">{attributes(item)}</span>
        <Icon name="arrow" size={18} />
      </a>
      {hits.length > 0 && (
        <div className="atlas-related">
          {hits.map((op) => (
            <a key={op.id} href={pathFor(item, op)}>
              {op.id} →
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
