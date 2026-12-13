import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { CONTRACTS } from '../../catalog/src/contracts.mts';

const output = path.resolve(import.meta.dirname, '../dist');
const read = (name: string): string => readFileSync(path.join(output, name), 'utf8');
const index = read('llms.txt');
const corpus = read('llms-full.txt');
const commands = read('docs-data/reference/mcp-tools.json');
const contracts = read('docs-data/reference/contracts-and-registry.json');
for (const item of CONTRACTS) {
  for (const op of Object.keys(item.operations)) {
    const href = '/registry/' + item.id + '/' + op;
    assert(contracts.includes(href) && corpus.includes(href), 'Missing contract reference ' + href);
  }
}
const tools = [...corpus.matchAll(/^### (spi_\w+)$/gm)];
assert(tools.length > 0, 'Full text omitted the MCP directory');
for (const [, tool] of tools) {
  assert(
    tool && commands.includes('id=\\"' + tool.replaceAll('_', '-') + '\\"'),
    'Missing MCP search anchor ' + tool,
  );
}
let articles = 0;
const outside =
  /\b(?:harness-detection|agent-bus|harness-coordinator|harness-router|plugin-forge|northstar|modsmith|mcp-app-developer|sbx-context)\b|https?:\/\/(?!harness-spi\.)[\w.-]+\.helms\.ai\b|\/Users\/[^/]+\//i;
const shared = new Set(['harness-spi', 'harness-spi-community', 'marketplace', 'docs', 'tokens', 'ui', 'rulebook-global-hub']);
for (const file of readdirSync(output, { recursive: true, encoding: 'utf8' })) {
  if (!/\.(?:js|json|html|txt|css|svg)$/.test(file)) continue;
  const body = read(file);
  assert(!outside.test(body), 'Unexpected plugin or machine reference in ' + file);
  for (const [, name] of body.matchAll(/(?<!@)\b(?:Helms-AI|ryanhelms)\/([\w.-]+)/gi)) {
    assert(name && shared.has(name.replace(/\.(?:git)?$/, '')), 'Unexpected project reference in ' + file);
  }
  if (file.startsWith('docs-data/') && file.endsWith('.json')) {
    const key = file.slice('docs-data/'.length, -5);
    assert(index.includes('/docs/' + key), 'Article missing from agent index ' + key);
    articles++;
  }
}
assert(articles > 0, 'Empty documentation');
console.log(
  'Verified ' + articles + ' articles, ' + tools.length + ' MCP anchors and the static site boundary.',
);
