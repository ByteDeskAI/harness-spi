import { type ReactElement } from 'react';
import { CompareVoices } from '../organisms/CompareVoices';
import { Policy } from '../organisms/Policy';
import { Resolution } from '../organisms/Resolution';
import { Versions } from '../organisms/Versions';
import { TraceCall } from '../organisms/TraceCall';

export const tools = [
  {
    title: 'Compare providers',
    href: '/playground',
    detail: 'Read sample voice transformations side by side.',
    component: CompareVoices,
  },
  {
    title: 'Trace a call',
    href: '/playground/trace',
    detail: 'Follow a request and inspect the response.',
    component: TraceCall,
  },
  {
    title: 'Resolution',
    href: '/playground/resolution',
    detail: 'Change bindings and see the winning provider.',
    component: Resolution,
  },
  {
    title: 'Policy pipeline',
    href: '/playground/policy',
    detail: 'Simulate approval, denial and missing stages.',
    component: Policy,
  },
  {
    title: 'Compatibility',
    href: '/playground/versions',
    detail: 'Check a version and range with SemVer.',
    component: Versions,
  },
] as const;
interface PlaygroundProps {
  path: string;
}
export function Playground({ path }: PlaygroundProps): ReactElement {
  const Tool = tools.find((t) => t.href === path)?.component;
  return (
    <div className="frame section-page lab">
      <header className="page-intro">
        <div className="kicker">Browser examples</div>
        <h1>Playground</h1>
        <p>Explore how a call behaves without installing providers or changing your local configuration.</p>
      </header>
      <nav aria-label="Playground tools" className="lab-nav">
        {tools.map((item) => (
          <a key={item.href} href={item.href} aria-current={path === item.href ? 'page' : undefined}>
            {item.title}
          </a>
        ))}
      </nav>
      {Tool ? <Tool /> : <p>Choose an example above.</p>}
      <p className="details-copy">
        Ready to generate code? Select a contract and language in the{' '}
        <a href="/registry?kind=contracts">registry</a> and copy the prompt or versioned command.
      </p>
    </div>
  );
}
