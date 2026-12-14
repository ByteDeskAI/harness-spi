import { lazy, Suspense, useMemo, type ReactElement } from 'react';
import { docsHref, type DocsVirtualModule } from '@helms-ai/docs';
import { readerGuides } from './readerGuides';
import docsBundle from 'virtual:plugin-docs';
import siteConfig from '../plugin.site.json';
import { GuideSite } from './templates/GuideSite';
import { Home } from './pages/Home';
import { Develop, Reference, Releases } from './pages/GuideIndex';
import { searchEntries } from './atlas/search';
import type { SearchEntry } from './organisms/GuideSearch';
import type { PluginSiteConfig, PluginVersionMeta } from './types';
import './styles/guide.css';

const Playground = lazy(async () => ({ default: (await import('./pages/Playground')).Playground }));
const AtlasPage = lazy(async () => ({ default: (await import('./atlas/AtlasPage')).AtlasPage }));

export interface AppProps {
  config?: PluginSiteConfig;
  meta?: PluginVersionMeta;
  docs?: DocsVirtualModule;
}

const pages: readonly SearchEntry[] = [
  { title: 'Developer guide', detail: 'Learn, install and build', href: '/develop' },
  { title: 'Knowledge graph', detail: 'Visualize related documentation', href: '/docs/graph' },
  { title: 'Compare providers', detail: 'Voice examples in the playground', href: '/playground' },
  {
    title: 'Trace a call',
    detail: 'From consumer through resolution to a request and response',
    href: '/playground/trace',
  },
  {
    title: 'Resolution playground',
    detail: 'Trace six tiers of provider selection',
    href: '/playground/resolution',
  },
  { title: 'Policy playground', detail: 'Trace a fail-fast-deny pipeline', href: '/playground/policy' },
  { title: 'Compatibility playground', detail: 'Check SemVer ranges', href: '/playground/versions' },
  { title: 'Release history', detail: 'Plugin versions and release notes', href: '/releases' },
];

const publishedGuides = readerGuides(docsBundle);

export function App({
  config = siteConfig,
  meta = __PLUGIN_META__,
  docs = publishedGuides,
}: AppProps = {}): ReactElement {
  const entries = useMemo(() => {
    const methods =
      docs.manifest.concepts
        .find((c) => c.key === 'reference/mcp-tools')
        ?.headings.filter((title) => /^spi_\w+$/.test(title)) ?? [];
    return [
      ...pages,
      ...searchEntries,
      ...methods.map((title) => ({
        title,
        detail: 'MCP tool · parameters and visibility',
        href: docsHref('reference/mcp-tools') + '#' + title.replaceAll('_', '-'),
      })),
    ];
  }, [docs.manifest]);
  const renderPage = (path: string): ReactElement => {
    if (path === '/registry' || path.startsWith('/registry/'))
      return (
        <Suspense fallback={<p role="status">Loading registry…</p>}>
          <AtlasPage key={path} />
        </Suspense>
      );
    if (path === '/playground' || path.startsWith('/playground/'))
      return (
        <Suspense fallback={<p role="status">Loading examples…</p>}>
          <Playground path={path} />
        </Suspense>
      );
    if (path === '/develop') return <Develop config={config} />;
    if (path === '/reference') return <Reference />;
    if (path === '/releases') return <Releases config={config} meta={meta} />;
    if (path === '/') return <Home config={config} meta={meta} />;
    return (
      <div className="frame page-intro">
        <h1>Page unavailable</h1>
        <a href="/docs">Browse documentation →</a>
      </div>
    );
  };
  return (
    <GuideSite
      config={config}
      meta={meta}
      docs={docs}
      fleet={[]}
      extension={
        config.guide && {
          navigation: config.guide.navigation,
          footerLinks: [{ label: 'Releases', href: '/releases' }],
          entries,
          renderPage,
        }
      }
    />
  );
}
