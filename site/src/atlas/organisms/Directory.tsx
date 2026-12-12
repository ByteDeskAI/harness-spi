import { Icon } from '../../atoms/Icon';
import { useState, type ReactElement } from 'react';
import { artifacts } from 'virtual:harness-spi/atlas';
import { contracts, filterPath, initialFilter, kinds, matches, operationCount } from '../catalog';
import { Distribution } from '../molecules/Distribution';
import { ResultRow } from '../molecules/ResultRow';
import { categories } from '../types';

export function Directory(): ReactElement {
  const [filter, setFilter] = useState(() => initialFilter(window.location.search));
  const found = artifacts.filter((item) => matches(item, filter.query));
  const results = found.filter(
    (item) =>
      (!filter.kind || item.kind === filter.kind) &&
      (!filter.model || (item.kind === 'contracts' && item.cardinality === filter.model)),
  );
  const update = (query: string): void => {
    const next = { ...filter, query };
    setFilter(next);
    window.history.replaceState(window.history.state, '', filterPath(next));
  };
  return (
    <>
      <header className="atlas-intro">
        <div>
          <div className="atlas-label">Core catalog</div>
          <h1>Harness SPI Registry</h1>
          <p>
            Explore {contracts.length} standard contracts and {operationCount} operations. Inspect schemas,
            copy a request or find a conformance test.
          </p>
        </div>
        <Distribution filter={filter} />
      </header>
      <div className="atlas-grid">
        <nav aria-label="Artifact type" className="atlas-rail">
          <h2 className="atlas-label">Artifact type</h2>
          <a href={filterPath({ query: filter.query })} aria-current={!filter.kind || undefined}>
            All artifacts <span>{found.length}</span>
          </a>
          {kinds.map((kind) => (
            <a
              key={kind}
              href={filterPath({ kind, query: filter.query })}
              aria-current={kind === filter.kind || undefined}
            >
              {categories[kind]} <span>{found.filter((item) => item.kind === kind).length}</span>
            </a>
          ))}
        </nav>
        <div>
          <label className="atlas-label" htmlFor="registry-search">Search registry</label>
          <div className="atlas-search">
            <Icon name="search" />
            <input
              type="search"
              value={filter.query}
              id="registry-search"
              placeholder="Find a contract, operation or artifact"
              onChange={(e) => update(e.target.value)}
            />
          </div>
          <div className="atlas-filter">
            <span role="status">
              {results.length} {results.length === 1 ? 'result' : 'results'}
              {filter.model && ' · ' + filter.model}
            </span>
            {(filter.query || filter.kind) && <a href="/registry">Reset filters</a>}
          </div>
          {results.length === 0 && <p>No matching artifacts. Try an operation name or reset the filters.</p>}
          {kinds.map((kind) => {
            const group = results.filter((item) => item.kind === kind);
            return group.length ? (
              <section key={kind} className="atlas-results">
                <h2>{categories[kind]}</h2>
                {group.map((item) => (
                  <ResultRow key={item.id} item={item} query={filter.query} />
                ))}
              </section>
            ) : null;
          })}
        </div>
      </div>
    </>
  );
}
