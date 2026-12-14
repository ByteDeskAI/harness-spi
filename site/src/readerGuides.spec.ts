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
