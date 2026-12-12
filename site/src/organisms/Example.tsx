import { consumerSnippet } from '../voice';
import { useState, type ReactElement } from 'react';
import { CodeBlock } from '@ryanhelms/ui';
import { fixtures } from 'virtual:voice-examples';
import { Icon } from '../atoms/Icon';

export function Example(): ReactElement {
  const [index, setIndex] = useState(0);
  const [snippet, setSnippet] = useState<'cli' | 'ts'>('cli');
  const example = fixtures[0];
  const sample = example?.samples[index];
  if (!example || !sample) throw new Error('Voice example missing');
  const command = String.raw`node scripts/harness-spi.mts invoke voice-profile@0.1 transform-text \
  --provider ${sample.id} \
  --params '${JSON.stringify({ text: example.input })}' --json`;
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
        <div className="segmented" role="group" aria-label="Example language">
          <button type="button" aria-pressed={snippet === 'cli'} onClick={() => setSnippet('cli')}>
            CLI
          </button>
          <button type="button" aria-pressed={snippet === 'ts'} onClick={() => setSnippet('ts')}>
            TypeScript
          </button>
        </div>
        <CodeBlock
          language={snippet === 'cli' ? 'bash' : 'typescript'}
          label={snippet === 'cli' ? 'From the quickstart shell' : 'try-voice.mts'}
          code={snippet === 'cli' ? command : sdk}
        />
        {snippet === 'ts' && (
          <CodeBlock
            language="bash"
            label="Run with this provider"
            code={'HARNESS_SPI_BIND_VOICE_PROFILE_V0_1=' + sample.id + ' node try-voice.mts'}
          />
        )}
        <a href="/docs/getting-started/quickstart">Set up the local examples →</a>
      </div>
    </section>
  );
}
