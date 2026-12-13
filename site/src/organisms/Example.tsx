import { consumerSnippet } from '../voice';
import { useState, type ReactElement } from 'react';
import { CommandExample } from '@helms-ai/ui';
import { fixtures } from 'virtual:voice-examples';
import { Icon } from '../atoms/Icon';
import { mcpExample } from '../mcpExample';

export function Example(): ReactElement {
  const [index, setIndex] = useState(0);
  const example = fixtures[0];
  const sample = example?.samples[index];
  if (!example || !sample) throw new Error('Voice example missing');
  const params = { text: example.input };
  const command = String.raw`node scripts/harness-spi.mts invoke voice-profile@0.1 transform-text \
  --provider ${sample.id} \
  --params '${JSON.stringify(params)}' --json`;
  const sdk = `${consumerSnippet(example)}
if (!response.ok || !response.result) {
  throw new Error(response.error?.message ?? 'Voice provider unavailable')
}
console.log(response.provider, response.result.transformedText)`;
  return (
    <section className="frame guide-band" id="quickstart">
      <div>
        <span className="kicker">Try an example</span>
        <h2>
          Change the provider.
          <br />
          Keep the same call.
        </h2>
        <p>
          All four built-in examples implement{' '}
          <a href="/registry/voice-profile@0.1/transform-text">transform-text</a>. Choose a writing style to
          see how each handles the same sentence.
        </p>
        <div className="pick-list">
          {example.samples.map((s, i) => (
            <button
              type="button"
              className="pick"
              key={s.id}
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
            >
              {s.standard}
              {i === index && <Icon name="check" size={17} />}
            </button>
          ))}
        </div>
      </div>
      <div className="console-example">
        <p>
          <b>Input</b>
          {example.input}
        </p>
        <p aria-live="polite">
          <b>Example output</b>
          {sample.output}
        </p>
        <CommandExample
          label="Transform text"
          harnessPrompt={`Use Harness SPI’s ${sample.id} provider to rewrite “${example.input}” with voice-profile@0.1. Show me the transformed text.`}
          command={command}
          mcp={mcpExample('spi_invoke', {
            contract: 'voice-profile@0.1', op: 'transform-text', provider: sample.id, params,
          })}
          extra={{ label: 'TypeScript', value: sdk }}
        />
        <details>
          <summary>Run the TypeScript example</summary>
          <p>Save the TypeScript snippet as <code>try-voice.mts</code> at the root of the quickstart checkout.</p>
          <CommandExample
            label="Run with this provider"
            harnessPrompt={`Run try-voice.mts with Node using ${sample.id} for this call only. Leave my saved voice provider unchanged.`}
            command={'HARNESS_SPI_BIND_VOICE_PROFILE_V0_1=' + sample.id + ' node try-voice.mts'}
          />
        </details>
        <a href="/docs/getting-started/quickstart">Set up the local examples →</a>
      </div>
    </section>
  );
}
