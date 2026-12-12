import { useState, type ReactElement } from 'react';
import { CodeBlock, CommandExample } from '@helms-ai/ui';
import { fixtures } from 'virtual:voice-examples';
import { Icon, type IconName } from '../atoms/Icon';
import { mcpExample } from '../mcpExample';
import { consumerSnippet, type VoiceFixture } from '../voice';

interface TraceDetail {
  readonly title: string;
  readonly icon: IconName;
  readonly heading: string;
  readonly explanation: string;
  readonly code: string;
  readonly label: string;
  readonly href: string;
  readonly link: string;
}

type Step = TraceDetail & (
  | { readonly language: 'json' | 'typescript' }
  | { readonly language: 'bash'; readonly harnessPrompt: string; readonly mcp: string }
);

function buildTrace(example: VoiceFixture): readonly Step[] {
  const ranked = [...example.samples].sort((a, b) => b.priority - a.priority);
  const winner = ranked[0];
  if (!winner) throw new Error('The example requires a provider');
  return [
    {
      title: 'Consumer',
      icon: 'code',
      heading: 'Ask for a capability',
      explanation:
        'A singleton port asks for one compatible implementation. Rewriting is optional in this contract, so the caller requires the transform-text feature.',
      label: 'TypeScript · from the checkout root',
      language: 'typescript',
      code: consumerSnippet(example),
      href: '/docs/workflows/consumer',
      link: 'Build the consumer',
    },
    {
      title: 'Resolution',
      icon: 'path',
      heading: 'Select one provider',
      explanation: `In the clean quickstart, all four providers qualify. With no override, ${winner.id} wins by priority (${winner.priority}). Ask your harness to check the decision in your own workspace.`,
      label: 'Explain provider selection',
      language: 'bash',
      harnessPrompt: 'Explain which provider Harness SPI would select for voice-profile@0.1 in my workspace and why. Leave the bindings unchanged.',
      mcp: mcpExample('spi_explain', { contract: 'voice-profile@0.1' }),
      code: 'node scripts/harness-spi.mts explain voice-profile@0.1 --json',
      href: '/playground/resolution',
      link: 'Change a binding',
    },
    {
      title: 'Request',
      icon: 'terminal',
      heading: 'Inspect the envelope',
      explanation:
        'An exec transport sends a single line of JSON to the provider. This example expands the fields for readability. The request ID ties the message to its reply.',
      label: 'Example request · formatted JSON',
      language: 'json',
      code: example.request,
      href: '/registry/voice-profile@0.1/transform-text',
      link: 'Check the operation schema',
    },
    {
      title: 'Provider',
      icon: 'box',
      heading: 'Apply the writing rules',
      explanation: `The bundled ${winner.standard} example rewrites the sentence. The consumer can switch styles without implementing these rules itself.`,
      label: 'Applied rules from the example',
      language: 'json',
      code: JSON.stringify(winner.changes, null, 2),
      href: '/docs/workflows/provider',
      link: 'Write a provider',
    },
    {
      title: 'Response',
      icon: 'check',
      heading: 'Read the matching reply',
      explanation: `Check the ID and the success flag before using result.transformedText. Here the caller gets “${winner.output}” On failure, inspect error.code instead.`,
      label: 'Example response · formatted JSON',
      language: 'json',
      code: winner.response,
      href: '/docs/workflows/troubleshooting',
      link: 'Diagnose a failed call',
    },
  ];
}

export function TraceCall(): ReactElement {
  const [index, setIndex] = useState(0);
  const example = fixtures[0];
  if (!example) throw new Error('Missing call fixture');
  const steps = buildTrace(example);
  const step = steps[index];
  if (!step) throw new Error('Missing trace step');
  return (
    <section className="tool">
      <h2>Follow a text transformation</h2>
      <p>
        This walkthrough models the <a href="/docs/getting-started/quickstart">quickstart</a> with all four
        providers available. The request and reply come from the bundled example at build time.
      </p>
      <ol aria-label="Call path" className="call-path">
        {steps.map((item, i) => (
          <li key={item.title}>
            {i > 0 && <Icon name="arrow" size={16} />}
            <button type="button" aria-current={index === i ? 'step' : undefined} onClick={() => setIndex(i)}>
              <Icon name={item.icon} />
              {item.title}
            </button>
          </li>
        ))}
      </ol>
      <div className="trace-detail">
        <div aria-live="polite">
          <span className="kicker">
            Step {index + 1} of {steps.length}
          </span>
          <h3>{step.heading}</h3>
          <p>{step.explanation}</p>
          <a href={step.href}>{step.link} →</a>
        </div>
        {step.language === 'bash' ? (
          <CommandExample
            label={step.label}
            harnessPrompt={step.harnessPrompt}
            command={step.code}
            mcp={step.mcp}
          />
        ) : (
          <CodeBlock key={step.title} language={step.language} label={step.label} code={step.code} />
        )}
      </div>
      <div className="pick-list">
        <button
          type="button"
          className="pick"
          onClick={() => setIndex(index + 1 === steps.length ? 0 : index + 1)}
        >
          {index + 1 === steps.length ? 'Start again' : 'Next step'} <Icon name="arrow" size={16} />
        </button>
      </div>
    </section>
  );
}
