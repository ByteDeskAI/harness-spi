import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import docs from 'virtual:plugin-docs';
import config from '../../plugin.site.json';
import { App } from '../App';
import { contracts } from '../atlas/catalog';
import { Playground } from './Playground';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  delete document.documentElement.dataset.theme;
});

function visit(path: string): void {
  window.history.replaceState(null, '', path);
  render(<App />);
}

describe('Routes adjacent to the product hero', () => {
  it('keeps the setup, provider flow and interactive examples available from the homepage', () => {
    visit('/');
    const home = within(screen.getByRole('main'));
    expect(home.getByRole('heading', { level: 1 })).toHaveTextContent(/One contract.\s*Many providers./);
    expect(home.getByRole('button', { name: 'Watch demo' })).toBeVisible();
    expect(home.getByRole('link', { name: /Get started/ })).toHaveAttribute(
      'href',
      '/docs/getting-started/quickstart',
    );
    expect(home.getByRole('link', { name: /Open playground/ })).toHaveAttribute('href', '/playground');
    expect(home.getByRole('heading', { name: 'How a request reaches a provider' })).toBeVisible();
    expect(home.getByRole('link', { name: 'Trace a call' })).toHaveAttribute('href', '/playground/trace');
  });

  it('shows the reference index even without an MCP documentation section or theme storage', () => {
    document.documentElement.dataset.theme = 'light';
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    window.history.replaceState(null, '', '/reference');
    render(<App docs={{ ...docs, manifest: { ...docs.manifest, concepts: [], conceptCount: 0 } }} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Reference');
    expect(screen.getByRole('link', { name: /Contracts and operations/ })).toHaveAttribute(
      'href',
      '/registry',
    );
    expect(screen.getByRole('link', { name: 'Trace a call' })).toHaveAttribute('href', '/playground/trace');
    expect(screen.getByRole('link', { name: 'Structured manifest' })).toHaveAttribute('href', '/docs.json');
    fireEvent.click(screen.getByRole('button', { name: /toggle color theme/i }));
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('links release metadata to the current build and changelog', () => {
    visit('/releases');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Release history');
    expect(screen.getByRole('link', { name: /Documentation log/ })).toHaveAttribute(
      'href',
      '/docs/changelog',
    );
    const main = screen.getByRole('main');
    expect(main).toHaveTextContent(config.license);
    for (const release of config.releases.slice(0, 2)) expect(main).toHaveTextContent('v' + release.version);
  });

  it('points unfamiliar paths back to the documentation', () => {
    visit('/missing');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page unavailable');
    expect(screen.getByRole('link', { name: /Browse documentation/ })).toHaveAttribute('href', '/docs');
  });

  it('retains the playground navigation for an obsolete tool link', async () => {
    visit('/playground/unknown');
    expect(await screen.findByText('Choose an example above.')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Trace a call' })).toHaveAttribute('href', '/playground/trace');
  });

  it('keeps two providers selected and removes discarded choices from the example', async () => {
    visit('/playground');
    const extra = await screen.findByRole('checkbox', { name: 'ASD-STE100' });
    fireEvent.click(extra);
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(screen.getByRole('tabpanel')).toHaveTextContent('asd-ste100');
    fireEvent.click(extra);
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByRole('tabpanel')).not.toHaveTextContent('asd-ste100');
    for (const box of screen.getAllByRole('checkbox', { checked: true })) expect(box).toBeDisabled();
  });
});

describe('Playground state transitions', () => {
  it('refreshes the example and contract link when the channel changes', () => {
    render(<Playground path="/playground/versions" />);
    const item = contracts.find((c) => c.id === 'agent-messaging@1')!;
    fireEvent.change(screen.getByRole('combobox'), { target: { value: item.id } });
    expect(screen.getByLabelText('Provider version')).toHaveValue(item.version);
    expect(screen.getByLabelText('Consumer range')).toHaveValue('^' + item.version);
    expect(screen.getByRole('tab', { name: 'Ask your harness' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent(item.id);
    expect(screen.getByRole('link', { name: /See this contract/ })).toHaveAttribute(
      'href',
      '/registry/' + item.id,
    );
  });

  it('uses local fallback until a preferred registration is back online', () => {
    render(<Playground path="/playground/resolution" />);
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    expect(screen.getByText('None available')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Local fallback via Fallback');
    fireEvent.click(screen.getByRole('checkbox', { name: /BLUF/ }));
    expect(screen.getByRole('status')).toHaveTextContent('executive-bluf via Workspace');
  });

  it('restores the default ask stage and distinguishes unanimous permission from a disabled chain', () => {
    render(<Playground path="/playground/policy" />);
    fireEvent.click(screen.getByRole('button', { name: 'Disable all stages' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore stages' }));
    expect(screen.getByLabelText('Stage 2')).toHaveValue('ask');
    fireEvent.change(screen.getByLabelText('Stage 2'), { target: { value: 'allow' } });
    expect(screen.getByText(/All executed stages allowed/)).toBeVisible();
  });
});
