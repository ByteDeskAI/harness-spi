import { render, fireEvent, screen, within, cleanup } from '@testing-library/react';
import { afterEach, expect, describe, it, vi } from 'vitest';
import { App } from './App';
import { Playground } from './pages/Playground';
import docs from 'virtual:plugin-docs';
import config from '../plugin.site.json';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Guide integration', () => {
  it('keeps switching service models and writing styles local', () => {
    const network = vi.fn();
    vi.stubGlobal('fetch', network);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Collection' }));
    expect(screen.getByText(/Each provider contributes/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Pipeline' }));
    expect(screen.getByText(/A denial can stop/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'BLUF' }));
    expect(screen.getByText(/^BOTTOM LINE:/)).toBeVisible();
    const tabs = within(screen.getByRole('tablist', { name: 'Transform text' }));
    expect(tabs.getByRole('tab', { name: 'Ask your harness' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Use Harness SPI’s executive-bluf/)).toBeVisible();
    fireEvent.click(tabs.getByRole('tab', { name: 'CLI' }));
    expect(screen.getByText(/--provider executive-bluf/)).toBeVisible();
    fireEvent.click(tabs.getByRole('tab', { name: 'MCP' }));
    expect(screen.getByText(/"name":"spi_invoke"/)).toHaveTextContent('"provider":"executive-bluf"');
    fireEvent.click(tabs.getByRole('tab', { name: 'TypeScript' }));
    expect(screen.getByText(/new HarnessSpiClient/)).toBeVisible();
    fireEvent.click(screen.getByText('Run the TypeScript example'));
    expect(screen.getByText(/Run try-voice.mts with Node using executive-bluf/)).toBeVisible();
    const run = within(screen.getByRole('tablist', { name: 'Run with this provider' }));
    fireEvent.click(run.getByRole('tab', { name: 'CLI' }));
    expect(screen.getByText(/HARNESS_SPI_BIND_VOICE_PROFILE_V0_1=executive-bluf/)).toBeVisible();
    expect(network).not.toHaveBeenCalled();
  });
  it('includes every configured quickstart step in both source setup variants', () => {
    window.history.replaceState(null, '', '/develop');
    render(<App />);
    const tabs = within(screen.getByRole('tablist', { name: 'Set up Harness SPI from source' }));
    const prompt = screen.getByText(/Clone https:\/\/github.com\/Helms-AI\/harness-spi/);
    expect(prompt).toBeVisible();
    for (const step of config.quickstart) expect(prompt).toHaveTextContent(step.harnessPrompt);
    fireEvent.click(tabs.getByRole('tab', { name: 'CLI' }));
    const command = screen.getByText(/git clone https:\/\/github.com\/Helms-AI\/harness-spi/);
    expect(command).toBeVisible();
    for (const step of config.quickstart) {
      expect(command).toHaveTextContent(step.command.replace(/\s+/g, ' '));
    }
  });
  it('surfaces operation pages, tool anchors and developer concepts in one keyboard search', async () => {
    render(<App />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = screen.getByRole('textbox', { name: 'Search documentation' });
    const search = (value: string): void => {
      fireEvent.change(input, { target: { value } });
    };
    search('defineProvider');
    const results = within(screen.getByRole('dialog'));
    expect(results.getByRole('link', { name: /Build and verify a provider/i })).toBeVisible();
    search('spi_codegen');
    expect(results.getByRole('link', { name: /^spi_codegen/ })).toHaveAttribute(
      'href',
      '/docs/reference/mcp-tools#spi-codegen',
    );
    search('transform-text');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(window.location.pathname).toEqual('/registry/voice-profile@0.1/transform-text');
    expect(await screen.findByRole('heading', { name: 'transform-text' })).toBeVisible();
  });
  it('keeps the complete graph and hides the shared package directory', () => {
    expect(docs.manifest.conceptCount).toBeGreaterThanOrEqual(24);
    expect(docs.manifest.edgeCount).toBeGreaterThan(30);
    for (const c of docs.manifest.concepts.filter((c) => c.bundleId === 'docs')) {
      expect(c.links.length + c.backlinks.length, c.title).toBeGreaterThan(0);
    }
    window.history.replaceState(null, '', '/docs');
    render(<App />);
    expect(screen.queryByText('Helms Plugin Fleet')).toBeNull();
    expect(screen.getByRole('link', { name: 'Releases' })).toHaveAttribute('href', '/releases');
    expect(screen.getAllByText('Knowledge Graph').length).toBeGreaterThan(0);
  });
  it('connects the call diagram to matching example request and response IDs', () => {
    render(<Playground path="/playground/trace" />);
    fireEvent.click(screen.getByRole('button', { name: 'Resolution' }));
    expect(screen.getByText(/wins by priority/)).toHaveTextContent('iso-24495-plain-english');
    expect(screen.getByText(/Explain which provider Harness SPI/)).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'CLI' }));
    expect(screen.getByText(/explain voice-profile@0.1 --json/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Next step' }));
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.getByText(/"op": "transform-text"/)).toHaveTextContent('"id": "guide"');
    fireEvent.click(screen.getByRole('button', { name: 'Response' }));
    const response = screen.getByText(/"ok": true/);
    expect(response).toHaveTextContent('"id": "guide"');
    expect(response).toHaveTextContent('Before deployment, use the verification script.');
    fireEvent.click(screen.getByRole('button', { name: 'Start again' }));
    expect(screen.getByRole('button', { name: 'Consumer' })).toHaveAttribute('aria-current', 'step');
  });
  it('supports an isolated policy exercise, including the empty-chain caveat', () => {
    render(<Playground path="/playground/policy" />);
    fireEvent.change(screen.getByLabelText('Stage 1'), { target: { value: 'error' } });
    expect(screen.getByText(/caller must block/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Disable all stages' }));
    expect(screen.getByText(/empty chain can return allow/)).toBeVisible();
  });
  it('checks both channel and range when comparing revisions', () => {
    render(<Playground path="/playground/versions" />);
    expect(screen.getByText('Compatible')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Provider version'), { target: { value: '0.2.0' } });
    expect(screen.getByText('Incompatible')).toBeVisible();
    expect(screen.getByText(/provider version 0.2.0 matches channel/)).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: 'CLI' }));
    expect(screen.getByText(/semver check '0.2.0'/)).toBeVisible();
    fireEvent.change(screen.getByLabelText('Consumer range'), { target: { value: 'invalid' } });
    expect(screen.getByText(/Enter a valid exact/)).toBeVisible();
    expect(screen.queryByRole('tablist')).toBeNull();
  });
  it('selects the highest available preference and falls through offline choices', () => {
    render(<Playground path="/playground/resolution" />);
    expect(screen.getByRole('status')).toHaveTextContent('executive-bluf');
    fireEvent.click(screen.getByRole('checkbox', { name: /BLUF/ }));
    expect(screen.getByRole('status')).toHaveTextContent('asd-ste100');
    fireEvent.change(screen.getByLabelText('Injected'), { target: { value: 'Test double' } });
    expect(screen.getByRole('status')).toHaveTextContent('Test double');
  });
  it('switches comparison fixtures and builds the matching CLI command', () => {
    render(<Playground path="/playground" />);
    fireEvent.click(screen.getByRole('button', { name: 'Instructions' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'ASD-STE100' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent(/personnel.+asd-ste100/);
    fireEvent.click(screen.getByRole('tab', { name: 'MCP' }));
    expect(screen.getByRole('tabpanel')).toHaveTextContent('"providers":["iso-24495-plain-english","asd-ste100","executive-bluf"]');
    fireEvent.click(screen.getByRole('tab', { name: 'CLI' }));
    expect(
      screen.getByText(/--providers iso-24495-plain-english,asd-ste100,executive-bluf/),
    ).toHaveTextContent('personnel');
  });
});
