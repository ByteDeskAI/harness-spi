import { expect, it } from 'vitest';
import docs from 'virtual:plugin-docs';
import { readerGuides } from './readerGuides';
import leads from './guideLeads.json';
import effects from './guideEffects.json';

it('introduces every reader guide and preserves canonical downloads', () => {
  const view = readerGuides(docs);
  for (const [key, lead] of Object.entries(leads)) {
    const guide = view.inlineConcepts?.[key];
    expect(guide?.html).toContain(lead);
    expect(guide?.raw).toBe(docs.inlineConcepts?.[key]?.raw);
  }
  const reference = view.inlineConcepts?.['reference/cli-and-mcp'];
  expect(reference?.title).toBe('Requests and MCP');
  const content = new DOMParser().parseFromString(
    reference?.html ?? '',
    'text/html',
  );
  for (const effect of effects)
    expect(content.body.textContent).toContain(effect);
});

it('keeps externally loaded guides untouched and tolerates partial bundles', () => {
  const remote = { ...docs, inlineConcepts: null };
  expect(readerGuides(remote)).toBe(remote);
  const partial = readerGuides({ ...docs, inlineConcepts: {} });
  expect(partial.inlineConcepts).toEqual({});
  expect(partial.manifest.concepts).toHaveLength(docs.manifest.concepts.length);
});

it.each([
  '<h2>Updated guide</h2><p>Waiting for a table</p>',
  '<table><thead><tr><th>Command</th><th>Output</th></tr></thead><tbody><tr><td>example</td></tr></tbody></table>',
  '<h2>New section</h2>'.repeat(11),
])('preserves the original reference when its table changes shape (%#)', (html) => {
  const key = 'reference/cli-and-mcp';
  const source = docs.inlineConcepts![key]!;
  const view = readerGuides({ ...docs, inlineConcepts: { [key]: { ...source, html } } });
  expect(view.inlineConcepts?.[key]?.html).toBe(html);
  expect(view.inlineConcepts?.[key]?.raw).toBe(source.raw);
});
