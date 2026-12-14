import type { DocsConceptDetail, DocsVirtualModule } from '@helms-ai/docs';
import effects from './guideEffects.json';
import leads from './guideLeads.json';

const label = (s: string): string =>
  s
    .replaceAll('CLI commands and MCP bridge', 'Requests and MCP')
    .replaceAll('Run a command', 'Ask your harness')
    .replaceAll('Look up CLI commands', 'Look up requests')
    .replaceAll('Command-line bridges', 'Runtime bridges')
    .replaceAll('command-line bridges', 'runtime bridges')
    .replaceAll(
      'Command syntax, flag meanings, environment variables, JSON examples, exit status and the boundary between the CLI and the Model Context Protocol server.',
      'Copy a request to find providers, verify a result or inspect your workspace.',
    );

// Keep the canonical examples and raw downloads unchanged for developers.
function present({ key, html }: DocsConceptDetail, lead: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const intro = doc.createElement('p');
  intro.textContent = lead;
  const first = doc.body.firstElementChild;
  if (
    first?.tagName === 'P' &&
    [
      'getting-started/overview',
      'getting-started/quickstart',
      'workflows/consumer',
      'workflows/troubleshooting',
    ].includes(key)
  )
    first.replaceWith(intro);
  else doc.body.prepend(intro);
  if (key === 'reference/cli-and-mcp') {
    const notes: readonly string[] = [
      'Use Node.js 22.18 or later in the source checkout. Ask for help separately so you don’t accidentally run a task.',
      'Try a search in a fresh checkout. Building the catalog replaces the local catalog files. Keep the sample registrations in a temporary session.',
      'Try an example response before you install a provider. A call can succeed even when its result is missing required fields.',
      'Ask why a provider was chosen before you save a preference. Check that you trust the provider before letting it run.',
      'Check both the version range and the contract channel. A valid version can still be incompatible.',
      'Preview the files first. Use a fresh folder for generated code and check the pinned versions before committing changes.',
      'Keep drafts local until you’ve reviewed the changes. Confirm the destination and your permission to publish.',
      'Verify the registry and protect credentials. Registration and token creation can reveal secrets. Check the HTTP compatibility notes first. Never submit a passing claim for a failed or unverified test.',
      'Check the current settings before changing them. Keep integrity checks enabled. Use a read-only catalog for local examples.',
      'These settings control where the runtime looks for contracts. Keep private values out of shared examples.',
    ];
    const groups = [...doc.querySelectorAll('h2')];
    for (const [i, section] of groups.entries()) {
      const note = doc.createElement('p');
      note.textContent = notes[i] ?? '';
      section.after(note);
    }
    let rowIndex = 0;
    for (const el of doc.querySelectorAll('table')) {
      if (el.querySelector('th')?.textContent !== 'Command') continue;
      const result = el.querySelectorAll('th').item(1);
      result.textContent = 'What to expect';
      for (const row of el.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
        const effect = row.cells.item(1);
        const text = effects[rowIndex++];
        if (!effect || !text) return html;
        effect.textContent = text;
      }
    }
    if (rowIndex !== effects.length) return html;
    for (const el of doc.querySelectorAll('p,li')) {
      if (
        el.querySelector('code')?.textContent ===
          'node scripts/harness-spi.mts' ||
        el.textContent?.startsWith('The command line lets') ||
        el.textContent?.startsWith('Use Node.js 22.18 or newer') ||
        el.textContent?.startsWith('For offline examples') ||
        el.textContent?.startsWith('Use help,') ||
        el.textContent?.startsWith('Put positional') ||
        el.textContent?.startsWith('Use presence flags') ||
        el.textContent?.startsWith('Quote ranges') ||
        el.textContent?.startsWith('Actions print JSON')
      )
        el.remove();
    }
  }
  for (const p of doc.querySelectorAll('p,li')) {
    const t = p.textContent ?? '';
    if (t.startsWith('The first command returns'))
      p.firstChild!.textContent =
        'The first request gives you a plan. Code generation writes files and returns ';
    if (key === 'reference/cli-and-mcp' && p.tagName === 'LI') {
      const code = p.querySelector('code');
      if (code) {
        const text = code.textContent ?? '';
        const tip = text.startsWith('construct plan')
          ? 'Choose the role, language and transport for your project. A plan lets you review the files before you write them.'
          : text.startsWith('codegen ') && !text.includes('target')
            ? 'Choose a dedicated output folder. Generation can replace files, so check the destination first.'
            : text.startsWith('lock generate')
              ? 'Choose one contract revision for each capability. You can also pin a provider’s version and the fingerprint of its local entry point.'
              : text.startsWith('lock verify')
                ? 'Compare the contract, test suite and any pinned provider fingerprints with your lockfile. Strict mode stops a call if they differ.'
                : null;
        if (tip) p.replaceChildren(code, ' ', tip);
      }
    }
    if (t.startsWith('Each artifact get'))
      p.textContent =
        'Choose an artifact by name or supply a contract reference. You can use a channel, a revision, an SPI address, a trusted HTTPS document or a local file.';
    if (t.startsWith('Search accepts'))
      p.textContent =
        'Narrow a search by artifact, language, feature or source. If there are more results, ask for the next page. Use the full index when you need every entry.';
    if (t.startsWith('Attest also accepts'))
      p.textContent =
        'Only publish results you have verified. This version can report a pass by default even if you supplied a failure. Never use it to attest to failed or unverified tests.';
    if (t.startsWith('Registry initialization'))
      p.textContent =
        'Specify the domain, registry name and base address. Keep signing keys private and use a stable key when readers need to verify future builds.';
    if (t.startsWith('For Worker registration'))
      p.textContent =
        'When registering with a Worker, use a private environment reference for your GitHub token. Check the HTTP compatibility notes before automating identity verification. Registration and token creation can expose secrets.';
    if (t.startsWith('The examples above leave'))
      p.textContent =
        'After you’ve inspected the temporary home and generated SDK, close the test session. Remove only the temporary files you created for the exercise.';
    if (t.startsWith('For remote contract mutations'))
      p.textContent =
        'Before changing a remote registry, confirm the intended origin and use a private credential reference. Check the publisher’s permissions and never paste a token into your request.';
    if (t.startsWith('config get'))
      p.textContent =
        '“Show me where my Harness SPI settings are stored and how this workspace reads the catalog. Keep credentials private.”';
    if (t.startsWith('config catalog-add'))
      p.textContent =
        '“Review this catalog’s discovery document with integrity checks enabled. Ask before changing my catalog settings or clearing the local cache.”';
    if (t.startsWith('serve starts'))
      p.textContent =
        '“Serve the built catalog in read-only mode on this machine at 127.0.0.1, port 4173. Don’t expose it to the network.”';
    if (key === 'getting-started/quickstart') {
      if (t.startsWith('Run these commands'))
        p.textContent =
          'Start in a folder that doesn’t already contain a Harness SPI checkout. If you have a fresh copy, ask your harness to rebuild its local catalog.';
      if (t.startsWith('Run the rest'))
        p.textContent =
          'Keep the next steps in the same temporary session so the examples won’t change your usual provider preferences.';
      if (t.startsWith('Once the Bash'))
        p.textContent = 'Next, register the sample providers in that session.';
      if (t.startsWith('When finished'))
        p.textContent =
          'When you’re done, ask your harness, “Close the temporary session and remove its temporary Harness SPI home. Keep my checkout, catalog and project files.”';
      if (t.startsWith('Expect four'))
        p.firstChild!.textContent =
          'You should see four providers. Harness SPI automatically picks iso-24495-plain-english because it has the highest eligible priority, 120. ';
      if (t.startsWith('Expect four') || t.startsWith('You should see four')) {
        const a = p.querySelector('a');
        if (a)
          p.replaceChildren(
            'You should see four providers. Harness SPI automatically picks iso-24495-plain-english because it has the highest eligible priority, 120. To change the selection, see the ',
            a,
            '.',
          );
      }
    }
  }

  return label(doc.body.innerHTML);
}

export function readerGuides(source: DocsVirtualModule): DocsVirtualModule {
  if (!source.inlineConcepts) return source;
  const inlineConcepts = { ...source.inlineConcepts };
  for (const [key, lead] of Object.entries(leads)) {
    const article = inlineConcepts[key];
    if (!article) continue;
    inlineConcepts[key] = {
      ...article,
      title: label(article.title),
      description: label(article.description),
      toc: article.toc.map((item) => ({ ...item, text: label(item.text) })),
      get html(): string {
        return present(article, lead);
      },
    };
  }
  const concepts = source.manifest.concepts.map((item) => ({
    ...item,
    title: label(item.title),
    description: label(item.description),
  }));
  return {
    ...source,
    inlineConcepts,
    manifest: { ...source.manifest, concepts },
  };
}
