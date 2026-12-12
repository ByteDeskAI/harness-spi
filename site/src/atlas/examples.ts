import type { GeneratedSpiContractRegistry } from '../../../lib/generated-contracts.mts';
import type { OperationNameOf, OperationParamsOf } from '../../../lib/types.mts';

type Core = GeneratedSpiContractRegistry;
type Guides = {
  [K in keyof Core]: {
    readonly summary: string;
    readonly guide: string;
    readonly inputs: { [Op in OperationNameOf<Core, K>]: OperationParamsOf<Core, K, Op> };
  };
};
export type SampleParams = { [K in keyof Core]: Guides[K]['inputs'][keyof Guides[K]['inputs']] }[keyof Core];

// Every operation must have an example matching its generated input type.
// Keep sample requests independent of local registration and provider identities.
export const guides: Guides = {
  'harness-discovery@1': {
    summary: 'Find installed coding harnesses and their configuration directories.',
    guide:
      'Start with detect to list available harnesses. Resolve homes only for the harnesses you need. For a workspace scan, supply a project scope and a repository root. A missing directory can be a valid result.',
    inputs: {
      detect: { scope: 'global' },
      'resolve-homes': {},
      'get-harness': { id: 'sample-editor' },
      scan: { scope: 'project', repoRoot: '.' },
    },
  },
  'policy-guard@1': {
    summary: 'Evaluate commands, network requests and file writes before allowing an action.',
    guide:
      'Check the expected guards are present and enabled first. An empty chain can return allow. Inspect the verdict separately from transport success, prompt on ask and stop on deny. A verdict never provides operating system isolation.',
    inputs: {
      'evaluate-command': { command: 'git status', cwd: '.' },
      'evaluate-network': { url: 'https://example.com', method: 'GET' },
      'evaluate-file-write': { path: 'docs/index.md' },
    },
  },
  'harness-catalog@1': {
    summary: 'Collect declarative definitions of supported harnesses from multiple sources.',
    guide:
      'Use list-definitions to learn what a harness looks like. For actual installation status, call Harness Discovery. Decide how to handle overlapping definitions and report contributor failures separately.',
    inputs: { 'list-definitions': {} },
  },
  'context-provider@1': {
    summary: 'Gather ranked context snippets from independent contributors.',
    guide:
      'Supply maxTokens to each contributor, then apply a shared budget after merging. Each call can return its own full allowance. Preserve source information so a consumer can explain why a snippet was retained.',
    inputs: { collect: { repoRoot: '.', maxTokens: 500 } },
  },
  'agent-messaging@1': {
    summary: 'Inspect transport status and send structured messages to an agent or room.',
    guide:
      'Check connected before sending and delivered afterward. With mentions support, keep the room as the audience, alert selected members and name responders for answers. Use mentionedOnly for personal inbox reads with a separate cursor. Reply to the exact parent ID. Check outstanding for pending responders. Reuse a submission ID only for an identical retry.',
    inputs: {
      status: {},
      send: { to: 'example-recipient', body: 'Review complete', correlationId: 'review-42' },
      inbox: { limit: 10, mentionedOnly: true },
      rooms: { includeArchived: false, limit: 20 },
      peers: { status: 'online', limit: 10 },
      ack: { messageId: 'message-42', status: 'handled' },
      ask: {
        to: 'review',
        room: 'review',
        body: 'Which version should I target?',
        mentions: ['@reader'],
        responders: ['@reviewer'],
        correlationId: 'review-42',
        submissionId: 'question-42',
      },
      reply: { replyTo: 'message-42', body: 'Use version 1.2.', correlationId: 'review-42' },
      outstanding: {},
      'webhook-verify': { payload: '{"event":"ping"}', signature: 'example-signature' },
    },
  },
  'voice-profile@0.1': {
    summary: 'Read style guidelines, generate writing instructions and transform or audit text.',
    guide:
      'Read the profile to inspect tone and readability targets. Use render-directives for prompt instructions. For deterministic rewriting, require the transform-text feature and inspect transformedText and metrics on the result.',
    inputs: {
      'get-profile': {},
      'render-directives': { audience: 'developer', channel: 'docs', task: 'Explain how to verify a build.' },
      'transform-text': { text: 'Prior to deployment, utilize the verification script.' },
      'audit-text': { text: 'Utilize the verification script prior to deployment.' },
    },
  },
  'rulebook-engine@0.1': {
    summary: 'Read effective workspace rules and inspect synchronization status.',
    guide:
      'Check status before reading merged rules. Use explain to trace a rule back to its source. For a preview of pending changes, use sync with checkOnly. Review a source before subscribing.',
    inputs: {
      status: { repoRoot: '.' },
      'effective-rules': { repoRoot: '.', scope: 'merged' },
      sync: { repoRoot: '.', checkOnly: true },
      subscribe: { source: 'example-rules', repoRoot: '.' },
      explain: { ruleId: 'strict-typing', repoRoot: '.' },
    },
  },
  'secret-provider@0.1': {
    summary: 'Discover secret names and resolve a selected set of environment values.',
    guide:
      'Start with health, then list names in a narrow namespace. Resolve only the names required at the point of use. Keep returned values out of transcripts, traces and stored examples. Preview provisioning in a test target first.',
    inputs: {
      'resolve-env': { names: ['DEMO_TOKEN'], namespace: 'example' },
      'list-names': { namespace: 'example', prefix: 'DEMO_' },
      provision: { names: ['DEMO_TOKEN'], target: 'example', dryRun: true },
      health: { namespace: 'example' },
    },
  },
  'dlp-sanitizer@0.1': {
    summary: 'Scan payloads for sensitive data and apply redactions in sequence.',
    guide:
      'Check all mandatory stages are present before processing. An empty chain may return the original input unchanged. Inspect the decision and stage errors, then use only the sanitized result. Never log original sensitive text.',
    inputs: {
      'scan-payload': { text: 'Sample input', direction: 'egress' },
      'redact-payload': { text: 'Sample input', replacement: '[REDACTED]', direction: 'egress' },
    },
  },
  'agent-invocation@0.1': {
    summary: 'Discover available targets and request a turn on one or several agents.',
    guide:
      'Check readiness with list-targets. Use invoke-turn for one target or fanout for several. Limit concurrency and inspect individual outcomes. Set a timeout and enforce access controls in the target runtime.',
    inputs: {
      'list-targets': { includeUnavailable: false },
      'invoke-turn': { target: 'example-a', prompt: 'Summarize changes', readOnly: true },
      fanout: {
        targets: ['example-a', 'example-b'],
        prompt: 'Summarize changes',
        readOnly: true,
        maxConcurrency: 2,
      },
      'list-sessions': { limit: 10 },
    },
  },
  'plugin-lifecycle@0.1': {
    summary: 'Audit a repository and check deployment configuration, versions and vendored files.',
    guide:
      'Audit a clean checkout and validate its configuration. Request a dry run for changes that support it. Inspect proposed edits and confirm the repository root before invoking operations that write files.',
    inputs: {
      audit: { repoRoot: '.', strict: true },
      scaffold: { name: 'sample-project', dir: './sample-project' },
      'validate-deploy': { repoRoot: '.', siteDir: 'site' },
      'configure-deploy': { repoRoot: '.', dryRun: true },
      'bump-version': { repoRoot: '.', version: '0.2.0', dryRun: true },
      vendor: { repoRoot: '.', checkOnly: true },
    },
  },
};
