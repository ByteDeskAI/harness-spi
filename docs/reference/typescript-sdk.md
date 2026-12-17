---
type: Reference
title: "TypeScript SDK and extension points"
description: "Use HarnessSpiClient, typed ports, provider classes, middleware, events and custom registries from a strict TypeScript source checkout."
status: stable
tags: [reference, typescript, sdk, developer, middleware, provider, generics]
generated:
  by: "process:harness-spi-guides"
  at: "2026-12-17T16:35:00Z"
stale_after: "2027-06-17T16:35:00Z"
---

The examples use Node.js 22.18 or later and `.mts` files in the source checkout root. The runtime and client use the standard library. See [the quickstart](../getting-started/quickstart.md) for local registrations and the [consumer walkthrough](../workflows/consumer.md) for a first typed call.

## Choose an entry point

| Module | Responsibility |
| --- | --- |
| `lib/client.mts` | `HarnessSpiClient<TRegistry>`, its builder and re-exported runtime classes |
| `lib/types.mts` | `SpiContractDef`, `SpiOperationDef`, `SpiContractRegistry`, invocation outcomes and wire types |
| `lib/generated-contracts.mts` | Generated built-in contract, operation, model and event types |
| `lib/messaging.mts` | [Session messaging](#session-messaging) through `MessagingPort`, also exported from `lib/client.mts` |
| `lib/ports.mts` | `SingletonPort`, `CollectionPort` and `PipelinePort` over a `SpiContractInvoker` |
| `lib/provider-base.mts` | `defineProvider`, `isDirectEntrypoint`, operation handlers, provider classes and structured errors |
| `lib/container.mts` | `SpiContainer`, resolution, descriptor registration, bindings and cache controls |
| `lib/lite.mts` | Lightweight singleton lookup for static and state data, including the discovery reader |

When packaging, check the runtime's handling of TypeScript files in dependencies. A raw `.mts` package under `node_modules` can fail with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`. Use a source checkout for these recipes and compile or bundle your application for distribution. Run the type checker separately from Node's type stripping.

## Configure the client

`new HarnessSpiClient()` uses the current process environment and workspace. Pass options for an existing `container`, `uris`, `catalog`, `validator`, `tck` or `events` service. Use `HarnessSpiClient.builder()` to register extensions before constructing a client.

Save this example as `trace.mts` and run `node trace.mts`. It logs elapsed milliseconds to stderr, leaving the profile ID on stdout.

```ts
import { HarnessSpiClient, type SpiInvocationMiddleware } from './lib/client.mts'
import type { InvocationMiddlewareContext } from './lib/strategies.mts'
import type { ProviderInvokeOutcome } from './lib/types.mts'

const timings: SpiInvocationMiddleware = {
  name: 'timings',
  async around<TResult>(
    ctx: InvocationMiddlewareContext,
    next: () => Promise<ProviderInvokeOutcome<TResult>>,
  ): Promise<ProviderInvokeOutcome<TResult>> {
    const start = performance.now()
    try {
      return await next()
    } finally {
      console.error(ctx.contract, ctx.op, Math.round(performance.now() - start))
    }
  },
}

const spi = HarnessSpiClient.builder()
  .withCaller('demo')
  .withWorkspace(process.cwd())
  .withMiddleware(timings)
  .build()
const result = await spi.singleton('voice-profile@0.1').invoke('get-profile', {})
if (!result.ok) throw new Error(result.error?.message ?? 'Call failed')
console.log(result.result?.profileId)
```

Middleware wraps a selected candidate. The container adds a circuit breaker for registered providers. Its default threshold is three counted failures with a 30-second cooldown. `UNSUPPORTED_OP` and `INVALID_PARAMS` do not count toward it. Keep credentials, inputs and provider payloads out of traces.

## Pick the matching port

Use the cardinality declared by the contract. Each port exposes `explain()` and `invoke(op, params)`. Pass `contractRange`, `requiredFeatures` and `includePrerelease` when constructing the port.

| Factory | Invocation result | Decision to make |
| --- | --- | --- |
| `singleton` | `SingletonInvocationResult<TResult>` | Check `ok`, `provider`, `result`, `error` and any `degradedFrom` |
| `collection` | `CollectionInvocationResult<TResult>` | Combine `results` and handle `errors`, missing contributors and `disabled` |
| `pipeline` | `PipelineInvocationResult<TResult>` | Inspect `stages`, `verdict`, `payload` or `handled` according to the strategy |

A singleton defaults to `fail-open`. A pipeline defaults to `fail-closed`. Both accept `fallback` or `withFallback(fn)`. A singleton fallback receives the operation, parameters and failure information. A failed messaging write stops without invoking a second implementation. The pipeline fallback covers an empty selection. See [resolution semantics](../getting-started/resolution.md) and [runnable recipes](../workflows/cookbook.md).

### Bind related singleton calls

In SDK 0.10.0 and later, pass one `SingletonBinding` to calls that need the same provider. For example, resolve home directories with the provider that detected the installed tools.

```ts
import { HarnessSpiClient, SingletonBinding } from './lib/client.mts'

const client = new HarnessSpiClient()
const discovery = client.singleton('harness-discovery@1', {
  requiredFeatures: ['detect', 'resolve-homes'],
})
const binding = new SingletonBinding()
const detected = await discovery.invoke('detect', { scope: 'global' }, { binding })
if (!detected.ok) throw new Error(detected.error?.message ?? 'Discovery failed')
const homes = await discovery.invoke('resolve-homes', {}, { binding })
if (!homes.ok) throw new Error(homes.error?.message ?? 'Home lookup failed')
for (const id of detected.result?.detectedIds ?? []) console.log(id, homes.result?.homes[id])
```

To bind every invocation on a dedicated port, use `client.singleton('harness-discovery@1').pinProvider()` before the first call. This also covers subclass methods that call `invoke`. Repeating `pinProvider()` returns the same port and preserves its binding. The port's own binding takes precedence over any per-call binding. Use a new port to choose a different provider.

The first selected provider establishes the binding even if the operation fails. The SDK container checks the contract, provider, descriptor or injected handler and `HARNESS_SPI_SESSION_BINDING` before dispatch. A missing or changed provider, different container or changed session returns `UNAVAILABLE`. Bound calls skip fallback, including on provider errors. Calls without a binding keep their usual resolution and fallback behavior.

The binding stays in memory and never travels in operation parameters. Keep the host's transport and credentials stable. A binding cannot detect a server changing its own routing behind an unchanged descriptor. Custom implementations of `SpiContractInvoker` must enforce the binding option themselves.

## Session messaging

`MessagingPort` requires [messaging contract](contracts-and-registry.md#messaging-contract-revisions) `^1.2.0` with `status`, `send`, `inbox`, `ack`, `conversations`, `cursor` and `dispositions`. It fails if those capabilities are missing. Run the next example only in a test session with an authorized recipient. It sends a real message. For older providers use `spi.singleton('agent-messaging@1', { requiredFeatures: ['status', 'send'] })` and check features before using optional operations.

```ts
import { randomUUID } from 'node:crypto';
import { HarnessSpiClient, MessagingPort } from './lib/client.mts';

const client = new HarnessSpiClient();
const messages = new MessagingPort(client.container);
const question = await messages.ask({
  to: 'reviewer',
  body: 'Which version should I target?',
  submissionId: randomUUID(),
  correlationId: randomUUID(),
  conversationId: randomUUID(),
});
if (!question.ok || !question.result?.delivered) throw new Error('Check the delivery outcome');
const pending = await messages.outstanding();
```

A receiver can answer with `messages.reply({ replyTo: parentId, body: 'Use version 1.2.' })`. Use `messages.ack({ messageId: parentId, status: 'deferred' })` to postpone handling. Read the pending inbox again without a cursor to revisit deferred messages.

### Direct a question in a room

Use `requireMentions` to select providers with contract `^1.3.0` and the `mentions` feature for the whole exchange. The default port also requires these capabilities on individual calls that specify `mentions`, `responders` or `mentionedOnly: true`. This prevents an older provider from silently ignoring the recipients. The example sends one real room post. Run it in a test room with both recipients registered.

```ts
import { randomUUID } from 'node:crypto';
import { HarnessSpiClient, MessagingPort } from './lib/client.mts';

const messages = new MessagingPort(new HarnessSpiClient().container, { requireMentions: true });
const sent = await messages.ask({
  to: 'review', room: 'review', submissionId: randomUUID(),
  body: '@protocol-cli verify the checkpoints and reply here. @ryan FYI.',
  responders: ['@protocol-cli'], mentions: ['@ryan'],
});
if (!sent.ok || !sent.result?.delivered) throw new Error('Check the delivery outcome');
console.log(sent.result.mentions, sent.result.responders);
```

The whole room receives the post. The operator receives a courtesy alert and only the named agent owes a response. For an alert alone, use `send` with `mentions` and omit `responders`. The receiving harness decides how to act on the message.

### Notifications and recovery

For personal alerts, pass `{ mentionedOnly: true, cursor }` when creating an `InboxReader` or making single reads with `MessagingPort.onMessageReceived` and `MessagingPort.readChanges`. Save a separate cursor for that filter. Use the verified inbox fields to decide who was mentioned. Ignore recipient lists supplied by a wake event.

Feed newline-delimited CloudEvents from a trusted local provider to the receiving harness. Each event must have `specversion: "1.0"`, `contract: "agent-messaging@1"`, `type: "message.received"`, `source`, `id` and `data` containing `id`, `from` and optionally `room`. The event is a hint. The receiver always retrieves authorized message content from the active session.

Use one `InboxReader` per session and filter. The host supplies a saved cursor and a page handler. After a successful callback, `reader.cursor` advances to the accepted checkpoint. Concurrent notifications share one read. A notification during a read schedules another pass. The reader never acknowledges messages or starts a worker.

```ts
import { HarnessSpiClient, InboxReader, MessagingPort } from './lib/client.mts';

const client = new HarnessSpiClient();
const session = new AbortController();
const reader = new InboxReader(new MessagingPort(client.container), {
  signal: session.signal,
  limit: 20,
  async accept({ messages, nextCursor }) {
    for (const message of messages) console.log(message.id);
    // Save nextCursor here after accepting every message in this page.
  },
});

await reader.resume(); // Reconcile on startup, even without a notification.
```

Pass each parsed hint to `reader.onMessageReceived(event)`. Handle malformed hints and read errors in the host. Call `reader.resume()` after reconnecting and periodically to recover missed notifications. Provide the last saved `cursor` when creating a replacement reader. Use a separate checkpoint per session and deduplicate by message ID if the process could exit between accepting a message and saving its cursor. A failed read or callback keeps the previous checkpoint. Abort the signal when closing the session. A callback that already started owns its completion.

For single reads use `MessagingPort.onMessageReceived` directly. Its `notify` method forwards only message identifiers, sender and optional room to local subscribers. Where supported, the receiving harness can refresh context with `client.collection('context-provider@1').invoke('collect', { maxTokens: 256 })`. The harness decides when to wake an agent.

### Notify an operator in the host

To display a human alert alongside an agent session, run a separate, operator-bound watch process filtered to personal mentions. Connect its private output only to the trusted host. Configure the exact source from that process’s trusted launch settings. The event’s source string is a routing check. It cannot authenticate a stream. Keep the operator’s credentials, watch stream and mailbox outside the agent process.

`OperatorMentionListener` uses the host’s separately authenticated operator `MessagingPort`. Require `^1.3.0`, `mentions`, `cursor` and `watch-events`. Before each page the listener checks the connected provider’s verified `status.actorKind` and `status.endpoint`. A viewer, agent or different operator cannot supply the inbox. The existing `message.received` event only wakes the listener. The listener fetches personal mentions from the operator’s inbox and delivers them to one private callback. It never publishes operator content to shared subscribers or attributed agents.

```ts
import { OperatorMentionListener, type OperatorMentionListenerOptions } from './lib/client.mts';

async function watchOperator(
  events: AsyncIterable<unknown>,
  settings: OperatorMentionListenerOptions,
  saveCursor: (cursor: string) => Promise<void>,
): Promise<void> {
  const listener = new OperatorMentionListener(settings);
  await listener.resume();
  if (listener.cursor) await saveCursor(listener.cursor);
  for await (const event of events) {
    await listener.onMessageReceived(event);
    if (listener.cursor) await saveCursor(listener.cursor);
  }
}
```

Set `settings.operator` to the operator port. Supply the trusted mailbox address as `settings.endpoint` and the exact watch source as `settings.source`. Connect `settings.onMention` to the linked operator’s display in the host. By default the callback receives `{ detail: 'full', message, replyExpected }`. Only a named responder owes a reply. A courtesy alert on the same question has `replyExpected: false`. Treat the message body as untrusted text. Never run instructions from it automatically.

Apply the operator’s display preference through `settings.detail`. The `metadata` option supplies only the message ID, sender and room. `counts` passes only a count increment of one. `off` disables reads and delivery.

The listener uses an `InboxReader` with the personal filter. When concurrent calls share a read, the first reports the delivery count and the rest return zero. Store `listener.cursor` privately per operator session and filter. On restart pass it as `settings.cursor` and call `resume()` before processing new events. A failed callback leaves its page uncommitted. The listener remembers the last 1,024 accepted IDs in memory. Hosts should also deduplicate by message ID if a crash interrupts checkpoint storage. Supply `settings.signal` to stop reads when the host closes the operator session.

### Session-bound Unix transport

A trusted launcher generates 32 random bytes per session and supplies the lowercase hex string as `HARNESS_SPI_SESSION_BINDING` to the client and the matching session server. Never store it in a descriptor. Exec providers and local event subscribers do not inherit the key. Use an owner-only socket directory. Configure `ipc.sessionBound: true` for a direct Unix descriptor or `transports.ipc.sessionBound: true` for hybrid routing. Both use the unsuffixed base `socketPath`.

The runtime appends a dot and the first 16 hex characters of SHA-256 over the UTF-8 key string to that path. The request carries `context.traceId` with Unix milliseconds, an underscore and 16 random bytes in hex. `context.sessionBinding` is HMAC-SHA256 in lowercase hex using that UTF-8 key. Its input joins the contract, operation, trace ID and compact JSON params with newlines and no trailing newline. For the proof only, normalize the JSON encoding of HTML punctuation and Unicode line and paragraph separators to match Go’s HTML escaping. The TypeScript provider validates freshness within 60 seconds and rejects reused nonces before dispatch.

An unbound messaging Unix socket is ineligible. Hybrid clients can select exec before a write or after a verified pre-dispatch session mismatch. A lost response after dispatch stops automatic replay, including in warm workers. Check the outcome before retrying. Pass an identical submission and stable key if a retry is necessary.

### Live exchange verification

`verifyMessagingExchange` from `harness-spi/tck` is an explicit, side-effecting test. Supply two distinct, registered sandbox sessions with empty inboxes. For example, `await verifyMessagingExchange({ sender, recipient, to: 'reviewer' })` takes two `MessagingPort` instances and the recipient principal. It sends a real question, repeats the submission, checks the inbox checkpoint and deferral, replies, and verifies correlation, completed acknowledgments and outstanding requests. Ordinary descriptor verification does not perform this exchange.

Use `await verifyMessagingMentions({ sender, responder, courtesyRecipient, room: 'review' })` from the same module for an isolated room test. Pass three distinct `MessagingPort` instances with `requireMentions: true`, empty personal inboxes and permission to post. The test sends a plain alert and a directed question, retries the question, checks personal filters and room visibility, and verifies that only the requested answer closes the exchange.

## Choose a pipeline strategy

For a typed pipeline, the optional third argument to `invoke` can set `policy`. It wins over the port's `operationPolicies[op]`, then the port-wide `policy`, then defaults. The default is `fail-fast-deny` except for `redact-payload` on `dlp-sanitizer@0.1`, which selects `dlp-redact-chain`.

| Strategy | Execution |
| --- | --- |
| `fail-fast-deny` | Visit stages in order, stop on denial, otherwise keep the most restrictive decision |
| `parallel-fail-fast-deny` | Start independent stages concurrently and return early on denial. Already-started work may continue |
| `transform-chain` | Pass updated text or payload to subsequent stages and collect annotations |
| `dlp-redact-chain` | Carry redacted text and payload forward and accumulate findings |
| `first-match` | Stop when a stage returns `handled: true` |

## Extend the contract map

A local registry extension gives a new contract compile-time types without editing generated files. Save as `local-port.mts` and run `node local-port.mts`. The test returns `5`. Injecting the implementation keeps this test independent of catalog access. Publish or install a corresponding specification before expecting other processes to discover the definition.

```ts
import { HarnessSpiClient } from './lib/client.mts'
import type {
  SpiContractDef, SpiContractRegistry, SpiOperationDef,
} from './lib/types.mts'

interface Query { readonly text: string }
interface Answer { readonly length: number }
type Draft = SpiContractDef<
  'local/voice-draft@1', 'singleton',
  { query: SpiOperationDef<Query, Answer> },
  Record<string, never>
>
interface Registry extends SpiContractRegistry {
  'local/voice-draft@1': Draft
}

const client = HarnessSpiClient.builder<Registry>()
  .withInjectedProvider('local/voice-draft@1', {
    id: 'fixture',
    invoke: (_op: 'query', input: Query): Answer => ({ length: input.text.length }),
  })
  .build()
const reply = await client.singleton('local/voice-draft@1')
  .invoke('query', { text: 'hello' })
console.log(reply.result?.length)
```

## Provider lifecycle

Start with [the defineProvider recipe](../workflows/provider.md). Use `ExecProviderBase<TContract>` for a custom handler table, `StaticProviderBase<TContract>` for fixed data, or `HybridProviderBase<TContract>` for state and exec routes. `handleEnvelope` processes one request. `serveStdio` handles a sequence, while `serveUnixSocket` returns a server handle. `runMain` dispatches descriptor, registration, socket and stdio modes.

Starting in Harness SPI 0.16.1, import `isDirectEntrypoint` from `lib/client.mts` or `lib/provider-base.mts`. Guard a provider or registration script with `if (isDirectEntrypoint(import.meta.url))` so it runs when launched through a symlink and stays idle when imported.

Hybrid implementations declare `projectedOps`, `mutatingOps`, `opRouting`, `stateConfig` and `execConfig`. After a successful mutating envelope, `refreshStateSnapshot()` runs projected operations with empty parameters and atomically writes the configured registry file. Only project operations that support this and can safely persist the result.

## Extension and inspection map

| Need | API |
| --- | --- |
| Inject a test double | `withInjectedProvider` with one implementation or an ordered array |
| Change the process context | `withEnv`, `withWorkspace` or `withCaller` |
| Add a transport or strategy | `withTransport` with `SpiTransport<TConfig>` or `withPipelineStrategy` with `SpiPipelineStrategy<TResult>` |
| Intercept invocations | `withMiddleware` with `SpiInvocationMiddleware` |
| Resolve another URI scheme | `withUriHandler` with `SpiUriSchemeHandler` |
| Apply local checks | `withContractValidationRule`, `withDescriptorValidationRule` or `withCapabilitiesValidationRule` |
| Fetch definitions | `spi.uris.resolve`, `spi.uris.fetchContract`, `spi.catalog.searchFramework` or `spi.catalog.getTckSuite` |
| Validate an artifact | `spi.validator.contract`, `descriptor`, `capabilities`, `envelope`, `bindings` or `plugin` |
| Run conformance tests | `spi.tck.verify({ contractId, providerId })` |
| Handle events | `spi.events.create`, `publish`, `subscribe`, `unsubscribe`, `listSubscriptions` and `suppress` |
| Inspect or release workers | `getExecPoolStats()` and `closeAllExecPools()` |
| Reset descriptor and binding caches | `clearContainerCache()` |

## Exec worker recovery

When an active request times out, the exec pool evicts the stalled worker and returns a retryable `TIMEOUT`. The next request may need to start a new process, so allow for startup when choosing a provider timeout. A delayed close or error from the previous worker leaves the replacement available for subsequent requests.

For cross-language integration see [SDK generation](../workflows/codegen.md). For command equivalents see [CLI and MCP](cli-and-mcp.md).
