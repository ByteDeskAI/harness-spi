import type { ReactElement } from 'react';
import { resolveEntry } from './catalog';
import { Directory } from './organisms/Directory';
import { EntryPage } from './templates/EntryPage';
import './atlas.css';

export function AtlasPage(): ReactElement {
  const path = window.location.pathname.replace(/\/+$/, '');
  const entry = resolveEntry(path);
  return (
    <div className="atlas-page frame">
      {path === '/registry' ? (
        <Directory key={window.location.search} />
      ) : entry ? (
        <EntryPage {...entry} />
      ) : (
        <section>
          <h1>Entry unavailable</h1>
          <p>This address is outside the core catalog.</p>
          <a href="/registry">Browse the registry →</a>
        </section>
      )}
    </div>
  );
}
