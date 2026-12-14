import { type ReactElement } from 'react';
import { CommandExample, CommandText, InstallConsole, ReleaseLedger } from '@helms-ai/ui';
import { GuideLink, type Guide } from '../molecules/GuideLink';
import type { HomeProps } from './Home';
import { Icon } from '../atoms/Icon';

interface IndexProps {
  label: string;
  title: string;
  description: string;
  links: readonly Guide[];
}
function Index({ label, title, description, links }: IndexProps): ReactElement {
  return (
    <>
      <header className="page-intro">
        <span className="kicker">{label}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </header>
      <div className="guide-grid">
        {links.map((item) => (
          <GuideLink key={item.href} {...item} />
        ))}
      </div>
    </>
  );
}

const developerLinks: readonly Guide[] = [
  {
    icon: 'terminal',
    title: 'Run a local example',
    detail: 'Start in a temporary registry and verify the output of two text transformations.',
    href: '/docs/getting-started/quickstart',
  },
  {
    icon: 'code',
    title: 'Write a consumer',
    detail: 'Request a capability by contract ID, supply a range and inspect the response.',
    href: '/docs/workflows/consumer',
  },
  {
    icon: 'box',
    title: 'Build a provider',
    detail: 'Use defineProvider, register the descriptor and run conformance tests.',
    href: '/docs/workflows/provider',
  },
  {
    icon: 'layers',
    title: 'Generate an SDK',
    detail: 'Create TypeScript, Python, Go or bridge code and run the generated tests.',
    href: '/docs/workflows/codegen',
  },
  {
    icon: 'book',
    title: 'Integration cookbook',
    detail: 'Collect contributions, enforce policies and handle local events.',
    href: '/docs/workflows/cookbook',
  },
  {
    icon: 'path',
    title: 'Publish a contract',
    detail: 'Choose a namespace, check compatibility and prepare a versioned release.',
    href: '/docs/workflows/authoring-and-publishing',
  },
  {
    icon: 'grid',
    title: 'Use Studio',
    detail: 'Inspect the five views of the MCP App and compare real calls in your host.',
    href: '/docs/workflows/studio',
  },
  {
    icon: 'shield',
    title: 'Operate a registry',
    detail: 'Manage locks, mirrors, integrity and self-hosted catalogs.',
    href: '/docs/workflows/operations',
  },
  {
    icon: 'search',
    title: 'Troubleshoot a call',
    detail: 'Diagnose missing providers, contract mismatches and transport failures.',
    href: '/docs/workflows/troubleshooting',
  },
];
const referenceLinks: readonly Guide[] = [
  {
    icon: 'terminal',
    title: 'Requests you can make',
    detail: 'Find a task and copy a request for your harness.',
    href: '/docs/reference/cli-and-mcp',
  },
  {
    icon: 'code',
    title: 'TypeScript SDK',
    detail: 'Typed ports, handlers, middleware, transport adapters and extension points.',
    href: '/docs/reference/typescript-sdk',
  },
  {
    icon: 'grid',
    title: 'MCP tools and resources',
    detail: 'Find a tool by name, see its visibility and check each parameter.',
    href: '/docs/reference/mcp-tools',
  },
  {
    icon: 'path',
    title: 'HTTP API',
    detail: 'Look up methods and paths for discovery, revisions, publishing and federation.',
    href: '/docs/reference/http-api',
  },
  {
    icon: 'layers',
    title: 'Contracts and operations',
    detail: 'Select an artifact to see examples, schema details and tests for this release.',
    href: '/registry',
  },
  {
    icon: 'graph',
    title: 'Knowledge graph',
    detail: 'Explore connections between guides, specifications and practical examples.',
    href: '/docs/graph',
  },
  {
    icon: 'book',
    title: 'Core specification',
    detail: 'RFC-0001 defines runtime resolution, transports and wire messages.',
    href: '/docs/reference/rfc-0001',
  },
  {
    icon: 'box',
    title: 'Registry specification',
    detail: 'RFC-0002 describes contract ownership, versioning and federation.',
    href: '/docs/reference/rfc-0002',
  },
  {
    icon: 'shield',
    title: 'Security and trust',
    detail: 'Understand process permissions, validation and policy failure modes.',
    href: '/docs/workflows/security',
  },
];
export function Reference(): ReactElement {
  return (
    <div className="frame section-page">
      <Index
        label="Lookup"
        title="Reference"
        description="Look up what you can ask your harness to do and what to expect back."
        links={referenceLinks}
      />
      <div className="link-list">
        <a href="/playground/trace">Trace a call</a>
        <a href="/docs/getting-started/glossary">Glossary</a>
        <a href="/docs/getting-started/architecture">Architecture</a>
        <a href="/docs/getting-started/resolution">Resolution rules</a>
        <a href="/docs/reference/contracts-and-registry">Contract index</a>
        <a href="/releases">Release history</a>
        <a href="/docs/reference/site-maintenance">Website maintenance</a>
        <a href="/llms.txt">Agent index</a>
        <a href="/llms-full.txt">Full documentation</a>
        <a href="/docs.json">Structured manifest</a>
        <a href="/docs-index.json">Search index</a>
      </div>
    </div>
  );
}
export function Develop({ config }: Pick<HomeProps, 'config'>): ReactElement {
  return (
    <div className="frame section-page">
      <Index
        label="Build and test"
        title="Developer guide"
        description="Try the local example first. Then choose whether you want to use a provider or build one."
        links={developerLinks}
      />
      <section className="guide-band" id="quickstart">
        <div>
          <span className="kicker">Local setup</span>
          <h2>Start from source</h2>
          <p>
            Ask your harness to set up a fresh checkout with Bash and Node.js 22.18 or later.
            The temporary directory holds the example registrations until cleanup.
          </p>
          <a className="text-link" href="/docs/getting-started/quickstart">
            See expected output <Icon name="arrow" size={16} />
          </a>
          <p>
            <a href="/playground/trace">Trace the example in your browser →</a>
          </p>
        </div>
        <CommandExample
          label="Set up Harness SPI from source"
          harnessPrompt={[
            `Clone ${config.repository}.git and enter the ${config.name} directory.`,
            'Keep everything in one temporary session. Stop if any step fails.',
            ...config.quickstart.map((step) => step.harnessPrompt),
          ].join('\n')}
          command={[
            'git clone ' + config.repository + '.git',
            'cd ' + config.name,
            '(',
            '  set -eu',
            ...config.quickstart.flatMap((step) => [
              '  # ' + step.title,
              ...step.command.split('\n').map((line) => '  ' + line),
            ]),
            ')',
          ].join('\n')}
        />
      </section>
      <section className="guide-band">
        <div>
          <span className="kicker">Host integration</span>
          <h2>Use the plugin in a host</h2>
          <p>
            For the examples on this site, start from source. The marketplace packages may differ from this
            checkout. If your harness reports a <a href="/docs/workflows/troubleshooting">missing module</a>,
            point your host at the full checkout.
          </p>
          <a href="/docs/workflows/studio">Studio setup and features →</a>
        </div>
        <InstallConsole targets={config.harnesses} />
      </section>
      <section className="guide-band">
        <div>
          <span className="kicker">Plugin components</span>
          <h2>Skills and tools</h2>
        </div>
        <div>
          {config.capabilities.map((c) => (
            <p key={c.name}>
              <a
                href={c.kind === 'skill' ? '/docs/components/skills/' + c.name : '/docs/reference/mcp-tools'}
              >
                {c.name}
              </a>
              <br />
              {c.summary}
            </p>
          ))}
        </div>
      </section>
    </div>
  );
}

export function Releases({ config, meta }: HomeProps): ReactElement {
  return (
    <div className="releases">
      <header className="frame page-intro">
        <span className="kicker">
          {config.displayName} · {meta.tag}
        </span>
        <h1>Release history</h1><p>See what changed in each version before you update.</p>
        <p>
          Build <code>{meta.commit}</code> · {meta.builtAt.slice(0, 10)} · {config.license}
        </p>
        <a href="/docs/changelog">Documentation log →</a>
      </header>
      <ReleaseLedger
        items={config.releases.map((r, i) => ({
          id: r.version,
          title: 'v' + r.version,
          timestamp: r.date,
          body: <CommandText text={r.summary} examples={r.examples} />,
          tone: i === 0 ? 'ok' : 'neutral',
        }))}
        versionJson={JSON.stringify(meta, null, 2)}
      />
    </div>
  );
}
