import type { ReactElement } from 'react';
import { contracts, filterPath, serviceModels } from '../catalog';
import type { Filter } from '../catalog';

interface DistributionProps {
  readonly filter: Filter;
}

export function Distribution({ filter }: DistributionProps): ReactElement {
  return (
    <figure className="atlas-chart">
      <figcaption className="atlas-label">Contracts by service model</figcaption>
      {serviceModels.map((model) => {
        const count = contracts.filter((c) => c.cardinality === model).length;
        const current = filter.model === model;
        const href = filterPath({
          query: filter.query,
          kind: 'contracts',
          model: current ? undefined : model,
        });
        return (
          <a key={model} href={href} aria-current={current || undefined} data-model={model}>
            <span>{model}</span>
            <span className="atlas-track">
              <span style={{ width: (count / contracts.length) * 100 + '%' }} />
            </span>
            <strong>{count}</strong>
          </a>
        );
      })}
    </figure>
  );
}
