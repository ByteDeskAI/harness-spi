import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { AtlasPage } from './AtlasPage';
import { contracts, matches } from './catalog';
import { SchemaPanel } from './molecules/SchemaPanel';
import { ContractGuide } from './organisms/ContractGuide';
import { OperationGuide } from './organisms/OperationGuide';
import type { Contract } from './types';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('Registry navigation and optional catalog fields', () => {
  it('provides a path back to the local index when a linked operation no longer exists', async () => {
    window.history.replaceState(null, '', '/registry/voice-profile@0.1/obsolete');
    render(<App />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Entry unavailable' })).toBeVisible();
    expect(screen.getByRole('link', { name: /Browse the registry/ })).toHaveAttribute('href', '/registry');
  });

  it('keeps category filters through singular and empty result sets', () => {
    window.history.replaceState(null, '', '/registry?kind=contracts&q=transform-text');
    render(<AtlasPage />);
    expect(screen.getByRole('status')).toHaveTextContent(/^1 result$/);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nonexistent operation-42' } });
    expect(screen.getByRole('status')).toHaveTextContent(/^0 results$/);
    expect(screen.getByText(/No matches yet. Try an operation name or clear the filters/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Reset filters' })).toHaveAttribute('href', '/registry');
    expect(window.location.search).toEqual('?kind=contracts&q=nonexistent+operation-42');
  });

  const example = contracts.find((c) => c.id === 'harness-discovery@1')!;
  const minimal: Contract = {
    id: 'test-discovery@1',
    name: 'Test discovery',
    version: example.version,
    spiVersion: example.spiVersion,
    cardinality: example.cardinality,
    failMode: example.failMode,
    operations: example.operations,
    kind: 'contracts',
    summary: example.summary,
    guide: example.guide,
    related: [],
  };

  it('keeps contracts without optional feature, transport or model indexes searchable', () => {
    expect(matches(minimal, 'test-discovery detect')).toBe(true);
    expect(matches(minimal, 'unrelated result')).toBe(false);
    render(<ContractGuide contract={minimal} />);
    expect(screen.getByRole('link', { name: /^detect / })).toHaveAttribute(
      'href',
      '/registry/test-discovery@1/detect',
    );
    for (const name of ['Data models', 'Errors', 'Events']) {
      expect(screen.queryByRole('heading', { name })).toBeNull();
    }
  });

  it('uses the operation name when no separate feature or suite is supplied', () => {
    const detect = minimal.operations.find((op) => op.id === 'detect')!;
    render(
      <OperationGuide contract={minimal} operation={{ ...detect, required: false, feature: undefined }} />,
    );
    expect(screen.getByText(/Optional. Check for/)).toHaveTextContent('Check for the detect feature first.');
    expect(screen.queryByRole('heading', { name: 'Conformance' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Example request' })).toBeVisible();
  });

  it('displays nullable and open fields, and keeps an unresolved model reference inspectable', () => {
    const panel = render(
      <SchemaPanel
        contract={minimal}
        label="Input"
        schema={{
          type: 'object',
          properties: {
            title: { type: ['string', 'null'] },
            data: { description: 'Provider-defined fields' },
          },
        }}
      />,
    );
    const table = screen.getByRole('table', { name: 'Input' });
    expect(table).toHaveTextContent('string | null');
    expect(table).toHaveTextContent('See schema');
    expect(table).toHaveTextContent('Provider-defined fields');
    panel.rerender(
      <SchemaPanel contract={minimal} label="Input" schema={{ $ref: '#/models/Unavailable' }} />,
    );
    expect(screen.getByText('Unavailable')).toBeVisible();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByText('Input schema', { selector: 'summary' }));
    expect(screen.getByText(/models\/Unavailable/)).toBeVisible();
  });
});
