import { StoryHero } from '../hero/StoryHero';
import '../styles/product-identity.css';
import { Example } from '../organisms/Example';
import type { ReactElement } from 'react';
import { LinkButton } from '@helms-ai/ui';
import type { PluginSiteConfig, PluginVersionMeta } from '../types';
import { FlowDiagram } from '../organisms/FlowDiagram';
import { Icon } from '../atoms/Icon';
import { GuideLink } from '../molecules/GuideLink';

export interface HomeProps {
  config: PluginSiteConfig;
  meta: PluginVersionMeta;
}
export function Home({ config, meta }: HomeProps): ReactElement {
  return (
    <div className="landing">
      <StoryHero tag={meta.tag} />
      <section className="spi-hero">
        <div className="frame split">
          <div className="intro">
            <a className="eyebrow" href="/releases">
              <span aria-hidden="true">//</span>
              {config.displayName} <b>{meta.tag}</b>
              <Icon name="corner" size={14} />
            </a>
            <h2 className="flow-heading">How a request reaches a provider</h2>
            <p>Choose a mode to see how a consumer calls one provider, collects several results or sends a request through a series of checks.</p>
            <div className="actions">
              <LinkButton variant="primary" tone="brand" size="lg" href="/docs/getting-started/overview">
                Read the guide <Icon name="arrow" size={18} />
              </LinkButton>
              <LinkButton size="lg" href="/playground/trace">
                <Icon name="run" size={16} /> Trace a call
              </LinkButton>
            </div>
          </div>
          <FlowDiagram />
        </div>
      </section>
      <section className="frame strand" id="capabilities">
        <div className="section-title">
          <h2>Explore Harness SPI</h2>
          <a href="/docs">
            All documentation <Icon name="arrow" size={17} />
          </a>
        </div>
        <div className="guide-grid">
          <GuideLink
            icon="layers"
            title="How it works"
            detail="Follow a request from consumer to provider and learn how a contract connects them."
            href="/docs/getting-started/overview"
          />
          <GuideLink
            icon="code"
            title="Developer guide"
            detail="Build a consumer, implement a provider or generate a typed SDK in your language."
            href="/develop"
          />
          <GuideLink
            icon="box"
            title="Contract registry"
            detail="Browse the standard contracts, operation schemas and conformance checks."
            href="/registry"
          />
        </div>
      </section>
      <Example />
    </div>
  );
}
