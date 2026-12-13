import { CodeBlock, CommandExample } from '@helms-ai/ui';
import { mcpExample } from '../../mcpExample';
import type { ReactElement } from 'react';
import { Verify } from '../molecules/Commands';
import { type Artifact, type Contract, type Kernel, type Suite } from '../types';

interface GuideProps {
  readonly artifact: Exclude<Artifact, Contract>;
}

interface TestProps {
  readonly suite: Kernel | Suite;
}

function TestSuite({ suite }: TestProps): ReactElement {
  if (suite.type === 'kernel') {
    const cases = [
      ['Version precedence', suite.vectors.semver.compare],
      ['Channel matches', suite.vectors.semver.channelMatch],
      ['Range evaluation', suite.vectors.semver.satisfies],
      ['Binding resolution', suite.vectors.bindingResolution],
      ['NDJSON framing', suite.vectors.ndjsonFraming.streams],
      ['Pipeline outcomes', suite.vectors.pipeline],
      ['Collection isolation', suite.vectors.collection],
    ] as const;
    return (
      <section>
        <h2>Runtime fixtures</h2>
        <p>
          Feed each input to your runtime and compare its output with the expected value. These cases check
          the portable kernel independently of a provider.
        </p>
        {cases.map(([label, data]) => (
          <details key={label}>
            <summary>
              {label} · {data.length}
            </summary>
            <CodeBlock language="json" label={label} code={JSON.stringify(data, null, 2)} />
          </details>
        ))}
        <CommandExample
          label="Download all fixtures"
          harnessPrompt="Fetch the complete Harness SPI kernel test fixtures from https://harness-spi.helms.ai/v0.1/tck/kernel-tck.json and show me the JSON."
          command="curl -fsSL https://harness-spi.helms.ai/v0.1/tck/kernel-tck.json"
        />
      </section>
    );
  }
  const groups = [
    ['Operation checks', suite.checks],
    ['Negative cases', suite.negative ?? []],
    ['Composition checks', suite.compositionChecks ?? []],
  ] as const;
  return (
    <>
      <p className="atlas-note">
        Required features <code>{suite.requiredFeatures?.join(', ')}</code>.
        {suite.validateOutputSchema && ' This suite requests output schema validation.'}
      </p>
      {suite.version && <Verify id={suite.id} version={suite.version} />}
      {groups.map(
        ([group, checks]) =>
          checks.length > 0 && (
            <section key={group}>
              <h2>{group}</h2>
              {checks.map((check) => (
                <details key={check.id}>
                  <summary>{check.title}</summary>
                  <CodeBlock language="json" label={check.id} code={JSON.stringify(check, null, 2)} />
                </details>
              ))}
            </section>
          ),
      )}
      {suite.fixtures.length > 0 && (
        <section>
          <h2>Fixture IDs</h2>
          <ul>
            {suite.fixtures.map((name) => (
              <li key={name}>
                <code>{name}</code>
              </li>
            ))}
          </ul>
        </section>
      )}
      <a href={'/registry/' + suite.id}>Explore {suite.id} →</a>
    </>
  );
}

function Resource({ artifact }: GuideProps): ReactElement {
  switch (artifact.kind) {
    case 'schemas':
      return (
        <section>
          <h2>Required fields</h2>
          <p>
            <code>{artifact.fields.join(', ') || 'None'}</code>
          </p>
          <CodeBlock language="json" label={artifact.id + '.schema.json'} code={artifact.json} />
        </section>
      );
    case 'base-objects':
      return (
        <section>
          <h2>Available implementations</h2>
          <p>
            Choose a language to retrieve the source file. Review it alongside the{' '}
            <a href={'/registry/patterns/' + artifact.pattern}>{artifact.pattern}</a> pattern before
            integrating it.
          </p>
          {artifact.files.map((f) => (
            <CommandExample
              key={f.language}
              label={f.language + ' · ' + f.filename}
              harnessPrompt={`Retrieve the ${f.language} implementation of Harness SPI base object ${artifact.id} as JSON. Show me the source for ${f.filename}.`}
              mcp={mcpExample('spi_base_objects', { id: artifact.id, lang: f.language })}
              command={
                'node scripts/harness-spi.mts base-objects get ' +
                artifact.id +
                ' --lang ' +
                f.language +
                ' --json'
              }
            />
          ))}
        </section>
      );
    case 'patterns':
      return (
        <>
          <section>
            <h2>Design analogues</h2>
            <p>{artifact.languageAnalogue}</p>
            <ul>
              {artifact.pitfalls.map((pitfall) => (
                <li key={pitfall}>{pitfall}</li>
              ))}
            </ul>
          </section>
          <section>
            <h2>Recommended base objects</h2>
            <div className="atlas-related">
              {artifact.recommendedBaseObjects.map((id) => (
                <a key={id} href={'/registry/base-objects/' + id}>
                  {id}
                </a>
              ))}
            </div>
          </section>
        </>
      );
    case 'templates':
      return (
        <section>
          <h2>File plan</h2>
          <dl className="atlas-facts">
            {artifact.files.map((file) => (
              <div key={file.path}>
                <dt>{file.path}</dt>
                <dd>{file.purpose}</dd>
              </div>
            ))}
          </dl>
        </section>
      );
  }
  return <TestSuite suite={artifact} />;
}

export function ArtifactGuide({ artifact }: GuideProps): ReactElement {
  return (
    <>
      {artifact.kind !== 'tck' && artifact.kind !== 'base-objects' && (
        <CommandExample
          label="Retrieve from a source checkout"
          harnessPrompt={`Look up ${artifact.id} in the Harness SPI catalog of ${artifact.kind} and show me the JSON.`}
          command={'node scripts/harness-spi.mts ' + artifact.kind + ' get ' + artifact.id + ' --json'}
          mcp={mcpExample(`spi_${artifact.kind}_get`, { id: artifact.id })}
        />
      )}
      <Resource artifact={artifact} />
    </>
  );
}
