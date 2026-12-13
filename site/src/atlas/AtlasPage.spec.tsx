import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { artifacts } from 'virtual:harness-spi/atlas';
import { CONTRACTS } from '../../../catalog/src/contracts.mts';
import { validateOutputSchema } from '../../../lib/tck.mts';
import { AtlasPage } from './AtlasPage';
import { contracts, envelope, lockRef, operationCount, resolveEntry, suiteFor } from './catalog';
import { searchEntries } from './search';
import { pathFor } from './types';

function visit(path: string): void {
  window.history.replaceState({}, '', path);
  render(<AtlasPage />);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('Core catalog', () => {
  it('keeps public entries local and every artifact and operation independently addressable', () => {
    expect(artifacts).toHaveLength(53);
    expect(contracts).toHaveLength(13);
    expect(operationCount).toBe(55);
    const links = new Set(searchEntries.map((e) => e.href));
    expect(links.size).toBe(artifacts.length + operationCount);
    for (const item of artifacts) {
      expect(resolveEntry(pathFor(item))?.item).toBe(item);
      expect(links.has(pathFor(item))).toBe(true);
      if (item.kind === 'contracts') {
        expect(suiteFor(item)?.version).toBe(item.version);
        for (const op of item.operations) {
          const href = pathFor(item, op);
          expect(links.has(href)).toBe(true);
          expect(resolveEntry(href)?.operation).toBe(op);
          expect(resolveEntry(href.replace('@', '%40'))?.operation).toBe(op);
        }
      }
    }
    const catalog = JSON.stringify({ artifacts, searchEntries });
    expect(catalog).not.toMatch(
      /referenceImplementations|(?:Helms-AI|ryanhelms)\/|\.config\/harness-spi\/contracts\/[^<]|\/Users\/|providerDirectory|\.attestations/,
    );
    // Derive implementation identities from the source specifications, so that
    // adding a reference to a contract also extends the isolation check.
    const references = JSON.stringify(CONTRACTS.map((c) => c.referenceImplementations));
    for (const [, project] of references.matchAll(/(?:Helms-AI|ryanhelms)\/([a-z0-9-]+)/g)) {
      if (project && project !== 'harness-spi' && !contracts.some((c) => c.id.startsWith(project + '-'))) {
        expect(catalog).not.toMatch(new RegExp('\\b' + project + '\\b', 'i'));
      }
    }
    expect(resolveEntry('/registry/%xx')).toBeUndefined();
    expect(resolveEntry('/registry/providers')).toBeUndefined();
    expect(resolveEntry('/registry/voice-profile@0.1/missing')).toBeUndefined();
  });

  it('shows optional conversations and directed requests on messaging 1.3.0', () => {
    for (const id of ['ask', 'reply', 'outstanding']) {
      const entry = resolveEntry('/registry/agent-messaging@1/' + id);
      expect(entry?.item).toMatchObject({ version: '1.3.0', id: 'agent-messaging@1' });
      expect(entry?.operation).toMatchObject({ id, feature: 'conversations', required: false });
    }
    expect(resolveEntry('/registry/agent-messaging@1/ask')?.operation?.params).toMatchObject({
      room: 'review', mentions: ['@reader'], responders: ['@reviewer'],
    });
    expect(resolveEntry('/registry/agent-messaging@1/inbox')?.operation?.params).toMatchObject({ mentionedOnly: true });
  });

  it('uses schema-valid parameters in every versioned example', () => {
    for (const item of contracts) {
      for (const op of item.operations) {
        expect(op.inputSchema).toBeDefined();
        expect(op.outputSchema).toBeDefined();
        expect(
          validateOutputSchema(op.params, op.inputSchema, { models: item.models }),
          item.id + '/' + op.id,
        ).toEqual([]);
        expect(op.harnessPrompt.trim().length).toBeGreaterThan(10);
        expect(envelope(item, op)).toMatchObject({
          op: op.id,
          contract: item.id,
          contractVersion: item.version,
        });
        expect(JSON.stringify(envelope(item, op))).not.toContain("'");
      }
    }
  });

  it('renders every catalog route and resolves its registry cross-links', () => {
    const links = new Set(searchEntries.map((e) => e.href));
    for (const href of links) {
      window.history.replaceState({}, '', href);
      const html = renderToStaticMarkup(<AtlasPage />);
      expect(html, href).not.toContain('Entry unavailable');
      expect(html, href).toContain('data-command-example="ask"');
      expect(html, href).not.toContain('data-lang="bash"');
      expect(html.match(/<h1>/g), href).toHaveLength(1);
      for (const [, target] of html.matchAll(/href="(\/registry\/[^"]+)"/g)) {
        expect(target && links.has(target), href + ' → ' + target).toBe(true);
      }
    }
  });

  it('searches operations across all groups and preserves filter links without network requests', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    visit('/registry');
    expect(screen.getByRole('status')).toHaveTextContent('53 results');
    expect(screen.getByRole('link', { name: /pipeline 2/ })).toHaveAttribute(
      'href',
      '/registry?model=pipeline',
    );
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'transform-text' } });
    expect(window.location.search).toBe('?q=transform-text');
    expect(screen.getByRole('link', { name: /voice-profile@0.1 singleton/ })).toHaveAttribute(
      'href',
      '/registry/voice-profile@0.1',
    );
    expect(screen.getByRole('link', { name: 'transform-text →' })).toHaveAttribute(
      'href',
      '/registry/voice-profile@0.1/transform-text',
    );
    expect(screen.getByRole('link', { name: /Contracts 1/ })).toHaveAttribute(
      'href',
      '/registry?kind=contracts&q=transform-text',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('honors direct service-model filters', () => {
    visit('/registry?model=pipeline');
    expect(screen.getByRole('status')).toHaveTextContent('2 results');
    expect(screen.getByRole('link', { name: /policy-guard@1 pipeline/ })).toBeInTheDocument();
    expect(screen.queryByText('voice-profile@0.1')).not.toBeInTheDocument();
  });

  it('pins one exact revision and switches code generation targets', () => {
    visit('/registry/harness-discovery@1');
    expect(screen.getByText(/lock generate --contracts harness-discovery@1\.0\.0/)).toBeInTheDocument();
    expect(lockRef('@example/audit@0.3', '0.3.4')).toBe('@example/audit@0.3.4');
    fireEvent.click(screen.getByRole('button', { name: 'Python' }));
    expect(screen.getByText(/Generate Python bindings/)).toHaveTextContent('./generated/py');
    const tabs = within(screen.getByRole('tablist', { name: 'Generate bindings in a new folder' }));
    fireEvent.click(tabs.getByRole('tab', { name: 'CLI' }));
    expect(screen.getByText(/codegen harness-discovery@1 --version 1\.0\.0 --lang py/)).toBeVisible();
    fireEvent.click(tabs.getByRole('tab', { name: 'MCP' }));
    expect(screen.getByText(/"name":"spi_codegen"/)).toHaveTextContent('"lang":"py","out":"./generated/py"');
  });

  it('resolves model references and links the corresponding test suite', () => {
    visit('/registry/voice-profile@0.1/transform-text');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('transform-text');
    expect(screen.getByRole('table', { name: 'Output' })).toHaveTextContent('transformedText');
    expect(screen.getByRole('link', { name: 'Test suite' })).toHaveAttribute(
      'href',
      '/registry/tck/voice-profile@0.1',
    );
    expect(screen.getByText(/without calling a provider/)).toHaveTextContent('voice-profile@0.1 version 0.1.0');
    const tabs = within(screen.getByRole('tablist', { name: 'Validate request' }));
    fireEvent.click(tabs.getByRole('tab', { name: 'CLI' }));
    expect(screen.getByText(/validate envelope --kind request/)).toBeVisible();
    fireEvent.click(tabs.getByRole('tab', { name: 'MCP' }));
    expect(screen.getByText(/"name":"spi_validate_envelope"/)).toHaveTextContent('"op":"transform-text"');
    fireEvent.click(screen.getByText('Invoke in a test environment'));
    expect(screen.getByText(/Rewrite “Prior to deployment/)).toBeVisible();
  });

  it.each([
    ['/registry/base-objects/collection-extension', /base-objects get collection-extension --lang ts/],
    ['/registry/tck/kernel-tck', /curl -fsSL .*kernel-tck\.json/],
    ['/registry/patterns/singleton-di', /patterns get singleton-di/],
    ['/registry/templates/consumer', /templates get consumer/],
    ['/registry/schemas/bindings', /schemas get bindings/],
    ['/registry/tck/agent-messaging@1', /verify agent-messaging@1/],
  ] as const)('renders the correct artifact commands for %s', (href, expected) => {
    visit(href);
    expect(screen.getByText(expected)).toBeInTheDocument();
    expect(screen.queryByText(/contract get/)).not.toBeInTheDocument();
  });
});
