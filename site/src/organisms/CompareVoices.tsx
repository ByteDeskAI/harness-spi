import { useState, type ReactElement } from 'react';
import { CommandExample } from '@helms-ai/ui';
import { fixtures } from 'virtual:voice-examples';
import { mcpExample } from '../mcpExample';

export function CompareVoices(): ReactElement {
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState([0, 2]);
  const fixture = fixtures[index];
  if (!fixture) throw new Error('Missing comparison input');
  const items = fixture.samples.filter((_, i) => selected.includes(i));
  const providers = items.map((item) => item.id);
  const params = { text: fixture.input };
  const longest = Math.max(...items.map((item) => item.words), 1);
  return (
    <section className="tool">
      <h2>Compare writing styles</h2>
      <p>
        Pick a sentence and at least two styles. These results come from the four bundled voice examples, run
        when the site builds. Your inputs stay in this browser.
      </p>
      <div className="segmented" role="group" aria-label="Sample text">
        {fixtures.map((item, i) => (
          <button key={item.title} type="button" aria-pressed={index === i} onClick={() => setIndex(i)}>
            {item.title}
          </button>
        ))}
      </div>
      <blockquote>{fixture.input}</blockquote>
      <div className="pick-list">
        {fixture.samples.map((item, i) => (
          <label key={item.id} className="pick">
            <input
              type="checkbox"
              checked={selected.includes(i)}
              disabled={selected.includes(i) && selected.length === 2}
              onChange={(e) =>
                setSelected(e.target.checked ? [...selected, i] : selected.filter((n) => n !== i))
              }
            />
            {item.standard}
          </label>
        ))}
      </div>
      <div className="comparisons" aria-live="polite">
        {items.map((item) => (
          <article key={item.id}>
            <span className="kicker">{item.standard}</span>
            <p>{item.output}</p>
            <div className="word-chart">
              <meter min="0" max={longest} value={item.words} aria-label={item.standard + ' word count'} />
              {item.words} words
            </div>
            <details>
              <summary>{item.changes.length} applied rules</summary>
              <ul>
                {item.changes.map((rule, i) => (
                  <li key={i}>{rule}</li>
                ))}
              </ul>
            </details>
          </article>
        ))}
      </div>
      <h3>Reproduce this comparison</h3>
      <p>
        After <a href="/docs/getting-started/quickstart">local setup</a>, ask your harness to compare
        these providers. The comparison runs each one and leaves the saved binding unchanged.
      </p>
      <CommandExample
        label="Compare voice providers"
        harnessPrompt={`Compare how these voice-profile@0.1 providers rewrite “${fixture.input}” in Harness SPI. Run only ${new Intl.ListFormat('en').format(providers)} and show the results side by side.`}
        command={`node scripts/harness-spi.mts compare voice-profile@0.1 transform-text --providers ${providers.join(',')} --params '${JSON.stringify(params)}' --json`}
        mcp={mcpExample('spi_compare_providers', {
          contract: 'voice-profile@0.1', op: 'transform-text', providers, params,
        })}
      />
      <div className="link-list">
        <a href="/registry/voice-profile@0.1/transform-text">Operation schema →</a>
        <a href="/docs/workflows/studio">Run live calls in Studio →</a>
      </div>
    </section>
  );
}
