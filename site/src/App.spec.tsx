import { QuotedRequests } from '@helms-ai/ui';
import config from '../plugin.site.json';
import deploy from '../deploy.config.json';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './App';
import { resolveVersionMeta } from '../scripts/resolve-version.mjs';

const TEST_META = {
  name: 'demo-plugin',
  version: '1.4.2',
  tag: 'v1.4.2',
  commit: 'abc1234',
  builtAt: '2026-12-10T18:00:00Z',
  marketplace: 'Helms-AI/marketplace',
  source: 'plugin.json',
};

describe('Plugin site template', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('uses the published GitHub repository and keeps the registered catalog alias', () => {
    const marketplace = 'Helms-AI/marketplace';
    const marketplaceAlias = 'ryanhelms';
    for (const settings of [config, deploy]) {
      expect(settings).toMatchObject({ marketplace, marketplaceAlias });
    }
    const plugin = `${config.name}@${marketplaceAlias}`;
    const claude = config.harnesses.find(h => h.id === 'claude');
    const codex = config.harnesses.find(h => h.id === 'codex');
    expect(claude?.command).toBe(`claude plugin marketplace add ${marketplace} && claude plugin install ${plugin}`);
    expect(codex?.command).toBe(`codex plugin marketplace add https://github.com/${marketplace}`);
    for (const installer of [claude, codex]) {
      expect(installer?.harnessPrompt).toContain(marketplace);
      expect(installer?.harnessPrompt).toContain(plugin);
    }
    expect(codex?.note).toContain(plugin);
  });

  it('displays the live plugin version across header, build facts, and status bar', () => {
    render(<QuotedRequests.Provider value={true}><App meta={TEST_META} /></QuotedRequests.Provider>);
    const versionMatches = screen.getAllByText('v1.4.2');
    expect(versionMatches.length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText('abc1234').length).toBeGreaterThanOrEqual(1);
  });

  it('exposes the Documentation link in the header and renders the OKF /docs browser', () => {
    render(<QuotedRequests.Provider value={true}><App meta={TEST_META} /></QuotedRequests.Provider>);
    const docsLinks = screen.getAllByRole('link', { name: 'Documentation' });
    expect(docsLinks.length).toBeGreaterThanOrEqual(1);
    fireEvent.click(docsLinks[0]!);
    expect(window.location.pathname).toBe('/docs');
    expect(screen.getByRole('heading', { level: 1, name: /documentation/i })).toBeInTheDocument();
  });

  it('links to the core registry without fetching published provider directories', async () => {
    render(<QuotedRequests.Provider value={true}><App meta={TEST_META} /></QuotedRequests.Provider>);
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    const registry = within(nav).getByRole('link', { name: 'Registry' });
    expect(registry).toHaveAttribute('href', '/registry');
    fireEvent.click(registry);
    expect(window.location.pathname).toBe('/registry');
    expect(
      await screen.findByRole('heading', { level: 1, name: /harness spi registry/i }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Federated Domains/i)).not.toBeInTheDocument();
  });

  it('still supports a standard plugin.site.json without guide extensions', () => {
    const { guide, ...standard } = config;
    expect(guide.navigation).toHaveLength(4);
    render(<QuotedRequests.Provider value={true}><App config={standard} meta={TEST_META} /></QuotedRequests.Provider>);
    expect(screen.getByRole('heading', { name: config.headline })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Read documentation' })).toHaveAttribute('href', '/docs');
    expect(screen.queryByRole('link', { name: 'Registry' })).toBeNull();
    const codexTab = screen.getByRole('tab', { name: 'OpenAI Codex' });
    fireEvent.click(codexTab);
    expect(codexTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/enable harness-spi@ryanhelms in the plugins menu/i)).toBeVisible(); expect(screen.queryByText(/codex plugin marketplace add/i)).toBeNull();
  });

  it('toggles between dark and light themes on documentElement', () => {
    document.documentElement.dataset.theme = 'dark';
    render(<QuotedRequests.Provider value={true}><App meta={TEST_META} /></QuotedRequests.Provider>);
    const toggle = screen.getByRole('button', { name: /toggle color theme/i });
    fireEvent.click(toggle);
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('resolves version from VITE_PLUGIN_VERSION env override first', () => {
    const resolved = resolveVersionMeta(process.cwd(), {
      VITE_PLUGIN_NAME: 'override-plugin',
      VITE_PLUGIN_VERSION: '2.3.4',
      VITE_GIT_SHA: 'deadbeef1234',
      VITE_BUILD_DATE: '2026-12-10T12:00:00Z',
    });
    expect(resolved.name).toBe('override-plugin');
    expect(resolved.version).toBe('2.3.4');
    expect(resolved.tag).toBe('v2.3.4');
    expect(resolved.commit).toBe('deadbee');
    expect(resolved.source).toBe('env');
  });
});
